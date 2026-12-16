// The reminder delivery plan (P5-04 / REM-03): which deliveries are ahead, which
// one has just become due, and what the Windows host is allowed to read from the
// sidecar. The module is pure, so every case is a plain call with a fixed clock.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  REMINDER_PLAN_MAX_ITEMS, REMINDER_PLAN_VERSION, buildReminderPlan,
  normalizeReminderPlan, serializeReminderPlan
} from '../src/ShavinCalendar.App/Web/js/core/reminder-plan.js';
import { REMINDER_GRACE_MS } from '../src/ShavinCalendar.App/Web/js/core/reminders.js';

const KEY = 'evt_1|2026-12-16|10:00|15';
const TASK_KEY = 'task|task_1|2026-12-16|11:00|10';
const QUIET_OFF = { enabled: false, start: '22:00', end: '07:00' };
const NOW = Date.parse('2026-12-16T09:50:00Z');

const candidate = (overrides = {}) => ({
  key: KEY,
  kind: 'event',
  recordId: 'evt_1',
  date: '2026-12-16',
  time: '10:00',
  title: 'Design review',
  baseFireAt: Date.parse('2026-12-16T09:45:00Z'),
  ...overrides
});

const build = (overrides = {}) => buildReminderPlan({
  candidates: [candidate()],
  now: NOW,
  quietHours: QUIET_OFF,
  timeZoneId: 'UTC',
  ...overrides
});

test('a due reminder is reported with the instant the host should compare', () => {
  const plan = build();
  assert.deepEqual(plan.dueKeys, [KEY]);
  const entry = plan.entries[0];
  assert.equal(entry.key, KEY);
  assert.equal(entry.fireAt, '2026-12-16T09:45:00.000Z');
  assert.equal(entry.kind, 'event');
  assert.equal(entry.recordId, 'evt_1');
  assert.equal(entry.title, 'Design review');
  assert.equal(plan.counts.due, 1);
  assert.equal(plan.nextFireAt, '2026-12-16T09:45:00.000Z');
});

test('a future reminder is planned but not due, and it is the next fire', () => {
  const plan = build({ candidates: [candidate({ baseFireAt: Date.parse('2026-12-16T10:30:00Z') })] });
  assert.deepEqual(plan.dueKeys, []);
  assert.equal(plan.counts.future, 1);
  assert.equal(plan.nextFireAt, '2026-12-16T10:30:00.000Z');
});

test('a delivered reminder never appears twice in the plan', () => {
  const plan = build({ firedKeys: new Set([KEY]) });
  assert.deepEqual(plan.dueKeys, []);
  assert.deepEqual(plan.entries, []);
  assert.equal(plan.counts.delivered, 1);
  // The same check accepts a plain array, which is how the ledger is persisted.
  assert.equal(build({ firedKeys: [KEY] }).entries.length, 0);
});

test('a closed instance is dropped instead of being re-delivered', () => {
  for (const entry of [
    { action: 'done', actionAt: '2026-12-16T09:46:00.000Z' },
    { action: 'cancel', actionAt: '2026-12-16T09:46:00.000Z' },
    { action: 'later', actionAt: '2026-12-16T09:46:00.000Z', stopped: true }
  ]) {
    const plan = build({ state: { [KEY]: entry } });
    assert.deepEqual(plan.entries, [], `${entry.action} must close the instance`);
    assert.equal(plan.counts.closed, 1);
  }
});

test('a rescheduled instance is planned at the new instant, not the original', () => {
  const plan = build({
    state: {
      [KEY]: {
        action: 'reschedule',
        actionAt: '2026-12-16T09:46:00.000Z',
        rescheduledTo: '2026-12-18T09:00:00.000Z',
        nextFireAt: '2026-12-18T09:00:00.000Z'
      }
    }
  });
  assert.deepEqual(plan.dueKeys, []);
  assert.equal(plan.entries[0].fireAt, '2026-12-18T09:00:00.000Z');
});

test('a reminder older than the grace window is not delivered late', () => {
  const plan = build({
    candidates: [candidate({ baseFireAt: NOW - REMINDER_GRACE_MS - 60000 })]
  });
  assert.deepEqual(plan.entries, []);
  assert.equal(plan.counts.expired, 1);
});

test('a quiet-hours delivery is deferred to the end of the window and is not due yet', () => {
  const quiet = { enabled: true, start: '22:00', end: '07:00' };
  const plan = buildReminderPlan({
    candidates: [candidate({ baseFireAt: Date.parse('2026-12-16T23:50:00Z') })],
    now: Date.parse('2026-12-16T23:55:00Z'),
    quietHours: quiet,
    timeZoneId: 'UTC'
  });
  assert.deepEqual(plan.dueKeys, []);
  assert.equal(plan.counts.deferred, 1);
  assert.equal(plan.entries[0].fireAt, '2026-12-17T07:00:00.000Z');
  assert.equal(plan.entries[0].deferredUntil, '2026-12-17T07:00:00.000Z');
});

test('a snoozed instance is planned at its stored next fire', () => {
  const plan = build({
    state: {
      [KEY]: {
        action: 'snooze',
        actionAt: '2026-12-16T09:45:00.000Z',
        snoozeUntil: '2026-12-16T10:15:00.000Z',
        nextFireAt: '2026-12-16T10:15:00.000Z'
      }
    }
  });
  assert.deepEqual(plan.dueKeys, []);
  assert.equal(plan.entries[0].fireAt, '2026-12-16T10:15:00.000Z');
});

test('a task reminder keeps its kind and record id', () => {
  const plan = build({
    candidates: [candidate({ key: TASK_KEY, kind: 'task', recordId: 'task_1', time: '11:00', baseFireAt: NOW - 1000 })]
  });
  assert.equal(plan.entries[0].kind, 'task');
  assert.equal(plan.entries[0].recordId, 'task_1');
});

test('the plan keeps one entry per key and sorts by the delivery instant', () => {
  const plan = build({
    candidates: [
      candidate({ baseFireAt: Date.parse('2026-12-16T10:30:00Z') }),
      candidate({ key: TASK_KEY, kind: 'task', recordId: 'task_1', baseFireAt: Date.parse('2026-12-16T09:20:00Z') }),
      candidate()
    ]
  });
  assert.equal(plan.entries.length, 2);
  assert.deepEqual(plan.entries.map((entry) => entry.key), [TASK_KEY, KEY]);
  assert.equal(plan.nextFireAt, '2026-12-16T09:20:00.000Z');
});

test('a broken candidate is counted and skipped instead of throwing', () => {
  const plan = build({
    candidates: [null, {}, { key: '' }, { key: 'x', baseFireAt: Number.NaN }, candidate()]
  });
  assert.equal(plan.entries.length, 1);
  assert.equal(plan.counts.invalid, 4);
  assert.deepEqual(build({ candidates: 'not a list' }).entries, []);
});

test('an empty plan reports no due key and no next fire', () => {
  const plan = buildReminderPlan({ candidates: [], now: NOW });
  assert.deepEqual(plan.dueKeys, []);
  assert.equal(plan.nextFireAt, null);
  assert.equal(plan.entries.length, 0);
});

test('the sidecar payload carries the version, the flag and absolute instants', () => {
  const plan = build();
  const payload = serializeReminderPlan(plan, { enabled: true, generatedAt: '2026-12-16T09:50:00.000Z' });
  assert.equal(payload.version, REMINDER_PLAN_VERSION);
  assert.equal(payload.enabled, true);
  assert.equal(payload.generatedAt, '2026-12-16T09:50:00.000Z');
  assert.equal(payload.items[0].fireAt, '2026-12-16T09:45:00.000Z');
  assert.deepEqual(payload.items, [{
    key: KEY,
    fireAt: '2026-12-16T09:45:00.000Z',
    kind: 'event',
    recordId: 'evt_1',
    date: '2026-12-16',
    time: '10:00',
    title: 'Design review'
  }]);
  // A disabled preference travels with the plan so the host can drop the task.
  assert.equal(serializeReminderPlan(plan, { enabled: false }).enabled, false);
  assert.equal(serializeReminderPlan(plan).enabled, true);
});

test('the sidecar is capped and a long title is shortened', () => {
  const candidates = Array.from({ length: REMINDER_PLAN_MAX_ITEMS + 8 }, (_, index) => candidate({
    key: `evt_${index}|2026-12-16|10:00|0`,
    title: 'x'.repeat(400),
    baseFireAt: NOW + index * 60000
  }));
  const plan = build({ candidates });
  const payload = serializeReminderPlan(plan);
  assert.equal(payload.items.length, REMINDER_PLAN_MAX_ITEMS);
  assert.equal(payload.items[0].title.length, 120);
});

test('the host payload round-trips through the defensive reader', () => {
  const payload = serializeReminderPlan(build(), { generatedAt: '2026-12-16T09:50:00.000Z' });
  const parsed = normalizeReminderPlan(payload);
  assert.equal(parsed.version, REMINDER_PLAN_VERSION);
  assert.equal(parsed.enabled, true);
  assert.equal(parsed.items.length, 1);
  assert.equal(parsed.items[0].key, KEY);
  assert.equal(parsed.items[0].kind, 'event');
});

test('the defensive reader rejects an unknown envelope and drops damaged items', () => {
  assert.equal(normalizeReminderPlan(null), null);
  assert.equal(normalizeReminderPlan({ version: 2, generatedAt: '2026-12-16T09:50:00.000Z', items: [] }), null);
  assert.equal(normalizeReminderPlan({ version: 1, items: [] }), null);
  assert.equal(normalizeReminderPlan({ version: 1, generatedAt: 'not-a-date', items: [] }), null);

  const parsed = normalizeReminderPlan({
    version: 1,
    generatedAt: '2026-12-16T09:50:00.000Z',
    enabled: false,
    items: [
      { key: KEY, fireAt: '2026-12-16T09:45:00.000Z' },
      { fireAt: '2026-12-16T09:45:00.000Z' },
      { key: 'evt_2|2026-12-16|10:00|0', fireAt: '2026-12-16T10:00:00' },
      { key: 'evt_3|2026-12-16|10:00|0', fireAt: '2026-12-16T10:00:00.000Z', kind: 'nonsense' }
    ]
  });
  assert.equal(parsed.enabled, false);
  assert.equal(parsed.items.length, 2);
  assert.equal(parsed.items[1].kind, 'event');
});
