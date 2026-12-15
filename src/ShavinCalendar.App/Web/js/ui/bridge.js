// Bridge to the native WPF/WebView2 host, with a fully functional browser
// fallback (localStorage + download/upload) so the same UI can be validated
// outside Windows and used as a portable web build.
import { createDefaultData, upgradeData, serializeData } from '../core/storage.js';

const HOST = typeof window !== 'undefined' && Boolean(window.chrome?.webview);
const STORAGE_KEY = 'shavin.calendar.v3';
const STORAGE_BACKUP_KEY = 'shavin.calendar.v3.bak';

const listeners = new Set();
const pending = new Map();
let requestSeq = 0;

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

let initialResolve;
const initialData = new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('Host initial-data handshake timed out after 15000 ms')), 15000);
  initialResolve = (data) => {
    clearTimeout(timer);
    resolve(data);
  };
});

if (HOST) {
  window.ShavinHost = {
    receiveData(data) {
      initialResolve(data);
    },
    hostModeChanged(mode) {
      notifyListeners('mode', mode);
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
    prepareForShutdown() {
      notifyListeners('prepare-shutdown');
    }
  };
  // Signal readiness as soon as the bridge is installed.
  window.chrome.webview.postMessage({ protocol: 1, action: 'ready' });
} else {
  initialResolve(readBrowserData());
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
  on(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  mode(mode) {
    document.body.dataset.mode = mode;
    if (HOST) window.chrome.webview.postMessage({ protocol: 1, action: 'mode', mode });
    notifyListeners('mode', mode);
  },
  drag() {
    if (HOST) window.chrome.webview.postMessage({ protocol: 1, action: 'drag' });
  },
  theme(theme) {
    if (HOST) window.chrome.webview.postMessage({ protocol: 1, action: 'theme', theme });
  },
  overlay(open) {
    if (HOST) window.chrome.webview.postMessage({ protocol: 1, action: 'uiState', overlayOpen: Boolean(open) });
  },
  close() {
    if (HOST) window.chrome.webview.postMessage({ protocol: 1, action: 'close' });
    else this.mode('dock');
  },
  exit() {
    if (HOST) window.chrome.webview.postMessage({ protocol: 1, action: 'exit' });
  },
  save(data, reason = 'change') {
    if (HOST) return request('save', { reason, data }, 15000);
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
  async pickFile({ accept = '.ics,text/calendar,application/json,text/plain', maxBytes = 5 * 1024 * 1024 } = {}) {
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
        if (file.size > maxBytes) return resolve({ ok: false, error: 'too-large' });
        resolve({ ok: true, name: file.name, content: await file.text() });
      });
      input.click();
    });
  },
  async saveFile(name, content, { mime = 'text/calendar;charset=utf-8' } = {}) {
    if (HOST) return request('saveFile', { name, content, mime }, 120000);
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return { ok: true };
  },
  async backupNow() {
    return HOST ? request('backup', {}, 60000) : { ok: false, unsupported: true };
  },
  async listBackups() {
    return HOST ? request('listBackups', {}, 30000) : { ok: false, unsupported: true, backups: [] };
  },
  async restoreBackup(name) {
    return HOST ? request('restoreBackup', { name }, 60000) : { ok: false, unsupported: true };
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
  async notify(title, body, { date = null, eventId = null } = {}) {
    if (HOST) return request('notify', { title, body, date, eventId }, 15000);
    if (typeof Notification === 'undefined') return { ok: false, error: 'unsupported' };
    try {
      if (Notification.permission === 'default') await Notification.requestPermission();
      if (Notification.permission !== 'granted') return { ok: false, error: 'permission' };
      const notification = new Notification(title, { body });
      notification.onclick = () => notifyListeners('notification-click', { date, eventId });
      return { ok: true };
    } catch (error) {
      return { ok: false, error: String(error?.message || error) };
    }
  },
  async dataPath() {
    return HOST ? request('dataPath', {}, 15000) : { ok: true, path: 'localStorage (browser fallback)' };
  }
};
