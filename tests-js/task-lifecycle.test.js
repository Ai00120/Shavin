// Task lifecycle (P5-01 / TSK-01): statuses with an explicit transition
// table, a completion timestamp that follows the status, priority, estimate,
// next action and links to an event or a note.  Event stays a separate model.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TASK_STATUSES, TASK_STATUS_TRANSITIONS, TASK_LINK_KINDS, TASK_LINK_MAX,
  TASK_NEXT_ACTION_MAX, TASK_ESTIMATE_MAX_MINUTES,
  allowedTaskTransitions, canTransitionTask, filterTasks, isTaskOpen,
  normalizeEvent, normalizeTask, taskStatus, transitionTask, validateTask
} from '../src/ShavinCalendar.App/Web/js/core/model.js';
import {
  SCHEMA_VERSION, createDefaultData, parseDataJson, serializeData, upgradeData, validateData
} from '../src/ShavinCalendar.App/Web/js/core/storage.js';

const NOW = '2026-12-16T09:00:00.000Z';
const LATER = '2026-12-17T10:30:00.000Z';
const task = (input = {}) => normalizeTask({ title: 'خرید کتاب', ...input }, { now: NOW });

test('the status list and the transition table are explicit and frozen', () => {
  assert.deepEqual([...TASK_STATUSES], ['todo', 'in_progress', 'done', 'cancelled']);
  assert.ok(Object.isFrozen(TASK_STATUSES));
  assert.ok(Object.isFrozen(TASK_STATUS_TRANSITIONS));
  for (const status of TASK_STATUSES) {
    assert.ok(Object.isFrozen(TASK_STATUS_TRANSITIONS[status]), `${status} transitions are frozen`);
    for (const target of TASK_STATUS_TRANSITIONS[status]) {
      assert.ok(TASK_STATUSES.includes(target), `${status} -> ${target} is a known status`);
    }
  }
  assert.deepEqual(Object.keys(TASK_STATUS_TRANSITIONS).sort(), [...TASK_STATUSES].sort());
});

test('only the transitions in the table are allowed', () => {
  const allowed = new Set();
  for (const from of TASK_STATUSES) {
    for (const to of TASK_STATUS_TRANSITIONS[from]) allowed.add(`${from}>${to}`);
  }
  for (const from of TASK_STATUSES) {
    for (const to of TASK_STATUSES) {
      assert.equal(
        canTransitionTask(from, to),
        allowed.has(`${from}>${to}`),
        `${from} -> ${to} matches the table`
      );
    }
  }
  // The two moves that would skip the reopening step are refused.
  assert.equal(canTransitionTask('done', 'in_progress'), false);
  assert.equal(canTransitionTask('cancelled', 'in_progress'), false);
  assert.equal(canTransitionTask('done', 'cancelled'), false);
  assert.equal(canTransitionTask('todo', 'in_progress'), true);
  assert.equal(canTransitionTask('in_progress', 'done'), true);
  assert.equal(canTransitionTask('done', 'todo'), true);
  assert.equal(canTransitionTask('cancelled', 'todo'), true);
});

test('the editor offers the current status plus its allowed targets', () => {
  assert.deepEqual(allowedTaskTransitions('todo'), ['todo', 'in_progress', 'done', 'cancelled']);
  assert.deepEqual(allowedTaskTransitions('in_progress'), ['in_progress', 'todo', 'done', 'cancelled']);
  assert.deepEqual(allowedTaskTransitions('done'), ['done', 'todo']);
  assert.deepEqual(allowedTaskTransitions('cancelled'), ['cancelled', 'todo']);
  assert.deepEqual(allowedTaskTransitions(undefined), ['todo', 'in_progress', 'done', 'cancelled']);
});

test('transitionTask keeps completedAt consistent with the status', () => {
  const open = task();
  assert.equal(open.status, 'todo');
  assert.equal(open.done, false);
  assert.equal(open.completedAt, null);

  const started = transitionTask(open, 'in_progress', { now: NOW });
  assert.equal(started.status, 'in_progress');
  assert.equal(started.completedAt, null);

  const finished = transitionTask(started, 'done', { now: LATER });
  assert.equal(finished.status, 'done');
  assert.equal(finished.done, true);
  assert.equal(finished.completedAt, LATER);

  const reopened = transitionTask(finished, 'todo', { now: LATER });
  assert.equal(reopened.status, 'todo');
  assert.equal(reopened.done, false);
  assert.equal(reopened.completedAt, null, 'reopening clears the completion timestamp');

  const dropped = transitionTask(reopened, 'cancelled', { now: LATER });
  assert.equal(dropped.status, 'cancelled');
  assert.equal(dropped.done, false);
  assert.equal(dropped.completedAt, null, 'a cancelled task is not completed');

  // Re-saving an already finished task keeps its original timestamp.
  const resaved = transitionTask(finished, 'done', { now: '2026-12-20T00:00:00.000Z' });
  assert.equal(resaved.completedAt, LATER);
});

test('transitionTask refuses an illegal move and an unknown status', () => {
  const finished = transitionTask(task(), 'done', { now: NOW });
  assert.throws(() => transitionTask(finished, 'in_progress'), /cannot move from done to in_progress/);
  assert.throws(() => transitionTask(task(), 'archived'), /Unknown task status/);
  // A damaged stored status reads as `todo`, so the table still applies.
  assert.equal(transitionTask({ ...task(), status: 'bogus' }, 'in_progress').status, 'in_progress');
  // A legacy task is read through its boolean, so the table still applies.
  assert.throws(() => transitionTask({ title: 'x', done: true }, 'in_progress'), /cannot move from done/);
});

test('a legacy done boolean is derived into a status and the status wins', () => {
  const legacyDone = normalizeTask({ title: 'قدیمی', done: true }, { now: NOW });
  assert.equal(legacyDone.status, 'done');
  assert.equal(legacyDone.done, true);
  assert.equal(legacyDone.completedAt, NOW);

  const legacyOpen = normalizeTask({ title: 'باز', done: false }, { now: NOW });
  assert.equal(legacyOpen.status, 'todo');
  assert.equal(legacyOpen.completedAt, null);

  // No `status` at all is the same as the boolean.
  assert.equal(taskStatus({ done: true }), 'done');
  assert.equal(taskStatus({}), 'todo');
  // An explicit status is not overridden by a stale boolean.
  const fromStatus = normalizeTask({ title: 'x', status: 'in_progress', done: true }, { now: NOW });
  assert.equal(fromStatus.status, 'in_progress');
  assert.equal(fromStatus.done, false);
  assert.equal(fromStatus.completedAt, null);
  // A damaged status falls back to the boolean instead of inventing a state.
  assert.equal(normalizeTask({ title: 'x', status: 'weird', done: true }, { now: NOW }).status, 'done');
});

test('isTaskOpen treats only todo and in_progress as work', () => {
  assert.equal(isTaskOpen(task()), true);
  assert.equal(isTaskOpen(task({ status: 'in_progress' })), true);
  assert.equal(isTaskOpen(task({ status: 'done' })), false);
  assert.equal(isTaskOpen(task({ status: 'cancelled' })), false);
  assert.equal(isTaskOpen({ done: true }), false);
  assert.equal(isTaskOpen({}), true);
});

test('validateTask reports a status that disagrees with done or completedAt', () => {
  const valid = task({ status: 'done' });
  assert.equal(validateTask(valid).ok, true);
  assert.equal(validateTask(task()).ok, true);

  assert.deepEqual(validateTask({ ...valid, status: 'archived' }).errors, ['status']);
  assert.deepEqual(validateTask({ ...valid, done: false }).errors, ['done']);
  assert.deepEqual(validateTask({ ...valid, completedAt: null }).errors, ['completedAt']);
  assert.deepEqual(validateTask({ ...task(), completedAt: NOW }).errors, ['completedAt']);
  assert.deepEqual(validateTask({ ...task(), estimateMinutes: -5 }).errors, ['estimateMinutes']);
  assert.deepEqual(validateTask({ ...task(), links: 'nope' }).errors, ['links']);
});

test('the estimate is a bounded whole number of minutes or null', () => {
  assert.equal(task().estimateMinutes, null);
  assert.equal(task({ estimateMinutes: 45 }).estimateMinutes, 45);
  assert.equal(task({ estimateMinutes: 44.6 }).estimateMinutes, 45);
  assert.equal(task({ estimateMinutes: -1 }).estimateMinutes, null);
  assert.equal(task({ estimateMinutes: 'soon' }).estimateMinutes, null);
  assert.equal(task({ estimateMinutes: TASK_ESTIMATE_MAX_MINUTES + 5000 }).estimateMinutes, TASK_ESTIMATE_MAX_MINUTES);
  assert.equal(task({ estimateMinutes: 0 }).estimateMinutes, 0);
});

test('the next action is stored on its own, independent of the title', () => {
  const value = task({ title: 'گزارش هفتگی', nextAction: '  جمع‌آوری ارقام فروش  ' });
  assert.equal(value.title, 'گزارش هفتگی');
  assert.equal(value.nextAction, 'جمع‌آوری ارقام فروش');
  assert.equal(task().nextAction, '');
  assert.equal(task({ nextAction: 'x'.repeat(TASK_NEXT_ACTION_MAX + 100) }).nextAction.length, TASK_NEXT_ACTION_MAX);
  // A task without a next action keeps an empty field, never the title.
  assert.notEqual(task({ title: 'فقط عنوان' }).nextAction, 'فقط عنوان');
});

test('links keep known kinds only, deduplicate and stay bounded', () => {
  assert.deepEqual([...TASK_LINK_KINDS], ['event', 'note']);
  assert.deepEqual(task().links, []);
  const value = task({
    links: [
      { kind: 'event', id: 'evt_1' },
      { kind: 'note', id: '1405/09/25' },
      { kind: 'event', id: 'evt_1' },
      { kind: 'person', id: 'p1' },
      { kind: 'event', id: '   ' },
      { kind: 'event', id: '  evt_2  ' }
    ]
  });
  assert.deepEqual(value.links, [
    { kind: 'event', id: 'evt_1' },
    { kind: 'note', id: '1405/09/25' },
    { kind: 'event', id: 'evt_2' }
  ]);
  const many = task({ links: Array.from({ length: TASK_LINK_MAX + 5 }, (_, index) => ({ kind: 'event', id: `evt_${index}` })) });
  assert.equal(many.links.length, TASK_LINK_MAX);
});

test('filterTasks filters by status, the open group and priority', () => {
  const list = [
    task({ title: 'a', priority: 'high' }),
    task({ title: 'b', priority: 'low', status: 'in_progress' }),
    task({ title: 'c', priority: 'high', status: 'done' }),
    task({ title: 'd', status: 'cancelled' })
  ];
  const titles = (filter) => filterTasks(list, filter).map((item) => item.title);
  assert.deepEqual(titles({}), ['a', 'b', 'c', 'd']);
  assert.deepEqual(titles({ status: 'open' }), ['a', 'b']);
  assert.deepEqual(titles({ status: 'done' }), ['c']);
  assert.deepEqual(titles({ status: 'cancelled' }), ['d']);
  assert.deepEqual(titles({ priority: 'high' }), ['a', 'c']);
  assert.deepEqual(titles({ status: 'open', priority: 'high' }), ['a']);
  assert.deepEqual(titles({ status: 'done', priority: 'low' }), []);
  assert.deepEqual(filterTasks(null), []);
});

test('a v3 document with legacy tasks upgrades without losing data', () => {
  const legacy = {
    schemaVersion: SCHEMA_VERSION,
    preferences: {},
    notes: { '1405/09/25': 'یادداشت' },
    events: [],
    tasks: [
      { id: 'task_done', title: 'کار تمام‌شده', notes: 'توضیح', dueDate: '2026-12-15', dueTime: '18:00', done: true, priority: 'high', category: 'work', reminderMinutes: 15, createdAt: NOW, updatedAt: NOW },
      { id: 'task_open', title: 'کار باز', done: false, createdAt: NOW, updatedAt: NOW }
    ]
  };
  const upgraded = upgradeData(legacy);
  assert.equal(upgraded.schemaVersion, SCHEMA_VERSION);
  assert.equal(upgraded.tasks.length, 2);
  const [done, open] = upgraded.tasks;
  assert.equal(done.id, 'task_done');
  assert.equal(done.status, 'done');
  assert.equal(done.done, true);
  assert.ok(done.completedAt);
  assert.equal(done.title, 'کار تمام‌شده');
  assert.equal(done.notes, 'توضیح');
  assert.equal(done.dueDate, '2026-12-15');
  assert.equal(done.dueTime, '18:00');
  assert.equal(done.priority, 'high');
  assert.equal(done.category, 'work');
  assert.equal(done.reminderMinutes, 15);
  assert.equal(open.status, 'todo');
  assert.equal(open.completedAt, null);
  assert.equal(open.nextAction, '');
  assert.deepEqual(open.links, []);
  assert.equal(upgraded.notes['1405/09/25'], 'یادداشت');

  // Saving and reloading keeps the lifecycle stable.
  const reloaded = upgradeData(parseDataJson(serializeData(upgraded)));
  assert.deepEqual(
    reloaded.tasks.map((item) => [item.id, item.status, item.done, item.completedAt]),
    upgraded.tasks.map((item) => [item.id, item.status, item.done, item.completedAt])
  );
  assert.equal(validateData(reloaded).ok, true);
});

test('validateData refuses a stored task whose completion contradicts its status', () => {
  const data = createDefaultData();
  data.tasks = [task({ status: 'done' })];
  assert.equal(validateData(data).ok, true);

  const broken = createDefaultData();
  broken.tasks = [{ ...task({ status: 'done' }), status: 'todo' }];
  assert.equal(validateData(broken).ok, false);
  assert.ok(validateData(broken).errors.includes('tasks[0].completedAt'));

  const unknown = createDefaultData();
  unknown.tasks = [{ ...task(), status: 'archived' }];
  assert.ok(validateData(unknown).errors.includes('tasks[0].status'));

  const mismatched = createDefaultData();
  mismatched.tasks = [{ ...task({ status: 'done' }), done: false }];
  assert.ok(validateData(mismatched).errors.includes('tasks[0].done'));
});

test('a document from a newer schema opens read-only instead of being rewritten', () => {
  const future = upgradeData({
    schemaVersion: SCHEMA_VERSION + 1,
    preferences: {},
    notes: {},
    events: [],
    tasks: [{ id: 'task_future', title: 'آینده', done: true }]
  });
  assert.equal(future.meta.readOnlyReason, 'future-schema');
  assert.equal(future.meta.futureSchemaVersion, SCHEMA_VERSION + 1);
  // The record is still readable, but nothing may write it back as v3.
  assert.equal(future.tasks[0].status, 'done');
});

test('event and task stay separate models', () => {
  const event = normalizeEvent({ title: 'جلسه', start: { date: '2026-12-16', time: '09:00', tz: 'UTC' } });
  const value = task({ status: 'in_progress', nextAction: 'تماس', links: [{ kind: 'event', id: event.id }] });
  for (const key of ['done', 'completedAt', 'nextAction', 'links', 'estimateMinutes']) {
    assert.equal(Object.hasOwn(event, key), false, `an event has no ${key}`);
  }
  for (const key of ['start', 'end', 'durationMinutes', 'recurrence', 'uid', 'attendees']) {
    assert.equal(Object.hasOwn(value, key), false, `a task has no ${key}`);
  }
  // Linking a task to an event does not copy the event.
  assert.deepEqual(value.links, [{ kind: 'event', id: event.id }]);
  assert.equal(value.title, 'خرید کتاب');
  assert.equal(event.title, 'جلسه');
});
