// Unit tests for the ready/initial-data handshake state machine in bridge.js.
// Each case imports a fresh module instance with a simulated WebView2 host.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { SCHEMA_VERSION } from '../src/ShavinCalendar.App/Web/js/core/storage.js';

const BRIDGE_FILE = path.resolve(import.meta.dirname, '../src/ShavinCalendar.App/Web/js/ui/bridge.js');
let importSeq = 0;

function validDocument(overrides = {}) {
  return {
    schemaVersion: 3,
    preferences: { uiLocale: 'fa' },
    notes: {},
    events: [],
    tasks: [],
    ...overrides
  };
}

function installHost(t, respond) {
  const messages = [];
  globalThis.window = {
    chrome: {
      webview: {
        postMessage(message) {
          messages.push(JSON.parse(JSON.stringify(message)));
          respond?.(message);
        }
      }
    }
  };
  t.after(() => {
    delete globalThis.window;
    delete globalThis.SHAVIN_BRIDGE_HANDSHAKE;
    delete globalThis.localStorage;
  });
  return messages;
}

async function loadBridge(options) {
  if (options) globalThis.SHAVIN_BRIDGE_HANDSHAKE = options;
  return (await import(`${pathToFileURL(BRIDGE_FILE).href}?case=${++importSeq}`)).bridge;
}

const readyMessages = (messages) => messages.filter((message) => message.action === 'ready');
const saveMessages = (messages) => messages.filter((message) => message.action === 'save');

test('posts a versioned ready message carrying a handshake id', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const messages = installHost(t);
  const bridge = await loadBridge();

  assert.equal(bridge.isHost, true);
  assert.equal(bridge.isReady, false);
  assert.equal(messages.length, 1);
  const [ready] = messages;
  assert.equal(ready.action, 'ready');
  assert.equal(ready.protocol, 1);
  assert.equal(ready.bridgeVersion, 1);
  assert.match(ready.handshakeId, /^hs_1_[a-z0-9]+$/);
  assert.deepEqual(
    { state: bridge.handshakeState().state, attempts: bridge.handshakeState().attempts, timeoutMs: bridge.handshakeState().timeoutMs },
    { state: 'pending', attempts: 1, timeoutMs: 8000 }
  );
});

test('a valid document resolves the handshake once and unblocks saves', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const messages = installHost(t, (message) => {
    if (message.action === 'save') {
      window.ShavinHost.hostEvent({ requestId: message.requestId, ok: true });
    }
  });
  const bridge = await loadBridge();
  const document = validDocument({ events: [{ id: 'a' }] });

  window.ShavinHost.receiveData(document, messages[0].handshakeId);

  assert.deepEqual(await bridge.initialData, document);
  assert.equal(bridge.isReady, true);
  assert.equal(bridge.handshakeState().state, 'ready');

  const saved = bridge.save(document, 'change');
  const request = saveMessages(messages).at(-1);
  assert.equal(request.reason, 'change');
  assert.deepEqual(request.data, document);
  assert.equal((await saved).ok, true);
});

test('a save before the handshake is rejected and never reaches the host', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const messages = installHost(t);
  const bridge = await loadBridge();

  const result = await bridge.save(validDocument(), 'change');

  assert.deepEqual(result, { ok: false, error: 'handshake-not-ready' });
  assert.equal(saveMessages(messages).length, 0);
});

test('initial data for a stale handshake id is ignored', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const messages = installHost(t);
  const bridge = await loadBridge();
  const document = validDocument();

  window.ShavinHost.receiveData(document, 'hs_9_stale');
  assert.equal(bridge.isReady, false);
  assert.equal(saveMessages(messages).length, 0);

  window.ShavinHost.receiveData(document, messages[0].handshakeId);
  assert.equal(bridge.isReady, true);
  assert.deepEqual(await bridge.initialData, document);
});

test('an invalid payload is rejected, retried, then fails visibly', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const messages = installHost(t);
  const bridge = await loadBridge({ attempts: 2, timeoutMs: 1000, retryDelayMs: 50 });
  const outcome = bridge.initialData.then((value) => ({ value }), (error) => ({ error }));

  window.ShavinHost.receiveData({}, messages[0].handshakeId);
  assert.equal(bridge.isReady, false);
  assert.equal(bridge.handshakeState().lastError, 'payload-events');

  t.mock.timers.tick(50);
  assert.equal(readyMessages(messages).length, 2);

  window.ShavinHost.receiveData({ schemaVersion: 3 }, messages[1].handshakeId);
  assert.equal(bridge.handshakeState().lastError, 'payload-events');

  const result = await outcome;
  assert.ok(result.error, 'the handshake must reject instead of resolving with defaults');
  assert.match(result.error.message, /after 2 attempt\(s\)/);
  assert.match(result.error.message, /payload-events/);
  assert.equal(bridge.handshakeState().state, 'failed');
  assert.equal(saveMessages(messages).length, 0);

  // A document that arrives after the failure must not re-enable saving.
  window.ShavinHost.receiveData(validDocument(), messages.at(-1).handshakeId);
  assert.equal(bridge.isReady, false);
});

test('a silent host times out, retries, then fails visibly', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const messages = installHost(t);
  const bridge = await loadBridge({ attempts: 2, timeoutMs: 1000, retryDelayMs: 50 });
  const outcome = bridge.initialData.then((value) => ({ value }), (error) => ({ error }));

  t.mock.timers.tick(1000);
  assert.equal(bridge.handshakeState().lastError, 'timeout');
  t.mock.timers.tick(50);
  assert.equal(readyMessages(messages).length, 2);

  t.mock.timers.tick(1000);
  const result = await outcome;
  assert.ok(result.error);
  assert.match(result.error.message, /timeout/);
  assert.equal(bridge.handshakeState().state, 'failed');
  assert.equal(readyMessages(messages).length, 2);
});

test('a host-reported handshake error triggers a retry', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const messages = installHost(t);
  const bridge = await loadBridge({ attempts: 2, timeoutMs: 1000, retryDelayMs: 50 });

  window.ShavinHost.handshakeError({ error: 'initial-data-failed' });
  assert.equal(bridge.handshakeState().lastError, 'initial-data-failed');
  t.mock.timers.tick(50);
  assert.equal(readyMessages(messages).length, 2);

  const document = validDocument();
  window.ShavinHost.receiveData(document, messages[1].handshakeId);
  assert.deepEqual(await bridge.initialData, document);
});

test('the browser fallback is ready immediately and saves locally', async (t) => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key)
  };
  t.after(() => delete globalThis.localStorage);
  delete globalThis.window;

  const bridge = await loadBridge();
  const document = await bridge.initialData;

  assert.equal(bridge.isHost, false);
  assert.equal(bridge.isReady, true);
  assert.equal(document.schemaVersion, SCHEMA_VERSION);

  const result = await bridge.save(document, 'change');
  assert.equal(result.ok, true);
  assert.equal(JSON.parse(store.get('shavin.calendar.v3')).schemaVersion, SCHEMA_VERSION);
});
