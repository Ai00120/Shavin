// Deterministic before/after benchmark for the repaint gates (P3).
//
// The browser perf profile (scripts/perf-profile.mjs) measures the real DOM in
// Chromium. This script measures the *policy* the gates implement, deterministically
// and with no DOM and no browser, so the before/after is repeatable anywhere:
//
//   - "before" is the old policy: every refresh rebuilds the stage tree.
//   - "after"  is the gated policy: a refresh rebuilds the tree only when the
//     signature of the state that feeds its DOM changes.
//
// The stage tree is represented by the node-construction work a month grid
// actually does (42 day buttons, each with a handful of children). That is the
// dominant cost the gate removes; the signature cost is measured with the real
// pure functions from ui/render-cache.js. The numbers are policy-level: they
// show the work eliminated, not a Chromium render measurement.
//
//   node scripts/perf-gate.mjs
//   node scripts/perf-gate.mjs --runs 20 --out docs/evidence/perf-gate.json
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  createRenderGate, stageSignature, panelSignature
} from '../src/ShavinCalendar.App/Web/js/ui/render-cache.js';

const args = process.argv.slice(2);
const argValue = (name, fallback = null) => {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const RUNS = Number(argValue('--runs', '20'));
const OUT = argValue('--out', null);

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const round = (value) => Math.round(value * 100) / 100;

/** A synthetic controller state. `popupISO` mirrors the controller's accessor. */
function makeState(overrides = {}) {
  return {
    viewMode: 'month',
    selectedISO: '2026-01-01',
    todayISO: '2026-01-01',
    viewYear: 2026,
    viewMonth: 1,
    version: 1,
    searchQuery: '',
    searchFilters: { category: null, priority: null },
    taskFilters: { status: '', priority: '' },
    prefs: {
      firstDayOfWeek: 1, weekNumbers: false, showHolidays: true, timeZoneId: 'UTC',
      uiLocale: 'fa', numberingSystem: 'arabext', tradingSessions: [], capacityParams: null
    },
    _activityAnchor: '2026-01-01', _activityDays: 30,
    _reviewAnchor: '2026-01-01', _reportAnchor: '2026-01-01',
    _preview: null, _nowNextMinute: null,
    popupISO: () => '2026-01-01',
    ...overrides
  };
}

/**
 * The work a month-grid rebuild does, without a DOM: 42 day buttons, each with
 * a date line, a gregorian line, a chip and a dot. This is the construction the
 * gate skips when the signature is unchanged, so measuring it is a faithful
 * stand-in for the DOM work eliminated.
 */
function buildMonthGrid() {
  const root = { tag: 'div', class: 'month-view', children: [] };
  for (let i = 0; i < 42; i += 1) {
    root.children.push({
      tag: 'button',
      class: 'day',
      children: [
        { tag: 'span', class: 'num', text: String(i + 1) },
        { tag: 'span', class: 'greg', text: 'g' },
        { tag: 'span', class: 'day-events', children: [] },
        { tag: 'span', class: 'dots', children: [] }
      ]
    });
  }
  return root;
}

/**
 * A representative refresh workload. Each entry is a refresh trigger and the
 * state the controller would hold when it fires. Most triggers (clock ticks,
 * focus heartbeats, reminder polls, document saves that only bump the version
 * of unrelated data) do not change the stage; a selection change and a
 * navigation do.
 */
function workload() {
  const events = [];
  let state = makeState();
  // Warm-up paint.
  events.push(['warmup', state]);
  // 12 no-op refreshes: clock ticks / heartbeats / reminder polls.
  for (let i = 0; i < 12; i += 1) events.push([`noop-${i}`, state]);
  // A document save (version bump) — rebuilds.
  events.push(['save', makeState({ version: 2 })]);
  // More no-op refreshes after the save.
  for (let i = 0; i < 4; i += 1) events.push([`noop-after-save-${i}`, state = makeState({ version: 2 })]);
  // A selection change — rebuilds.
  events.push(['select', makeState({ version: 2, selectedISO: '2026-01-05' })]);
  state = makeState({ version: 2, selectedISO: '2026-01-05' });
  // More no-ops.
  for (let i = 0; i < 6; i += 1) events.push([`noop-${i}`, state]);
  // A month navigation — rebuilds.
  events.push(['navigate', makeState({ version: 2, selectedISO: '2026-01-05', viewMonth: 2 })]);
  state = makeState({ version: 2, selectedISO: '2026-01-05', viewMonth: 2 });
  for (let i = 0; i < 6; i += 1) events.push([`noop-${i}`, state]);
  return events;
}

function runPolicy(gated) {
  const events = workload();
  const gate = createRenderGate();
  let rebuilds = 0;
  let nodes = 0;
  for (const [_, state] of events) {
    let rebuilt = true;
    if (gated) {
      rebuilt = gate.shouldRebuild('stage', stageSignature(state));
      // The panel is rebuilt on the same triggers the stage is; count it too.
      gate.shouldRebuild('panel', panelSignature(state));
    }
    if (rebuilt) {
      buildMonthGrid();
      rebuilds += 1;
      // Count the nodes the build produced, as a stand-in for DOM work.
      nodes += 42 * 4 + 1;
    }
  }
  return { rebuilds, nodes, events: events.length };
}

function timePolicy(gated, runs) {
  const times = [];
  for (let i = 0; i < runs; i += 1) {
    const start = process.hrtime.bigint();
    runPolicy(gated);
    times.push(Number(process.hrtime.bigint() - start) / 1e6);
  }
  return median(times);
}

const before = runPolicy(false);
const after = runPolicy(true);
const beforeMs = timePolicy(false, RUNS);
const afterMs = timePolicy(true, RUNS);

// Signature overhead: the gate's own cost per refresh, measured with the real
// pure functions, so the "after" number is not hiding a tax.
const sigStart = process.hrtime.bigint();
for (let i = 0; i < 10000; i += 1) {
  stageSignature(makeState({ version: 1 + (i % 3) }));
  panelSignature(makeState({ version: 1 + (i % 3) }));
}
const sigMsPerThousand = Number(process.hrtime.bigint() - sigStart) / 1e6 / 10;

const result = {
  profile: 'P3 repaint-gate policy (deterministic, no DOM)',
  method: 'scripts/perf-gate.mjs: the old policy rebuilds the stage tree on every refresh; the gated policy rebuilds only when stageSignature changes. The stage tree is a 42-button month grid built as plain objects.',
  environment: { node: process.version, platform: process.platform, arch: process.arch, runs: RUNS },
  workload: { events: before.events },
  before: {
    stageRebuilds: before.rebuilds,
    nodesBuilt: before.nodes,
    medianMs: round(beforeMs)
  },
  after: {
    stageRebuilds: after.rebuilds,
    nodesBuilt: after.nodes,
    medianMs: round(afterMs)
  },
  signatureOverhead: { msPer1000Refreshes: round(sigMsPerThousand) },
  reduction: {
    rebuilds: `${before.rebuilds} -> ${after.rebuilds} (${round((1 - after.rebuilds / before.rebuilds) * 100)}% fewer)`,
    nodes: `${before.nodes} -> ${after.nodes} (${round((1 - after.nodes / before.nodes) * 100)}% fewer)`,
    medianMs: `${round(beforeMs)} -> ${round(afterMs)} ms (${round((1 - afterMs / beforeMs) * 100)}% faster)`
  }
};

console.log(`\n== Shavin repaint-gate policy (P3) ==`);
console.log(`env: node ${process.version}, ${process.platform}/${process.arch}, ${RUNS} runs (median)`);
console.log(`workload: ${before.events} refresh triggers (clock ticks, saves, selections, navigations)`);
console.log(`\n-- before (always rebuild) --`);
console.log(`stage rebuilds: ${before.rebuilds}   nodes built: ${before.nodes}   median: ${round(beforeMs)} ms`);
console.log(`-- after (gated) --`);
console.log(`stage rebuilds: ${after.rebuilds}   nodes built: ${after.nodes}   median: ${round(afterMs)} ms`);
console.log(`\nreduction: ${result.reduction.rebuilds} | ${result.reduction.nodes} | ${result.reduction.medianMs}`);
console.log(`gate overhead: ${round(sigMsPerThousand)} ms per 1000 refreshes (signature + panel signature)`);

if (OUT) {
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, `${JSON.stringify(result, null, 2)}\n`);
}
