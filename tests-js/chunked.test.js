// Sliced execution of a synchronous job (ADR-018): the driver walks the input
// in order, hands control back to the event loop between slices, reports
// progress and stops on an abort.  The clock and the scheduler are injected, so
// the whole run is deterministic and no test waits on a real timer.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  runChunked, runChunkedIterator, createChunkScheduler, CHUNK_MIN_WORK_ITEMS, CHUNK_MIN_TEXT_BYTES,
  CHUNK_IDLE_TIMEOUT_MS
} from '../src/ShavinCalendar.App/Web/js/ui/chunked.js';
import { CHUNK_BUDGET_MS } from '../src/ShavinCalendar.App/Web/js/core/task-budget.js';

/**
 * A scheduler whose clock advances by `advanceMs` on every read, so the number
 * of slices is a function of the input and not of the machine.
 */
function countingScheduler({ advanceMs = 5, budgetCalls = true } = {}) {
  let clock = 0;
  const state = { yields: 0 };
  return {
    state,
    scheduler: {
      now: () => {
        if (!budgetCalls) return 0;
        clock += advanceMs;
        return clock;
      },
      schedule: (callback) => {
        state.yields += 1;
        setTimeout(callback, 0);
      }
    }
  };
}

const range = (count) => Array.from({ length: count }, (_, index) => index);

test('every item runs once, in order, and the results keep that order', async () => {
  const { scheduler, state } = countingScheduler();
  const seen = [];
  const run = await runChunked(range(20), (item) => {
    seen.push(item);
    return item * 2;
  }, { scheduler });

  assert.deepEqual(seen, range(20), 'the same items in the same order as a plain loop');
  assert.deepEqual(run.results, range(20).map((item) => item * 2));
  assert.equal(run.processed, 20);
  assert.equal(run.total, 20);
  assert.equal(run.aborted, false);
  assert.ok(run.chunks > 1, `20 items at 5 ms per read must slice (got ${run.chunks})`);
  assert.equal(state.yields, run.chunks - 1, 'one hand-off between each pair of slices');
});

test('a run that fits one slice never touches the scheduler', async () => {
  const { scheduler, state } = countingScheduler({ budgetCalls: false });
  const run = await runChunked(range(3), () => {}, { scheduler });
  assert.equal(run.chunks, 1);
  assert.equal(state.yields, 0);
  assert.equal(run.longTask, false);
});

test('the budget is the documented one unless a caller overrides it', async () => {
  const { scheduler } = countingScheduler({ advanceMs: CHUNK_BUDGET_MS });
  const run = await runChunked(range(10), () => {}, { scheduler });
  // One item per slice: each read is exactly the budget, so the slice closes.
  assert.equal(run.chunks, 10);
});

test('progress is monotonic and the last report is the finished one', async () => {
  const { scheduler } = countingScheduler();
  const reports = [];
  await runChunked(range(12), () => {}, {
    scheduler,
    onProgress: (update) => reports.push(update)
  });
  assert.ok(reports.length > 1, 'a sliced run reports more than once');
  const processed = reports.map((update) => update.processed);
  assert.deepEqual(processed, [...processed].sort((a, b) => a - b), 'progress never goes backwards');
  const last = reports.at(-1);
  assert.equal(last.done, true);
  assert.equal(last.processed, 12);
  assert.equal(last.ratio, 1);
  assert.equal(last.aborted, false);
  assert.equal(reports.filter((update) => update.done).length, 1, 'exactly one finished report');
});

test('an aborted signal stops before the next item', async () => {
  const { scheduler } = countingScheduler();
  const controller = new AbortController();
  const seen = [];
  const run = await runChunked(range(50), (item) => {
    seen.push(item);
    if (seen.length === 3) controller.abort();
  }, { scheduler, signal: controller.signal });

  assert.equal(run.aborted, true);
  assert.equal(run.processed, 3, 'the item that cancelled is the last one processed');
  assert.deepEqual(seen, [0, 1, 2]);
  assert.equal(run.results.length, 3);
});

test('a signal that is already aborted does no work at all', async () => {
  const controller = new AbortController();
  controller.abort();
  let calls = 0;
  const run = await runChunked(range(10), () => { calls += 1; }, { signal: controller.signal });
  assert.equal(calls, 0);
  assert.equal(run.processed, 0);
  assert.equal(run.aborted, true);
});

test('an iterator is drained and its return value is the run value', async () => {
  const { scheduler } = countingScheduler();
  function* steps() {
    for (let index = 0; index < 15; index += 1) yield { processed: index };
    return { events: ['one'] };
  }
  const markers = [];
  const run = await runChunkedIterator(steps(), {
    scheduler,
    onProgress: (update) => markers.push(update.processed)
  });
  assert.deepEqual(run.value, { events: ['one'] });
  assert.equal(run.processed, 15);
  assert.ok(markers.length > 1, 'the generator was drained across slices');
});

test('an iterable with no known total reports a null ratio and still completes', async () => {
  const { scheduler } = countingScheduler();
  const entries = new Map([['a', 1], ['b', 2], ['c', 3]]);
  const seen = [];
  const run = await runChunked(entries, ([key]) => seen.push(key), { scheduler });
  assert.deepEqual(seen, ['a', 'b', 'c']);
  assert.equal(run.total, null);
});

test('a step is optional and a bad option is refused', async () => {
  const { scheduler } = countingScheduler();
  const run = await runChunked(range(4), null, { scheduler });
  assert.deepEqual(run.results, []);
  assert.equal(run.processed, 4);

  await assert.rejects(() => runChunked(range(4), () => {}, { budgetMs: 0 }), RangeError);
  await assert.rejects(() => runChunked(range(4), 'nope'), TypeError);
  await assert.rejects(() => runChunked(42, () => {}), TypeError);
});

test('the default scheduler is setTimeout-based and the thresholds are the documented ones', async () => {
  const scheduler = createChunkScheduler();
  assert.equal(typeof scheduler.now(), 'number');
  let called = false;
  await new Promise((resolve) => { scheduler.schedule(() => { called = true; resolve(); }); });
  assert.equal(called, true, 'the default scheduler really hands control back');

  // Below the record count the synchronous path is cheaper than a hand-off, so
  // the page keeps the one-shot call.
  assert.equal(CHUNK_MIN_WORK_ITEMS, 1000);
  assert.equal(CHUNK_MIN_TEXT_BYTES, 64 * 1024);
});

test('the hand-off prefers requestIdleCallback and falls back to setTimeout', async () => {
  // The page must run a slice in idle time when the engine offers it (a paint or
  // an input event then wins the turn), and must still make progress on an
  // engine without the API.  Both branches are exercised on the same scheduler.
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'requestIdleCallback');
  const idleCalls = [];
  try {
    Object.defineProperty(globalThis, 'requestIdleCallback', {
      configurable: true,
      writable: true,
      value: (callback, options) => { idleCalls.push(options); setTimeout(callback, 0); }
    });
    await new Promise((resolve) => { createChunkScheduler().schedule(resolve); });
    assert.equal(idleCalls.length, 1, 'requestIdleCallback is used when it exists');
    assert.deepEqual(idleCalls[0], { timeout: CHUNK_IDLE_TIMEOUT_MS }, 'a busy page cannot starve the job');
    assert.ok(CHUNK_IDLE_TIMEOUT_MS > 0 && CHUNK_IDLE_TIMEOUT_MS <= 250, 'the idle timeout stays short');
  } finally {
    if (saved) Object.defineProperty(globalThis, 'requestIdleCallback', saved);
    else delete globalThis.requestIdleCallback;
  }

  assert.equal(typeof globalThis.requestIdleCallback, 'undefined', 'the fallback is the tested path here');
  await new Promise((resolve) => { createChunkScheduler().schedule(resolve); });
});
