// Sliced execution of a synchronous job (ADR-018).
//
// `runChunked` walks the input, calls `step` for one item at a time and, when a
// slice has used its budget, hands control back to the event loop before it
// continues.  The browser can then paint a frame and dispatch a click or a key,
// which is exactly what a Web Worker would have bought without the second
// module graph, the structured-clone copy of the whole document and the
// `blob:` escape hatch the CSP forbids.
//
// The result of the work is not touched: the same items run in the same order,
// so a sliced build is byte-for-byte the synchronous build (the parity tests in
// `tests-js/chunked-parity.test.js` hold the three hot paths to that rule).
//
// The clock and the scheduler are injectable so a unit test can drive whole
// slices without waiting on a real timer.
import { CHUNK_BUDGET_MS, exceedsLongTaskBudget } from '../core/task-budget.js';

/** setTimeout(0) is the fallback hand-off: deterministic, timer-order, and it
 *  works in Node as well as in the page. */
export const CHUNK_YIELD_MS = 0;

/**
 * A page that never goes idle must not stall the job: rIC `timeout`.
 *
 * Measured hand-off cost for 60 slices in Chromium: 64 ms at timeout 1, 230 ms
 * at 8, 1.6 s at 50 and 2.9 s at 100, against 221 ms for `setTimeout(0)`.  A busy
 * page forces the callback at the timeout, so a large timeout silently
 * multiplies the wall time of an import; 4 ms keeps a slice's own stall far
 * below `CHUNK_BUDGET_MS` and still lets a paint or an input win the turn.
 */
export const CHUNK_IDLE_TIMEOUT_MS = 4;

/** Below this much work the synchronous path is cheaper than the hand-off. */
export const CHUNK_MIN_WORK_ITEMS = 1000;

/** Below this much text (bytes of the picked file) an import stays synchronous. */
export const CHUNK_MIN_TEXT_BYTES = 64 * 1024;

/**
 * The hand-off the page uses: `requestIdleCallback` when the engine has it, so a
 * slice runs in idle time and a paint or an input event wins the turn; the
 * `timeout` keeps a busy page from starving the job, and `setTimeout(0)` is the
 * fallback where the API does not exist (Node, older WebView2).
 */
function defaultSchedule(callback) {
  const idle = globalThis.requestIdleCallback;
  if (typeof idle === 'function') {
    idle(callback, { timeout: CHUNK_IDLE_TIMEOUT_MS });
    return;
  }
  setTimeout(callback, CHUNK_YIELD_MS);
}

export function createChunkScheduler({ now, schedule } = {}) {
  if (now != null && typeof now !== 'function') throw new TypeError('now must be a function');
  if (schedule != null && typeof schedule !== 'function') throw new TypeError('schedule must be a function');
  return {
    now: now || (() => globalThis.performance?.now?.() ?? Date.now()),
    schedule: schedule || defaultSchedule
  };
}

const DEFAULT_SCHEDULER = createChunkScheduler();

function toSource(items) {
  if (Array.isArray(items)) {
    let index = 0;
    return {
      total: items.length,
      next: () => (index < items.length ? { done: false, value: items[index++] } : { done: true, value: undefined })
    };
  }
  if (items && typeof items.next === 'function') {
    return { total: null, next: () => items.next() };
  }
  if (items && typeof items[Symbol.iterator] === 'function') {
    const iterator = items[Symbol.iterator]();
    return { total: null, next: () => iterator.next() };
  }
  throw new TypeError('runChunked expects an array or an iterator');
}

function yieldTo(scheduler) {
  return new Promise((resolve) => scheduler.schedule(resolve));
}

/**
 * Runs `step` over every item with a per-slice time budget.
 *
 * - `items` is an array, an iterable or an iterator (a generator's return value
 *   becomes the run's `value`).
 * - `step(item, index, total)` is optional; its return values are collected.
 * - `onProgress({ processed, total, ratio, chunk, chunkMs, done, aborted })`
 *   fires after every slice and once at the end.
 * - `signal` is an AbortSignal: an aborted run stops before the next item, so a
 *   cancelled import has written nothing.
 */
export async function runChunked(items, step, options = {}) {
  const {
    budgetMs = CHUNK_BUDGET_MS, onProgress, signal, scheduler = DEFAULT_SCHEDULER, total: totalHint = null
  } = options;
  if (!Number.isFinite(budgetMs) || budgetMs <= 0) throw new RangeError('budgetMs must be a positive number');
  if (step != null && typeof step !== 'function') throw new TypeError('step must be a function');
  if (onProgress != null && typeof onProgress !== 'function') throw new TypeError('onProgress must be a function');

  const source = toSource(items);
  const total = Number.isFinite(totalHint) ? totalHint : source.total;
  const results = [];
  const startedAt = scheduler.now();
  let processed = 0;
  let chunks = 0;
  let sliceItems = 0;
  let maxChunkMs = 0;
  let aborted = false;
  let value;

  let sliceStart = startedAt;
  for (;;) {
    if (signal?.aborted) {
      aborted = true;
      break;
    }
    const next = source.next();
    if (next.done) {
      value = next.value;
      break;
    }
    // The hand-off happens only when there is more work, so a run that ends
    // exactly on its budget does not pay one empty timer turn.
    if (sliceItems > 0 && scheduler.now() - sliceStart >= budgetMs) {
      const chunkMs = scheduler.now() - sliceStart;
      maxChunkMs = Math.max(maxChunkMs, chunkMs);
      chunks += 1;
      onProgress?.({
        processed,
        total,
        ratio: total ? Math.min(1, processed / total) : null,
        chunk: chunks,
        chunkMs,
        done: false,
        aborted: false
      });
      await yieldTo(scheduler);
      sliceStart = scheduler.now();
      sliceItems = 0;
    }
    if (step) results.push(step(next.value, processed, total));
    processed += 1;
    sliceItems += 1;
  }

  const finalChunkMs = Math.max(0, scheduler.now() - sliceStart);
  maxChunkMs = Math.max(maxChunkMs, finalChunkMs);
  const elapsedMs = Math.max(0, scheduler.now() - startedAt);
  if (sliceItems > 0) chunks += 1;
  onProgress?.({
    processed,
    total,
    ratio: total ? Math.min(1, processed / total) : null,
    chunk: chunks,
    chunkMs: finalChunkMs,
    done: true,
    aborted
  });

  return {
    results,
    value,
    processed,
    total,
    chunks,
    aborted,
    elapsedMs,
    maxChunkMs,
    longTask: exceedsLongTaskBudget(maxChunkMs)
  };
}

/** Drains a generator of steps; its return value is the run's `value`. */
export function runChunkedIterator(iterator, options = {}) {
  return runChunked(iterator, null, options);
}
