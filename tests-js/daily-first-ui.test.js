// Daily-first UI (P1): the circular date dock, the today-only quick panel
// and the daily-first full surface.  The browser half (painted sizes, text
// fit inside the circle, popup overflow at every popup size, RTL/LTR in
// Chromium) lives in tests-js/browser/daily-first-ui.mjs; this file pins the
// declarations the two halves share so a regression fails before Chromium
// starts.  Neither half is Windows runtime evidence: real WPF/WebView2
// rendering stays NOT RUN.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { isoToJDN, jdnToISO } from '../src/ShavinCalendar.App/Web/js/core/civil.js';
import { jdnToJalali, JALALI_MONTHS_FA, JALALI_MONTHS_EN } from '../src/ShavinCalendar.App/Web/js/core/jalali.js';
import { getCalendarSystem, GREGORIAN_MONTH_ABBR_EN } from '../src/ShavinCalendar.App/Web/js/core/calendar-system.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const HTML = read('src/ShavinCalendar.App/Web/index.html');
const CSS = read('src/ShavinCalendar.App/Web/style.css');
const APP = read('src/ShavinCalendar.App/Web/js/ui/app.js');
const DIALOGS = read('src/ShavinCalendar.App/Web/js/ui/dialogs.js');
const MAIN_WINDOW = read('src/ShavinCalendar.App/MainWindow.xaml.cs');

function ruleBody(selector) {
  const start = CSS.indexOf(selector);
  assert.ok(start >= 0, `style.css must declare ${selector}`);
  return CSS.slice(start, CSS.indexOf('}', start));
}

test('the dock renders no clock anywhere', () => {
  for (const id of ['dockClock', 'dockBadge', 'dockDay', 'dockMonth']) {
    assert.doesNotMatch(HTML, new RegExp(`id="${id}"`), `#${id} is gone from the dock`);
  }
  assert.doesNotMatch(APP, /dockClock|dockBadge/, 'no dock clock or badge is rendered');
  assert.doesNotMatch(CSS, /dock-clock|dock-badge|--dock-clock/, 'no dock clock styling remains');
  // The full surface keeps its own header clock; only dock and popup lost it.
  assert.match(HTML, /id="fullClock"/, 'the full surface still shows its clock');
  assert.doesNotMatch(HTML, /id="popupClock"/, 'the popup carries no clock either');
});

test('the dock is a small circle with synchronized native dimensions', () => {
  const native = {};
  for (const size of ['Small', 'Medium', 'Large']) {
    const width = MAIN_WINDOW.match(new RegExp(`DockWidth${size}\\s*=\\s*(\\d+);`));
    const height = MAIN_WINDOW.match(new RegExp(`DockHeight${size}\\s*=\\s*(\\d+);`));
    assert.ok(width && height, `MainWindow must declare the ${size} dock box`);
    native[size.toLowerCase()] = { width: Number(width[1]), height: Number(height[1]) };
    assert.equal(width[1], height[1], `${size}: the native dock window is square`);
  }
  assert.deepEqual(native, {
    small: { width: 76, height: 76 },
    medium: { width: 88, height: 88 },
    large: { width: 100, height: 100 }
  });

  const painted = {
    small: ruleBody('body[data-dock-size="small"] .dock{'),
    medium: ruleBody('.dock{'),
    large: ruleBody('body[data-dock-size="large"] .dock{')
  };
  const expected = {
    small: [68, 68], medium: [80, 80], large: [92, 92]
  };
  for (const [scale, [width, height]] of Object.entries(expected)) {
    assert.ok(painted[scale].includes(`--dock-w:${width}px`), `${scale}: painted width`);
    assert.ok(painted[scale].includes(`--dock-h:${height}px`), `${scale}: painted height`);
    assert.equal(native[scale].width - width, 8, `${scale}: the native window keeps the 4 DIP frame`);
  }
  const orb = ruleBody('.dock-orb{');
  assert.match(orb, /border-radius:50%/, 'the painted dock is a circle');
  assert.match(orb, /width:var\(--dock-w\);height:var\(--dock-h\)/, 'the circle reads the shared tokens');
  // Hover/press change paint only: the hit-test box never moves or resizes.
  const hover = ruleBody('.dock-orb:hover,.dock-orb:active{');
  assert.doesNotMatch(hover, /transform|width|height|padding|margin/, 'hover never changes the hit-test box');
  assert.match(orb, /transition:[^;]*box-shadow[^;]*background/, 'only paint properties transition');
});

test('the two dock date lines carry the specified formats', () => {
  // 2027-01-01 is 11 Dey 1405 in Jalali and 01 Jan in Gregorian: the exact
  // pairing the product owner specified (`11 دی` / `01 Jan`).
  const jdn = isoToJDN('2027-01-01');
  const jalali = jdnToJalali(jdn);
  assert.equal(jalali.jd, 11);
  assert.equal(JALALI_MONTHS_FA[jalali.jm - 1], 'دی');
  assert.equal(JALALI_MONTHS_EN[jalali.jm - 1], 'Dey');
  const gregorian = getCalendarSystem('gregorian').fromJDN(jdn);
  assert.deepEqual([gregorian.year, gregorian.month, gregorian.day], [2027, 1, 1]);
  assert.equal(
    `${String(gregorian.day).padStart(2, '0')} ${GREGORIAN_MONTH_ABBR_EN[gregorian.month - 1]}`,
    '01 Jan'
  );
  assert.equal(jdnToISO(jdn), '2027-01-01');

  // The controller composes the same two lines from the same parts.
  assert.match(APP, /formatDockPrimary\(iso\) \{[\s\S]*?this\.system\.monthName\(parts\.month, this\.locale\)/);
  assert.match(APP, /formatDockGregorian\(iso\) \{[\s\S]*?padStart\(2, '0'\)[\s\S]*?GREGORIAN_MONTH_ABBR_EN\[parts\.month - 1\]/);
  assert.match(HTML, /id="dockPrimary" class="dock-line dock-primary"/);
  assert.match(HTML, /id="dockGregorian" class="dock-line dock-gregorian"/);
  // No year and no clock can creep back onto the circle.
  assert.match(APP, /primary\.textContent = this\.formatDockPrimary\(iso\);/);
  assert.doesNotMatch(APP, /dockPrimary[\s\S]{0,200}formatDate\(/, 'the circle never paints the full year line');
});

test('the popup has no monthly calendar, navigation, clock or settings controls', () => {
  for (const id of [
    'popupGrid', 'popupWeekdays', 'popupClock', 'popupPrev', 'popupNext',
    'popupSettings', 'popupAdd', 'popupFocus', 'popupNowNext'
  ]) {
    assert.doesNotMatch(HTML, new RegExp(`id="${id}"`), `#${id} must not exist in the daily panel`);
  }
  assert.doesNotMatch(HTML, /id="popupCapture"/, 'the popup footer carries no capture button');
  const popupBody = APP.slice(APP.indexOf('renderPopup() {'), APP.indexOf('openNowNext()'));
  assert.doesNotMatch(popupBody, /renderMonth|popupGrid|popupWeekdays/, 'the popup never renders a month grid');
  assert.doesNotMatch(APP, /popupWeekdays|popupGrid/, 'the controller keeps no popup grid');
  // What remains is the daily workspace: today, the note, one full-view action.
  assert.match(HTML, /id="popupTitle"/);
  assert.match(HTML, /id="popupSub"/);
  assert.match(HTML, /id="popupFull"/, 'the one footer action opens the complete application');
  assert.match(HTML, /id="popupPin"/, 'pinning stays: it is window behaviour, not a calendar control');
  assert.match(HTML, /id="popupClose"/);
});

test('the popup daily note editor is prominent and autosaves today note', () => {
  assert.match(HTML, /<textarea id="popupNote" rows="7"/, 'the editor opens tall');
  assert.match(HTML, /<label for="popupNote">/, 'the editor keeps its labelled name');
  assert.match(HTML, /id="popupSaveState"/, 'the autosave indicator remains');
  assert.match(APP, /this\._noteDebounced\(this\.popupISO\(\), popupNote\.value\)/,
    'typing writes today note through the existing debounced autosave');
  assert.match(APP, /click\('popupClearNote',[\s\S]*?this\.setNote\(this\.popupISO\(\), ''\)/,
    'clearing addresses today, not the full surface selection');
  assert.match(APP, /note\.value = this\.getNote\(iso\)/, 'the editor is populated from the stored today note');
  const note = ruleBody('.popup .daily-note textarea{');
  assert.match(note, /min-height:168px/, 'the popup editor keeps a spacious writing height');
  assert.match(note, /font-size:var\(--fs-13\)/);
  // The content column scrolls instead of clipping the editor at short sizes.
  assert.match(ruleBody('.popup-content{'), /overflow-y:auto/);
  assert.match(ruleBody('.popup-content{'), /min-height:0/);
  assert.match(CSS, /@media \(max-height:560px\)\{[\s\S]*?\.popup \.daily-note textarea\{min-height:104px\}/,
    'a short popup still keeps a usable editor');
});

test('the popup addresses today only, whatever the full surface selected', () => {
  assert.match(APP, /popupISO\(\) \{[\s\S]*?this\.todayISO = this\.localTodayISO\(\);/);
  assert.match(APP, /renderPopup\(\) \{[\s\S]*?const iso = this\.popupISO\(\);/);
  assert.match(APP, /byId\('popupTitle'\)\.textContent = this\.formatDate\(iso\);/);
  assert.match(APP, /byId\('popupSub'\)\.textContent = this\.formatSecondaryAll\(iso\)/,
    'the secondary line is the other calendar reading of today');
  assert.match(APP, /if \(this\._mode === 'popup'\) return;/, 'navigation keys cannot drift the panel off today');
  assert.match(APP, /if \(this\._mode !== 'popup'\) this\.select\(addDaysToISO\(this\.selectedISO, 7\)\)/,
    'arrow keys do not move the today-only panel');
  assert.doesNotMatch(APP, /click\('popup(Prev|Next|Add|Settings|Focus|NowNext|Capture)'/, 'the popup binds no navigation or toolbar handlers');
});

test('the full surface keeps its five tabs and leads with the daily note', () => {
  const tabs = [...HTML.matchAll(/class="tab[^"]*" data-view="([a-z]+)"/g)].map((match) => match[1]);
  assert.deepEqual(tabs, ['month', 'week', 'day', 'year', 'agenda'], 'five primary calendar tabs remain');
  assert.match(HTML, /id="viewMenu"/, 'the grouped secondary navigation remains');
  assert.match(HTML, /id="fullSettings"/, 'settings remain on the full surface');
  assert.match(HTML, /id="fullClock"/, 'the full header clock remains');

  // Daily-first order inside the day panel: note editor, then quick actions,
  // then the events and tasks lists (which keep their own add buttons).
  const noteAt = HTML.indexOf('id="fullNote"');
  const quickAt = HTML.indexOf('id="panelAddReminder"');
  const eventsAt = HTML.indexOf('id="eventsSectionTitle"');
  const tasksAt = HTML.indexOf('id="tasksSectionTitle"');
  assert.ok(noteAt > 0 && quickAt > noteAt && eventsAt > quickAt && tasksAt > eventsAt,
    'the day panel order is note, quick actions, events, tasks');
  for (const id of ['panelAddReminder', 'panelQuickTask', 'panelQuickEvent', 'panelAddEvent', 'panelAddTask']) {
    assert.match(HTML, new RegExp(`id="${id}"`), `#${id} exists in the day panel`);
  }
  assert.match(APP, /click\('panelAddReminder', \(\) => this\.addReminder\(\)\)/);
  assert.match(APP, /click\('panelQuickTask', \(\) => this\.addTask\(\)\)/);
  assert.match(APP, /click\('panelQuickEvent', \(\) => this\.addEvent\(\)\)/);
  assert.match(APP, /addReminder\(date = this\.selectedISO[\s\S]*?initialReminders: \[\{ minutesBefore: 15, method: 'popup' \}\]/,
    'the reminder quick action seeds one reminder row in the event editor');
  assert.match(DIALOGS, /initialReminders = null[\s\S]*?reminders: initialReminders \|\| initial\.reminders \|\| \[\]/);

  const panelNote = ruleBody('.panel-daily-note textarea{');
  assert.match(panelNote, /min-height:118px/, 'the full daily note editor is spacious');
  assert.match(panelNote, /max-height:264px/, 'and grows well past the old 64px strip');
  assert.match(ruleBody('.panel-quick-actions .quick-actions-row{'), /display:flex/);
});

test('existing notes keep one store across popup and full surfaces', () => {
  // P2 owns the storage system: both editors read and write the same daily
  // storage service, keyed by the Gregorian ISO day, and a legacy document note
  // (Jalali key) is only the starting seed until the one controlled migration
  // moves it into its day folder.
  // The day folder is the home of the text only once the host proved it has
  // the store; otherwise the document's own map stays the home, exactly as it
  // was before P2 (so search, the day dot, the review and the save path keep
  // working in a browser build and on an older host).
  assert.match(APP, /getNote\(iso\) \{\s*if \(this\.daily\?\.available\?\.\(\) && dayFolderName\(iso\)\) \{[\s\S]*?return this\.data\.notes\[this\.noteKey\(iso\)\] \|\| '';/);
  assert.match(APP, /setNote\(iso, text\) \{/);
  assert.match(APP, /if \(this\.daily\?\.available\?\.\(\) && day\) \{/,
    'the folder store owns the text only when it is really available');
  assert.match(APP, /this\.daily\.draft\(day, value\);/, 'a keystroke lives in memory until it is saved');
  assert.match(APP, /createDailyStore\(\{/, 'one store instance for every surface');
  assert.match(APP, /renderPopupSummaryOnly\(\) \{[\s\S]*?this\.getNote\(iso\)/, 'the popup editor shows the stored note');
  assert.match(APP, /const note = byId\('fullNote'\);[\s\S]*?this\.getNote\(this\.selectedISO\)/,
    'the full editor shows the same stored note for the selected day');
  assert.match(APP, /label\[for="popupNote"\][\s\S]*?dailyNoteToday/, 'the popup label names today note in both locales');
});

test('dock and popup keep accessible names in both directions', () => {
  // The circle's accessible name announces the full primary date (with year),
  // not just the two short painted lines.
  assert.match(APP, /const base = this\.t\('dockOpenToday'\);[\s\S]*?const when = this\.formatDate\(this\.todayISO\);/,
    'syncDockChrome owns the circle accessible name with the full date');
  const chromeBody = APP.slice(APP.indexOf('syncDockChrome() {'), APP.indexOf('syncDockTooltip()'));
  assert.doesNotMatch(chromeBody, /formatTime\(this\.referenceWallTime\(\)\.time\)/,
    'the accessible name carries no clock either');
  assert.match(HTML, /id="dockBtn"[^>]*aria-haspopup="dialog"/);
  assert.match(HTML, /id="dockBtn"[^>]*aria-expanded="false"/);
  // The date lines centre in the circle regardless of writing direction, so
  // RTL and LTR paint the same stack; the popup note follows dir inheritance.
  const orb = ruleBody('.dock-orb{');
  assert.match(orb, /text-align:center/, 'the circle centres its lines in both directions');
  assert.match(orb, /align-items:center/);
  assert.match(ruleBody('.quick-note textarea{'), /unicode-bidi:plaintext/,
    'note text keeps its own direction inside an RTL panel (the daily editor inherits this rule)');
  assert.match(ruleBody('.note-editor textarea{'), /unicode-bidi:plaintext/,
    'the full editor keeps readable bidi text (the panel editor inherits this rule)');
  // The day panel note precedes the lists in tab order as well as visually:
  // it is the first focusable writing control after the panel heading.
  const panel = HTML.slice(HTML.indexOf('id="dayPanelBody"'), HTML.indexOf('id="companionClocksTitle"'));
  assert.ok(panel.indexOf('id="fullNote"') < panel.indexOf('id="panelAddEvent"'),
    'the note editor comes before the list add buttons in tab order');
});

test('the daily panel owns the right-click and its menu always targets today', () => {
  // With no day cells left, a right-click on the panel chrome opens the
  // trimmed popup menu for today; editable fields and the capture panel
  // layered over the panel keep the platform menu.
  assert.match(APP, /popupView\.addEventListener\('contextmenu', \(event\) => \{[\s\S]*?this\.openQuickMenu\(event, this\.popupISO\(\)\)/,
    'a panel right-click opens the menu for today');
  assert.match(APP, /target\.closest\('#capturePanel, #quickMenu'\)[\s\S]*?target\.closest\('input, textarea, select, \[contenteditable\]'\)/,
    'editable fields and the capture panel keep the platform menu');
  // The popup menu never retargets or reseeds the full surface selection:
  // its ISO is re-derived from today, while the full menu keeps the
  // selected-day contract.
  assert.match(APP, /if \(mode === 'popup'\) \{\s*this\._quickMenuIso = this\.popupISO\(\);\s*\} else \{/,
    'popup menu ISO is today, independent of the full selection');
});
