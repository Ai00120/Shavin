// Attachments (P4-06 / CAP-06 / DAT-09, ADR-009).
//
// The document keeps metadata only: a file attachment is a reference to a copy
// that the native host placed in its managed store, and a link attachment is a
// URL that is never fetched.  This module is pure — it never reads a file, never
// touches the DOM and never talks to the bridge — so the security rules (safe
// names, size cap, allowed link schemes, no path input) are testable without a
// host.
//
// Two identifiers are deliberate:
//   * `id`       — the reference id inside the document (client generated);
//   * `storedId` — the host store id, the only value the host accepts, and it
//                  must match the host's fixed alphabet (`att_` + 32 hex).
// A path or a user file name is never part of either one.

export const ATTACHMENT_TYPES = Object.freeze(['file', 'image', 'link']);
export const ATTACHMENT_MAX_PER_RECORD = 20;
export const ATTACHMENT_MAX_BYTES = 25 * 1024 * 1024;
export const ATTACHMENT_NAME_MAX = 200;
export const ATTACHMENT_URL_MAX = 2048;
export const ATTACHMENT_LINK_SCHEMES = Object.freeze(['http:', 'https:', 'mailto:']);
export const ATTACHMENT_STATES = Object.freeze(['ok', 'missing', 'changed']);
export const ATTACHMENT_STORE_ID = /^att_[0-9a-f]{32}$/;
export const ATTACHMENT_SHA256 = /^[0-9a-f]{64}$/;
export const ATTACHMENT_ID_MAX = 120;
export const ATTACHMENT_IMAGE_EXTENSIONS = Object.freeze(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'heic']);
// Mirrors AttachmentPolicy.BlockedExtensions in the host: the store refuses
// these, and the UI explains why instead of offering a pick that will fail.
export const ATTACHMENT_BLOCKED_EXTENSIONS = Object.freeze([
  'exe', 'dll', 'com', 'scr', 'pif', 'cpl', 'msi', 'msp', 'bat', 'cmd',
  'ps1', 'psm1', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'wsh', 'hta', 'lnk',
  'url', 'reg', 'scf', 'inf', 'jar', 'apk', 'app', 'gadget', 'msc',
  'html', 'htm', 'xhtml', 'svg', 'mht', 'mhtml', 'swf', 'chm', 'hlp',
  'docm', 'xlsm', 'pptm', 'msix', 'appx', 'iso', 'vhd', 'vhdx'
]);

// Kept local instead of importing `generateId` from model.js: model.js imports
// this module, and a cycle would make the evaluation order fragile.
function newAttachmentId() {
  const uuid = globalThis.crypto?.randomUUID?.();
  if (uuid) return `att_${uuid}`;
  return `att_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isTimestamp(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && !Number.isNaN(Date.parse(value));
}

function text(value, max) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);
}

/** Last path segment, control characters removed, length capped. Metadata only. */
export function sanitizeAttachmentName(value) {
  const flattened = String(value ?? '').replace(/\\/g, '/');
  const segment = flattened.slice(flattened.lastIndexOf('/') + 1);
  return text(segment, ATTACHMENT_NAME_MAX);
}

/** Lower-case extension including the dot, or an empty string. */
export function attachmentExtension(value) {
  // An already-normalised extension (".pdf") is accepted as such; a file name
  // is reduced to its last segment first.
  const direct = String(value ?? '').trim().toLowerCase();
  if (/^\.[a-z0-9]{1,10}$/.test(direct)) return direct;
  const name = sanitizeAttachmentName(value);
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) return '';
  const extension = name.slice(dot + 1).toLowerCase();
  return /^[a-z0-9]{1,10}$/.test(extension) ? `.${extension}` : '';
}

export function attachmentTypeForName(value) {
  return ATTACHMENT_IMAGE_EXTENSIONS.includes(attachmentExtension(value).slice(1)) ? 'image' : 'file';
}

export function isBlockedAttachmentName(value) {
  return ATTACHMENT_BLOCKED_EXTENSIONS.includes(attachmentExtension(value).slice(1));
}

/**
 * A link is metadata, so only a scheme the user can click is accepted: no
 * `javascript:`, no `data:`, no `file:` and no credentials in the URL.
 */
export function normalizeAttachmentUrl(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return { ok: false, error: 'empty' };
  if (raw.length > ATTACHMENT_URL_MAX) return { ok: false, error: 'too-long' };
  if (/[\u0000-\u0020]/.test(raw)) return { ok: false, error: 'invalid' };
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return { ok: false, error: 'invalid' };
  }
  if (!ATTACHMENT_LINK_SCHEMES.includes(parsed.protocol)) return { ok: false, error: 'scheme' };
  if (parsed.username || parsed.password) return { ok: false, error: 'credentials' };
  if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && !parsed.hostname) {
    return { ok: false, error: 'invalid' };
  }
  return { ok: true, url: raw };
}

export function validateAttachmentLink({ name = '', url = '' } = {}) {
  const normalized = normalizeAttachmentUrl(url);
  if (!normalized.ok) return normalized;
  return { ok: true, url: normalized.url, name: sanitizeAttachmentName(name) };
}

export function createLinkAttachment({ name = '', url = '' } = {}, context = {}) {
  const validated = validateAttachmentLink({ name, url });
  if (!validated.ok) throw new RangeError(`Invalid attachment link: ${validated.error}`);
  const fallback = (() => {
    try { return new URL(validated.url).hostname || validated.url; } catch { return validated.url; }
  })();
  return {
    id: newAttachmentId(),
    type: 'link',
    name: validated.name || sanitizeAttachmentName(fallback),
    storedId: null,
    extension: '',
    mime: '',
    sizeBytes: 0,
    sha256: null,
    url: validated.url,
    addedAt: context.now || new Date().toISOString()
  };
}

/**
 * Maps the host's import result to a document entry.  A malformed or oversized
 * result is refused rather than trusted: the host is the only writer of the
 * store, but the document must not record a reference the UI cannot verify.
 */
export function attachmentFromStore(record, context = {}) {
  if (!isObject(record)) return null;
  const storedId = String(record.storedId ?? '');
  if (!ATTACHMENT_STORE_ID.test(storedId)) return null;
  const sizeBytes = Number(record.sizeBytes);
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0 || sizeBytes > ATTACHMENT_MAX_BYTES) return null;
  const sha256 = String(record.sha256 ?? '').toLowerCase();
  if (!ATTACHMENT_SHA256.test(sha256)) return null;
  const name = sanitizeAttachmentName(record.name);
  if (!name) return null;
  const extension = attachmentExtension(record.extension || name);
  return {
    id: newAttachmentId(),
    type: record.type === 'image' ? 'image' : attachmentTypeForName(name),
    name,
    storedId,
    extension,
    mime: text(record.mime, 100),
    sizeBytes: Math.round(sizeBytes),
    sha256,
    url: null,
    addedAt: context.now || new Date().toISOString()
  };
}

export function normalizeAttachment(raw) {
  if (!isObject(raw)) return null;
  const storedId = typeof raw.storedId === 'string' && ATTACHMENT_STORE_ID.test(raw.storedId) ? raw.storedId : null;
  const url = raw.url == null ? null : normalizeAttachmentUrl(raw.url);
  const type = ATTACHMENT_TYPES.includes(raw.type)
    ? raw.type
    : (storedId ? attachmentTypeForName(raw.name) : (url?.ok ? 'link' : null));
  if (!type) return null;

  if (type === 'link') {
    if (!url?.ok) return null;
    const name = sanitizeAttachmentName(raw.name) || sanitizeAttachmentName(url.url);
    if (!name) return null;
    return {
      id: normalizeAttachmentId(raw.id),
      type: 'link',
      name,
      storedId: null,
      extension: '',
      mime: '',
      sizeBytes: 0,
      sha256: null,
      url: url.url,
      addedAt: isTimestamp(raw.addedAt) ? raw.addedAt : null
    };
  }

  if (!storedId) return null;
  const sizeBytes = Number(raw.sizeBytes);
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0 || sizeBytes > ATTACHMENT_MAX_BYTES) return null;
  const sha256 = String(raw.sha256 ?? '').toLowerCase();
  if (!ATTACHMENT_SHA256.test(sha256)) return null;
  const extension = attachmentExtension(raw.extension || raw.name);
  const name = sanitizeAttachmentName(raw.name) || `attachment${extension}`;
  return {
    id: normalizeAttachmentId(raw.id),
    type: type === 'image' ? 'image' : 'file',
    name,
    storedId,
    extension,
    mime: text(raw.mime, 100),
    sizeBytes: Math.round(sizeBytes),
    sha256,
    url: null,
    addedAt: isTimestamp(raw.addedAt) ? raw.addedAt : null
  };
}

function normalizeAttachmentId(value) {
  const id = typeof value === 'string' ? value.trim() : '';
  return id && id.length <= ATTACHMENT_ID_MAX ? id : newAttachmentId();
}

/** Valid entries only, de-duplicated by reference id and by stored file. */
export function normalizeAttachments(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const ids = new Set();
  const stored = new Set();
  for (const raw of list) {
    const entry = normalizeAttachment(raw);
    if (!entry) continue;
    if (ids.has(entry.id)) continue;
    if (entry.storedId && stored.has(entry.storedId)) continue;
    ids.add(entry.id);
    if (entry.storedId) stored.add(entry.storedId);
    out.push(entry);
    if (out.length >= ATTACHMENT_MAX_PER_RECORD) break;
  }
  return out;
}

export function attachmentsOf(record) {
  return normalizeAttachments(record?.attachments);
}

/** Appends one entry; refuses an invalid entry or a record that is full. */
export function addAttachment(record, entry) {
  const list = attachmentsOf(record);
  if (list.length >= ATTACHMENT_MAX_PER_RECORD) throw new RangeError('attachment-limit');
  const normalized = normalizeAttachment(entry);
  if (!normalized) throw new RangeError('attachment-invalid');
  if (normalized.storedId && list.some((item) => item.storedId === normalized.storedId)) {
    throw new RangeError('attachment-duplicate');
  }
  return { ...record, attachments: [...list, normalized] };
}

/**
 * Drops the reference only.  The managed copy stays in the store on purpose:
 * removing an attachment must never be able to delete data (AC-3), and orphan
 * cleanup belongs to the store maintenance that P8-03 adds with the backup.
 */
export function removeAttachment(record, id) {
  return { ...record, attachments: attachmentsOf(record).filter((item) => item.id !== id) };
}

export function replaceAttachment(record, id, patch) {
  const list = attachmentsOf(record).map((item) => {
    if (item.id !== id) return item;
    return normalizeAttachment({ ...item, ...patch }) || item;
  });
  return { ...record, attachments: list };
}

/** `{ [storedId]: 'ok' | 'missing' | 'changed' }` from the host status reply. */
export function attachmentStateMap(statuses) {
  const map = new Map();
  if (!Array.isArray(statuses)) return map;
  for (const status of statuses) {
    const id = typeof status?.storedId === 'string' ? status.storedId : '';
    if (!id || !ATTACHMENT_STATES.includes(status?.state)) continue;
    map.set(id, status.state);
  }
  return map;
}

/** `unknown` means the host could not answer (browser fallback); it is not `ok`. */
export function attachmentState(entry, map) {
  if (!entry?.storedId) return 'unknown';
  return map instanceof Map ? (map.get(entry.storedId) || 'unknown') : 'unknown';
}

/** Structural problems a document must not persist (used by validateData). */
export function attachmentListErrors(list, label = 'attachments') {
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list)) return [label];
  const errors = [];
  if (list.length > ATTACHMENT_MAX_PER_RECORD) errors.push(`${label}.length`);
  list.forEach((entry, index) => {
    if (!isObject(entry)) { errors.push(`${label}[${index}]`); return; }
    if (!ATTACHMENT_TYPES.includes(entry.type)) errors.push(`${label}[${index}].type`);
    if (entry.type === 'link') {
      if (!normalizeAttachmentUrl(entry.url).ok) errors.push(`${label}[${index}].url`);
    } else {
      if (!ATTACHMENT_STORE_ID.test(String(entry.storedId ?? ''))) errors.push(`${label}[${index}].storedId`);
      if (!ATTACHMENT_SHA256.test(String(entry.sha256 ?? '').toLowerCase())) errors.push(`${label}[${index}].sha256`);
      if (!(Number.isFinite(entry.sizeBytes) && entry.sizeBytes > 0 && entry.sizeBytes <= ATTACHMENT_MAX_BYTES)) {
        errors.push(`${label}[${index}].sizeBytes`);
      }
    }
  });
  return errors;
}

/** Display size with Latin digits; the UI localises the digits. */
export function formatAttachmentSize(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return '0 B';
  if (value < 1024) return `${Math.round(value)} B`;
  const units = ['KB', 'MB', 'GB'];
  let size = value / 1024;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) { size /= 1024; unit += 1; }
  const rounded = size >= 10 ? Math.round(size) : Math.round(size * 10) / 10;
  return `${rounded} ${units[unit]}`;
}
