// SHV-02: the reminder plan must travel under the same root `data` envelope as
// `save`, because the host validator extracts `data` and the handler parses
// `message.Data`.  This test captures the exact object bridge.js posts and
// compares it with the fixtures the Core test feeds to the real validator, so a
// reverted `{ plan }` envelope fails here and on the host side from the same
// bytes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const BRIDGE_FILE = path.resolve(ROOT, 'src/ShavinCalendar.App/Web/js/ui/bridge.js');
const FIXTURES = path.join(ROOT, 'tests-js/fixtures/reminder-plan');
const readFixture = (name) => JSON.parse(readFileSync(path.join(FIXTURES, name), 'utf8'));

const ENABLED_PLAN = {
  version: 1,
  generatedAt: '2026-12-16T09:50:00.000Z',
  enabled: true,
  items: [{
    key: 'evt_1|2026-12-16|10:00|15',
    fireAt: '2026-12-16T09:45:00.000Z',
    kind: 'event',
    recordId: 'evt_1',
    date: '2026-12-16',
    time: '10:00',
    title: 'Design review'
  }]
};
const DISABLED_PLAN = {
  version: 1,
  generatedAt: '2026-12-16T09:50:00.000Z',
  enabled: false,
  items: []
};

let importSeq = 0;

function installHost(t, answer = { ok: true, scheduler: 'task', reason: 'Registered' }) {
  const messages = [];
  const document = { schemaVersion: 3, preferences: { uiLocale: 'fa' }, notes: {}, events: [], tasks: [] };
  globalThis.window = {
    chrome: {
      webview: {
        postMessage(raw) {
          const message = JSON.parse(JSON.stringify(raw));
          messages.push(message);
          setTimeout(() => {
            if (message.action === 'ready') {
              window.ShavinHost.receiveData(document, message.handshakeId);
            } else if (message.action === 'reminderPlan') {
              window.ShavinHost.hostEvent({ requestId: message.requestId, ...answer });
            }
          }, 0);
        }
      }
    }
  };
  t.after(() => {
    delete globalThis.window;
  });
  return messages;
}

async function loadBridge() {
  return (await import(`${pathToFileURL(BRIDGE_FILE).href}?case=${++importSeq}`)).bridge;
}

const planMessages = (messages) => messages.filter((message) => message.action === 'reminderPlan');

test('the UI posts the plan under data, matching the host-accepted fixture', async (t) => {
  const messages = installHost(t);
  const bridge = await loadBridge();
  const state = await bridge.setReminderPlan(ENABLED_PLAN);

  const [message] = planMessages(messages);
  assert.ok(message, 'the bridge posted a reminderPlan message');
  assert.equal(message.protocol, 1);
  assert.ok(Object.hasOwn(message, 'data'), 'the plan rides under the root data property');
  assert.ok(!Object.hasOwn(message, 'plan'), 'the old root plan property is gone');
  assert.deepEqual(message.data, ENABLED_PLAN);
  // The fixture is the exact message the host test validates; only the dynamic
  // request id is normalized, so a changed envelope fails against real bytes.
  const fixture = readFixture('bridge-plan-enabled.json');
  assert.deepEqual({ ...message, requestId: fixture.requestId }, fixture);
  // The host's scheduler answer is what the UI stores for the settings line.
  assert.equal(state.ok, true);
  assert.equal(state.scheduler, 'task');
  assert.equal(state.reason, 'Registered');
});

test('a disabled, empty plan keeps the same envelope', async (t) => {
  const messages = installHost(t);
  const bridge = await loadBridge();
  await bridge.setReminderPlan(DISABLED_PLAN);

  const [message] = planMessages(messages);
  assert.ok(message, 'the bridge posted a reminderPlan message');
  assert.deepEqual(message.data, DISABLED_PLAN);
  const fixture = readFixture('bridge-plan-disabled.json');
  assert.deepEqual({ ...message, requestId: fixture.requestId }, fixture);
  assert.equal(fixture.data.enabled, false);
  assert.deepEqual(fixture.data.items, []);
});

test('the bridge only ever posts the plan under data', async () => {
  const source = readFileSync(BRIDGE_FILE, 'utf8');
  assert.match(source, /request\('reminderPlan', \{ data: plan \}, 15000\)/);
  assert.doesNotMatch(source, /request\('reminderPlan', \{ plan \}/, 'the rejected root-plan envelope must not return');
});
