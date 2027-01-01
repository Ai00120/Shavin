// Synchronous work budget (ADR-018): the two documented numbers, the planner
// that turns an item cost into a slice size, and the review threshold that
// re-opens the Web Worker decision.  The constants are compared with the two
// documents that carry them, so a change has to be made in all three places.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CHUNK_BUDGET_MS, LONG_TASK_WARN_MS, CHUNK_REVIEW_TARGET_MS,
  planChunks, planChunkSizes, exceedsLongTaskBudget
} from '../src/ShavinCalendar.App/Web/js/core/task-budget.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8').replace(/\r\n/g, '\n');
const PERFORMANCE = 'docs/PERFORMANCE_FA.md';
const ARCHITECTURE = 'docs/ARCHITECTURE_FA.md';

test('the budget is the documented one: 8 ms per slice and a 50 ms long-task floor', () => {
  assert.equal(CHUNK_BUDGET_MS, 8);
  assert.equal(LONG_TASK_WARN_MS, 50);
  assert.equal(CHUNK_REVIEW_TARGET_MS, 200);

  const performance = read(PERFORMANCE);
  assert.match(performance, new RegExp(`CHUNK_BUDGET_MS\\s*=\\s*${CHUNK_BUDGET_MS}\\b`),
    'docs/PERFORMANCE_FA.md must document CHUNK_BUDGET_MS');
  assert.match(performance, new RegExp(`LONG_TASK_WARN_MS\\s*=\\s*${LONG_TASK_WARN_MS}\\b`),
    'docs/PERFORMANCE_FA.md must document LONG_TASK_WARN_MS');

  const adr = read(ARCHITECTURE);
  assert.match(adr, /### ADR-018/, 'ADR-018 must exist');
  assert.match(adr, new RegExp(`CHUNK_BUDGET_MS\\s*=\\s*${CHUNK_BUDGET_MS}\\b`), 'ADR-018 must state the slice budget');
  assert.match(adr, new RegExp(`${CHUNK_REVIEW_TARGET_MS}\\s*ms`), 'ADR-018 must state the review condition');
});

test('a slice never takes more than the budget buys, and never fewer than one item', () => {
  // 8 ms / 100 ms per item is less than one item, so one item is the slice.
  assert.equal(planChunks(1000, 100), 1);
  // 8 ms / 0.01 ms per item is 800 items, which is the whole budget.
  assert.equal(planChunks(5000, 0.01), 800);
  // A list that fits the budget in one go stays one slice.
  assert.equal(planChunks(3, 1), 3);
  // Nothing to do, nothing to plan.
  assert.equal(planChunks(0, 1), 0);
  // The result is an integer even for a fractional estimate.
  assert.equal(Number.isInteger(planChunks(1000, 0.3)), true);
  assert.equal(planChunks(1000, 0.3, 3), 10);
});

test('every item is planned exactly once, for small and large inputs', () => {
  const inputs = [
    { total: 1, cost: 0.5 }, { total: 2, cost: 0.5 }, { total: 37, cost: 1 },
    { total: 5000, cost: 0.01 }, { total: 50000, cost: 0.02 }, { total: 90000, cost: 0.0005 }
  ];
  for (const { total, cost } of inputs) {
    const sizes = planChunkSizes(total, cost);
    assert.ok(sizes.length >= 1, `${total} items must plan at least one slice`);
    assert.equal(sizes.reduce((sum, size) => sum + size, 0), total, `${total} items must be planned exactly once`);
    assert.equal(sizes.every((size) => size > 0 && Number.isInteger(size)), true, 'slice sizes are positive integers');
    assert.equal(sizes.length, Math.ceil(total / planChunks(total, cost)), 'the slice count follows from the slice size');
  }
  assert.deepEqual(planChunkSizes(0, 1), [], 'an empty list plans no slice at all');
  assert.deepEqual(planChunkSizes(5, 100), [1, 1, 1, 1, 1], 'an expensive item gets its own slice');
});

test('an unusable estimate is refused instead of guessed', () => {
  // A guess would hide a long task behind a plausible slice size.
  assert.throws(() => planChunks(10, 0), RangeError);
  assert.throws(() => planChunks(10, -1), RangeError);
  assert.throws(() => planChunks(10, Number.NaN), RangeError);
  assert.throws(() => planChunks(10, Number.POSITIVE_INFINITY), RangeError);
  assert.throws(() => planChunks(-1, 1), RangeError);
  assert.throws(() => planChunks(10, 1, 0), RangeError);
  assert.throws(() => planChunks(10, 1, Number.NaN), RangeError);
});

test('a slice above the long-task floor is reported', () => {
  assert.equal(exceedsLongTaskBudget(LONG_TASK_WARN_MS), false, 'exactly 50 ms is not above the floor');
  assert.equal(exceedsLongTaskBudget(LONG_TASK_WARN_MS + 0.1), true);
  assert.equal(exceedsLongTaskBudget(0), false);
  assert.equal(exceedsLongTaskBudget(Number.NaN), false);
});
