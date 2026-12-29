import test from 'node:test';
import assert from 'node:assert/strict';
import { selectSuiteShard } from '../scripts/browser-suite-sharding.mjs';

test('four browser shards cover every suite exactly once', () => {
  const suites = Array.from({ length: 62 }, (_, index) => `suite-${String(index + 1).padStart(2, '0')}.mjs`);
  const shards = Array.from({ length: 4 }, (_, index) => selectSuiteShard(suites, index + 1, 4));
  const flattened = shards.flat();

  assert.equal(flattened.length, suites.length);
  assert.equal(new Set(flattened).size, suites.length);
  assert.deepEqual([...flattened].sort(), [...suites].sort());
  assert.ok(Math.max(...shards.map((shard) => shard.length)) - Math.min(...shards.map((shard) => shard.length)) <= 1);
});

test('suite assignment is deterministic', () => {
  const suites = ['a.mjs', 'b.mjs', 'c.mjs', 'd.mjs', 'e.mjs'];
  assert.deepEqual(selectSuiteShard(suites, 2, 3), ['b.mjs', 'e.mjs']);
  assert.deepEqual(selectSuiteShard(suites, 2, 3), ['b.mjs', 'e.mjs']);
});

test('invalid shard coordinates are rejected', () => {
  assert.throws(() => selectSuiteShard([], 0, 4), /shardIndex/);
  assert.throws(() => selectSuiteShard([], 5, 4), /shardIndex/);
  assert.throws(() => selectSuiteShard([], 1, 0), /shardCount/);
});
