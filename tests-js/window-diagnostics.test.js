// SHV-15: the reported instability is a refused native drag plus a rapid
// Normal/Maximized sequence. The host now logs both as bounded, content-free
// lines, so the sequence can be checked instead of described. These cases pin
// the checker against the reported log shape and against the covered one; the
// Windows harness runs the same checker on a real log.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { WINDOW_LOG_LIMITS, analyzeWindowLog, parseWindowLog } from '../scripts/window-log-check.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const fixture = (name) => fs.readFileSync(path.join(ROOT, 'tests-js/fixtures/window-log', name), 'utf8');

test('the reported sequence is detected: a refused drag changed the presentation twice', () => {
  const report = analyzeWindowLog(fixture('reported-instability.log'));

  assert.equal(report.ok, false);
  const kinds = report.problems.map((problem) => problem.kind);
  assert.ok(kinds.includes('presentation-changed-on-refused-drag'), 'the refused-drag round trip is named');
  assert.ok(kinds.includes('oscillation'), 'the rapid Normal/Maximized sequence is named');
  const refused = report.problems.find((problem) => problem.kind === 'presentation-changed-on-refused-drag');
  assert.equal(refused.code, '0000');
  assert.equal(refused.reason, 'button-released');
  assert.equal(refused.from, 'maximized');
  assert.equal(refused.to, 'maximized');
  assert.ok(refused.transitions >= 2);
});

test('the covered transitions are accepted', () => {
  const report = analyzeWindowLog(fixture('covered-transitions.log'));

  assert.deepEqual(report.problems, []);
  assert.equal(report.ok, true);
  // A fast dock press that was already over is still refused, and the refusal
  // is the only event: it never produced a presentation change.
  assert.equal(report.refusals, 1);
  assert.ok(report.transitions >= 6);
});

test('a refusal followed by a real move is not a defect', () => {
  const log = [
    '[2026-12-29T21:00:00.0000000+03:30] [WARN] Native window drag was refused. Code=0000; Reason=button-released; Mode=dock; Presentation=normal; Box=10,10,140x64',
    '[2026-12-29T21:00:01.0000000+03:30] [INFO] Window state changed. Source=host; From=normal; To=maximized; Minimized=False; Repeats=1; Mode=full; Presentation=maximized; Box=0,0,1920x1040',
    '[2026-12-29T21:00:01.1000000+03:30] [INFO] Native window drag completed. Moved=True; Mode=full; Presentation=normal; Box=240,160,1100x780',
    '[2026-12-29T21:00:01.2000000+03:30] [INFO] Window state changed. Source=native; From=maximized; To=normal; Minimized=False; Repeats=2; Mode=full; Presentation=normal; Box=240,160,1100x780'
  ].join('\n');

  assert.deepEqual(analyzeWindowLog(log).problems, []);
});

test('a slow maximize and restore is a user action, not an oscillation', () => {
  const log = [
    '[2026-12-29T21:00:00.0000000+03:30] [INFO] Window state changed. Source=native; From=normal; To=maximized; Minimized=False; Repeats=1; Mode=full; Presentation=maximized; Box=0,0,1920x1040',
    '[2026-12-29T21:05:00.0000000+03:30] [INFO] Window state changed. Source=native; From=maximized; To=normal; Minimized=False; Repeats=1; Mode=full; Presentation=normal; Box=240,160,1100x780',
    '[2026-12-29T21:05:01.0000000+03:30] [INFO] Window state changed. Source=native; From=normal; To=maximized; Minimized=False; Repeats=2; Mode=full; Presentation=maximized; Box=0,0,1920x1040'
  ].join('\n');

  assert.deepEqual(analyzeWindowLog(log).problems, []);
});

test('references outside the window format are ignored instead of guessed', () => {
  const text = fixture('covered-transitions.log') +
    '\n2026-12-29 21:00:00 INFO Window state changed. Source=native; From=normal; To=maximized' +
    '\n[2026-12-29T21:00:00.0000000+03:30] [INFO] Something else entirely; Note=Do not index calendar content';

  const report = analyzeWindowLog(text);
  assert.equal(report.ok, true);
  assert.equal(report.problems.length, 0);
});

test('the parser reads only the fields it declares', () => {
  const [entry] = parseWindowLog(
    '[2026-12-29T21:00:00.0000000+03:30] [WARN] Native window drag was refused. Code=0000; Reason=fullscreen; Mode=full; Presentation=maximized; Box=0,0,1920x1040');

  assert.deepEqual(Object.keys(entry).sort(), ['at', 'code', 'kind', 'mode', 'presentation', 'reason']);
  assert.equal(entry.kind, 'refused');
  assert.equal(entry.reason, 'fullscreen');
  assert.equal(entry.mode, 'full');
  assert.equal(entry.presentation, 'maximized');
  assert.equal(Number.isFinite(entry.at), true);
});

test('the limits are the ones the host uses', () => {
  // Mirrors WindowTransitionTracker / WindowEventCounter in Core.
  assert.equal(WINDOW_LOG_LIMITS.flapWindowMs, 2000);
  assert.equal(WINDOW_LOG_LIMITS.flapThreshold, 4);
  const core = fs.readFileSync(path.join(ROOT, 'src/ShavinCalendar.Core/WindowInteraction.cs'), 'utf8');
  assert.match(core, new RegExp(`FlapWindowMs = ${WINDOW_LOG_LIMITS.flapWindowMs};`));
  assert.match(core, new RegExp(`FlapThreshold = ${WINDOW_LOG_LIMITS.flapThreshold};`));
  assert.match(core, new RegExp(`DefaultWindowMs = ${WINDOW_LOG_LIMITS.refusalBurstWindowMs};`));
  assert.match(core, new RegExp(`DefaultThreshold = ${WINDOW_LOG_LIMITS.refusalBurstThreshold};`));
});
