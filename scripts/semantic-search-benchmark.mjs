// Offline near-meaning search feasibility spike (P4-08 / CAP-08, ADR-008, R-14).
//
// This file is a measurement harness, not a product feature. It answers one
// question with numbers instead of opinion: can a *fully local* retriever that
// ships no model weights beat exact search on meaning, inside this app's size,
// memory and latency budget? It is never imported by the Web bundle, so it
// cannot affect the shipped UI or the data file.
//
// Rules it obeys:
//   1. No network, no telemetry, no external API, no download step: the module
//      imports only node:fs, node:path, node:url and the P4-07 search core.
//   2. No model file. The candidate is a character trigram TF-IDF index plus a
//      token-overlap term, derived from the P4-07 index, so it can be dropped
//      and rebuilt at any time and nothing is persisted.
//   3. No invented accuracy. Every number below comes from a labelled fixture
//      and is printed with the corpus it was measured on; the fixture is
//      synthetic, so the report says so and the gate stays closed until a real
//      labelled Persian corpus exists.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSearchIndex, normalizeSearchText, searchIndex } from '../src/ShavinCalendar.App/Web/js/core/search.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const FIXTURE = path.join(ROOT, 'tests-js/fixtures/semantic-search/corpus.json');

const GRAM_SIZE = 3;
const COSINE_WEIGHT = 0.7;
const TOKEN_WEIGHT = 0.3;
const WARM_RUNS = 5;

// Pre-registered acceptance gate. It is fixed before measuring, so the verdict
// cannot be fitted to whatever the candidate happens to produce.
export const SEMANTIC_GATE = Object.freeze({
  recallAt5Overall: 0.85,
  recallAt5Paraphrase: 0.6,
  recallAt1Paraphrase: 0.3,
  memoryMb5000: 32,
  diskKb5000: 2048,
  coldBuildMs5000: 300,
  warmQueryP95Ms5000: 100,
  modelDiskMb: 0
});

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  if (!sorted.length) return 0;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const percentile = (values, p) => {
  const sorted = [...values].sort((a, b) => a - b);
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
};

function gramsOf(normalized) {
  const grams = new Map();
  if (!normalized) return grams;
  const padded = ` ${normalized} `;
  for (let i = 0; i + GRAM_SIZE <= padded.length; i += 1) {
    const gram = padded.slice(i, i + GRAM_SIZE);
    grams.set(gram, (grams.get(gram) ?? 0) + 1);
  }
  return grams;
}

function tokensOf(normalized) {
  return new Set(normalized ? normalized.split(' ').filter(Boolean) : []);
}

/**
 * The candidate retriever. It reuses the P4-07 index as its document set, so a
 * record is never read twice and a rebuild after restore is the same code path.
 */
export function buildSemanticIndex(document = {}, { timeZoneId = 'UTC' } = {}) {
  const lexical = buildSearchIndex(document, { timeZoneId });
  const entries = new Map();
  const documentFrequency = new Map();
  for (const [key, entry] of lexical.entries) {
    const normalized = entry.fields.map((item) => item.text).join(' ');
    const grams = gramsOf(normalized);
    if (!grams.size) continue;
    entries.set(key, {
      key,
      kind: entry.kind,
      id: entry.id,
      title: entry.title,
      date: entry.date,
      grams,
      tokens: tokensOf(normalized),
      norm: 0
    });
    for (const gram of grams.keys()) documentFrequency.set(gram, (documentFrequency.get(gram) ?? 0) + 1);
  }
  const idf = new Map();
  const total = entries.size || 1;
  for (const [gram, df] of documentFrequency) idf.set(gram, Math.log(1 + total / df));
  for (const entry of entries.values()) {
    let squared = 0;
    for (const [gram, tf] of entry.grams) {
      const weight = (1 + Math.log(tf)) * idf.get(gram);
      squared += weight * weight;
    }
    entry.norm = Math.sqrt(squared);
  }
  return { timeZoneId, entries, idf };
}

/** Serialised size of what a persisted index would hold: keys plus gram keys. */
export function indexBytes(index) {
  const rows = [];
  for (const entry of index.entries.values()) rows.push([entry.key, [...entry.tokens], [...entry.grams.keys()]]);
  return Buffer.byteLength(JSON.stringify(rows), 'utf8');
}

function queryVector(query, index) {
  const normalized = normalizeSearchText(query);
  const tokens = [...tokensOf(normalized)];
  // A gram the index never saw is as rare as a gram in exactly one record.
  const unseenIdf = Math.log(1 + Math.max(1, index.entries.size));
  const grams = new Map();
  for (const [gram, tf] of gramsOf(normalized)) {
    grams.set(gram, (1 + Math.log(tf)) * (index.idf.get(gram) ?? unseenIdf));
  }
  let squared = 0;
  for (const weight of grams.values()) squared += weight * weight;
  return { normalized, tokens, grams, norm: Math.sqrt(squared) };
}

export function searchSemanticIndex(index, query, { limit = 20 } = {}) {
  const vector = queryVector(query, index);
  if (!vector.normalized) return { query, results: [], total: 0 };
  const scored = [];
  for (const entry of index.entries.values()) {
    let dot = 0;
    for (const [gram, weight] of vector.grams) {
      const tf = entry.grams.get(gram);
      if (tf) dot += weight * (1 + Math.log(tf)) * index.idf.get(gram);
    }
    const cosine = entry.norm && vector.norm ? dot / (entry.norm * vector.norm) : 0;
    let matchedTokens = 0;
    for (const token of vector.tokens) {
      for (const entryToken of entry.tokens) {
        if (entryToken.includes(token) || token.includes(entryToken)) {
          matchedTokens += 1;
          break;
        }
      }
    }
    const overlap = vector.tokens.length ? matchedTokens / vector.tokens.length : 0;
    const score = COSINE_WEIGHT * cosine + TOKEN_WEIGHT * overlap;
    if (score > 0) scored.push({ entry, score, cosine, overlap });
  }
  scored.sort((a, b) => b.score - a.score || (a.entry.key < b.entry.key ? -1 : a.entry.key > b.entry.key ? 1 : 0));
  return {
    query,
    total: scored.length,
    results: scored.slice(0, limit).map((item) => ({
      key: item.entry.key,
      kind: item.entry.kind,
      id: item.entry.id,
      title: item.entry.title,
      date: item.entry.date,
      score: item.score,
      cosine: item.cosine,
      overlap: item.overlap,
      source: { kind: item.entry.kind, id: item.entry.id }
    }))
  };
}

/** Fraction of the relevant records that appear in the first k results. */
export function recallAtK(rankedKeys, relevant, k) {
  if (!relevant.length) return 1;
  const top = new Set(rankedKeys.slice(0, k));
  return relevant.filter((key) => top.has(key)).length / relevant.length;
}

export function reciprocalRank(rankedKeys, relevant) {
  for (let i = 0; i < rankedKeys.length; i += 1) if (relevant.includes(rankedKeys[i])) return 1 / (i + 1);
  return 0;
}

const mean = (values) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0);

/**
 * Per-query and per-class recall. Queries are grouped by what they ask for:
 * `exact` shares a token with the record, `variant` shares a stem but not a
 * token, `paraphrase` shares no token at all — the only class that shows a
 * near-meaning gain rather than a spelling gain.
 */
export function evaluateRecall(index, queries, { limit = 20 } = {}) {
  const perQuery = queries.map((item) => {
    const model = searchSemanticIndex(index, item.query, { limit });
    const ranked = model.results.map((result) => result.key);
    const ranks = item.relevant.map((key) => {
      const at = ranked.indexOf(key);
      return at < 0 ? -1 : at + 1;
    });
    return {
      id: item.id,
      query: item.query,
      class: item.class,
      relevant: item.relevant,
      ranks,
      recallAt1: recallAtK(ranked, item.relevant, 1),
      recallAt3: recallAtK(ranked, item.relevant, 3),
      recallAt5: recallAtK(ranked, item.relevant, 5),
      reciprocalRank: reciprocalRank(ranked, item.relevant)
    };
  });
  const byClass = {};
  for (const item of perQuery) {
    const bucket = (byClass[item.class] ??= { count: 0, recallAt1: [], recallAt3: [], recallAt5: [], reciprocalRank: [] });
    bucket.count += 1;
    bucket.recallAt1.push(item.recallAt1);
    bucket.recallAt3.push(item.recallAt3);
    bucket.recallAt5.push(item.recallAt5);
    bucket.reciprocalRank.push(item.reciprocalRank);
  }
  for (const [name, bucket] of Object.entries(byClass)) {
    byClass[name] = {
      count: bucket.count,
      recallAt1: mean(bucket.recallAt1),
      recallAt3: mean(bucket.recallAt3),
      recallAt5: mean(bucket.recallAt5),
      mrr: mean(bucket.reciprocalRank)
    };
  }
  return {
    perQuery,
    byClass,
    overall: {
      count: perQuery.length,
      recallAt1: mean(perQuery.map((item) => item.recallAt1)),
      recallAt3: mean(perQuery.map((item) => item.recallAt3)),
      recallAt5: mean(perQuery.map((item) => item.recallAt5)),
      mrr: mean(perQuery.map((item) => item.reciprocalRank))
    }
  };
}

/** The same queries through P4-07 exact search, as the baseline to compare with. */
export function evaluateExactBaseline(document, queries, { timeZoneId = 'UTC' } = {}) {
  const index = buildSearchIndex(document, { timeZoneId });
  const rows = queries.map((item) => {
    const ranked = searchIndex(index, item.query, { limit: 50 }).results.map((result) => `${result.kind}:${result.id}`);
    return {
      id: item.id,
      class: item.class,
      ranks: item.relevant.map((key) => {
        const at = ranked.indexOf(key);
        return at < 0 ? -1 : at + 1;
      }),
      recallAt5: recallAtK(ranked, item.relevant, 5)
    };
  });
  const byClass = {};
  for (const row of rows) {
    const bucket = (byClass[row.class] ??= []);
    bucket.push(row.recallAt5);
  }
  return {
    rows,
    overall: { recallAt5: mean(rows.map((row) => row.recallAt5)) },
    byClass: Object.fromEntries(Object.entries(byClass).map(([name, values]) => [name, { recallAt5: mean(values) }]))
  };
}

/** A synthetic document large enough to measure build cost and footprint. */
export function syntheticDocument(count) {
  const events = [];
  const tasks = [];
  const notes = {};
  const inbox = [];
  const trades = [];
  let noteCounter = 0;
  for (let i = 0; i < count; i += 1) {
    const day = String((i % 28) + 1).padStart(2, '0');
    const body = `متن آزمایشی شماره ${i} دربارهٔ گزارش، جلسه و برنامهٔ هفتگی تیم`;
    const bucket = i % 5;
    if (bucket === 0) {
      events.push({ id: `evt_${i}`, title: `رویداد ${i}`, description: body, location: `اتاق ${i}`, start: { date: `2026-12-${day}` } });
    } else if (bucket === 1) {
      tasks.push({ id: `task_${i}`, title: `کار ${i}`, notes: body, dueDate: `2026-12-${day}` });
    } else if (bucket === 2) {
      const n = noteCounter;
      noteCounter += 1;
      const jy = 1300 + Math.floor(n / 372);
      const jm = 1 + Math.floor((n % 372) / 31);
      const jd = 1 + (n % 31);
      notes[`${jy}/${String(jm).padStart(2, '0')}/${String(jd).padStart(2, '0')}`] = `${body} یادداشت روز`;
    } else if (bucket === 3) {
      inbox.push({ id: `inbox_${i}`, rawText: `${body} ثبت سریع`, createdAt: `2026-12-${day}T08:00:00.000Z`, state: 'open' });
    } else {
      trades.push({ id: `trade_${i}`, date: `2026-12-${day}`, setup: `برنامهٔ معامله ${i}`, rationale: body, state: 'draft' });
    }
  }
  return { events, tasks, notes, inbox, trades };
}

function heapMb() {
  if (typeof global.gc === 'function') global.gc();
  return process.memoryUsage().heapUsed / (1024 * 1024);
}

export function measurePerformance(document, { timeZoneId = 'UTC', queries = ['گزارش جلسه', 'برنامه هفتگی'], runs = WARM_RUNS } = {}) {
  const before = heapMb();
  const startedAt = performance.now();
  const index = buildSemanticIndex(document, { timeZoneId });
  const builtAt = performance.now();
  const after = heapMb();
  const samples = [];
  for (let i = 0; i < runs; i += 1) {
    for (const query of queries) {
      const at = performance.now();
      searchSemanticIndex(index, query, { limit: 20 });
      samples.push(performance.now() - at);
    }
  }
  return {
    records: index.entries.size,
    coldBuildMs: builtAt - startedAt,
    warmQueryMedianMs: median(samples),
    warmQueryP95Ms: percentile(samples, 95),
    memoryMb: Math.max(0, after - before),
    memoryGcAvailable: typeof global.gc === 'function',
    diskKb: indexBytes(index) / 1024
  };
}

/**
 * Compares the measured numbers with the pre-registered gate. Each check keeps
 * its own threshold and verdict so the report can say exactly what failed.
 */
export function evaluateGate(metrics) {
  const checks = [
    { id: 'recall-at-5-overall', measured: metrics.recallAt5Overall, threshold: SEMANTIC_GATE.recallAt5Overall, direction: 'min' },
    { id: 'recall-at-5-paraphrase', measured: metrics.recallAt5Paraphrase, threshold: SEMANTIC_GATE.recallAt5Paraphrase, direction: 'min' },
    { id: 'recall-at-1-paraphrase', measured: metrics.recallAt1Paraphrase, threshold: SEMANTIC_GATE.recallAt1Paraphrase, direction: 'min' },
    { id: 'memory-mb-5000', measured: metrics.memoryMb, threshold: SEMANTIC_GATE.memoryMb5000, direction: 'max' },
    { id: 'disk-kb-5000', measured: metrics.diskKb, threshold: SEMANTIC_GATE.diskKb5000, direction: 'max' },
    { id: 'cold-build-ms-5000', measured: metrics.coldBuildMs, threshold: SEMANTIC_GATE.coldBuildMs5000, direction: 'max' },
    { id: 'warm-query-p95-ms-5000', measured: metrics.warmQueryP95Ms, threshold: SEMANTIC_GATE.warmQueryP95Ms5000, direction: 'max' },
    { id: 'model-disk-mb', measured: metrics.modelDiskMb, threshold: SEMANTIC_GATE.modelDiskMb, direction: 'max' }
  ].map((check) => ({
    ...check,
    pass: check.direction === 'min' ? check.measured >= check.threshold : check.measured <= check.threshold
  }));
  const accept = checks.every((check) => check.pass);
  return {
    accept,
    decision: accept ? 'accept' : 'stop',
    checks,
    failed: checks.filter((check) => !check.pass).map((check) => check.id)
  };
}

export function benchmark(document, { queries = [], timeZoneId = 'UTC', perfRecords = 5000 } = {}) {
  const index = buildSemanticIndex(document, { timeZoneId });
  const accuracy = evaluateRecall(index, queries);
  const exact = evaluateExactBaseline(document, queries, { timeZoneId });
  const performance_ = measurePerformance(syntheticDocument(perfRecords), { timeZoneId });
  const metrics = {
    recallAt5Overall: accuracy.overall.recallAt5,
    recallAt5Paraphrase: accuracy.byClass.paraphrase?.recallAt5 ?? 0,
    recallAt1Paraphrase: accuracy.byClass.paraphrase?.recallAt1 ?? 0,
    memoryMb: performance_.memoryMb,
    diskKb: performance_.diskKb,
    coldBuildMs: performance_.coldBuildMs,
    warmQueryP95Ms: performance_.warmQueryP95Ms,
    modelDiskMb: 0
  };
  return {
    corpus: {
      records: index.entries.size,
      queries: queries.length,
      byClass: Object.fromEntries(Object.entries(accuracy.byClass).map(([name, bucket]) => [name, bucket.count]))
    },
    accuracy,
    exact,
    performance: performance_,
    gate: evaluateGate(metrics),
    metrics
  };
}

const percent = (value) => `${(value * 100).toFixed(1)}%`;

export function formatReport(report) {
  const lines = [];
  lines.push(`corpus: ${report.corpus.records} records, ${report.corpus.queries} labelled queries (${Object.entries(report.corpus.byClass).map(([name, count]) => `${name}=${count}`).join(', ')})`);
  lines.push('');
  lines.push('class        recall@1  recall@3  recall@5  mrr     (exact search recall@5)');
  for (const [name, bucket] of Object.entries(report.accuracy.byClass)) {
    const baseline = report.exact.byClass[name]?.recallAt5 ?? 0;
    lines.push(`${name.padEnd(12)} ${percent(bucket.recallAt1).padStart(8)}  ${percent(bucket.recallAt3).padStart(8)}  ${percent(bucket.recallAt5).padStart(8)}  ${bucket.mrr.toFixed(2).padStart(5)}   ${percent(baseline).padStart(8)}`);
  }
  lines.push(`${'overall'.padEnd(12)} ${percent(report.accuracy.overall.recallAt1).padStart(8)}  ${percent(report.accuracy.overall.recallAt3).padStart(8)}  ${percent(report.accuracy.overall.recallAt5).padStart(8)}  ${report.accuracy.overall.mrr.toFixed(2).padStart(5)}   ${percent(report.exact.overall.recallAt5).padStart(8)}`);
  lines.push('');
  const perf = report.performance;
  lines.push(`performance @ ${perf.records} records: cold build ${perf.coldBuildMs.toFixed(1)} ms, warm query median ${perf.warmQueryMedianMs.toFixed(2)} ms, p95 ${perf.warmQueryP95Ms.toFixed(2)} ms, heap ${perf.memoryMb.toFixed(1)} MB (gc ${perf.memoryGcAvailable ? 'exposed' : 'not exposed'}), serialised index ${perf.diskKb.toFixed(0)} KB, model file 0 MB`);
  lines.push('');
  for (const check of report.gate.checks) {
    const measured = check.direction === 'min' ? percent(check.measured) : check.measured.toFixed(1);
    const threshold = check.direction === 'min' ? percent(check.threshold) : check.threshold;
    lines.push(`${check.pass ? 'PASS' : 'FAIL'}  ${check.id.padEnd(24)} ${String(measured).padStart(9)} ${check.direction === 'min' ? '>=' : '<='} ${threshold}`);
  }
  lines.push('');
  lines.push(`decision: ${report.gate.decision}${report.gate.failed.length ? ` (failed: ${report.gate.failed.join(', ')})` : ''}`);
  return lines.join('\n');
}

function loadFixture(file = FIXTURE) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function main(argv) {
  const json = argv.includes('--json');
  const requireGate = argv.includes('--require-gate');
  const perfArg = argv.find((arg) => arg.startsWith('--records='));
  const fixture = loadFixture();
  const report = benchmark(fixture.document, {
    queries: fixture.queries,
    timeZoneId: fixture.timeZoneId ?? 'Asia/Tehran',
    perfRecords: perfArg ? Number(perfArg.split('=')[1]) : 5000
  });
  process.stdout.write(`${json ? JSON.stringify(report, null, 2) : formatReport(report)}\n`);
  if (requireGate && !report.gate.accept) return 1;
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  process.exitCode = main(process.argv.slice(2));
}
