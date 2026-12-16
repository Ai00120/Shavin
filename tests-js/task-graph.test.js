// Task dependencies, waiting/blocked state and the postpone counter
// (P5-02 / TSK-02): the graph refuses a cycle, a deleted task cuts its edges,
// the waiting reason is recorded, and the postpone count is derived from the
// stored due history instead of being guessed or stored twice.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TASK_DEPENDENCY_MAX, TASK_DUE_HISTORY_MAX, TASK_WAITING_REASON_MAX, normalizeTask
} from '../src/ShavinCalendar.App/Web/js/core/model.js';
import {
  TASK_POSTPONE_REPEAT, detachTaskDependencies, findTaskDependencyCycles, isRepeatedlyPostponed,
  taskDependencyIds, taskDueHistoryAfterChange, taskPostponeCount, taskPostponeStats, taskWorkState,
  validateTaskDependencyGraph, wouldCreateTaskDependencyCycle
} from '../src/ShavinCalendar.App/Web/js/core/task-graph.js';
import {
  SCHEMA_VERSION, createDefaultData, parseDataJson, serializeData, upgradeData, validateData
} from '../src/ShavinCalendar.App/Web/js/core/storage.js';
import { STRINGS } from '../src/ShavinCalendar.App/Web/js/core/i18n.js';

const NOW = '2026-12-16T09:00:00.000Z';
const DAY = '2026-12-16';
const task = (input = {}) => normalizeTask({ title: 'کار', dueDate: DAY, ...input }, { now: NOW });

// ---------- AC-1: a cycle is refused ----------

test('a dependency edge cannot point at the task itself', () => {
  const self = task({ id: 'task_a', dependsOn: ['task_a'] });
  assert.deepEqual(self.dependsOn, [], 'normalisation drops the self edge');
  assert.equal(wouldCreateTaskDependencyCycle([self], 'task_a', ['task_a']), true);
});

test('a direct two-task cycle is refused before it is stored', () => {
  const a = task({ id: 'task_a', title: 'الف' });
  const b = task({ id: 'task_b', title: 'ب', dependsOn: ['task_a'] });
  const tasks = [a, b];
  assert.equal(wouldCreateTaskDependencyCycle(tasks, 'task_a', ['task_b']), true, 'a -> b -> a is a cycle');
  assert.equal(wouldCreateTaskDependencyCycle(tasks, 'task_a', ['task_c']), false, 'a new edge is fine');
  assert.equal(wouldCreateTaskDependencyCycle(tasks, 'task_b', ['task_a']), false, 'the existing edge is unchanged');
});

test('a multi-step cycle is refused and an acyclic diamond is allowed', () => {
  const tasks = [
    task({ id: 'task_a' }),
    task({ id: 'task_b', dependsOn: ['task_a'] }),
    task({ id: 'task_c', dependsOn: ['task_b'] }),
    task({ id: 'task_d', dependsOn: ['task_a'] })
  ];
  assert.equal(wouldCreateTaskDependencyCycle(tasks, 'task_a', ['task_c']), true, 'a -> c -> b -> a');
  assert.equal(wouldCreateTaskDependencyCycle(tasks, 'task_d', ['task_b', 'task_c']), false, 'a diamond is not a cycle');
  assert.equal(wouldCreateTaskDependencyCycle(tasks, 'task_c', []), false, 'no edge, no cycle');
});

test('a stored cycle is found once and reported with its path', () => {
  const tasks = [
    task({ id: 'task_a', dependsOn: ['task_c'] }),
    task({ id: 'task_b', dependsOn: ['task_a'] }),
    task({ id: 'task_c', dependsOn: ['task_b'] }),
    task({ id: 'task_free' })
  ];
  const cycles = findTaskDependencyCycles(tasks);
  assert.equal(cycles.length, 1);
  assert.equal(cycles[0][0], cycles[0][cycles[0].length - 1], 'the path closes on its first id');
  assert.deepEqual([...new Set(cycles[0])].sort(), ['task_a', 'task_b', 'task_c']);
  const graph = validateTaskDependencyGraph(tasks);
  assert.equal(graph.ok, false);
  assert.equal(graph.cycles.length, 1);
  assert.deepEqual(graph.missing, []);
});

test('a missing dependency is reported instead of deleted', () => {
  const tasks = [
    task({ id: 'task_a', dependsOn: ['task_gone'] }),
    task({ id: 'task_b', dependsOn: ['task_a'] })
  ];
  const graph = validateTaskDependencyGraph(tasks);
  assert.deepEqual(graph.missing, [{ taskId: 'task_a', dependencyId: 'task_gone' }]);
  assert.deepEqual(graph.cycles, []);
  assert.deepEqual(taskDependencyIds(tasks[0]), ['task_gone'], 'the stored edge is kept for the user to decide');
});

test('dependencies are bounded, deduplicated and self-free', () => {
  const many = Array.from({ length: TASK_DEPENDENCY_MAX + 5 }, (_, index) => `task_${index}`);
  const normalized = task({ id: 'task_x', dependsOn: [...many, 'task_0', 'task_x', ''] });
  assert.equal(normalized.dependsOn.length, TASK_DEPENDENCY_MAX);
  assert.equal(new Set(normalized.dependsOn).size, TASK_DEPENDENCY_MAX);
  assert.equal(normalized.dependsOn.includes('task_x'), false);
});

// ---------- AC-2: deleting a task manages its edges ----------

test('deleting a task cuts the edges that point at it and reports them', () => {
  const tasks = [
    task({ id: 'task_a', title: 'پیش‌نیاز' }),
    task({ id: 'task_b', dependsOn: ['task_a'] }),
    task({ id: 'task_c', dependsOn: ['task_a', 'task_b'] }),
    task({ id: 'task_d', dependsOn: ['task_b'] })
  ];
  const { tasks: next, affected } = detachTaskDependencies(tasks, 'task_a');
  assert.deepEqual(affected, ['task_b', 'task_c']);
  assert.deepEqual(next.find((item) => item.id === 'task_b').dependsOn, []);
  assert.deepEqual(next.find((item) => item.id === 'task_c').dependsOn, ['task_b'], 'other edges survive');
  assert.deepEqual(next.find((item) => item.id === 'task_d').dependsOn, ['task_b']);
  assert.equal(next.find((item) => item.id === 'task_a'), tasks[0], 'the removed task itself is untouched');
  assert.equal(tasks[1].dependsOn.length, 1, 'the input list is not mutated');
});

test('deleting a task nobody depends on changes nothing and reports nothing', () => {
  const tasks = [task({ id: 'task_a' }), task({ id: 'task_b' })];
  const { tasks: next, affected } = detachTaskDependencies(tasks, 'task_a');
  assert.deepEqual(affected, []);
  assert.equal(next[1], tasks[1], 'untouched tasks keep their identity');
});

test('a detached task is no longer blocked and nothing is rescheduled', () => {
  const tasks = [
    task({ id: 'task_a' }),
    task({ id: 'task_b', dependsOn: ['task_a'], dueDate: '2026-12-20', dueTime: '10:00' })
  ];
  assert.equal(taskWorkState(tasks[1], tasks).state, 'blocked');
  const { tasks: next } = detachTaskDependencies(tasks, 'task_a');
  const remaining = next.filter((item) => item.id !== 'task_a');
  const b = remaining[0];
  assert.equal(taskWorkState(b, remaining).state, 'ready');
  assert.equal(b.dueDate, '2026-12-20', 'the due date is not moved by a dependency change');
  assert.equal(b.dueTime, '10:00');
  assert.equal(b.status, 'todo');
});

// ---------- AC-3: the waiting reason is recorded ----------

test('the waiting reason is stored, trimmed and bounded', () => {
  const waiting = task({ waitingReason: '  منتظر پاسخ تأمین‌کننده  ' });
  assert.equal(waiting.waitingReason, 'منتظر پاسخ تأمین‌کننده');
  const long = task({ waitingReason: 'x'.repeat(TASK_WAITING_REASON_MAX + 40) });
  assert.equal(long.waitingReason.length, TASK_WAITING_REASON_MAX);
  assert.equal(task({}).waitingReason, '', 'a task without a reason is not waiting');
});

test('blocked comes from open dependencies, waiting from the user reason', () => {
  const tasks = [
    task({ id: 'task_open', status: 'in_progress' }),
    task({ id: 'task_done', status: 'done' }),
    task({ id: 'task_cancelled', status: 'cancelled' }),
    task({ id: 'task_blocked', dependsOn: ['task_open'] }),
    task({ id: 'task_waiting', waitingReason: 'منتظر تأیید مدیر' }),
    task({ id: 'task_ready' }),
    task({ id: 'task_satisfied', dependsOn: ['task_done', 'task_cancelled'] }),
    task({ id: 'task_orphan', dependsOn: ['task_gone'] })
  ];
  const state = (id) => taskWorkState(tasks.find((item) => item.id === id), tasks);
  assert.equal(state('task_blocked').state, 'blocked');
  assert.deepEqual(state('task_blocked').blockedBy, ['task_open']);
  assert.equal(state('task_waiting').state, 'waiting');
  assert.equal(state('task_waiting').waitingReason, 'منتظر تأیید مدیر');
  assert.equal(state('task_ready').state, 'ready');
  assert.equal(state('task_satisfied').state, 'ready', 'a done or cancelled prerequisite no longer blocks');
  assert.equal(state('task_orphan').state, 'ready');
  assert.deepEqual(state('task_orphan').missing, ['task_gone'], 'the missing edge is reported');
  assert.equal(taskWorkState(tasks.find((item) => item.id === 'task_done'), tasks).state, 'closed');
});

test('a blocked task keeps its waiting reason but reports blocked first', () => {
  const tasks = [
    task({ id: 'task_open' }),
    task({ id: 'task_both', dependsOn: ['task_open'], waitingReason: 'منتظر تماس' })
  ];
  const work = taskWorkState(tasks[1], tasks);
  assert.equal(work.state, 'blocked');
  assert.equal(work.waitingReason, 'منتظر تماس');
});

// ---------- AC-4: the postpone count reads the real history ----------

test('a due-date move is recorded with both sides and the time', () => {
  const original = task({ id: 'task_a', dueDate: '2026-12-16' });
  const history = taskDueHistoryAfterChange(original, '2026-12-18', { now: NOW });
  assert.deepEqual(history, [{ from: '2026-12-16', to: '2026-12-18', at: NOW }]);
  const unchanged = taskDueHistoryAfterChange(original, '2026-12-16', { now: NOW });
  assert.deepEqual(unchanged, [], 'saving the same date records nothing');
});

test('only a later date counts as a postpone', () => {
  const original = task({ id: 'task_a', dueDate: '2026-12-16' });
  let current = task({
    ...original,
    dueDate: '2026-12-18',
    dueHistory: taskDueHistoryAfterChange(original, '2026-12-18', { now: NOW })
  });
  assert.equal(taskPostponeCount(current), 1);

  // Moving the date earlier is a change, not a postpone.
  current = task({
    ...current,
    dueDate: '2026-12-17',
    dueHistory: taskDueHistoryAfterChange(current, '2026-12-17', { now: NOW })
  });
  const stats = taskPostponeStats(current);
  assert.equal(stats.changes, 2);
  assert.equal(stats.count, 1, 'the earlier move is not counted as a postpone');
  assert.equal(stats.lastPostponedAt, NOW);
});

test('setting a first due date and clearing it are not postpones', () => {
  const undated = task({ id: 'task_a', dueDate: null });
  const history = taskDueHistoryAfterChange(undated, '2026-12-20', { now: NOW });
  const first = task({ ...undated, dueDate: '2026-12-20', dueHistory: history });
  assert.equal(taskPostponeCount(first), 0, 'the first date is not a postpone');
  assert.equal(taskPostponeStats(first).changes, 1);

  const cleared = task({ ...first, dueDate: null, dueHistory: taskDueHistoryAfterChange(first, null, { now: NOW }) });
  assert.equal(taskPostponeCount(cleared), 0);
  assert.equal(cleared.dueHistory[cleared.dueHistory.length - 1].to, null, 'a cleared date is recorded honestly');
  assert.equal(cleared.dueHistory[cleared.dueHistory.length - 1].from, '2026-12-20');
});

test('repeated postponement is derived, not stored', () => {
  let current = task({ id: 'task_a', dueDate: '2026-12-16' });
  const days = ['2026-12-17', '2026-12-18', '2026-12-19'];
  for (const day of days) {
    current = task({ ...current, dueHistory: taskDueHistoryAfterChange(current, day, { now: NOW }) });
  }
  assert.equal(taskPostponeCount(current), TASK_POSTPONE_REPEAT);
  assert.equal(isRepeatedlyPostponed(current), true);
  assert.equal('postponeCount' in current, false, 'the counter is never written on the record');
  assert.equal(isRepeatedlyPostponed(task({ dueHistory: current.dueHistory.slice(0, 2) })), false);
  // Editing the history is the only way to change the count: a new due date on
  // its own cannot inflate it.
  const untouched = task({ ...current, dueDate: '2026-12-25' });
  assert.equal(taskPostponeCount(untouched), TASK_POSTPONE_REPEAT);
});

test('the due history is bounded and keeps the newest entries', () => {
  let current = task({ id: 'task_a', dueDate: '2026-12-01' });
  for (let index = 0; index < TASK_DUE_HISTORY_MAX + 20; index += 1) {
    const day = `2027-01-${String((index % 28) + 1).padStart(2, '0')}`;
    current = task({ ...current, dueHistory: taskDueHistoryAfterChange(current, day, { now: NOW }) });
  }
  assert.equal(current.dueHistory.length, TASK_DUE_HISTORY_MAX);
});

test('a damaged history entry is dropped, not guessed', () => {
  const damaged = task({
    dueHistory: [
      { from: 'not-a-date', to: '2026-12-18', at: NOW },
      { from: '2026-12-16', to: 'also-bad', at: NOW },
      { from: '2026-12-16', to: '2026-12-19', at: 'yesterday' },
      { from: '2026-12-16', to: '2026-12-20', at: NOW },
      { from: 'bad', to: 'worse', at: NOW }
    ]
  });
  assert.equal(damaged.dueHistory.length, 4, 'an entry with no readable side is dropped');
  assert.deepEqual(damaged.dueHistory[0], { from: null, to: '2026-12-18', at: NOW });
  assert.deepEqual(damaged.dueHistory[1], { from: '2026-12-16', to: null, at: NOW });
  assert.deepEqual(damaged.dueHistory[2], { from: '2026-12-16', to: '2026-12-19', at: null });
  assert.equal(taskPostponeCount(damaged), 2, 'only entries with both sides and a later target count');
});

// ---------- large graph ----------

test('a large graph is walked without recursion and stays fast', () => {
  const size = 3000;
  const chain = Array.from({ length: size }, (_, index) => task({
    id: `task_${index}`,
    dependsOn: index === 0 ? [] : [`task_${index - 1}`]
  }));
  const started = Date.now();
  const graph = validateTaskDependencyGraph(chain);
  assert.equal(graph.ok, true);
  assert.equal(graph.cycles.length, 0);
  assert.equal(wouldCreateTaskDependencyCycle(chain, 'task_0', [`task_${size - 1}`]), true, 'closing the chain is a cycle');
  assert.equal(taskWorkState(chain[size - 1], chain).state, 'blocked', 'the last link waits on the chain');

  // One extra edge closes the chain, and the cycle is found once.
  const closed = chain.map((item, index) => (index === 0 ? { ...item, dependsOn: [`task_${size - 1}`] } : item));
  const cycles = findTaskDependencyCycles(closed);
  assert.equal(cycles.length, 1);
  assert.equal(cycles[0].length, size + 1);
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 2000, `graph walk took ${elapsed} ms`);
});

// ---------- migration, storage and restore ----------

test('a v3 document without the new keys loads with empty defaults', () => {
  const stored = {
    schemaVersion: SCHEMA_VERSION,
    preferences: {},
    events: [],
    tasks: [{ id: 'task_legacy', title: 'قدیمی', dueDate: DAY, done: false }],
    notes: {}
  };
  const loaded = upgradeData(stored);
  const [legacy] = loaded.tasks;
  assert.deepEqual(legacy.dependsOn, []);
  assert.equal(legacy.waitingReason, '');
  assert.deepEqual(legacy.dueHistory, []);
  assert.equal(legacy.status, 'todo', 'the P5-01 lifecycle is unchanged');
  assert.equal(loaded.schemaVersion, SCHEMA_VERSION, 'no schema bump');
});

test('edges, the waiting reason and the history survive a save and reload', () => {
  const data = createDefaultData();
  data.tasks = [
    task({ id: 'task_a', title: 'پیش‌نیاز', status: 'done' }),
    task({
      id: 'task_b', title: 'وابسته', dependsOn: ['task_a'], waitingReason: 'منتظر تأیید',
      dueHistory: [{ from: '2026-12-16', to: '2026-12-20', at: NOW }]
    })
  ];
  const restored = parseDataJson(serializeData(data));
  const b = restored.tasks.find((item) => item.id === 'task_b');
  assert.deepEqual(b.dependsOn, ['task_a']);
  assert.equal(b.waitingReason, 'منتظر تأیید');
  assert.deepEqual(b.dueHistory, [{ from: '2026-12-16', to: '2026-12-20', at: NOW }]);
  assert.equal(taskPostponeCount(b), 1, 'the count is rebuilt from the restored history');
});

test('validateData warns about a cycle but still allows the document', () => {
  const data = createDefaultData();
  data.tasks = [
    task({ id: 'task_a', dependsOn: ['task_b'] }),
    task({ id: 'task_b', dependsOn: ['task_a'] })
  ];
  const validation = validateData(data);
  assert.equal(validation.ok, true, 'a stored cycle is a data fact, not a broken document');
  assert.ok(validation.warnings.some((warning) => warning.startsWith('task-cycle:')), 'the cycle is reported');
  assert.doesNotThrow(() => serializeData(data));
});

test('validateData reports a dangling dependency and a self reference', () => {
  const data = createDefaultData();
  // Raw records, as a hand-written or third-party document could carry them:
  // `normalizeTask` would drop the self edge, so only this path can see it.
  data.tasks = [
    { id: 'task_a', title: 'a', status: 'todo', dependsOn: ['task_gone'] },
    { id: 'task_b', title: 'b', status: 'todo', dependsOn: ['task_b'] }
  ];
  const validation = validateData(data);
  assert.equal(validation.ok, true);
  assert.ok(validation.warnings.includes('task-dependency-missing:task_a:task_gone'));
  assert.ok(validation.warnings.includes('task-dependency-self:task_b'));
});

test('validateData refuses a malformed dependency field', () => {
  const data = createDefaultData();
  data.tasks = [{ id: 'task_a', title: 'x', status: 'todo', dependsOn: 'task_b', waitingReason: 5, dueHistory: {} }];
  const validation = validateData(data);
  assert.equal(validation.ok, false);
  assert.ok(validation.errors.includes('tasks[0].dependsOn'));
  assert.ok(validation.errors.includes('tasks[0].waitingReason'));
  assert.ok(validation.errors.includes('tasks[0].dueHistory'));
});

test('the new UI strings exist in both languages', () => {
  const keys = [
    'taskDependencies', 'taskDependencyHint', 'taskWaitingReason', 'taskWaitingReasonHint',
    'taskBlocked', 'taskWaiting', 'taskBlockedBy', 'taskDependencyMissing', 'taskDependencyCycle',
    'taskDependencyDetached', 'taskPostponeNote', 'taskPostponeNone', 'taskPostponeTitle'
  ];
  for (const key of keys) {
    assert.equal(typeof STRINGS.fa[key], 'string', `fa.${key}`);
    assert.equal(typeof STRINGS.en[key], 'string', `en.${key}`);
  }
});
