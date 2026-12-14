import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeEvent, validateEvent, normalizeTask, validateTask, duplicateEvent,
  searchEvents, eventInstants, normalizeReminders
} from '../src/ShavinCalendar.App/Web/js/core/model.js';

test('timed event normalisation computes an inclusive end', () => {
  const event = normalizeEvent({ title: 'Meeting', start: { date: '2024-05-01', time: '09:00', tz: 'Europe/Amsterdam' }, durationMinutes: 90 });
  assert.equal(event.end.date, '2024-05-01');
  assert.equal(event.end.time, '10:30');
  assert.equal(event.durationMinutes, 90);
  assert.equal(validateEvent(event).ok, true);
});

test('all-day multi-day event keeps date-only semantics', () => {
  const event = normalizeEvent({ title: 'Trip', allDay: true, start: { date: '2024-05-01', tz: 'UTC' }, end: { date: '2024-05-03' } });
  assert.equal(event.end.date, '2024-05-03');
  assert.equal(event.durationMinutes, 4320);
  assert.equal(event.start.time, null);
});

test('invalid events are rejected with specific errors', () => {
  const bad = normalizeEvent({ title: 'x', start: { date: '2024-01-01', time: '09:00', tz: 'UTC' } });
  bad.start.date = '2024-13-40';
  bad.start.time = '9:00';
  const result = validateEvent(bad);
  assert.equal(result.ok, false);
  assert.ok(result.errors.includes('start.date'));
  assert.ok(result.errors.includes('start.time'));
  assert.throws(() => normalizeEvent({ start: { date: '2024-01-01', time: '09:00', tz: 'Bad/Zone' } }), RangeError);
});

test('event instants honour the event time zone', () => {
  const event = normalizeEvent({ title: 'Call', start: { date: '2024-07-01', time: '09:00', tz: 'Europe/Amsterdam' }, durationMinutes: 60 });
  const instants = eventInstants(event);
  assert.equal(instants.startISO, '2024-07-01T07:00:00.000Z');
  assert.equal(instants.endISO, '2024-07-01T08:00:00.000Z');
  assert.equal(instants.status, 'ok');
});

test('tasks validate due date/time and completion', () => {
  const task = normalizeTask({ title: 'Buy milk', dueDate: '2024-05-01', dueTime: '18:00' });
  assert.equal(validateTask(task).ok, true);
  assert.equal(task.done, false);
  assert.equal(validateTask({ title: '', dueDate: 'nope', dueTime: '99:99' }).ok, false);
  assert.equal(normalizeTask({ title: 'x', dueDate: 'nope' }).dueDate, null);
  assert.equal(normalizeTask({ title: 'x', done: true }).completedAt != null, true);
});

test('duplicateEvent creates a new id and can move the copy', () => {
  const event = normalizeEvent({ title: 'A', start: { date: '2024-01-01', time: '09:00', tz: 'UTC' } });
  const copy = duplicateEvent(event, { date: '2024-01-02', time: '10:00' });
  assert.notEqual(copy.id, event.id);
  assert.equal(copy.start.date, '2024-01-02');
  assert.equal(copy.start.time, '10:00');
  assert.equal(copy.recurrenceId, null);
});

test('search filters by text, range, category and priority', () => {
  const events = [
    normalizeEvent({ title: 'Team meeting', description: 'Roadmap', category: 'work', priority: 'high', start: { date: '2024-01-10', time: '09:00', tz: 'UTC' } }),
    normalizeEvent({ title: 'Dentist', category: 'health', priority: 'normal', start: { date: '2024-02-10', time: '11:00', tz: 'UTC' } })
  ];
  assert.equal(searchEvents(events, 'roadmap').length, 1);
  assert.equal(searchEvents(events, '', { category: 'health' }).length, 1);
  assert.equal(searchEvents(events, '', { from: '2024-02-01' }).length, 1);
  assert.equal(searchEvents(events, '', { priority: 'high' }).length, 1);
  assert.equal(searchEvents(events, 'nothing').length, 0);
});

test('reminders are normalised and clamped', () => {
  assert.deepEqual(normalizeReminders([15, { minutesBefore: 30, method: 'notification' }, { minutesBefore: -1 }, null]), [
    { minutesBefore: 15, method: 'popup' },
    { minutesBefore: 30, method: 'notification' }
  ]);
});
