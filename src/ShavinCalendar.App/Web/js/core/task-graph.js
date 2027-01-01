// Task dependencies, waiting/blocked state and the postpone counter
// (P5-02 / TSK-02).  Everything here is derived from the shared task list:
// no edge, state or count is stored a second time, and nothing reschedules a
// task on its own — the only writer is the user saving the editor.
import { compareISO, isValidISO } from './civil.js';
import { TASK_DUE_HISTORY_MAX, isRecordDeleted, isTaskOpen } from './model.js';

// How many recorded postponements make the pattern "repeated".  It is a
// display threshold, not a stored flag, so it can move without a migration.
export const TASK_POSTPONE_REPEAT = 3;

export function taskDependencyIds(task) {
  return Array.isArray(task?.dependsOn) ? task.dependsOn.filter((id) => typeof id === 'string' && id) : [];
}

/**
 * The id → task lookup the derived queries read.  Exported so a caller that
 * asks about many tasks builds it once instead of once per task: the review
 * sections used to rebuild it for every row, which is quadratic on a large
 * document.
 */
export function taskIndex(tasks) {
  if (tasks instanceof Map) return tasks;
  const index = new Map();
  for (const task of Array.isArray(tasks) ? tasks : []) {
    if (task?.id && !index.has(task.id)) index.set(task.id, task);
  }
  return index;
}

// Depth-first walk over the stored edges.  Iterative on purpose: a document may
// hold thousands of tasks and a deep chain must not overflow the stack.
function walkDependencies(startId, index, visit, state = new Map()) {
  if (state.get(startId) === 2) return state;
  const stack = [{ id: startId, deps: taskDependencyIds(index.get(startId)), next: 0 }];
  state.set(startId, 1);
  while (stack.length) {
    const frame = stack[stack.length - 1];
    if (frame.next >= frame.deps.length) {
      state.set(frame.id, 2);
      stack.pop();
      continue;
    }
    const dependencyId = frame.deps[frame.next];
    frame.next += 1;
    const dependency = index.get(dependencyId);
    if (!dependency) continue;
    const seen = state.get(dependencyId) ?? 0;
    if (seen === 1) {
      visit([...stack.map((item) => item.id), dependencyId]);
      continue;
    }
    if (seen === 0) {
      state.set(dependencyId, 1);
      stack.push({ id: dependencyId, deps: taskDependencyIds(dependency), next: 0 });
    }
  }
  return state;
}

// Every cycle in the stored graph, each one reported once.  A cycle is a list
// of task ids whose last entry repeats the first.
export function findTaskDependencyCycles(tasks) {
  const index = taskIndex(tasks);
  const cycles = [];
  const reported = new Set();
  const state = new Map();
  for (const id of index.keys()) {
    if (state.get(id) === 2) continue;
    walkDependencies(id, index, (path) => {
      const key = [...new Set(path)].sort().join('|');
      if (reported.has(key)) return;
      reported.add(key);
      cycles.push(path);
    }, state);
  }
  return cycles;
}

// What the stored document says about its own edges: a cycle, an edge to a task
// that is not there, or a task that points at itself.  Missing references are
// reported, never silently dropped: the user decides whether to re-link or
// remove them.
export function validateTaskDependencyGraph(tasks) {
  const index = taskIndex(tasks);
  const missing = [];
  const selfReferences = [];
  for (const [id, task] of index) {
    for (const dependencyId of taskDependencyIds(task)) {
      if (dependencyId === id) selfReferences.push(id);
      else if (!index.has(dependencyId)) missing.push({ taskId: id, dependencyId });
    }
  }
  const cycles = findTaskDependencyCycles(tasks);
  return { ok: !cycles.length && !missing.length && !selfReferences.length, cycles, missing, selfReferences };
}

// Is `targetId` reachable from `startId` by following the stored edges?
function reachesTask(index, startId, targetId) {
  const seen = new Set();
  const stack = [startId];
  while (stack.length) {
    const id = stack.pop();
    if (id === targetId) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    const task = index.get(id);
    if (!task) continue;
    for (const dependencyId of taskDependencyIds(task)) stack.push(dependencyId);
  }
  return false;
}

// Would adding these edges make the graph cyclic?  A cycle appears exactly when
// one of the new dependencies already reaches the dependent task.
export function wouldCreateTaskDependencyCycle(tasks, taskId, dependencyIds) {
  const ids = taskDependencyIds({ dependsOn: dependencyIds });
  if (!taskId || !ids.length) return false;
  const index = taskIndex(tasks);
  for (const dependencyId of ids) {
    if (dependencyId === taskId) return true;
    if (!index.has(dependencyId)) continue;
    if (reachesTask(index, dependencyId, taskId)) return true;
  }
  return false;
}

// `blocked` is derived from the dependencies themselves: a task is blocked while
// at least one task it depends on is still open.  `waiting` is the user's own
// declaration with a reason.  A dependency that is `done` or `cancelled` no
// longer blocks, a missing one is reported instead of blocking forever, and a
// dependency that sits in Trash is named separately: the edge is kept, so
// restoring that task restores the graph unchanged.
export function taskWorkState(task, tasks) {
  const waitingReason = String(task?.waitingReason ?? '').trim();
  if (!task || isRecordDeleted(task) || !isTaskOpen(task)) {
    return { state: 'closed', blockedBy: [], trashed: [], missing: [], waitingReason };
  }
  // `tasks` may be the list or the index of it; both answer the same lookups.
  const index = taskIndex(tasks);
  const blockedBy = [];
  const trashed = [];
  const missing = [];
  for (const dependencyId of taskDependencyIds(task)) {
    if (dependencyId === task.id) continue;
    const dependency = index.get(dependencyId);
    if (!dependency) missing.push(dependencyId);
    else if (isRecordDeleted(dependency)) trashed.push(dependencyId);
    else if (isTaskOpen(dependency)) blockedBy.push(dependencyId);
  }
  const state = blockedBy.length ? 'blocked' : (waitingReason ? 'waiting' : 'ready');
  return { state, blockedBy, trashed, missing, waitingReason };
}

// Cutting the edges that point at a task is now an explicit repair action, not
// part of deletion: a soft-deleted task stays in the document, so its edges
// resolve and Undo restores the graph exactly (SHV-04).  The affected ids are
// returned for the notice the user sees; the removed task itself is not touched
// here.
export function detachTaskDependencies(tasks, removedId) {
  const list = Array.isArray(tasks) ? tasks : [];
  const affected = [];
  const next = list.map((task) => {
    const dependencies = taskDependencyIds(task);
    if (!removedId || !dependencies.includes(removedId)) return task;
    affected.push(task.id);
    return { ...task, dependsOn: dependencies.filter((id) => id !== removedId) };
  });
  return { tasks: next, affected };
}

export function taskDueHistory(task) {
  return Array.isArray(task?.dueHistory) ? task.dueHistory : [];
}

// A postpone is a recorded move to a later due date.  Setting a first date or
// pulling a date earlier is a change, not a postpone, so the counter only reads
// the entries where both sides exist and the target is later.
export function taskPostponeStats(task) {
  const history = taskDueHistory(task);
  const postpones = history.filter((entry) => entry?.from && entry?.to && compareISO(entry.to, entry.from) > 0);
  return {
    changes: history.length,
    count: postpones.length,
    lastPostponedAt: postpones.length ? postpones[postpones.length - 1].at : null
  };
}

export function taskPostponeCount(task) {
  return taskPostponeStats(task).count;
}

export function isRepeatedlyPostponed(task, threshold = TASK_POSTPONE_REPEAT) {
  return taskPostponeCount(task) >= threshold;
}

// The history after the user saves a new due date: one entry per real move,
// bounded by TASK_DUE_HISTORY_MAX.  It returns the list, not the task, so the
// caller stays the single writer of the record.
export function taskDueHistoryAfterChange(task, nextDueDate, context = {}) {
  const history = taskDueHistory(task);
  const next = nextDueDate && isValidISO(nextDueDate) ? nextDueDate : null;
  const current = task?.dueDate && isValidISO(task.dueDate) ? task.dueDate : null;
  if (next === current) return history;
  const at = context.now || new Date().toISOString();
  return [...history, { from: current, to: next, at }].slice(-TASK_DUE_HISTORY_MAX);
}
