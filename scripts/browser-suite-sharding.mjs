// Deterministic, round-robin browser-suite assignment for isolated CI workers.
export function selectSuiteShard(suites, shardIndex, shardCount) {
  if (!Array.isArray(suites)) throw new TypeError('suites must be an array');
  if (!Number.isInteger(shardCount) || shardCount < 1) {
    throw new RangeError('shardCount must be a positive integer');
  }
  if (!Number.isInteger(shardIndex) || shardIndex < 1 || shardIndex > shardCount) {
    throw new RangeError('shardIndex must be between 1 and shardCount');
  }

  return suites.filter((_, index) => index % shardCount === shardIndex - 1);
}
