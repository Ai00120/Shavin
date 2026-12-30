#!/usr/bin/env node
// Bounded analysis of the native window log (SHV-15).
//
// The reported instability is a `Native window drag was refused. Code=0000`
// event together with a rapid Normal/Maximized sequence. Both are recorded by
// the host as content-free lines (state names, result codes, numeric geometry),
// so the same lines can be checked instead of described: this script reads a
// real log and reports a repeat or a presentation change that a refused drag
// caused. It never prints calendar content and only reads the fields it knows.
//
// The parser is also the assertion layer of
// scripts/windows/Invoke-WindowScenarios.ps1, so a Windows run is judged by the
// same rules as the fixtures in tests-js/fixtures/window-log/.
//
// Usage:
//   node scripts/window-log-check.mjs <logfile> [--json <out.json>] [--quiet]
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

export const WINDOW_LOG_LIMITS = Object.freeze({
  // Mirrors WindowTransitionTracker.FlapWindowMs / FlapThreshold in Core.
  flapWindowMs: 2000,
  flapThreshold: 4,
  // A refusal and the presentation change it caused land in the same gesture.
  refusedDragWindowMs: 1500,
  // Mirrors WindowEventCounter.DefaultWindowMs / DefaultThreshold in Core.
  refusalBurstWindowMs: 10000,
  refusalBurstThreshold: 5
});

const LINE_PATTERN = /^\[(?<at>[^\]]+)\] \[(?<level>[A-Z]+)\] (?<message>.*)$/;
const REFUSAL_PATTERN = /^Native window drag was refused\. Code=(?<code>\d{4}); Reason=(?<reason>[a-z-]+); Mode=(?<mode>[a-z]+); Presentation=(?<presentation>[a-z]+);/;
const COMPLETED_PATTERN = /^Native window drag completed\. Moved=(?<moved>True|False);/;
const CANCELLED_PATTERN = /^Native window drag was cancelled\./;
const STATE_PATTERN = /^Window state changed\. Source=(?<source>[a-z]+); From=(?<from>[a-z]+); To=(?<to>[a-z]+); Minimized=(?<minimized>True|False); Repeats=(?<repeats>\d+); Mode=(?<mode>[a-z]+);/;
const REPEATING_PATTERN = /^Window state is repeating\./;

function parseTime(line) {
  const parsed = Date.parse(line.at);
  return Number.isFinite(parsed) ? parsed : null;
}

// Parses only the lines this module understands; anything else is ignored, so a
// log with unrelated entries is still readable.
export function parseWindowLog(text) {
  const entries = [];
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const match = LINE_PATTERN.exec(raw);
    if (!match) continue;
    const message = match.groups.message;
    const at = parseTime({ at: match.groups.at });
    const state = STATE_PATTERN.exec(message);
    if (state) {
      entries.push({
        kind: 'state',
        at,
        source: state.groups.source,
        from: state.groups.from,
        to: state.groups.to,
        mode: state.groups.mode,
        minimized: state.groups.minimized === 'True',
        repeats: Number(state.groups.repeats)
      });
      continue;
    }
    const refusal = REFUSAL_PATTERN.exec(message);
    if (refusal) {
      entries.push({
        kind: 'refused',
        at,
        code: refusal.groups.code,
        reason: refusal.groups.reason,
        mode: refusal.groups.mode,
        presentation: refusal.groups.presentation
      });
      continue;
    }
    const completed = COMPLETED_PATTERN.exec(message);
    if (completed) {
      entries.push({ kind: 'completed', at, moved: completed.groups.moved === 'True' });
      continue;
    }
    if (CANCELLED_PATTERN.test(message)) {
      entries.push({ kind: 'cancelled', at });
      continue;
    }
    if (REPEATING_PATTERN.test(message)) entries.push({ kind: 'repeating', at });
  }
  return entries;
}

function alternatingRun(transitions, index, windowMs) {
  // The number of consecutive alternating Normal/Maximized moves ending at
  // `index`, each within `windowMs` of the one before it.
  let run = 1;
  for (let cursor = index; cursor > 0; cursor--) {
    const current = transitions[cursor];
    const previous = transitions[cursor - 1];
    if (current.from !== previous.to || current.to !== previous.from) break;
    if (Math.abs(current.at - previous.at) > windowMs) break;
    run++;
  }
  return run;
}

// Returns the findings the acceptance criteria are stated in: a repeated
// Normal/Maximized oscillation, and a presentation change that a refused drag
// caused (the reported sequence). A burst of refusals is a notice, not a defect.
export function analyzeWindowLog(text, limits = WINDOW_LOG_LIMITS) {
  const entries = parseWindowLog(text);
  const transitions = entries.filter((entry) => entry.kind === 'state');
  const refusals = entries.filter((entry) => entry.kind === 'refused');
  const problems = [];
  const notices = [];

  for (let index = 0; index < transitions.length; index++) {
    const run = alternatingRun(transitions, index, limits.flapWindowMs);
    if (run >= limits.flapThreshold) {
      problems.push({
        kind: 'oscillation',
        at: transitions[index].at,
        transitions: run,
        from: transitions[index].from,
        to: transitions[index].to
      });
      // One finding per episode: skip the rest of the run.
      index += run - 1;
    }
  }

  for (const refusal of refusals) {
    if (refusal.at === null) continue;
    const after = transitions.filter((entry) =>
      entry.at !== null && entry.at >= refusal.at && entry.at - refusal.at <= limits.refusedDragWindowMs);
    if (after.length < 2) continue;
    const first = after[0];
    const last = after[after.length - 1];
    // The reported signature: the surface and the presentation the refusal
    // found are the ones that flip, the window returns to exactly that
    // presentation, and no real move was completed in between.
    if (first.mode !== refusal.mode) continue;
    if (first.from !== refusal.presentation || last.to !== refusal.presentation) continue;
    const movedInBetween = entries.some((entry) =>
      entry.kind === 'completed' && entry.moved && entry.at !== null &&
      entry.at >= refusal.at && entry.at <= last.at);
    if (movedInBetween) continue;
    problems.push({
      kind: 'presentation-changed-on-refused-drag',
      at: refusal.at,
      code: refusal.code,
      reason: refusal.reason,
      from: first.from,
      to: last.to,
      transitions: after.length
    });
  }

  for (let index = 0; index < refusals.length; index++) {
    const burst = refusals.filter((entry) =>
      refusals[index].at !== null && entry.at !== null &&
      entry.at >= refusals[index].at && entry.at - refusals[index].at <= limits.refusalBurstWindowMs);
    if (burst.length >= limits.refusalBurstThreshold) {
      notices.push({ kind: 'refusal-burst', at: refusals[index].at, refusals: burst.length });
      index = refusals.indexOf(burst[burst.length - 1]);
    }
  }

  return {
    entries: entries.length,
    transitions: transitions.length,
    refusals: refusals.length,
    problems,
    notices,
    ok: problems.length === 0
  };
}

function main(argv) {
  const args = argv.slice(2);
  const jsonIndex = args.indexOf('--json');
  const jsonPath = jsonIndex >= 0 ? args[jsonIndex + 1] : null;
  const quiet = args.includes('--quiet');
  const logPath = args.find((arg, index) => !arg.startsWith('--') && (jsonIndex < 0 || index !== jsonIndex + 1));
  if (!logPath) {
    console.error('Usage: node scripts/window-log-check.mjs <logfile> [--json <out.json>] [--quiet]');
    process.exitCode = 2;
    return;
  }

  let text;
  try {
    text = fs.readFileSync(logPath, 'utf8');
  } catch (error) {
    console.error(`Cannot read ${logPath}: ${error.message}`);
    process.exitCode = 2;
    return;
  }

  const report = { log: path.basename(logPath), limits: WINDOW_LOG_LIMITS, ...analyzeWindowLog(text) };
  if (jsonPath) {
    fs.mkdirSync(path.dirname(path.resolve(jsonPath)), { recursive: true });
    fs.writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`);
  }
  if (!quiet) {
    console.log(
      `Window log: ${report.entries} entries, ${report.transitions} transitions, ` +
      `${report.refusals} refusals, ${report.problems.length} problems, ${report.notices.length} notices.`);
    for (const problem of report.problems) console.log(`FAIL ${JSON.stringify(problem)}`);
    for (const notice of report.notices) console.log(`NOTE ${JSON.stringify(notice)}`);
  }
  if (!report.ok) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) main(process.argv);
