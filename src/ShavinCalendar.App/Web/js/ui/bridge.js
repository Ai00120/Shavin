// Bridge to the native WPF/WebView2 host, with a fully functional browser
// fallback (localStorage + download/upload) so the same UI can be validated
// outside Windows and used as a portable web build.
import {
  createDefaultData, upgradeData, serializeData,
  MAX_JSON_IMPORT_BYTES, MAX_EXPORT_BYTES, EMERGENCY_MAX_BYTES, utf8ByteLength
} from '../core/storage.js';
import { validateEmergencyEnvelope } from '../core/storage-health.js';

const HOST = typeof window !== 'undefined' && Boolean(window.chrome?.webview);
const STORAGE_KEY = 'shavin.calendar.v3';
const STORAGE_BACKUP_KEY = 'shavin.calendar.v3.bak';
// The browser fallback keeps the emergency journal in its own key, exactly like
// the host keeps it in its own file: it is never the primary document and it is
// removed only after a confirmed recovery was saved.
const EMERGENCY_KEY = 'shavin.calendar.emergency.v1';
const EMERGENCY_SAFETY_KEY = 'shavin.calendar.v3.pre-recovery';

// Ready/initial-data contract shared with the WPF host
// (MainWindow.PushInitialDataAsync). The UI posts `ready` with a handshake id,
// the host answers with `receiveData(payload, handshakeId)`. Both sides must
// agree on the protocol number, the function name and the payload shape.
const PROTOCOL_VERSION = 1;
const BRIDGE_VERSION = 1;
const handshakeOverrides = (typeof globalThis !== 'undefined' && globalThis.SHAVIN_BRIDGE_HANDSHAKE) || {};
const HANDSHAKE_TIMEOUT_MS = Number.isFinite(handshakeOverrides.timeoutMs) ? handshakeOverrides.timeoutMs : 8000;
const HANDSHAKE_MAX_ATTEMPTS = Number.isInteger(handshakeOverrides.attempts) ? handshakeOverrides.attempts : 3;
const HANDSHAKE_RETRY_DELAY_MS = Number.isFinite(handshakeOverrides.retryDelayMs) ? handshakeOverrides.retryDelayMs : 400;

const listeners = new Set();
const pending = new Map();
let requestSeq = 0;

// Daily storage (P2) is a host capability, not a page assumption.  The page
// cannot tell from `window.chrome.webview` alone whether the host answers the
// day-folder actions: the browser build has no host at all, and a host older
// than P2 answers `unsupported-action`.  A note must never be written into a
// store that is not there — that would take the text out of the document while
// search, the day dots, the review and the emergency journal still read the
// document.  So support is probed once and the answer drives one decision: does
// the document or the day folder own the note text?
let dailyStorageSupported = false;
let dailyStorageProbe = null;

// A host that predates P2 answers an unknown action with `unsupported-action`,
// but a mock/test host may answer `{ ok: true }` for anything it does not know.
// A bare `ok` therefore proves nothing: support is only accepted when the host
// answers `dailyStatus` with the store's own shape (a `root` string plus the
// `rootExists` flag).  That is the one thing a host that really has the store
// always sends, and a host that merely echoed `ok` never does.
function looksLikeDailyStatus(payload) {
  return Boolean(payload)
    && payload.ok === true
    && typeof payload.root === 'string'
    && payload.root.length > 0
    && (typeof payload.rootExists === 'boolean' || typeof payload.isCustom === 'boolean');
}

function notifyListeners(type, payload) {
  for (const listener of listeners) {
    try { listener(type, payload); } catch { /* listener errors must not break the bridge */ }
  }
}

function respond(payload) {
  const id = payload?.requestId;
  if (id && pending.has(id)) {
    const { resolve, timer } = pending.get(id);
    clearTimeout(timer);
    pending.delete(id);
    resolve(payload);
  }
}

function request(action, payload = {}, timeoutMs = 30000) {
  if (!HOST) return Promise.resolve({ ok: false, unsupported: true, action });
  const requestId = `req_${++requestSeq}_${Date.now()}`;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pending.delete(requestId);
      resolve({ ok: false, error: 'timeout' });
    }, timeoutMs);
    pending.set(requestId, { resolve, timer });
    window.chrome.webview.postMessage({ protocol: 1, action, requestId, ...payload });
  });
}

const handshake = {
  state: HOST ? 'pending' : 'ready',
  attempts: 0,
  handshakeId: null,
  lastError: null,
  timer: null
};

let settleInitial;
const initialData = new Promise((resolve, reject) => { settleInitial = { resolve, reject }; });

function clearHandshakeTimer() {
  if (handshake.timer !== null) {
    clearTimeout(handshake.timer);
    handshake.timer = null;
  }
}

function postReady() {
  handshake.attempts += 1;
  handshake.handshakeId = `hs_${handshake.attempts}_${Date.now().toString(36)}`;
  handshake.state = 'pending';
  clearHandshakeTimer();
  handshake.timer = setTimeout(() => scheduleRetry('timeout'), HANDSHAKE_TIMEOUT_MS);
  window.chrome.webview.postMessage({
    protocol: PROTOCOL_VERSION,
    action: 'ready',
    handshakeId: handshake.handshakeId,
    bridgeVersion: BRIDGE_VERSION
  });
}

function scheduleRetry(reason) {
  clearHandshakeTimer();
  if (handshake.state === 'ready' || handshake.state === 'failed') return;
  handshake.lastError = reason;
  if (handshake.attempts >= HANDSHAKE_MAX_ATTEMPTS) {
    handshake.state = 'failed';
    notifyListeners('handshake-failed', { attempts: handshake.attempts, reason });
    settleInitial.reject(new Error(
      `Host did not deliver valid initial data after ${handshake.attempts} attempt(s) ` +
      `(${HANDSHAKE_TIMEOUT_MS} ms timeout each, last reason: ${reason}).`
    ));
    return;
  }
  handshake.state = 'retrying';
  notifyListeners('handshake-retry', { attempt: handshake.attempts, reason });
  setTimeout(postReady, HANDSHAKE_RETRY_DELAY_MS);
}

// A document that fails this check must never reach the UI: `upgradeData`
// would turn it into defaults and the next save would overwrite the user data.
// Preferences are not checked here on purpose: they are validated and defaulted
// key by key on load, so a damaged settings block must not block startup.  A
// newer or unreadable schema number is passed through as well; `upgradeData`
// keeps a v3 shaped document intact and opens a newer schema read-only.
function invalidInitialPayloadReason(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return 'payload-not-an-object';
  const version = Number(data.schemaVersion ?? data.version ?? 2);
  if (Number.isFinite(version) && version < 2) return 'payload-schema-version';
  if (data.notes !== undefined && (!data.notes || typeof data.notes !== 'object' || Array.isArray(data.notes))) return 'payload-notes';
  if (!data.events || typeof data.events !== 'object') return 'payload-events';
  if (data.tasks !== undefined && !Array.isArray(data.tasks)) return 'payload-tasks';
  if (data.focus !== undefined && (!data.focus || typeof data.focus !== 'object' || Array.isArray(data.focus))) return 'payload-focus';
  return null;
}

if (HOST) {
  window.ShavinHost = {
    receiveData(data, handshakeId) {
      // `failed` is terminal: the UI already reported the error and must not
      // start persisting a document that arrived after it gave up.
      if (handshake.state === 'ready' || handshake.state === 'failed') return;
      if (handshakeId && handshake.handshakeId && handshakeId !== handshake.handshakeId) {
        console.warn('Shavin bridge: ignored initial data for a stale handshake.');
        return;
      }
      const reason = invalidInitialPayloadReason(data);
      if (reason) {
        console.warn(`Shavin bridge: rejected initial data (${reason}).`);
        scheduleRetry(reason);
        return;
      }
      clearHandshakeTimer();
      handshake.state = 'ready';
      notifyListeners('handshake-ready', { attempts: handshake.attempts });
      settleInitial.resolve(data);
    },
    handshakeError(payload) {
      if (handshake.state === 'ready') return;
      const reason = typeof payload?.error === 'string' && payload.error.length <= 64 ? payload.error : 'host-error';
      console.warn(`Shavin bridge: host reported a handshake error (${reason}).`);
      scheduleRetry(reason);
    },
    hostModeChanged(mode) {
      // A host confirmation is distinct from the page's own mode request: the
      // page paints a surface only after the native box has moved, so the
      // previous surface is never shown at the new size.
      notifyListeners('host-mode', mode);
    },
    // The host owns genuine fullscreen and the native maximize/minimize state;
    // the page only paints the controls from this snapshot.
    windowStateChanged(state) {
      notifyListeners('window-state', state);
    },
    // A native move can swallow the pointerup, so the host reports when the
    // gesture is over and whether the window actually moved. The id is the one
    // the `drag` message carried, so a stale reply is ignored.
    dockDragEnded(dragId, accepted = true) {
      notifyListeners('dock-drag-end', {
        dragId: Number.isInteger(dragId) && dragId >= 0 ? dragId : null,
        accepted: accepted !== false
      });
    },
    // The host samples the real cursor while a hover-opened popup is open,
    // because the page receives no pointer event while the pointer crosses the
    // desktop between the dock and the popup boxes (UX-DOCK-01). The sequence
    // number increases for every sample the host sends, so a sample queued
    // before a close/reopen cannot arm the new session.
    hoverPointerRegion(region, seq = 0) {
      notifyListeners('hover-pointer-region', {
        region: typeof region === 'string' ? region : 'unknown',
        seq: Number.isInteger(seq) ? seq : 0
      });
    },
    saveConfirmed(ok, info) {
      notifyListeners('save', { ok, info });
    },
    hostEvent(payload) {
      respond(payload);
      if (payload?.type) notifyListeners(payload.type, payload);
    },
    notificationClicked(payload) {
      notifyListeners('notification-click', payload);
    },
    // The host's durable scheduler (a Windows task, a resume, a clock change or
    // a session unlock) asks for an immediate reminder re-check.
    reminderTick() {
      notifyListeners('reminder-tick');
    },
    prepareForShutdown() {
      notifyListeners('prepare-shutdown');
    },
    // The global shortcut (or the tray entry) asked for the capture panel. The
    // host has already switched the window to popup mode.
    openQuickCapture() {
      notifyListeners('quick-capture');
    },
    hotkeyStateChanged(state) {
      notifyListeners('hotkey-state', state);
    },
    // The host published a new backup health snapshot (after a scheduled pass,
    // a manual backup or a restore).  The settings surface repaints from it.
    backupHealthChanged(payload) {
      notifyListeners('backup-health', payload);
    }
  };
  // Signal readiness as soon as the bridge is installed.
  postReady();
} else {
  settleInitial.resolve(readBrowserData());
}

function readBrowserData() {
  try {
    const text = localStorage.getItem(STORAGE_KEY);
    if (!text) return createDefaultData();
    return upgradeData(JSON.parse(text));
  } catch {
    try {
      const backup = localStorage.getItem(STORAGE_BACKUP_KEY);
      if (backup) return upgradeData(JSON.parse(backup));
    } catch { /* fall through */ }
    return createDefaultData();
  }
}

export const bridge = {
  isHost: HOST,
  initialData,
  // True only after the host proved it answers the daily-folder actions with the
  // store's own shape.  Until then (and in the browser build, where there is no
  // host at all) the document's own `notes` map stays the one home of the note
  // text, exactly as it was before P2, so search, the day dots, the review, the
  // activity view and the save path all keep working.
  get hasDailyStorage() {
    return dailyStorageSupported === true;
  },
  get isReady() {
    return handshake.state === 'ready';
  },
  // Asks the host once whether it provides the daily-folder store.  The answer
  // is a capability flag, never a note write: nothing is created and no note is
  // read by this call.  Concurrent callers share one probe.
  probeDailyStorage() {
    if (!HOST) return Promise.resolve(false);
    if (dailyStorageSupported === true) return Promise.resolve(true);
    if (dailyStorageProbe) return dailyStorageProbe;
    dailyStorageProbe = request('dailyStatus', {}, 8000)
      .then((payload) => {
        dailyStorageSupported = looksLikeDailyStatus(payload);
        if (dailyStorageSupported) notifyListeners('daily-storage-ready', payload);
        return dailyStorageSupported;
      })
      .catch(() => false)
      .finally(() => { dailyStorageProbe = null; });
    return dailyStorageProbe;
  },
  handshakeState() {
    return {
      state: handshake.state,
      attempts: handshake.attempts,
      handshakeId: handshake.handshakeId,
      lastError: handshake.lastError,
      timeoutMs: HANDSHAKE_TIMEOUT_MS,
      maxAttempts: HANDSHAKE_MAX_ATTEMPTS,
      protocol: PROTOCOL_VERSION,
      bridgeVersion: BRIDGE_VERSION
    };
  },
  on(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  // `activate: false` opens the popup without taking focus from the
  // foreground application; the host must honour it for hover-open (R-08).
  mode(mode, { activate = true, source = 'user' } = {}) {
    document.body.dataset.mode = mode;
    if (HOST) window.chrome.webview.postMessage({ protocol: 1, action: 'mode', mode, activate, source });
    notifyListeners('mode', mode);
  },
  // The id lets the host's completion message be matched to this gesture, so a
  // late reply cannot reset a gesture that already started after it.
  drag(dragId = null) {
    if (!HOST) return;
    const payload = { protocol: 1, action: 'drag' };
    if (Number.isInteger(dragId) && dragId >= 0) payload.dragId = dragId;
    window.chrome.webview.postMessage(payload);
  },
  // The caption boxes of the full surface, so the host can answer the window's
  // native hit test (drag, edge resize, Snap Layouts) instead of treating the
  // whole surface as client pixels. A null payload clears the report.
  windowChrome(chrome = null) {
    if (!HOST) return;
    window.chrome.webview.postMessage({ protocol: 1, action: 'windowChrome', ...(chrome || {}) });
  },
  // Genuine desktop fullscreen, not a CSS enlargement. The host applies the
  // monitor bounds and reports the resulting state back.
  fullscreen(enabled = true) {
    if (HOST) window.chrome.webview.postMessage({ protocol: 1, action: 'fullscreen', enabled: Boolean(enabled) });
  },
  // Native maximize/restore. Explicit state avoids a stale toggle after the
  // host (or Windows itself) already changed it.
  maximize(enabled = true) {
    if (HOST) window.chrome.webview.postMessage({ protocol: 1, action: 'maximize', enabled: Boolean(enabled) });
  },
  minimize() {
    if (HOST) window.chrome.webview.postMessage({ protocol: 1, action: 'minimize' });
  },
  theme(theme) {
    if (HOST) window.chrome.webview.postMessage({ protocol: 1, action: 'theme', theme });
  },
  dockSize(size) {
    if (HOST) window.chrome.webview.postMessage({ protocol: 1, action: 'dockSize', size });
  },
  // The popup is a native window, so its size is host-owned like the dock's.
  // The browser fallback records the choice on the body for the preview.
  popupSize(size) {
    document.body.dataset.popupSize = size;
    if (HOST) window.chrome.webview.postMessage({ protocol: 1, action: 'popupSize', size });
  },
  // Window transparency is applied by the host.  The browser fallback mirrors
  // it on the app surfaces only, so an open modal stays fully readable.
  opacity(percent) {
    const value = Math.min(100, Math.max(60, Number(percent) || 100));
    if (HOST) window.chrome.webview.postMessage({ protocol: 1, action: 'opacity', value });
    else document.getElementById('app').style.opacity = String(value / 100);
  },
  // The host clamps the distance; the UI only persists and forwards it.
  dockSnap(distance) {
    if (HOST) window.chrome.webview.postMessage({ protocol: 1, action: 'dockSnap', distance });
  },
  // Dock idle dimming (SHV-11).  The host owns the native opacity, so the page
  // only forwards the three validated values; the host clamps them again and
  // applies the dim only while the native surface is the dock.
  dockIdle({ enabled = false, delayMs = 0, opacity = 0 } = {}) {
    if (HOST) {
      window.chrome.webview.postMessage({
        protocol: 1, action: 'dockIdle', enabled: Boolean(enabled), delayMs, opacity
      });
    }
  },
  // The capsule and the desktop are one native window, so a pointer boundary
  // over the island is the only reliable "away from the dock" signal.  The
  // host still samples the real cursor before it dims; this message only
  // restores immediately and starts the idle delay.
  dockPointer(inside) {
    if (HOST) window.chrome.webview.postMessage({ protocol: 1, action: 'dockPointer', inside: Boolean(inside) });
  },
  // The native entrance fade follows the same rule as the page: reduced
  // motion, the OS preference or high contrast keeps the surface instant.
  // The browser fallback has no native window and needs no message.
  motion(reduced) {
    if (HOST) window.chrome.webview.postMessage({ protocol: 1, action: 'motion', reduced: Boolean(reduced) });
  },
  // The host applies only the fields it receives, so a message that carries
  // just one of them keeps the other state untouched.
  uiState(state = {}) {
    if (HOST) window.chrome.webview.postMessage({ protocol: 1, action: 'uiState', ...state });
  },
  overlay(open) {
    this.uiState({ overlayOpen: Boolean(open) });
  },
  close() {
    if (HOST) window.chrome.webview.postMessage({ protocol: 1, action: 'close' });
    else this.mode('dock');
  },
  exit() {
    if (HOST) window.chrome.webview.postMessage({ protocol: 1, action: 'exit' });
  },
  save(data, reason = 'change') {
    if (HOST) {
      if (handshake.state !== 'ready') {
        // The UI only holds defaults until the host delivers the validated
        // document, so writing now would replace real user data.
        console.warn('Shavin bridge: save rejected before the initial-data handshake completed.');
        return Promise.resolve({ ok: false, error: 'handshake-not-ready' });
      }
      return request('save', { reason, data }, 15000);
    }
    try {
      const previous = localStorage.getItem(STORAGE_KEY);
      if (previous) localStorage.setItem(STORAGE_BACKUP_KEY, previous);
      localStorage.setItem(STORAGE_KEY, serializeData(data));
      notifyListeners('save', { ok: true, info: 'localStorage' });
      return { ok: true, info: 'localStorage' };
    } catch (error) {
      const info = String(error?.message || error);
      notifyListeners('save', { ok: false, info });
      return { ok: false, error: info };
    }
  },
  shutdownComplete(ok) {
    if (HOST) window.chrome.webview.postMessage({ protocol: 1, action: 'shutdownComplete', ok: Boolean(ok) });
  },
  // The emergency journal (SHV-03).  One write of the complete dirty document,
  // validated for structure and against its own bound before it leaves the
  // page.  The host answers with a code and a byte count only.
  async saveEmergency(envelope) {
    const validation = validateEmergencyEnvelope(envelope);
    if (!validation.ok) return { ok: false, error: validation.reason, size: validation.bytes };
    // A rescue write is bounded so a wedged host cannot hold the shutdown
    // flush past the host's own 8 s shutdown wait.
    if (HOST) return request('saveEmergency', { data: envelope }, 5000);
    try {
      const text = JSON.stringify(envelope);
      localStorage.setItem(EMERGENCY_KEY, text);
      if (localStorage.getItem(EMERGENCY_KEY) !== text) return { ok: false, error: 'emergency-verify-failed' };
      return { ok: true, size: validation.bytes };
    } catch {
      return { ok: false, error: 'emergency-failed' };
    }
  },
  async emergencyState() {
    if (HOST) return request('emergencyState', {}, 15000);
    let exists = false;
    let envelope = null;
    let readError = null;
    try {
      const text = localStorage.getItem(EMERGENCY_KEY);
      if (text) {
        exists = true;
        envelope = JSON.parse(text);
      }
    } catch {
      exists = true;
      readError = 'emergency-unreadable';
    }
    if (!exists) return { ok: true, exists: false, valid: false, reason: null, createdAt: null, size: 0 };
    const validation = readError ? { ok: false, reason: readError } : validateEmergencyEnvelope(envelope);
    const primary = readBrowserData();
    return {
      ok: true,
      exists: true,
      valid: validation.ok,
      reason: validation.reason,
      createdAt: envelope?.createdAt || null,
      size: validation.bytes || 0,
      primaryExists: Boolean(localStorage.getItem(STORAGE_KEY)),
      primaryUpdatedAt: primary?.meta?.updatedAt || null
    };
  },
  async recoverEmergency() {
    if (HOST) return request('recoverEmergency', {}, 60000);
    const state = await this.emergencyState();
    if (!state.ok || !state.valid) return { ok: false, error: state.reason || 'emergency-invalid' };
    try {
      const envelope = JSON.parse(localStorage.getItem(EMERGENCY_KEY));
      const previous = localStorage.getItem(STORAGE_KEY);
      // A verified safety copy of the current primary, exactly like the host's
      // `pre-recovery` backup: recovery never destroys the only other copy.
      if (previous) localStorage.setItem(EMERGENCY_SAFETY_KEY, previous);
      return { ok: true, data: envelope.data, safetyBackup: previous ? EMERGENCY_SAFETY_KEY : null };
    } catch {
      return { ok: false, error: 'emergency-recover-failed' };
    }
  },
  async discardEmergency() {
    if (HOST) return request('discardEmergency', {}, 15000);
    try {
      localStorage.removeItem(EMERGENCY_KEY);
      return { ok: true };
    } catch {
      return { ok: false };
    }
  },
  async pickFile({ accept = '.ics,text/calendar,application/json,text/plain', maxBytes = MAX_JSON_IMPORT_BYTES } = {}) {
    if (HOST) return request('pickFile', { accept, maxBytes }, 120000);
    return new Promise((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = accept;
      input.style.display = 'none';
      document.body.append(input);
      input.addEventListener('change', async () => {
        const file = input.files?.[0];
        input.remove();
        if (!file) return resolve({ ok: false, cancelled: true });
        if (file.size > maxBytes) return resolve({ ok: false, error: 'too-large', limit: maxBytes });
        resolve({ ok: true, name: file.name, content: await file.text() });
      });
      input.click();
    });
  },
  async saveFile(name, content, { mime = 'text/calendar;charset=utf-8', unsaved = false } = {}) {
    // An unsaved-document export is the rescue copy of a document the save path
    // refused, so it is bounded by the emergency cap instead of the export cap.
    const limit = unsaved ? EMERGENCY_MAX_BYTES : MAX_EXPORT_BYTES;
    if (utf8ByteLength(content) > limit) return { ok: false, error: 'too-large', limit };
    if (HOST) return request('saveFile', { name, content, mime, unsaved: Boolean(unsaved) }, 120000);
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return { ok: true };
  },
  // The host owns the picker and the managed store. The UI receives metadata
  // only (never a path) and asks the host about the state of a stored copy.
  async attachFile() {
    return HOST ? request('attachFile', {}, 120000) : { ok: false, unsupported: true };
  },
  async attachmentStatus(items, { verify = false } = {}) {
    if (!HOST) return { ok: false, unsupported: true, statuses: [] };
    const list = (Array.isArray(items) ? items : []).slice(0, 20).map((item) => ({
      storedId: String(item?.storedId ?? ''),
      extension: String(item?.extension ?? ''),
      sizeBytes: Number.isFinite(item?.sizeBytes) ? item.sizeBytes : null,
      sha256: typeof item?.sha256 === 'string' ? item.sha256 : ''
    }));
    return request('attachmentStatus', { items: list, verify: Boolean(verify) }, 20000);
  },
  async openAttachment(entry) {
    if (!HOST) return { ok: false, unsupported: true };
    return request('openAttachment', {
      storedId: String(entry?.storedId ?? ''),
      extension: String(entry?.extension ?? '')
    }, 20000);
  },
  async backupNow() {
    return HOST ? request('backup', {}, 60000) : { ok: false, unsupported: true };
  },
  // Trash attachment maintenance (SHV-05).  The UI sends the store ids it
  // proved unreferenced; the host re-checks the persisted document and keeps
  // every file it cannot prove unreferenced.
  async purgeAttachments(storedIds) {
    if (!HOST) return { ok: false, unsupported: true, deleted: 0, retained: [] };
    const list = (Array.isArray(storedIds) ? storedIds : [])
      .filter((id) => typeof id === 'string')
      .slice(0, 500);
    return request('purgeAttachments', { storedIds: list }, 30000);
  },
  // User-selectable daily storage (P2).  The host owns the folder picker and
  // every file write; the page only names a day (never a path) and receives the
  // store's own verdict.  The browser fallback has no file system, so every one
  // of these answers `unsupported` and the page keeps its text in memory.
  async dailyStatus() {
    return HOST ? request('dailyStatus', {}, 20000) : { ok: false, unsupported: true };
  },
  async dailyPickRoot() {
    return HOST ? request('dailyPickRoot', {}, 600000) : { ok: false, unsupported: true };
  },
  // A typed path is only a candidate: the host validates it with the same rules
  // as the picker and never creates a folder that was not explicitly chosen.
  async dailySetRoot(path, { create = false } = {}) {
    if (!HOST) return { ok: false, unsupported: true };
    return request('dailySetRoot', { path: String(path ?? ''), create: Boolean(create) }, 30000);
  },
  async dailyResetRoot() {
    return HOST ? request('dailyResetRoot', {}, 20000) : { ok: false, unsupported: true };
  },
  async dailyReadNote(date) {
    return HOST ? request('dailyReadNote', { date: String(date ?? '') }, 20000) : { ok: false, unsupported: true };
  },
  async dailySaveNote(date, text) {
    return HOST
      ? request('dailySaveNote', { date: String(date ?? ''), text: String(text ?? '') }, 30000)
      : { ok: false, unsupported: true };
  },
  async dailyAttachFile(date) {
    return HOST ? request('dailyAttachFile', { date: String(date ?? '') }, 120000) : { ok: false, unsupported: true };
  },
  async dailyListDays() {
    return HOST ? request('dailyListDays', {}, 30000) : { ok: false, unsupported: true, days: [] };
  },
  // The document's own notes (Jalali keys) are handed to the host once; it
  // answers with the keys it verified in their folders, so only those leave the
  // document.
  async dailyMigrateNotes(notes) {
    if (!HOST) return { ok: false, unsupported: true };
    const payload = {};
    let count = 0;
    for (const [key, value] of Object.entries(notes || {})) {
      if (++count > 20000) break;
      payload[String(key)] = String(value ?? '');
    }
    return request('dailyMigrateNotes', { notes: payload }, 60000);
  },
  async listBackups() {
    return HOST ? request('listBackups', {}, 30000) : { ok: false, unsupported: true, backups: [] };
  },
  async backupHealth() {
    return HOST ? request('backupHealth', {}, 30000) : { ok: false, unsupported: true };
  },
  // Aggregate usage across the core document, the shard set, Trash and the
  // attachment copies (SHV-07).  The host measures the real files; the page
  // never guesses a size.
  async storageUsage() {
    return HOST ? request('storageUsage', {}, 30000) : { ok: false, unsupported: true };
  },
  async restoreBackup(name) {
    return HOST ? request('restoreBackup', { name }, 60000) : { ok: false, unsupported: true };
  },
  // The passphrase is only ever a request field: it is not kept in this module
  // or in the browser storage, and the host answers with a code only.
  async createEncryptedBackup(passphrase, acknowledgeUnrecoverable) {
    return HOST
      ? request('createEncryptedBackup', { passphrase, acknowledgeUnrecoverable: acknowledgeUnrecoverable === true }, 180000)
      : { ok: false, unsupported: true };
  },
  async restoreEncryptedBackup(passphrase) {
    return HOST
      ? request('restoreEncryptedBackup', { passphrase }, 180000)
      : { ok: false, unsupported: true };
  },
  async openDataFolder() {
    return HOST ? request('openDataFolder', {}, 15000) : { ok: false, unsupported: true };
  },
  async exportDiagnostics() {
    return HOST ? request('diagnostics', {}, 60000) : { ok: false, unsupported: true };
  },
  async setStartup(enabled) {
    return HOST ? request('setStartup', { enabled }, 30000) : { ok: false, unsupported: true };
  },
  async startupState() {
    return HOST ? request('startupState', {}, 15000) : { ok: false, unsupported: true };
  },
  async notify(title, body, { date = null, eventId = null, kind = null, recordId = null } = {}) {
    if (HOST) return request('notify', { title, body, date, eventId, kind, recordId }, 15000);
    if (typeof Notification === 'undefined') return { ok: false, error: 'unsupported' };
    try {
      if (Notification.permission === 'default') await Notification.requestPermission();
      if (Notification.permission !== 'granted') return { ok: false, error: 'permission' };
      const notification = new Notification(title, { body });
      notification.onclick = () => notifyListeners('notification-click', { date, eventId, kind, recordId });
      return { ok: true };
    } catch (error) {
      return { ok: false, error: String(error?.message || error) };
    }
  },
  async dataPath() {
    return HOST ? request('dataPath', {}, 15000) : { ok: true, path: 'localStorage (browser fallback)' };
  },
  // Manual, offline update policy (ADR-017).  The page never sends a URL: the
  // host opens its own compiled constant in the system browser and answers with
  // a code only.  In the browser build there is no host, so the About panel
  // shows the address as selectable text instead of a button.
  async openReleasesPage() {
    return HOST ? request('openReleasesPage', {}, 15000) : { ok: false, unsupported: true };
  },
  // Build identity for the About panel: the host reads its own executable, so
  // nothing here comes from the document or a preference.
  async appInfo() {
    return HOST ? request('appInfo', {}, 15000) : { ok: true, buildDate: null, architecture: null };
  },
  // The host owns registration; the UI only sends the persisted preference and
  // shows what the host reported back (registered, conflict, permission, ...).
  async setHotkey(enabled, gesture) {
    return HOST ? request('hotkey', { enabled, gesture }, 15000) : { ok: false, unsupported: true };
  },
  async hotkeyState() {
    return HOST ? request('hotkeyState', {}, 15000) : { ok: false, unsupported: true };
  },
  async quickCapture() {
    return HOST ? request('quickCapture', {}, 15000) : { ok: false, unsupported: true };
  },
  // The UI owns the plan; the host persists it and registers the durable
  // wake-up task from `enabled` (P5-04 / REM-03). The plan rides under `data`
  // like `save`, because the host validator extracts the root `data` property
  // and the handler parses `message.Data` (SHV-02).
  async setReminderPlan(plan) {
    return HOST ? request('reminderPlan', { data: plan }, 15000) : { ok: false, unsupported: true };
  },
  async reminderSchedulerState() {
    return HOST ? request('reminderSchedulerState', {}, 10000) : { ok: false, unsupported: true };
  }
};
