// Static and unit guards for the Phase 3 settings repairs.  The behaviour is
// driven end to end in tests-js/browser/settings-behavior.mjs; these checks
// keep the wiring that cannot run outside Windows (the WPF opacity floor) and
// the pure reference-clock helpers from regressing.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ShavinApp } from '../src/ShavinCalendar.App/Web/js/ui/app.js';
import { STRINGS } from '../src/ShavinCalendar.App/Web/js/core/i18n.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const APP = read('src/ShavinCalendar.App/Web/js/ui/app.js');
const SETTINGS = read('src/ShavinCalendar.App/Web/js/ui/settings.js');
const MAIN_WINDOW = read('src/ShavinCalendar.App/MainWindow.xaml.cs');

test('the reference clock and "today" follow the stored time zone', () => {
  const app = {
    prefs: { timeZoneId: 'Asia/Tokyo' },
    referenceWallTime: ShavinApp.prototype.referenceWallTime,
    localTodayISO: ShavinApp.prototype.localTodayISO
  };
  const instant = new Date('2026-12-18T23:30:00Z');
  const tokyo = app.referenceWallTime(instant);
  assert.equal(tokyo.date, '2026-12-19', 'the zone owns the date');
  assert.equal(tokyo.time, '08:30', 'the zone owns the wall time');

  app.prefs.timeZoneId = 'UTC';
  const utc = app.referenceWallTime(instant);
  assert.equal(utc.date, '2026-12-18');
  assert.equal(utc.time, '23:30');

  app.referenceWallTime = () => ({ date: '2030-01-02', time: '00:00' });
  assert.equal(app.localTodayISO(), '2030-01-02', 'localTodayISO reads the reference clock');
});

test('every remaining clock renderer uses the reference clock, not the machine clock', () => {
  // P1: only the full surface header still renders a clock (the dock circle
  // and the daily panel carry none), and it reads the reference clock.
  assert.match(APP, /byId\('fullClock'\)\.textContent = this\.formatTime\(this\.referenceWallTime\(\)\.time\);|fullClock\.textContent = this\.formatTime\(wall\.time\)/);
  assert.doesNotMatch(APP, /dockClock|popupClock/, 'no dock or popup clock remains to render');
  assert.doesNotMatch(APP, /formatTime\(`\$\{String\(new Date\(\)\.getHours\(\)\)/);
  assert.match(APP, /this\.todayISO = this\.localTodayISO\(\);/);
});

test('reminders stay enabled when only Windows notifications are off', () => {
  const call = (prefs) => ShavinApp.prototype.reminderPlanEnabled.call({ prefs });
  assert.equal(call({ remindersEnabled: true, notificationsEnabled: false }), true);
  assert.equal(call({ remindersEnabled: true, notificationsEnabled: true }), true);
  assert.equal(call({ remindersEnabled: false, notificationsEnabled: true }), false);
});

test('the OS notification is gated but the in-app reminder is not', () => {
  assert.match(APP, /if \(this\.prefs\.notificationsEnabled\) \{\s*const result = await bridge\.notify\(/);
  // The tray card is added before the gated notification block.
  const tray = APP.indexOf('this._reminderTray.show(');
  const notify = APP.indexOf('if (this.prefs.notificationsEnabled) {');
  assert.ok(tray > 0 && notify > tray, 'the in-app card is shown before the OS notification');
});

test('multi-select settings compose from the live value', () => {
  assert.match(SETTINGS, /const current = new Set\(state\.prefs\.secondaryCalendars \|\| \[\]\);/);
  assert.match(SETTINGS, /\.\.\.state\.prefs\.holidayCategories/);
  assert.match(SETTINGS, /renderSecondaryBox\(\);/);
});

test('an open modal keeps the window readable at the opacity floor', () => {
  assert.match(MAIN_WINDOW, /private double EffectiveOpacity => _overlayOpen\s*\? 1\s*:\s*\(_dockIdle\.Dimmed \? DockIdleDimming\.TargetOpacity\(_windowOpacity, _dockIdleOpacityPercent\) : _windowOpacity\);/);
  assert.match(MAIN_WINDOW, /private void ApplyEffectiveOpacity\(bool animate = false\)/);
  assert.match(MAIN_WINDOW, /Opacity = EffectiveOpacity;/);
  assert.match(MAIN_WINDOW, /new DoubleAnimation\(0, EffectiveOpacity, /);
  assert.match(MAIN_WINDOW, /if \(_overlayOpen != overlayBefore\)[\s\S]*?ApplyEffectiveOpacity\(\);/);
  assert.match(MAIN_WINDOW, /ApplyEffectiveOpacity\(\);/);
});

test('the size-change hints exist in both locales', () => {
  for (const key of ['dockSizeHint', 'popupSizeHint']) {
    assert.ok(STRINGS.fa[key], `fa.${key}`);
    assert.ok(STRINGS.en[key], `en.${key}`);
  }
});
