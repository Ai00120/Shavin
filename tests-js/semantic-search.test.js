// Offline near-meaning search spike contract (P4-08 / CAP-08, ADR-008, R-14).
// The spike is a measurement harness, so these tests guard the four acceptance
// criteria it can be held to: no network path, a measured difference between
// exact and near-meaning matching, an index that is derived/rebuildable and a
// harness no shipped code depends on. The gate is pre-registered in the harness
// and mirrored in the report, so a future run cannot quietly move the bar.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  SEMANTIC_GATE, benchmark, buildSemanticIndex, evaluateGate, evaluateRecall, formatReport,
  indexBytes, measurePerformance, recallAtK, reciprocalRank, searchSemanticIndex, syntheticDocument
} from '../scripts/semantic-search-benchmark.mjs';
import { buildSearchIndex, searchDocument, searchIndex } from '../src/ShavinCalendar.App/Web/js/core/search.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const FIXTURE = JSON.parse(read('tests-js/fixtures/semantic-search/corpus.json'));
const EXACT_FIXTURE = JSON.parse(read('tests-js/fixtures/search/corpus.json'));
const HARNESS = 'scripts/semantic-search-benchmark.mjs';
const REPORT = 'docs/SEMANTIC_SEARCH_SPIKE_FA.md';
const TZ = 'Asia/Tehran';

const semanticIndex = () => buildSemanticIndex(FIXTURE.document, { timeZoneId: TZ });
const rankedKeys = (model) => model.results.map((result) => result.key);

function withNetworkStubs(run) {
  const names = ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource'];
  const saved = new Map();
  const deny = (name) => () => {
    throw new Error(`network access attempted through ${name}`);
  };
  for (const name of names) {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { value: deny(name), configurable: true, writable: true });
  }
  try {
    return run();
  } finally {
    for (const [name, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  }
}

test('AC-1: the spike imports no network module and completes with network APIs disabled', () => {
  const source = read(HARNESS);
  for (const forbidden of ['node:http', 'node:https', 'node:net', 'node:tls', 'node:dns', 'node:child_process',
    'fetch(', 'XMLHttpRequest', 'WebSocket', 'sendBeacon', 'http://', 'https://', 'npm install']) {
    assert.equal(source.includes(forbidden), false, `${HARNESS} must not use ${forbidden}`);
  }
  const nodeImports = [...source.matchAll(/from '(node:[^']+)'/g)].map((match) => match[1]).sort();
  assert.deepEqual(nodeImports, ['node:fs', 'node:path', 'node:url'], 'only local file, path and url helpers');

  const report = withNetworkStubs(() => benchmark(FIXTURE.document, { queries: FIXTURE.queries, timeZoneId: TZ, perfRecords: 200 }));
  assert.equal(report.corpus.queries, FIXTURE.queries.length, 'the whole benchmark ran with the network APIs disabled');
  assert.ok(report.corpus.records > 0);
});

test('AC-2: near-meaning matching is measured against exact matching, class by class', () => {
  const index = semanticIndex();
  // The difference is concrete: exact search needs a shared token, the
  // candidate also reaches a record that only shares a stem.
  const plural = searchIndex(buildSearchIndex(FIXTURE.document, { timeZoneId: TZ }), 'کتابها');
  assert.equal(plural.total, 0, 'exact search cannot see «کتابها» in «کتاب»');
  assert.equal(rankedKeys(searchSemanticIndex(index, 'کتابها'))[0], 'task:task_book');

  // A shared token is where exact search already wins; both agree there.
  const shared = rankedKeys(searchSemanticIndex(index, 'قطار مشهد'));
  assert.equal(shared[0], 'task:task_train');

  const accuracy = evaluateRecall(index, FIXTURE.queries);
  const variant = accuracy.byClass.variant.recallAt5;
  const paraphrase = accuracy.byClass.paraphrase.recallAt5;
  const exactBaseline = searchDocument(FIXTURE.document, 'کتابها', { timeZoneId: TZ });
  assert.equal(exactBaseline.total, 0);
  assert.ok(variant > 0, `the candidate finds spelling variants (${variant})`);
  assert.ok(paraphrase < SEMANTIC_GATE.recallAt5Paraphrase,
    `a model-free n-gram retriever stays below the near-meaning gate (${paraphrase} < ${SEMANTIC_GATE.recallAt5Paraphrase})`);
  assert.ok(paraphrase > 0, 'and it is not a zero either, which is what the report describes');
});

test('AC-3: the index is derived, deterministic, rebuildable and outside the shipped code', () => {
  const first = semanticIndex();
  const second = semanticIndex();
  assert.deepEqual([...first.entries.keys()].sort(), [...second.entries.keys()].sort(), 'a rebuild reproduces the same keys');
  assert.equal(indexBytes(first), indexBytes(second), 'a rebuild reproduces the same serialised size');
  for (const item of FIXTURE.queries.slice(0, 5)) {
    assert.deepEqual(searchSemanticIndex(first, item.query).results, searchSemanticIndex(second, item.query).results,
      `a rebuild reproduces the ranking of ${item.id}`);
  }

  const before = JSON.stringify(FIXTURE.document);
  for (const item of FIXTURE.queries) searchSemanticIndex(first, item.query);
  assert.equal(JSON.stringify(FIXTURE.document), before, 'querying writes nothing into the document');

  const appSources = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      const relative = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(relative);
      else if (/\.(js|mjs|cs|xaml)$/.test(entry.name)) appSources.push(relative);
    }
  };
  walk('src');
  for (const file of appSources) {
    const body = read(file);
    assert.equal(body.includes('semantic-search'), false, `${file} must not import the spike`);
    assert.equal(body.includes('semanticSearch'), false, `${file} must not import the spike`);
  }

  const pkg = JSON.parse(read('package.json'));
  assert.deepEqual(Object.keys(pkg.dependencies ?? {}), [], 'the spike adds no runtime dependency');
  assert.deepEqual(Object.keys(pkg.devDependencies ?? {}), ['playwright'],
    'Playwright is a dev-only test dependency');
});

test('recall@k and MRR are computed from the ranks, not from a guess', () => {
  const ranked = ['event:a', 'event:x', 'event:b', 'event:y'];
  const relevant = ['event:a', 'event:b'];
  assert.equal(recallAtK(ranked, relevant, 1), 0.5);
  assert.equal(recallAtK(ranked, relevant, 3), 1);
  assert.equal(recallAtK(ranked, relevant, 5), 1, 'k past the end is not an error');
  assert.equal(recallAtK(ranked, [], 5), 1, 'an empty relevant set is vacuously covered');
  assert.equal(reciprocalRank(ranked, relevant), 1);
  assert.equal(reciprocalRank(ranked, ['event:b']), 1 / 3);
  assert.equal(reciprocalRank(ranked, ['event:z']), 0);

  const index = semanticIndex();
  const one = evaluateRecall(index, [{ id: 'q', query: 'قطار مشهد', class: 'exact', relevant: ['task:task_train'] }]);
  assert.equal(one.overall.recallAt1, 1);
  assert.equal(one.overall.mrr, 1);
  assert.deepEqual(one.byClass.exact, { count: 1, recallAt1: 1, recallAt3: 1, recallAt5: 1, mrr: 1 });
});

test('the gate verdict is exactly the pre-registered comparison', () => {
  const metrics = {
    recallAt5Overall: SEMANTIC_GATE.recallAt5Overall,
    recallAt5Paraphrase: SEMANTIC_GATE.recallAt5Paraphrase,
    recallAt1Paraphrase: SEMANTIC_GATE.recallAt1Paraphrase,
    memoryMb: SEMANTIC_GATE.memoryMb5000,
    diskKb: SEMANTIC_GATE.diskKb5000,
    coldBuildMs: SEMANTIC_GATE.coldBuildMs5000,
    warmQueryP95Ms: SEMANTIC_GATE.warmQueryP95Ms5000,
    modelDiskMb: SEMANTIC_GATE.modelDiskMb
  };
  const atLimit = evaluateGate(metrics);
  assert.equal(atLimit.accept, true, 'a metric exactly at its limit passes');
  assert.equal(atLimit.decision, 'accept');
  assert.deepEqual(atLimit.failed, []);

  const below = evaluateGate({ ...metrics, recallAt5Paraphrase: SEMANTIC_GATE.recallAt5Paraphrase - 0.01, memoryMb: SEMANTIC_GATE.memoryMb5000 + 1 });
  assert.equal(below.accept, false);
  assert.equal(below.decision, 'stop');
  assert.deepEqual(below.failed.sort(), ['memory-mb-5000', 'recall-at-5-paraphrase']);
  for (const check of below.checks) {
    const expected = check.direction === 'min' ? check.measured >= check.threshold : check.measured <= check.threshold;
    assert.equal(check.pass, expected, `${check.id} pass follows its own comparison`);
  }
});

test('the report mirrors the gate and the measured corpus, so a stale report fails', () => {
  const report = benchmark(FIXTURE.document, { queries: FIXTURE.queries, timeZoneId: TZ, perfRecords: 500 });
  assert.equal(report.corpus.records, 27);
  assert.equal(report.corpus.queries, FIXTURE.queries.length);
  assert.equal(report.accuracy.perQuery.length, FIXTURE.queries.length);
  for (const query of FIXTURE.queries) {
    assert.ok(['exact', 'variant', 'paraphrase'].includes(query.class), `${query.id} has a known class`);
    assert.ok(query.relevant.length > 0, `${query.id} names at least one relevant record`);
  }
  assert.equal(report.gate.decision, report.gate.accept ? 'accept' : 'stop');

  const doc = read(REPORT);
  for (const check of report.gate.checks) {
    assert.ok(doc.includes(check.id), `${REPORT} documents the ${check.id} gate`);
    assert.ok(doc.includes(String(check.threshold)), `${REPORT} documents the ${check.id} threshold (${check.threshold})`);
  }
  assert.ok(doc.includes(`decision: ${report.gate.decision}`), `${REPORT} states the measured decision (${report.gate.decision})`);
  console.log(`\n${formatReport(report)}\n`);
});

test('a 5000-record index stays inside the latency budget and reports its footprint', () => {
  const perf = measurePerformance(syntheticDocument(5000), { timeZoneId: TZ });
  console.log(`  5000 records: cold ${perf.coldBuildMs.toFixed(1)} ms, warm p95 ${perf.warmQueryP95Ms.toFixed(1)} ms, ` +
    `heap ${perf.memoryMb.toFixed(1)} MB, index ${perf.diskKb.toFixed(0)} KB`);
  assert.equal(perf.records, 5000);
  assert.ok(perf.coldBuildMs < 5000, `cold build took ${perf.coldBuildMs.toFixed(1)} ms`);
  assert.ok(perf.warmQueryP95Ms < 500, `warm p95 took ${perf.warmQueryP95Ms.toFixed(1)} ms`);
  assert.ok(perf.diskKb > 0);
});

test('P4-07 exact search keeps answering its own fixtures unchanged', () => {
  const index = buildSearchIndex(EXACT_FIXTURE.document, { timeZoneId: TZ });
  for (const item of EXACT_FIXTURE.queries) {
    const model = searchIndex(index, item.query, { kinds: item.kinds, from: item.from, to: item.to, sort: item.sort });
    assert.deepEqual(model.results.map((result) => `${result.kind}:${result.id}`), item.expect, `query ${item.id}`);
  }
});
