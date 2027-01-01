// Synchronous work budget (ADR-018).
//
// The page keeps `worker-src 'none'` in its Content-Security-Policy, so no job
// may move to a Web Worker.  Instead every synchronous job that can outgrow the
// budget is sliced, and each slice is handed back to the event loop, so a click,
// a key and a paint are never queued behind a whole import or a whole report.
//
// Three numbers are the documented contract, and the guard test in
// `tests-js/task-budget.test.js` compares them with `docs/PERFORMANCE_FA.md`:
//   - CHUNK_BUDGET_MS: how long one slice may run before the loop gets a turn.
//   - LONG_TASK_WARN_MS: where a slice becomes a long task for the reader (the
//     browser reports a long task at 50 ms).
//   - CHUNK_REVIEW_TARGET_MS: ADR-018's review condition.  A job that cannot be
//     sliced under this budget is a reason to re-open the worker decision.
//
// The module is pure: no clock, no DOM, no storage and no logging.
export const CHUNK_BUDGET_MS = 8;
export const LONG_TASK_WARN_MS = 50;
export const CHUNK_REVIEW_TARGET_MS = 200;

function assertNumber(value, name, { min = -Infinity, exclusiveMin = false } = {}) {
  if (!Number.isFinite(value)) throw new RangeError(`${name} must be a finite number`);
  if (exclusiveMin ? value <= min : value < min) {
    throw new RangeError(`${name} must be ${exclusiveMin ? '>' : '>='} ${min}`);
  }
  return value;
}

/**
 * How many items one slice may take.
 *
 * `msPerItemEstimate` is the measured cost of one item; a caller that does not
 * know it must measure instead of passing zero, because a guess would hide a
 * long task rather than slice it.  The result is never below 1 (one item is the
 * smallest unit a caller can yield on) and never above the whole input, so
 * `planChunkSizes` always describes the complete list exactly once.
 */
export function planChunks(totalItems, msPerItemEstimate, budgetMs = CHUNK_BUDGET_MS) {
  assertNumber(totalItems, 'totalItems', { min: 0 });
  assertNumber(msPerItemEstimate, 'msPerItemEstimate', { min: 0, exclusiveMin: true });
  assertNumber(budgetMs, 'budgetMs', { min: 0, exclusiveMin: true });
  const total = Math.floor(totalItems);
  if (total === 0) return 0;
  return Math.max(1, Math.min(total, Math.floor(budgetMs / msPerItemEstimate)));
}

/**
 * The same plan as a list of slice sizes: every item appears in exactly one
 * slice, the last slice carries the remainder, and a non-empty input always has
 * at least one slice.
 */
export function planChunkSizes(totalItems, msPerItemEstimate, budgetMs = CHUNK_BUDGET_MS) {
  const size = planChunks(totalItems, msPerItemEstimate, budgetMs);
  const total = Math.floor(totalItems);
  if (total === 0) return [];
  const sizes = [];
  let remaining = total;
  while (remaining > 0) {
    const take = Math.min(size, remaining);
    sizes.push(take);
    remaining -= take;
  }
  return sizes;
}

/** True when one slice ran long enough to be a long task for the reader. */
export function exceedsLongTaskBudget(elapsedMs) {
  return Number.isFinite(elapsedMs) && elapsedMs > LONG_TASK_WARN_MS;
}
