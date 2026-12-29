// Static contract test for the host <-> UI bridge. It reads the real C# host
// and the real bridge module, so a rename on either side fails here instead of
// failing silently at Windows runtime.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');

const mainWindow = read('src/ShavinCalendar.App/MainWindow.xaml.cs');
const bridgeJs = read('src/ShavinCalendar.App/Web/js/ui/bridge.js');
const validator = read('src/ShavinCalendar.Core/BridgeMessageValidator.cs');
const storageJs = read('src/ShavinCalendar.App/Web/js/core/storage.js');

const hostObjectSource = (() => {
  const start = bridgeJs.indexOf('window.ShavinHost = {');
  assert.ok(start > 0, 'bridge.js must install window.ShavinHost');
  const end = bridgeJs.indexOf('// Signal readiness as soon as the bridge is installed.');
  assert.ok(end > start, 'bridge.js must install the host object before signalling readiness');
  return bridgeJs.slice(start, end);
})();

const allowedActions = (() => {
  const start = validator.indexOf('AllowedActions = new HashSet<string>');
  const end = validator.indexOf('};', start);
  assert.ok(start > 0 && end > start, 'BridgeMessageValidator must declare AllowedActions');
  return new Set([...validator.slice(start, end).matchAll(/"([A-Za-z]+)"/g)].map((match) => match[1]));
})();

const jsPostedActions = (() => {
  const actions = new Set();
  for (const match of bridgeJs.matchAll(/action:\s*'([A-Za-z]+)'/g)) actions.add(match[1]);
  for (const match of bridgeJs.matchAll(/request\('([A-Za-z]+)'/g)) actions.add(match[1]);
  return actions;
})();

test('the host calls the function the UI actually defines', () => {
  assert.match(mainWindow, /window\.ShavinHost\s*&&\s*window\.ShavinHost\.receiveData\(/);
  assert.doesNotMatch(mainWindow, /window\.receiveData\b/, 'the host must not call the legacy window.receiveData');
  assert.match(hostObjectSource, /\breceiveData\(/, 'window.ShavinHost must define receiveData');
});

test('every host -> UI call exists on window.ShavinHost', () => {
  const invoked = new Set([...mainWindow.matchAll(/window\.ShavinHost\.([A-Za-z]+)\(/g)].map((match) => match[1]));
  assert.ok(invoked.size >= 5, `expected several host -> UI calls, found ${invoked.size}`);
  for (const name of invoked) {
    assert.ok(hostObjectSource.includes(`${name}(`), `window.ShavinHost.${name} is called by the host but not defined in bridge.js`);
  }
});

test('every UI -> host action is allow-listed by the host validator', () => {
  assert.ok(jsPostedActions.size >= 5, `expected several UI -> host actions, found ${jsPostedActions.size}`);
  for (const action of jsPostedActions) {
    assert.ok(allowedActions.has(action), `action "${action}" is posted by the UI but missing from BridgeMessageValidator.AllowedActions`);
  }
});

test('protocol version and schema version agree on both sides', () => {
  const jsProtocol = Number(bridgeJs.match(/const PROTOCOL_VERSION = (\d+);/)[1]);
  const csProtocol = Number(validator.match(/const int ProtocolVersion = (\d+);/)[1]);
  assert.equal(jsProtocol, csProtocol);
  for (const match of bridgeJs.matchAll(/protocol:\s*(\d+)/g)) {
    assert.equal(Number(match[1]), csProtocol, 'every bridge message must use the negotiated protocol version');
  }
  const csSchema = Number(mainWindow.match(/schemaVersion = (\d+)/)[1]);
  const jsSchema = Number(storageJs.match(/export const SCHEMA_VERSION = (\d+);/)[1]);
  assert.equal(csSchema, jsSchema, 'the host empty payload must use the UI schema version');
});

test('the ready handshake carries an id that the host reads back', () => {
  assert.match(bridgeJs, /action: 'ready',\s*\n\s*handshakeId:/);
  assert.match(bridgeJs, /receiveData\(data, handshakeId\)/);
  assert.match(mainWindow, /BridgeMessageValidator\.ReadHandshakeId\(message\.Root\)/);
  assert.match(mainWindow, /receiveData\(\{json\}, \{handshakeLiteral\}\)/);
  assert.match(mainWindow, /handshakeError\(/);
  assert.match(hostObjectSource, /handshakeError\(/);
});

test('both sides validate the delivered document shape', () => {
  for (const field of ['schemaVersion', 'notes', 'events', 'tasks']) {
    assert.match(bridgeJs, new RegExp(`data\\.${field}`), `bridge.js must validate payload.${field}`);
  }
  // Preferences are validated key by key in storage.js, so the bridge must not
  // reject a document just because its settings block is damaged.
  assert.doesNotMatch(bridgeJs, /payload-preferences/, 'a damaged settings block must not block startup');
  assert.match(storageJs, /export function normalizePreferences\(/);
  // A newer schema number is handled by upgradeData, which opens it read-only.
  assert.match(storageJs, /if \(version > SCHEMA_VERSION\) return normalizeFutureSchema/);
  assert.match(storageJs, /readOnlyReason: 'future-schema'/);
});

test('save-before-ready is rejected with the same error code on both sides', () => {
  assert.match(bridgeJs, /'handshake-not-ready'/);
  assert.match(mainWindow, /"handshake-not-ready"/);
  assert.match(mainWindow, /if \(!_initialDataDelivered\)/);
});

test('the attachment purge contract is one request shape on both sides', () => {
  // UI -> host: a bounded list of store ids, never a path.
  assert.match(bridgeJs, /request\('purgeAttachments', \{ storedIds: list \}/);
  assert.match(bridgeJs, /\.slice\(0, 500\)/, 'the UI caps the request at 500 ids');
  assert.match(validator, /"purgeAttachments"/);
  assert.match(mainWindow, /case "purgeAttachments":/);
  // Host -> UI: the same three counters the controller reads.
  for (const field of ['deleted', 'retained', 'failed']) {
    assert.match(mainWindow, new RegExp(`\\b${field} = `), `the host answer must carry ${field}`);
  }
  assert.match(mainWindow, /AttachmentReferenceIndex\.Scan\(documentJson\)/,
    'the host re-checks the persisted document before it deletes a file');
  assert.match(mainWindow, /AttachmentPolicy\.IsValidStoreId\(id\)/,
    'the host validates every id it was given');
  assert.match(mainWindow, /_attachments\.PurgeUnreferenced\(candidates, scan\.ReferencedStoredIds\)/);
});
