// Focus session contract (P5-05 / FOC-01, FOC-02).  Every assertion runs on an
// injected clock: no test waits for real time, and the restart/crash policy is
// checked at the exact instants the policy talks about.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  startFocusSession, pauseFocusSession, resumeFocusSession, endFocusSession, touchFocusSession,
  focusElapsedMs, recoverFocusSession, appendFocusSession, focusDayProgress, focusHistory,
  normalizeFocusDocument, normalizeTargetMinutes, shouldMuteNotification, focusClockParts,
  createFocusDocument,
  FOCUS_HISTORY_MAX, FOCUS_TARGET_MINUTES_DEFAULT, FOCUS_TARGET_MINUTES_MIN, FOCUS_TARGET_MINUTES_MAX,
  FOCUS_RECOVERY_MAX_IDLE_MS, FOCUS_MUTED_NOTIFICATION_CATEGORIES
} from '../src/ShavinCalendar.App/Web/js/core/focus.js';
import {
  SCHEMA_VERSION, createDefaultData, upgradeData, validateData, serializeData,
  parseDataJson, defaultPreferences, normalizePreferences, describePreferenceIssues
} from '../src/ShavinCalendar.App/Web/js/core/storage.js';
import { STRINGS } from '../src/ShavinCalendar.App/Web/js/core/i18n.js';
import { ALL_VIEWS, isPrimary, viewForShortcut } from '../src/ShavinCalendar.App/Web/js/core/view-nav.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const T0 = Date.parse('2026-12-16T08:00:00.000Z');
const MINUTE = 60 * 1000;

test('elapsed time follows start, pause and resume exactly', () => {
  const started = startFocusSession({ now: T0, targetMinutes: 45 });
  assert.equal(started.state, 'running');
  assert.equal(started.targetMinutes, 45);
  assert.equal(focusElapsedMs(started, T0), 0);
  assert.equal(focusElapsedMs(started, T0 + 25 * MINUTE), 25 * MINUTE);

  const paused = pauseFocusSession(started, T0 + 25 * MINUTE);
  assert.equal(paused.state, 'paused');
  assert.equal(focusElapsedMs(paused, T0 + 25 * MINUTE), 25 * MINUTE);
  // Paused time never counts, however long the pause lasts.
  assert.equal(focusElapsedMs(paused, T0 + 5 * 60 * MINUTE), 25 * MINUTE);

  const resumed = resumeFocusSession(paused, T0 + 65 * MINUTE);
  assert.equal(resumed.state, 'running');
  assert.equal(resumed.pauses, 1);
  assert.equal(focusElapsedMs(resumed, T0 + 75 * MINUTE), 35 * MINUTE);

  const record = endFocusSession(resumed, { now: T0 + 75 * MINUTE });
  assert.equal(record.elapsedMs, 35 * MINUTE);
  assert.equal(record.endReason, 'ended');
  assert.equal(record.startedAt, new Date(T0).toISOString());
  assert.equal(record.endedAt, new Date(T0 + 75 * MINUTE).toISOString());
});

test('repeated pause/resume calls are no-ops and a backwards clock cannot subtract time', () => {
  const running = startFocusSession({ now: T0 });
  const paused = pauseFocusSession(running, T0 + 10 * MINUTE);
  assert.equal(pauseFocusSession(paused, T0 + 20 * MINUTE), paused, 'a paused session cannot be paused twice');
  assert.equal(resumeFocusSession(running, T0 + 20 * MINUTE), running, 'a running session cannot be resumed twice');
  assert.equal(focusElapsedMs(running, T0 - 60 * MINUTE), 0, 'a clock that moved back never yields negative time');
});

test('an ended session never changes its recorded elapsed time', () => {
  const session = startFocusSession({ now: T0 });
  const record = endFocusSession(session, { now: T0 + 40 * MINUTE });
  assert.equal(record.elapsedMs, 40 * MINUTE);
  assert.equal(focusElapsedMs(record, T0 + 400 * MINUTE), 40 * MINUTE, 'a history record is frozen');
  assert.equal(endFocusSession(null), null);
});

test('restart recovery pauses a running session at its last heartbeat, never adding downtime', () => {
  const running = startFocusSession({ now: T0 });
  const heartbeat = touchFocusSession(running, T0 + 12 * MINUTE);
  const restart = T0 + 3 * 60 * MINUTE;
  const result = recoverFocusSession(heartbeat, { now: restart });
  assert.equal(result.reason, 'recovered-running');
  assert.equal(result.ended, null);
  assert.equal(result.active.state, 'paused', 'the app was closed, so the session must not keep running');
  assert.equal(result.active.recovered, true);
  assert.equal(focusElapsedMs(result.active, restart), 12 * MINUTE, 'the closed hours are not elapsed time');
  assert.equal(focusElapsedMs(result.active, restart + 60 * MINUTE), 12 * MINUTE, 'recovered session is frozen until resumed');
});

test('restart recovery keeps a paused session paused and flags it', () => {
  const paused = pauseFocusSession(startFocusSession({ now: T0 }), T0 + 5 * MINUTE);
  const result = recoverFocusSession(paused, { now: T0 + 20 * MINUTE });
  assert.equal(result.reason, 'recovered-paused');
  assert.equal(result.active.state, 'paused');
  assert.equal(result.active.recovered, true);
  assert.equal(result.active.accumulatedMs, 5 * MINUTE);
});

test('a session idle past the recovery window is closed as stale at its last heartbeat', () => {
  const running = startFocusSession({ now: T0 });
  const heartbeat = touchFocusSession(running, T0 + 30 * MINUTE);
  const result = recoverFocusSession(heartbeat, { now: T0 + 30 * MINUTE + FOCUS_RECOVERY_MAX_IDLE_MS + MINUTE });
  assert.equal(result.reason, 'stale');
  assert.equal(result.active, null);
  assert.equal(result.ended.endReason, 'stale');
  assert.equal(result.ended.elapsedMs, 30 * MINUTE, 'only the time the app was alive is recorded');
  assert.equal(result.ended.endedAt, new Date(T0 + 30 * MINUTE).toISOString());
});

test('nothing to recover and an unreadable session are both handled explicitly', () => {
  assert.deepEqual(recoverFocusSession(null), { active: null, ended: null, reason: 'none' });
  const broken = recoverFocusSession({ state: 'running', startedAt: 'not-a-date' }, { now: T0 });
  assert.equal(broken.reason, 'stale');
  assert.equal(broken.active, null);
});

test('the daily target counts finished sessions and the live session of that day', () => {
  const focus = createFocusDocument();
  focus.targetMinutes = 60;
  focus.sessions.push(
    { id: 'a', startedAt: '2026-12-16T06:00:00.000Z', endedAt: '2026-12-16T06:30:00.000Z', elapsedMs: 30 * MINUTE, targetMinutes: 60, pauses: 0, endReason: 'ended' },
    { id: 'b', startedAt: '2026-12-15T06:00:00.000Z', endedAt: '2026-12-15T07:00:00.000Z', elapsedMs: 60 * MINUTE, targetMinutes: 60, pauses: 0, endReason: 'ended' }
  );
  focus.active = startFocusSession({ now: Date.parse('2026-12-16T09:00:00.000Z'), targetMinutes: 60 });

  const progress = focusDayProgress(focus, {
    date: '2026-12-16', timeZoneId: 'UTC', now: Date.parse('2026-12-16T09:10:00.000Z')
  });
  assert.equal(progress.totalMs, 40 * MINUTE, 'yesterday does not count towards today');
  assert.equal(progress.count, 2);
  assert.equal(progress.targetMs, 60 * MINUTE);
  assert.equal(progress.ratio, 40 / 60);

  const target = normalizeTargetMinutes(90);
  assert.equal(target, 90);
  assert.equal(normalizeTargetMinutes(FOCUS_TARGET_MINUTES_MIN - 1), undefined);
  assert.equal(normalizeTargetMinutes(FOCUS_TARGET_MINUTES_MAX + 1), undefined);
  assert.equal(normalizeTargetMinutes('90'), undefined, 'text is not silently coerced');
  assert.equal(normalizeTargetMinutes(undefined), undefined);
});

test('history groups sessions by their own local day, newest first', () => {
  const focus = createFocusDocument();
  focus.sessions.push(
    { id: 'a', startedAt: '2026-12-15T20:30:00.000Z', endedAt: '2026-12-15T21:00:00.000Z', elapsedMs: 30 * MINUTE, targetMinutes: 60, pauses: 1, endReason: 'ended' },
    { id: 'b', startedAt: '2026-12-16T08:00:00.000Z', endedAt: '2026-12-16T08:10:00.000Z', elapsedMs: 10 * MINUTE, targetMinutes: 60, pauses: 0, endReason: 'stale' }
  );
  const history = focusHistory(focus, { timeZoneId: 'UTC' });
  assert.deepEqual(history.days.map((day) => day.date), ['2026-12-16', '2026-12-15']);
  assert.equal(history.days[0].sessions[0].endReason, 'stale');
  assert.equal(history.days[1].totalMs, 30 * MINUTE);
  assert.equal(history.totalMs, 40 * MINUTE);
  // The same instant belongs to the next local day in Tehran (+03:30).
  assert.equal(focusHistory(focus, { timeZoneId: 'Asia/Tehran' }).days[0].date, '2026-12-16');
});

test('history is bounded and reports what it dropped instead of hiding it', () => {
  const focus = createFocusDocument();
  for (let index = 0; index < FOCUS_HISTORY_MAX; index += 1) {
    focus.sessions.push({
      id: `s${index}`, startedAt: '2026-12-16T08:00:00.000Z', endedAt: '2026-12-16T08:10:00.000Z',
      elapsedMs: MINUTE, targetMinutes: 60, pauses: 0, endReason: 'ended'
    });
  }
  const next = appendFocusSession(focus, {
    id: 'newest', startedAt: '2026-12-16T09:00:00.000Z', endedAt: '2026-12-16T09:10:00.000Z',
    elapsedMs: 2 * MINUTE, targetMinutes: 60, pauses: 0, endReason: 'ended'
  });
  assert.equal(next.sessions.length, FOCUS_HISTORY_MAX);
  assert.equal(next.sessions.at(-1).id, 'newest');
  assert.equal(next.sessions[0].id, 's1', 'the oldest session was the one dropped');
  assert.equal(next.truncatedSessions, 1);
  assert.equal(focusHistory(next, { timeZoneId: 'UTC' }).truncatedSessions, 1);
});

test('DND mutes only the defined reminder categories, only while a session is open', () => {
  assert.deepEqual([...FOCUS_MUTED_NOTIFICATION_CATEGORIES], ['reminder']);
  const running = startFocusSession({ now: T0 });
  const paused = pauseFocusSession(running, T0 + MINUTE);
  const ended = endFocusSession(running, { now: T0 + MINUTE });

  assert.equal(shouldMuteNotification('reminder', { session: running, dndEnabled: true }), true);
  assert.equal(shouldMuteNotification('reminder', { session: paused, dndEnabled: true }), true, 'a paused session is still open');
  assert.equal(shouldMuteNotification('reminder', { session: ended, dndEnabled: true }), false);
  assert.equal(shouldMuteNotification('reminder', { session: null, dndEnabled: true }), false);
  assert.equal(shouldMuteNotification('reminder', { session: running, dndEnabled: false }), false);
  // Everything that is not the reminder delivery stays untouched.
  for (const category of ['system', 'error', 'toast', 'update', 'reminder-click']) {
    assert.equal(shouldMuteNotification(category, { session: running, dndEnabled: true }), false, category);
  }
});

test('the clock parts are ASCII and never negative', () => {
  assert.deepEqual(focusClockParts(0), { hours: 0, minutes: 0, seconds: 0 });
  assert.deepEqual(focusClockParts(65 * MINUTE + 7000), { hours: 1, minutes: 5, seconds: 7 });
  assert.deepEqual(focusClockParts(-5000), { hours: 0, minutes: 0, seconds: 0 });
});

test('a v3 document without a focus section loads with defaults and stays v3', () => {
  const legacy = {
    schemaVersion: 3, notes: {}, events: [], tasks: [],
    preferences: { uiLocale: 'fa', timeZoneId: 'Asia/Tehran' }
  };
  const upgraded = upgradeData(legacy);
  assert.equal(upgraded.schemaVersion, SCHEMA_VERSION);
  assert.deepEqual(upgraded.focus, { targetMinutes: FOCUS_TARGET_MINUTES_DEFAULT, sessions: [], active: null, truncatedSessions: 0 });
  assert.equal(validateData(upgraded).ok, true);
  assert.doesNotThrow(() => serializeData(upgraded));
  assert.equal(JSON.parse(serializeData(upgraded)).focus.sessions.length, 0);
});

test('focus survives a save/load round-trip with the open session intact', () => {
  const data = createDefaultData();
  data.focus.targetMinutes = 90;
  data.focus.active = startFocusSession({ now: T0, targetMinutes: 90 });
  data.focus.sessions.push({
    id: 'done', startedAt: '2026-12-15T08:00:00.000Z', endedAt: '2026-12-15T08:20:00.000Z',
    elapsedMs: 20 * MINUTE, targetMinutes: 90, pauses: 2, endReason: 'ended'
  });
  const restored = upgradeData(parseDataJson(serializeData(data)));
  assert.equal(restored.focus.targetMinutes, 90);
  assert.equal(restored.focus.active.id, data.focus.active.id);
  assert.equal(restored.focus.active.state, 'running');
  assert.equal(restored.focus.sessions[0].elapsedMs, 20 * MINUTE);
  assert.equal(validateData(restored).ok, true);
});

test('a damaged focus section is quarantined, never fatal and never invented', () => {
  const raw = {
    schemaVersion: 3, notes: {}, events: [], tasks: [],
    focus: {
      targetMinutes: 99999,
      sessions: [
        { id: 'ok', startedAt: '2026-12-16T08:00:00.000Z', endedAt: '2026-12-16T08:30:00.000Z', elapsedMs: 1800000 },
        { id: 'no-times' },
        'junk',
        { id: 'negative', startedAt: '2026-12-16T08:00:00.000Z', endedAt: '2026-12-16T08:30:00.000Z', elapsedMs: -5 }
      ],
      active: { state: 'exploded', startedAt: '2026-12-16T08:00:00.000Z' }
    }
  };
  const upgraded = upgradeData(raw);
  assert.equal(upgraded.focus.targetMinutes, FOCUS_TARGET_MINUTES_DEFAULT, 'an out-of-range target falls back');
  assert.equal(upgraded.focus.sessions.length, 1, 'only the readable session survives');
  assert.equal(upgraded.focus.sessions[0].id, 'ok');
  assert.equal(upgraded.focus.active, null, 'an unreadable active session is never a phantom timer');
  assert.equal(upgraded.meta.invalidFocusSessions.length, 4, 'three broken sessions plus the broken active session');
  assert.equal(validateData(upgraded).ok, true);
  assert.equal(upgraded.schemaVersion, SCHEMA_VERSION);
});

test('a focus section of the wrong type is a document error, not a silent default', () => {
  for (const focus of ['nope', 7, [], true]) {
    const data = createDefaultData();
    data.focus = focus;
    assert.equal(validateData(data).ok, false, String(focus));
  }
  const data = createDefaultData();
  data.focus = { ...data.focus, sessions: 'nope' };
  assert.ok(validateData(data).errors.includes('focus.sessions'));
  const active = createDefaultData();
  active.focus = { ...active.focus, active: 'nope' };
  assert.ok(validateData(active).errors.includes('focus.active'));
});

test('the DND preference is validated per key and defaults to on', () => {
  assert.equal(defaultPreferences().focusDndEnabled, true);
  assert.equal(normalizePreferences({ focusDndEnabled: false }).focusDndEnabled, false);
  assert.equal(normalizePreferences({ focusDndEnabled: 'yes' }).focusDndEnabled, true);
  assert.deepEqual(describePreferenceIssues({ focusDndEnabled: 'yes' }).invalid, ['focusDndEnabled']);
  const prefs = normalizePreferences({ focusDndEnabled: false, theme: 'light' });
  assert.equal(prefs.theme, 'light', 'one damaged key never poisons the others');
});

test('normalizeFocusDocument reports an invalid active session and keeps a valid one', () => {
  const { focus, invalid } = normalizeFocusDocument({
    targetMinutes: 30,
    sessions: [],
    active: { state: 'paused', startedAt: '2026-12-16T08:00:00.000Z', accumulatedMs: 600000, lastSeenAt: '2026-12-16T08:10:00.000Z' }
  });
  assert.equal(invalid.length, 0);
  assert.equal(focus.active.state, 'paused');
  assert.equal(focus.active.accumulatedMs, 600000);
  assert.equal(focus.active.lastResumedAt, null);
  assert.equal(focus.targetMinutes, 30);
});

test('the focus page is reachable, documented and localised in both languages', () => {
  const indexHtml = read('src/ShavinCalendar.App/Web/index.html');
  const appJs = read('src/ShavinCalendar.App/Web/js/ui/app.js');
  const viewsJs = read('src/ShavinCalendar.App/Web/js/ui/views.js');
  const coreJs = read('src/ShavinCalendar.App/Web/js/core/focus.js');
  const packageJson = read('package.json');

  // ADR-019: the supporting pages left the flat tab strip for the twin
  // button's grouped menu, and setView still accepts every modelled view.
  assert.ok(ALL_VIEWS.includes('focus'), 'the model still declares the page');
  assert.equal(isPrimary('focus'), false, 'the page is a supporting view, never a tab');
  assert.match(indexHtml, /id="viewMenu"/, 'the grouped menu holds the supporting pages');
  assert.match(appJs, /ALL_VIEWS\.includes\(mode\)/, 'setView accepts the mode');
  // P1: the daily popup no longer carries a focus shortcut; the page stays
  // reachable from the full surface's grouped menu, asserted above.
  assert.doesNotMatch(indexHtml, /id="popupFocus"/, 'the daily panel has no focus button');
  assert.match(appJs, /this\.viewMode === 'focus'\) content = renderFocus\(this\)/);
  assert.match(viewsJs, /export function renderFocus\(state\)/);
  assert.match(packageJson, /"test:browser:focus": "node tests-js\/browser\/focus\.mjs"/);

  for (const key of [
    'focus', 'focusTitle', 'focusStart', 'focusPause', 'focusResume', 'focusEnd', 'focusStateRunning',
    'focusStatePaused', 'focusTargetLabel', 'focusDndLabel', 'focusIdeaTitle', 'focusIdeaSave',
    'focusHistoryTitle', 'focusRecoveredRunning', 'focusRecoveredStale'
  ]) {
    assert.equal(typeof STRINGS.fa[key], 'string', `fa.${key}`);
    assert.equal(typeof STRINGS.en[key], 'string', `en.${key}`);
  }

  // The core module is pure: no DOM, storage, network or logging.
  for (const source of [coreJs, viewsJs]) {
    assert.doesNotMatch(source, /innerHTML|outerHTML|document\.write|eval\(/);
    assert.doesNotMatch(source, /fetch\(|XMLHttpRequest|localStorage|sessionStorage/);
    assert.doesNotMatch(source, /console\.(log|info|warn|error|debug)/, 'user content is never logged');
  }
});

test('the initial payload gate rejects a broken focus container', () => {
  const bridgeJs = read('src/ShavinCalendar.App/Web/js/ui/bridge.js');
  assert.match(bridgeJs, /data\.focus !== undefined[^\n]*payload-focus/);
});
