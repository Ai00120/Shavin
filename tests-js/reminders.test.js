// Reminder policy (P5-03 / REM-01, REM-02): the list shape, the five user
// actions, their idempotency, the repeat stop policy and the quiet window.
// The module is pure, so every case here is a plain function call with a fixed
// clock; nothing depends on the machine's zone or the current time.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  REMINDER_GRACE_MS, REMINDER_MAX_COUNT, REMINDER_MAX_MINUTES, REMINDER_STATE_MAX_ENTRIES,
  applyReminderAction, isQuietHour, normalizeQuietHours, normalizeReminderActionState,
  normalizeRepeatPolicy, reminderActionToken, reminderClosed, reminderFireKey, reminderFireState,
  reminderKey, reminderOffsets, shiftOutOfQuietHours
} from '../src/ShavinCalendar.App/Web/js/core/reminders.js';
import {
  buildEventEditPayload, normalizeEvent, normalizeReminders, normalizeTask
} from '../src/ShavinCalendar.App/Web/js/core/model.js';
import {
  SCHEMA_VERSION, createDefaultData, defaultPreferences, normalizePreferences,
  parseDataJson, serializeData, upgradeData, validateData
} from '../src/ShavinCalendar.App/Web/js/core/storage.js';

const KEY = 'evt_1|2026-12-16|10:00|15';
const POLICY_NONE = { mode: 'none', intervalMinutes: 15, maxRepeats: 3 };
const POLICY_INTERVAL = { mode: 'interval', intervalMinutes: 15, maxRepeats: 2 };
const QUIET_OFF = { enabled: false, start: '22:00', end: '07:00' };

test('the reminder key matches the fired-reminder key written by an older build', () => {
  assert.equal(reminderKey({ eventId: 'evt_1', date: '2026-12-16', time: '10:00', minutesBefore: 15 }), KEY);
  assert.equal(reminderKey({ taskId: 'task_1', date: '2026-12-16', time: '10:00', minutesBefore: 0 }), 'task|task_1|2026-12-16|10:00|0');
  assert.equal(reminderKey({ date: '2026-12-16', time: '10:00', minutesBefore: 15 }), null);
  assert.equal(reminderKey({ eventId: 'evt_1', date: '2026-12-16', time: '10:00' }), null);
});

test('the list keeps every reminder, drops duplicates and caps at eight', () => {
  const list = normalizeReminders([
    { minutesBefore: 30, method: 'notification' },
    { minutesBefore: 10, method: 'popup' },
    { minutesBefore: 30, method: 'notification' },
    { minutesBefore: -5, method: 'popup' },
    { minutesBefore: REMINDER_MAX_MINUTES + 1, method: 'popup' },
    'nonsense'
  ]);
  assert.deepEqual(list, [
    { minutesBefore: 30, method: 'notification' },
    { minutesBefore: 10, method: 'popup' }
  ]);
  const many = Array.from({ length: 12 }, (_, index) => ({ minutesBefore: index, method: 'popup' }));
  assert.equal(normalizeReminders(many).length, REMINDER_MAX_COUNT);
});

test('the oldest numeric reminder shape is still read as an offset', () => {
  assert.deepEqual(reminderOffsets([15, 30]), [
    { minutesBefore: 15, method: 'popup' },
    { minutesBefore: 30, method: 'popup' }
  ]);
  assert.deepEqual(normalizeReminders(undefined), []);
  assert.deepEqual(normalizeReminders(null), []);
});

test('a damaged repeat policy is repaired per key', () => {
  assert.deepEqual(normalizeRepeatPolicy({ mode: 'forever', intervalMinutes: 0, maxRepeats: 99 }), POLICY_NONE);
  assert.deepEqual(normalizeRepeatPolicy({ mode: 'interval', intervalMinutes: 30, maxRepeats: 0 }), { mode: 'interval', intervalMinutes: 30, maxRepeats: 0 });
  assert.equal(normalizeRepeatPolicy('nope'), undefined);
  assert.deepEqual(defaultPreferences().reminderRepeatPolicy, POLICY_NONE);
});

test('a quiet window validates its bounds and refuses an empty window', () => {
  assert.deepEqual(normalizeQuietHours({ enabled: true, start: '23:00', end: '06:30' }), { enabled: true, start: '23:00', end: '06:30' });
  // A broken bound falls back to the documented default on its own key; the
  // explicit `enabled` the user chose is kept.
  assert.deepEqual(normalizeQuietHours({ enabled: true, start: '25:00', end: 'nope' }), { enabled: true, start: '22:00', end: '07:00' });
  // A window that starts where it ends would silence every hour.
  assert.deepEqual(normalizeQuietHours({ enabled: true, start: '07:00', end: '07:00' }), QUIET_OFF);
  assert.equal(normalizeQuietHours(undefined), undefined);
});

test('the quiet window wraps midnight and matches the reference zone', () => {
  const quiet = { enabled: true, start: '22:00', end: '07:00' };
  assert.equal(isQuietHour(new Date('2026-12-16T23:30:00Z'), quiet, 'UTC'), true);
  assert.equal(isQuietHour(new Date('2026-12-16T02:00:00Z'), quiet, 'UTC'), true);
  assert.equal(isQuietHour(new Date('2026-12-16T07:00:00Z'), quiet, 'UTC'), false);
  assert.equal(isQuietHour(new Date('2026-12-16T12:00:00Z'), quiet, 'UTC'), false);
  assert.equal(isQuietHour(new Date('2026-12-16T23:30:00Z'), QUIET_OFF, 'UTC'), false);
  // The same instant is quiet in Tehran (03:00 local) but not in UTC.
  assert.equal(isQuietHour(new Date('2026-12-16T23:30:00Z'), quiet, 'Asia/Tehran'), true);
});

test('an instant inside the quiet window is moved to its end, never dropped', () => {
  const quiet = { enabled: true, start: '22:00', end: '07:00' };
  const late = shiftOutOfQuietHours(new Date('2026-12-16T23:50:00Z'), quiet, 'UTC');
  assert.equal(late.shifted, true);
  assert.equal(late.until, '2026-12-17T07:00:00.000Z');
  const early = shiftOutOfQuietHours(new Date('2026-12-16T02:00:00Z'), quiet, 'UTC');
  assert.equal(early.until, '2026-12-16T07:00:00.000Z');
  const noon = shiftOutOfQuietHours(new Date('2026-12-16T12:00:00Z'), quiet, 'UTC');
  assert.equal(noon.shifted, false);
  assert.equal(noon.until, null);
});

test('the fire state reports future, due, expired, closed and the quiet deferral', () => {
  const fireAt = '2026-12-16T10:00:00.000Z';
  assert.equal(reminderFireState({ fireAt, now: Date.parse('2026-12-16T09:00:00Z'), quietHours: QUIET_OFF }).reason, 'future');
  const due = reminderFireState({ fireAt, now: Date.parse('2026-12-16T10:05:00Z'), quietHours: QUIET_OFF });
  assert.equal(due.due, true);
  assert.equal(due.reason, 'due');
  assert.equal(reminderFireState({ fireAt, now: Date.parse(fireAt) + REMINDER_GRACE_MS + 1000, quietHours: QUIET_OFF }).reason, 'expired');
  assert.equal(reminderFireState({ fireAt: 'not-a-date', quietHours: QUIET_OFF }).reason, 'invalid');
  assert.equal(reminderFireState({
    fireAt, entry: { action: 'done', actionAt: '2026-12-16T10:01:00.000Z' }, quietHours: QUIET_OFF
  }).reason, 'closed');

  // A reminder that lands at 23:50 waits for the end of the window and is due then.
  const quiet = { enabled: true, start: '22:00', end: '07:00' };
  const deferred = reminderFireState({ fireAt: '2026-12-16T23:50:00.000Z', now: Date.parse('2026-12-16T23:55:00Z'), quietHours: quiet, timeZoneId: 'UTC' });
  assert.equal(deferred.due, false);
  assert.equal(deferred.reason, 'quiet-hours');
  assert.equal(deferred.deferredUntil, '2026-12-17T07:00:00.000Z');
  const afterQuiet = reminderFireState({ fireAt: '2026-12-16T23:50:00.000Z', now: Date.parse('2026-12-17T07:00:30Z'), quietHours: quiet, timeZoneId: 'UTC' });
  assert.equal(afterQuiet.due, true);
});

test('done and cancel close the instance and are idempotent', () => {
  const now = '2026-12-16T10:01:00.000Z';
  const token = reminderActionToken(KEY, 'done', '2026-12-16T10:00:00.000Z');
  const first = applyReminderAction({}, { key: KEY, action: 'done', actionId: token, now, quietHours: QUIET_OFF });
  assert.equal(first.changed, true);
  assert.equal(first.entry.stopped, true);
  assert.equal(reminderClosed(first.entry), true);

  // The same gesture twice is a no-op: the state is the same object it was.
  const second = applyReminderAction(first.state, { key: KEY, action: 'done', actionId: token, now, quietHours: QUIET_OFF });
  assert.equal(second.changed, false);
  assert.equal(second.reason, 'duplicate');
  assert.deepEqual(second.state, first.state);

  // A different action on a closed instance is refused as well.
  const later = applyReminderAction(first.state, { key: KEY, action: 'later', now, quietHours: QUIET_OFF, policy: POLICY_INTERVAL });
  assert.equal(later.changed, false);
  assert.equal(later.reason, 'terminal');
  assert.deepEqual(later.state, first.state);

  const cancelled = applyReminderAction({}, { key: KEY, action: 'cancel', now, quietHours: QUIET_OFF });
  assert.equal(cancelled.changed, true);
  assert.equal(cancelled.entry.action, 'cancel');
  assert.equal(reminderClosed(cancelled.entry), true);
});

test('reschedule supersedes the instance and opens the record instead', () => {
  const result = applyReminderAction({}, {
    key: KEY, action: 'reschedule', now: '2026-12-16T10:01:00.000Z', quietHours: QUIET_OFF
  });
  assert.equal(result.changed, true);
  assert.equal(result.entry.stopped, true);
  assert.equal(result.entry.nextFireAt, null);
  // The moved record produces a new key, so the old instance stays closed.
  const moved = reminderKey({ eventId: 'evt_1', date: '2026-12-16', time: '11:00', minutesBefore: 15 });
  assert.notEqual(moved, KEY);
});

test('snooze records the schedule and the count, and survives a restart', () => {
  const now = '2026-12-16T10:01:00.000Z';
  const result = applyReminderAction({}, {
    key: KEY, action: 'snooze', minutes: 10, now, quietHours: QUIET_OFF, policy: POLICY_INTERVAL
  });
  assert.equal(result.changed, true);
  assert.equal(result.entry.snoozeUntil, '2026-12-16T10:11:00.000Z');
  assert.equal(result.entry.nextFireAt, '2026-12-16T10:11:00.000Z');
  assert.equal(result.entry.repeats, 1);
  assert.equal(reminderClosed(result.entry), false);

  // The stored state is what a restart reads back; the delivery key is its own.
  const restored = normalizeReminderActionState(JSON.parse(JSON.stringify(result.state)));
  assert.deepEqual(restored, result.state);
  assert.equal(reminderFireKey(KEY, restored[KEY]), `${KEY}@2026-12-16T10:11:00.000Z`);
  assert.equal(reminderFireKey(KEY, null), KEY);

  // Before the snooze target the reminder is not due; at it, it is.
  assert.equal(reminderFireState({ fireAt: '2026-12-16T10:00:00.000Z', entry: restored[KEY], now: Date.parse('2026-12-16T10:05:00Z'), quietHours: QUIET_OFF }).due, false);
  assert.equal(reminderFireState({ fireAt: '2026-12-16T10:00:00.000Z', entry: restored[KEY], now: Date.parse('2026-12-16T10:11:30Z'), quietHours: QUIET_OFF }).due, true);

  // A snooze that would land inside the quiet window is moved to its end.
  const quiet = { enabled: true, start: '22:00', end: '07:00' };
  const shifted = applyReminderAction({}, {
    key: KEY, action: 'snooze', minutes: 60, now: '2026-12-16T23:30:00.000Z', quietHours: quiet, timeZoneId: 'UTC'
  });
  assert.equal(shifted.entry.snoozeUntil, '2026-12-17T07:00:00.000Z');
});

test('snooze refuses an out-of-range delay instead of storing it', () => {
  const tooLong = applyReminderAction({}, { key: KEY, action: 'snooze', minutes: 5000, now: '2026-12-16T10:01:00.000Z', quietHours: QUIET_OFF });
  assert.equal(tooLong.changed, false);
  assert.equal(tooLong.reason, 'snooze-out-of-range');
  assert.deepEqual(tooLong.state, {});
});

test('later is a one-shot acknowledgement with the default policy', () => {
  const result = applyReminderAction({}, {
    key: KEY, action: 'later', now: '2026-12-16T10:01:00.000Z', quietHours: QUIET_OFF, policy: POLICY_NONE
  });
  assert.equal(result.changed, true);
  assert.equal(result.entry.stopped, true);
  assert.equal(result.nextFireAt, null);
});

test('later re-arms under the interval policy and stops at the cap', () => {
  let state = {};
  const first = applyReminderAction(state, {
    key: KEY, action: 'later', now: '2026-12-16T10:01:00.000Z', quietHours: QUIET_OFF, policy: POLICY_INTERVAL
  });
  assert.equal(first.changed, true);
  assert.equal(first.entry.repeats, 1);
  assert.equal(first.entry.nextFireAt, '2026-12-16T10:16:00.000Z');
  state = first.state;

  const second = applyReminderAction(state, {
    key: KEY, action: 'later', now: '2026-12-16T10:16:05.000Z', quietHours: QUIET_OFF, policy: POLICY_INTERVAL
  });
  assert.equal(second.changed, true);
  assert.equal(second.entry.repeats, 2);
  state = second.state;

  // The cap is reached, so the reminder stops asking instead of repeating.
  const third = applyReminderAction(state, {
    key: KEY, action: 'later', now: '2026-12-16T10:31:00.000Z', quietHours: QUIET_OFF, policy: POLICY_INTERVAL
  });
  assert.equal(third.changed, false);
  assert.equal(third.reason, 'policy-stop');
  assert.deepEqual(third.state, state);

  // A zero cap refuses the first repeat but still acknowledges the reminder.
  const zeroCap = applyReminderAction({}, {
    key: KEY, action: 'later', now: '2026-12-16T10:01:00.000Z', quietHours: QUIET_OFF,
    policy: { mode: 'interval', intervalMinutes: 15, maxRepeats: 0 }
  });
  assert.equal(zeroCap.changed, false);
  assert.equal(zeroCap.reason, 'policy-stop');
});

test('an unknown action or key is refused without touching the state', () => {
  const state = applyReminderAction({}, { key: KEY, action: 'done', now: '2026-12-16T10:01:00.000Z', quietHours: QUIET_OFF }).state;
  assert.equal(applyReminderAction(state, { key: KEY, action: 'explode', now: '2026-12-16T10:02:00.000Z' }).reason, 'unknown-action');
  assert.equal(applyReminderAction(state, { key: '', action: 'done' }).reason, 'missing-key');
  // The input map is never mutated.
  const snapshot = JSON.parse(JSON.stringify(state));
  applyReminderAction(state, { key: KEY, action: 'later', now: '2026-12-16T10:02:00.000Z', policy: POLICY_INTERVAL, quietHours: QUIET_OFF });
  assert.deepEqual(state, snapshot);
});

test('a damaged action entry is dropped and the map is capped', () => {
  assert.deepEqual(normalizeReminderActionState({ [KEY]: { action: 'nope', actionAt: '2026-12-16T10:00:00.000Z' } }), {});
  assert.deepEqual(normalizeReminderActionState({ [KEY]: { action: 'done' } }), {});
  assert.deepEqual(normalizeReminderActionState(null), {});
  const many = {};
  for (let index = 0; index < REMINDER_STATE_MAX_ENTRIES + 20; index += 1) {
    many[`evt_${index}|2026-12-16|10:00|15`] = { action: 'done', actionAt: '2026-12-16T10:00:00.000Z' };
  }
  assert.equal(Object.keys(normalizeReminderActionState(many)).length, REMINDER_STATE_MAX_ENTRIES);
});

test('an event keeps every reminder and the edit payload rewrites the whole list', () => {
  const event = normalizeEvent({
    id: 'evt_1', title: 'Standup', start: { date: '2026-12-16', time: '10:00', tz: 'UTC' },
    reminders: [{ minutesBefore: 30, method: 'notification' }, { minutesBefore: 10, method: 'popup' }]
  });
  assert.deepEqual(event.reminders.map((reminder) => reminder.minutesBefore), [30, 10]);

  const payload = buildEventEditPayload({
    source: event,
    values: {
      title: 'Standup', startDate: '2026-12-16', startTime: '10:00', tz: 'UTC', allDay: false,
      durationMinutes: 30, priority: 'normal', status: 'confirmed', description: '', location: '',
      category: null, recurrence: null, reminder: { value: '', edited: false },
      reminders: [{ minutesBefore: 60, method: 'popup' }, { minutesBefore: 0, method: 'popup' }]
    }
  });
  assert.deepEqual(payload.reminders.map((reminder) => reminder.minutesBefore), [60, 0]);

  // Removing every row really removes every reminder.
  const cleared = buildEventEditPayload({
    source: event,
    values: {
      title: 'Standup', startDate: '2026-12-16', startTime: '10:00', tz: 'UTC', allDay: false,
      durationMinutes: 30, priority: 'normal', status: 'confirmed', description: '', location: '',
      category: null, recurrence: null, reminder: { value: '', edited: false }, reminders: []
    }
  });
  assert.deepEqual(cleared.reminders, []);
});

test('the legacy single-select payload still edits the first reminder only', () => {
  const event = normalizeEvent({
    id: 'evt_1', title: 'Standup', start: { date: '2026-12-16', time: '10:00', tz: 'UTC' },
    reminders: [{ minutesBefore: 30, method: 'popup' }, { minutesBefore: 10, method: 'popup' }]
  });
  const payload = buildEventEditPayload({
    source: event,
    values: {
      title: 'Standup', startDate: '2026-12-16', startTime: '10:00', tz: 'UTC', allDay: false,
      durationMinutes: 30, priority: 'normal', status: 'confirmed', description: '', location: '',
      category: null, recurrence: null, reminder: { value: '5', edited: true }
    }
  });
  assert.deepEqual(payload.reminders.map((reminder) => reminder.minutesBefore), [5, 10]);
});

test('a task carries its own reminder list and the scalar mirror', () => {
  const task = normalizeTask({
    id: 'task_1', title: 'Report', dueDate: '2026-12-16',
    reminders: [{ minutesBefore: 60, method: 'popup' }, { minutesBefore: 5, method: 'popup' }]
  });
  assert.deepEqual(task.reminders.map((reminder) => reminder.minutesBefore), [60, 5]);
  assert.equal(task.reminderMinutes, 60);

  // A task written before the list existed still loads, and its scalar becomes
  // the list, so the editor and the schedule see one shape.
  const legacy = normalizeTask({ id: 'task_2', title: 'Old', dueDate: '2026-12-16', reminderMinutes: 15 });
  assert.deepEqual(legacy.reminders, [{ minutesBefore: 15, method: 'popup' }]);
  assert.equal(legacy.reminderMinutes, 15);

  const cleared = normalizeTask({ id: 'task_3', title: 'None', dueDate: '2026-12-16', reminders: [] });
  assert.deepEqual(cleared.reminders, []);
  assert.equal(cleared.reminderMinutes, null);
});

test('the reminder policy is stored as additive preferences without a schema bump', () => {
  const preferences = normalizePreferences({
    reminderRepeatPolicy: { mode: 'interval', intervalMinutes: 45, maxRepeats: 5 },
    reminderQuietHours: { enabled: true, start: '23:00', end: '06:00' }
  });
  assert.deepEqual(preferences.reminderRepeatPolicy, { mode: 'interval', intervalMinutes: 45, maxRepeats: 5 });
  assert.deepEqual(preferences.reminderQuietHours, { enabled: true, start: '23:00', end: '06:00' });

  // A broken block is repaired per key instead of blocking startup.
  const repaired = normalizePreferences({
    reminderRepeatPolicy: { mode: 'sometimes', intervalMinutes: 'soon', maxRepeats: -4 },
    reminderQuietHours: { enabled: true, start: '99:99', end: '07:00' }
  });
  assert.deepEqual(repaired.reminderRepeatPolicy, POLICY_NONE);
  assert.deepEqual(repaired.reminderQuietHours, { enabled: true, start: '22:00', end: '07:00' });
});

test('the document stays on the current schema and its reminder action state round-trips', () => {
  const data = createDefaultData();
  assert.equal(data.schemaVersion, SCHEMA_VERSION);
  data.meta.reminderActions = {
    [KEY]: { action: 'snooze', actionAt: '2026-12-16T10:01:00.000Z', actionId: 'token', repeats: 1, snoozeUntil: '2026-12-16T10:11:00.000Z', nextFireAt: '2026-12-16T10:11:00.000Z', stopped: false }
  };
  const text = serializeData(data);
  const restored = parseDataJson(text);
  assert.equal(restored.schemaVersion, SCHEMA_VERSION);
  assert.deepEqual(restored.meta.reminderActions, normalizeReminderActionState(data.meta.reminderActions));
  assert.equal(validateData(restored).ok, true);
});

test('a document without the reminder keys loads unchanged', () => {
  const legacy = {
    schemaVersion: 3,
    events: [],
    tasks: [{ id: 'task_1', title: 'Old', dueDate: '2026-12-16', reminderMinutes: 15 }],
    notes: {},
    holidays: { userOverrides: {}, disabledDatasets: [] },
    preferences: {},
    meta: {}
  };
  const upgraded = upgradeData(legacy);
  assert.equal(upgraded.meta.reminderActions, undefined);
  assert.equal(upgraded.preferences.reminderRepeatPolicy.mode, 'none');
  assert.equal(upgraded.preferences.reminderQuietHours.enabled, false);
  assert.deepEqual(upgraded.tasks[0].reminders, [{ minutesBefore: 15, method: 'popup' }]);
  assert.equal(validateData(upgraded).ok, true);
});

test('a malformed reminder list is a document error, a damaged action map is not', () => {
  const data = createDefaultData();
  data.events.push(normalizeEvent({ id: 'evt_1', title: 'A', start: { date: '2026-12-16', time: '10:00', tz: 'UTC' } }));
  assert.equal(validateData(data).ok, true);
  data.events[0].reminders = 'soon';
  const invalid = validateData(data);
  assert.equal(invalid.ok, false);
  assert.ok(invalid.errors.includes('events[0].reminders'));

  data.events[0].reminders = [];
  data.meta.reminderActions = 'damaged';
  const warningsOnly = validateData(data);
  assert.equal(warningsOnly.ok, true);
  assert.ok(warningsOnly.warnings.includes('meta.reminderActions'));
});
