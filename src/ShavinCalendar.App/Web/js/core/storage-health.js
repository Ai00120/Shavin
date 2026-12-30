// Storage safety (SHV-03): capacity visibility, the persistent save-failure
// state and the emergency journal that rescues an in-memory document when the
// normal save path refuses it.  The compact meter keeps the 5 MiB single-file
// reading; the aggregate usage per bucket is reported by `storageUsageRows`.
//
// Pure on purpose: no DOM, no storage, no clock of its own.  The caller passes
// the document, the byte count and the timestamps, so every rule below is
// exercised by a Node test without a browser or a Windows host.
import {
  MAX_CANONICAL_BYTES, TOTAL_STORAGE_MAX_BYTES, EMERGENCY_MAX_BYTES, SCHEMA_VERSION,
  measureDocumentBytes
} from './storage.js';

export const STORAGE_WARN_RATIO = 0.70;
export const STORAGE_HIGH_RATIO = 0.85;
export const STORAGE_CRITICAL_RATIO = 0.95;

// The emergency journal is a separate container with its own documented bound
// (`EMERGENCY_MAX_BYTES`, mirrored by AppPaths.MaxEmergencyBytes).  Its version
// is independent of the document schema version, which it carries as data.
export const EMERGENCY_FORMAT = 'shavin-emergency';
export const EMERGENCY_VERSION = 1;

const LEVELS = Object.freeze(['ok', 'warn', 'high', 'critical']);

/**
 * Capacity of the canonical document against its save cap.  `percent` is one
 * decimal at most, so the meter never shows 100% for a document that still
 * fits.  A document already over the cap keeps `overLimit` true and a percent
 * above 100 instead of being clamped: the user has to see how far past it is.
 */
export function storageCapacity(bytes, limit = MAX_CANONICAL_BYTES) {
  const max = Number.isFinite(limit) && limit > 0 ? Math.trunc(limit) : MAX_CANONICAL_BYTES;
  const size = Math.max(0, Math.trunc(Number(bytes) || 0));
  const ratio = size / max;
  const level = ratio >= STORAGE_CRITICAL_RATIO
    ? 'critical'
    : ratio >= STORAGE_HIGH_RATIO
      ? 'high'
      : ratio >= STORAGE_WARN_RATIO
        ? 'warn'
        : 'ok';
  return Object.freeze({
    bytes: size,
    limit: max,
    ratio,
    percent: Math.round(ratio * 1000) / 10,
    remainingBytes: Math.max(0, max - size),
    level,
    overLimit: size > max
  });
}

/** Capacity of `data` in its canonical on-disk form. */
export function measureCapacity(data, limit = MAX_CANONICAL_BYTES) {
  return storageCapacity(measureDocumentBytes(data), limit);
}

export function isStorageLevel(level) {
  return LEVELS.includes(level);
}

// Aggregate storage usage (SHV-07): the host reports the core document, the
// shard set, Trash and attachments separately, because one 5 MiB ceiling is no
// longer the whole picture once the records live in year shards.
export const STORAGE_USAGE_ROWS = Object.freeze(['core', 'shards', 'trash', 'attachments']);
export const STORAGE_USAGE_MAX_BYTES = TOTAL_STORAGE_MAX_BYTES;

// The host field names are singular for the two set-shaped buckets, so the
// mapping is explicit rather than derived from the row name.
const USAGE_FIELDS = Object.freeze({
  core: 'coreBytes',
  shards: 'shardBytes',
  trash: 'trashBytes',
  attachments: 'attachmentBytes'
});

/** A short human byte count; the meter never shows a raw multi-digit number. */
export function formatBytes(bytes) {
  const size = Math.max(0, Math.trunc(Number(bytes) || 0));
  if (size < 1024) return `${size} B`;
  const kb = size / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : String(Math.round(kb))} KB`;
  const mb = kb / 1024;
  return `${mb < 10 ? mb.toFixed(1) : String(Math.round(mb))} MB`;
}

/** One row per reported bucket; an unsupported host reports no rows. */
export function storageUsageRows(usage) {
  if (!usage || usage.unsupported) return [];
  return STORAGE_USAGE_ROWS.map((kind) => ({
    kind,
    key: `storageUsage${kind[0].toUpperCase()}${kind.slice(1)}`,
    bytes: Math.max(0, Math.trunc(Number(usage[USAGE_FIELDS[kind]]) || 0))
  }));
}

/** i18n key for the one-line state of a capacity level. */
export function capacityStateKey(level) {
  return `storageLevel${level.charAt(0).toUpperCase()}${level.slice(1)}`;
}

/** i18n key for the actionable explanation of a capacity level. */
export function capacityAdviceKey(level) {
  return `storageAdvice${level.charAt(0).toUpperCase()}${level.slice(1)}`;
}

/**
 * The emergency envelope: the supported schema version, the creation instant
 * and the complete dirty document.  It is a container, not a second document
 * shape: the payload is the document exactly as the UI holds it.
 */
export function buildEmergencyEnvelope(data, { createdAt, schemaVersion = SCHEMA_VERSION } = {}) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new TypeError('Emergency document must be an object');
  }
  const at = typeof createdAt === 'string' && createdAt ? createdAt : new Date().toISOString();
  return {
    format: EMERGENCY_FORMAT,
    version: EMERGENCY_VERSION,
    schemaVersion,
    createdAt: at,
    data
  };
}

export function emergencyEnvelopeBytes(envelope) {
  return measureDocumentBytes(envelope);
}

/**
 * Structure and size of an envelope read back from disk or from storage.
 * Every reason is a stable code the UI maps to a localized message; no user
 * content is ever part of it.
 */
export function validateEmergencyEnvelope(envelope, {
  maxBytes = EMERGENCY_MAX_BYTES,
  supportedSchemaVersion = SCHEMA_VERSION
} = {}) {
  const errors = [];
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
    errors.push('envelope-not-an-object');
  } else {
    if (envelope.format !== EMERGENCY_FORMAT) errors.push('format');
    if (envelope.version !== EMERGENCY_VERSION) errors.push('version');
    const schema = envelope.schemaVersion;
    if (!Number.isInteger(schema) || schema < 2 || schema > supportedSchemaVersion) errors.push('schema');
    if (typeof envelope.createdAt !== 'string' || Number.isNaN(Date.parse(envelope.createdAt))) errors.push('createdAt');
    if (!envelope.data || typeof envelope.data !== 'object' || Array.isArray(envelope.data)) errors.push('data');
  }
  let bytes = 0;
  if (errors.length === 0) {
    try {
      bytes = emergencyEnvelopeBytes(envelope);
    } catch {
      errors.push('unmeasurable');
    }
    if (errors.length === 0 && bytes > maxBytes) errors.push('too-large');
  }
  return { ok: errors.length === 0, errors, reason: errors[0] || null, bytes };
}

/**
 * Whether a valid emergency file should be offered for recovery.  Only a valid
 * journal that is newer than the primary document is offered; an absent,
 * unreadable or older journal is never silently applied over the primary.
 */
export function emergencyRecoveryPlan({ emergency, primary } = {}) {
  if (!emergency?.exists) return { offer: false, reason: 'absent' };
  if (!emergency.valid) return { offer: false, reason: emergency.reason || 'invalid' };
  const emergencyAt = Date.parse(emergency.createdAt || '');
  if (!Number.isFinite(emergencyAt)) return { offer: false, reason: 'createdAt' };
  if (primary?.exists) {
    const primaryAt = Date.parse(primary.updatedAt || '');
    if (Number.isFinite(primaryAt) && primaryAt >= emergencyAt) return { offer: false, reason: 'not-newer' };
  }
  return { offer: true, reason: 'newer', createdAt: emergency.createdAt };
}

/**
 * Save-failure episode reducer.  `failure` is `{ code, reason }`, or `null`
 * after a successful save.  `announce` is true only for the first failure of an
 * episode, which is what keeps a keystroke storm from producing a toast per
 * keystroke while the same failure remains active.
 */
export function nextSaveFailure(previous, failure) {
  if (!failure) return { active: false, code: null, reason: null, count: 0, announce: false };
  const code = String(failure.code || 'save-failed');
  const reason = String(failure.reason || '');
  const sameEpisode = Boolean(previous?.active) && previous.code === code;
  return {
    active: true,
    code,
    reason: reason || (sameEpisode ? previous.reason : ''),
    count: sameEpisode ? (previous.count || 0) + 1 : 1,
    announce: !sameEpisode
  };
}

/**
 * A reason safe to show and to log: a short code-like message, never the
 * document, a record title or a note.  Anything long or multi-line is reduced
 * to its first line and capped, because an exception message can embed a value.
 */
export function safeFailureReason(value, maxLength = 160) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}
