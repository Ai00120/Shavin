// Chromium validation for the Phase 4 visual/responsive contract:
// the popup keeps its declared control sizes and its footer inside the native
// window at every supported popup size, week numbers get their own column in
// the popup grid, the settings grid collapses at the popup width, the full
// surface stays usable at 1280x720 / 1366x768 / 1920x1080 and at 125/150 %
// scaling (the DIP work area the host produces), a short window scrolls instead
// of clipping, and a notice raised in dock mode waits for a readable surface.
//
// The suite sets the viewport to the native window box each state would have on
// Windows; it does not exercise WPF/WebView2 itself (see docs/evidence/windows).
import { chromium } from 'playwright';
import { selectSettingsSection } from '../support/settings-nav.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.resolve('evidence/screenshots');
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1200, height: 800 }, locale: 'fa-IR', timezoneId: 'Asia/Tehran'
});
const page = await context.newPage();
const errors = [];
page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console: ${msg.text()}`); });
page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinCore));
await page.waitForTimeout(500);
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'networkidle' });
await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinCore));
await page.waitForTimeout(500);
// The suite drives the reminder policy by hand; the background poll would
// deliver on the wall clock instead.
await page.evaluate(() => { window.ShavinApp.runReminderCheck = async () => 0; });

const setMode = async (mode, viewport = null) => {
  if (viewport) await page.setViewportSize(viewport);
  await page.evaluate((next) => window.ShavinBridge.mode(next), mode);
  await page.waitForTimeout(300);
};
const setPrefs = async (patch) => {
  await page.evaluate((next) => { window.ShavinApp.updatePrefs(next); window.ShavinApp.refresh(); }, patch);
  await page.waitForTimeout(300);
};
const rect = (selector) => page.evaluate((sel) => {
  const el = document.querySelector(sel);
  if (!el) return null;
  const box = el.getBoundingClientRect();
  return { left: box.left, top: box.top, right: box.right, bottom: box.bottom, width: box.width, height: box.height };
}, selector);
const intersects = (a, b) => a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;

// ---------- 1. The popup at every native size and text scale ----------
// small/medium/large are 360x600, 400x650 and 460x720 (MainWindow.xaml.cs).
for (const [width, height] of [[360, 600], [400, 650], [460, 720]]) {
  await setMode('popup', { width, height });
  const layout = await page.evaluate(() => {
    const popup = document.getElementById('popupView');
    const date = document.querySelector('.popup-head .head-date');
    const actions = document.querySelector('.popup-head .head-actions');
    const foot = document.querySelector('.popup-foot');
    const buttons = [...document.querySelectorAll('.popup-head .head-actions .icon-btn')];
    const dateBox = date.getBoundingClientRect();
    return {
      viewport: { width: innerWidth, height: innerHeight },
      days: document.querySelectorAll('#popupGrid .day').length,
      buttonSizes: buttons.map((button) => {
        const box = button.getBoundingClientRect();
        return { width: box.width, height: box.height, left: box.left, right: box.right, top: box.top, bottom: box.bottom };
      }),
      dateBox: { left: dateBox.left, right: dateBox.right, top: dateBox.top, bottom: dateBox.bottom },
      actionsBox: actions.getBoundingClientRect().toJSON(),
      foot: { bottom: foot.getBoundingClientRect().bottom, scrollWidth: foot.scrollWidth, clientWidth: foot.clientWidth },
      popup: { scrollHeight: popup.scrollHeight, clientHeight: popup.clientHeight },
      docOverflowX: document.documentElement.scrollWidth > innerWidth
    };
  });
  assert.equal(layout.days, 42, `the ${width}x${height} popup shows a full month`);
  assert.equal(layout.docOverflowX, false, `the ${width}x${height} popup has no horizontal overflow`);
  for (const button of layout.buttonSizes) {
    assert.ok(Math.abs(button.width - 31) < 0.6, `a header button keeps its 31px width at ${width}px (${button.width})`);
    assert.ok(Math.abs(button.height - 31) < 0.6, `a header button keeps its 31px height at ${width}px (${button.height})`);
    assert.equal(intersects(button, layout.dateBox), false, `a header button never covers the date at ${width}px`);
  }
  assert.ok(layout.actionsBox.width >= 5 * 31 + 4 * 4 - 0.5, `the five header buttons keep their track at ${width}px`);
  assert.ok(layout.foot.bottom <= layout.viewport.height + 0.5, `the footer stays inside the ${width}x${height} window`);
  assert.ok(layout.foot.scrollWidth <= layout.foot.clientWidth + 1, `the footer does not overflow at ${width}px`);
  assert.ok(layout.popup.scrollHeight <= layout.popup.clientHeight + 1,
    `nothing is clipped at ${width}x${height} (${layout.popup.scrollHeight} > ${layout.popup.clientHeight})`);
  await page.screenshot({ path: path.join(OUT, `responsive-popup-${width}x${height}.png`) });
}

// Large text must not shrink the controls or push the footer out.
await setPrefs({ textSize: 'large' });
await setMode('popup', { width: 360, height: 600 });
const largeText = await page.evaluate(() => {
  const date = document.querySelector('.popup-head .head-date').getBoundingClientRect();
  const foot = document.querySelector('.popup-foot');
  return {
    buttons: [...document.querySelectorAll('.popup-head .head-actions .icon-btn')].map((button) => {
      const box = button.getBoundingClientRect();
      return { width: box.width, left: box.left, right: box.right, top: box.top, bottom: box.bottom };
    }),
    date: { left: date.left, right: date.right, top: date.top, bottom: date.bottom },
    footBottom: foot.getBoundingClientRect().bottom,
    footOverflow: foot.scrollWidth > foot.clientWidth + 1,
    viewport: innerHeight
  };
});
for (const button of largeText.buttons) {
  assert.ok(Math.abs(button.width - 31) < 0.6, `large text keeps the 31px button (${button.width})`);
  assert.equal(intersects(button, largeText.date), false, 'large text does not push a button over the date');
}
assert.ok(largeText.footBottom <= largeText.viewport + 0.5, 'the footer stays inside the window at large text');
assert.equal(largeText.footOverflow, false, 'the footer wraps instead of overflowing at large text');
await page.screenshot({ path: path.join(OUT, 'responsive-popup-360-large-text.png') });
await setPrefs({ textSize: 'medium' });

// ---------- 2. A short window scrolls the popup instead of clipping it ----------
// 1280x720 at 150 % leaves a 480 DIP work area, so the host clamps the medium
// popup to 456 DIP; the footer and the note must stay reachable.
await setMode('popup', { width: 360, height: 456 });
const shortPopup = await page.evaluate(() => {
  const popup = document.getElementById('popupView');
  const content = document.querySelector('.popup-content');
  const foot = document.querySelector('.popup-foot');
  const footBefore = foot.getBoundingClientRect();
  const before = {
    footBottom: footBefore.bottom,
    footTop: footBefore.top,
    position: getComputedStyle(foot).position
  };
  const noteBefore = document.querySelector('.quick-note').getBoundingClientRect();
  const contentBefore = content.getBoundingClientRect();
  const visibleNoteBefore = {
    left: Math.max(noteBefore.left, contentBefore.left),
    right: Math.min(noteBefore.right, contentBefore.right),
    top: Math.max(noteBefore.top, contentBefore.top),
    bottom: Math.min(noteBefore.bottom, contentBefore.bottom)
  };
  const beforeOverlap = visibleNoteBefore.bottom > visibleNoteBefore.top + 0.5
    && visibleNoteBefore.left < footBefore.right - 0.5
    && visibleNoteBefore.right > footBefore.left + 0.5
    && visibleNoteBefore.top < footBefore.bottom - 0.5
    && visibleNoteBefore.bottom > footBefore.top + 0.5;
  content.scrollTop = content.scrollHeight;
  const note = document.querySelector('.quick-note').getBoundingClientRect();
  const footer = foot.getBoundingClientRect();
  return {
    before,
    beforeOverlap,
    scrollable: content.scrollHeight > content.clientHeight,
    contentOverflow: getComputedStyle(content).overflowY,
    popupScrollable: popup.scrollHeight > popup.clientHeight,
    noteTop: note.top,
    noteBottom: note.bottom,
    footTop: footer.top,
    footBottom: footer.bottom,
    viewport: innerHeight
  };
});
assert.ok(shortPopup.scrollable, 'the short popup content scrolls rather than hiding content');
assert.equal(shortPopup.contentOverflow, 'auto', 'the popup content owns its vertical scroll');
assert.equal(shortPopup.popupScrollable, false, 'the fixed header and footer do not create a second scroll region');
assert.equal(shortPopup.beforeOverlap, false, 'the footer does not cover the note before scrolling');
assert.equal(shortPopup.before.position, 'sticky', 'the footer stays reachable while the content scrolls');
assert.ok(shortPopup.before.footBottom <= shortPopup.viewport + 0.5, 'the footer is inside the short window before scrolling');
assert.ok(shortPopup.noteTop >= 0 && shortPopup.noteBottom <= shortPopup.footTop + 0.5,
  'the day note is reachable above the footer at the end of the scroll');
assert.ok(shortPopup.footBottom <= shortPopup.viewport + 0.5, 'the footer stays inside the short window after scrolling');
await page.screenshot({ path: path.join(OUT, 'responsive-popup-short-360x456.png') });

// ---------- 3. Week numbers in the popup (RTL and LTR) ----------
const weekNumberLayout = () => page.evaluate(() => {
  const grid = document.getElementById('popupGrid');
  const weekdays = document.getElementById('popupWeekdays');
  const cells = [...grid.children];
  const headers = [...weekdays.children];
  const center = (el) => {
    const box = el.getBoundingClientRect();
    return box.left + box.width / 2;
  };
  return {
    dir: document.body.dir,
    gridTracks: getComputedStyle(grid).gridTemplateColumns.split(' ').length,
    headerTracks: getComputedStyle(weekdays).gridTemplateColumns.split(' ').length,
    cells: cells.length,
    headers: headers.length,
    weekCells: cells.filter((cell) => cell.classList.contains('weeknum')).length,
    leadingCells: [0, 8, 16, 24, 32, 40].map((index) => cells[index]?.className),
    headerCenters: headers.slice(1).map(center),
    dayCenters: cells.slice(1, 8).map(center),
    weekHeader: headers[0]?.className,
    firstWeekNumber: cells[0]?.textContent.trim(),
    firstDayLeft: cells[1]?.getBoundingClientRect().left,
    weekCellLeft: cells[0]?.getBoundingClientRect().left,
    docOverflowX: document.documentElement.scrollWidth > innerWidth
  };
});

await setPrefs({ weekNumbers: true });
await setMode('popup', { width: 400, height: 650 });
let week = await weekNumberLayout();
assert.equal(week.dir, 'rtl');
assert.equal(week.gridTracks, 8, 'the popup grid has the week-number column');
assert.equal(week.headerTracks, 8, 'the weekday header has the matching column');
assert.equal(week.cells, 48, 'six week numbers plus 42 days');
assert.equal(week.headers, 8);
assert.equal(week.weekCells, 6, 'one week-number cell per week');
assert.deepEqual(week.leadingCells, Array(6).fill('weeknum-col weeknum'), 'each week starts with its number cell');
assert.match(week.weekHeader, /weeknum-col/, 'the header names the week-number column');
assert.ok(week.firstWeekNumber.length > 0, 'the week number is rendered');
assert.ok(week.weekCellLeft > week.firstDayLeft, 'in RTL the week-number column is on the right of the days');
for (const [index, center] of week.dayCenters.entries()) {
  assert.ok(Math.abs(center - week.headerCenters[index]) < 1.5,
    `day column ${index + 1} is aligned with its weekday header (${center} vs ${week.headerCenters[index]})`);
}
assert.equal(week.docOverflowX, false, 'the eight-column popup grid does not overflow');
await page.screenshot({ path: path.join(OUT, 'responsive-popup-week-numbers-rtl.png') });

await page.evaluate(() => window.ShavinApp.setLocale('en'));
await page.waitForTimeout(400);
week = await weekNumberLayout();
assert.equal(week.dir, 'ltr');
assert.equal(week.gridTracks, 8);
assert.equal(week.headerTracks, 8);
assert.equal(week.cells, 48);
assert.ok(week.weekCellLeft < week.firstDayLeft, 'in LTR the week-number column is on the left of the days');
for (const [index, center] of week.dayCenters.entries()) {
  assert.ok(Math.abs(center - week.headerCenters[index]) < 1.5,
    `LTR day column ${index + 1} is aligned with its weekday header (${center} vs ${week.headerCenters[index]})`);
}
assert.equal(week.docOverflowX, false, 'the LTR eight-column popup grid does not overflow');
await page.screenshot({ path: path.join(OUT, 'responsive-popup-week-numbers-ltr.png') });
await page.evaluate(() => window.ShavinApp.setLocale('fa'));
await page.waitForTimeout(400);
await setPrefs({ weekNumbers: false });

// ---------- 4. Settings at the popup width ----------
await setPrefs({
  tradingSessions: [{
    id: 'session_ui', label: 'London', timeZoneId: 'Europe/London',
    weekdays: [1, 2, 3, 4, 5], start: '09:30', end: '16:00', exceptions: [], enabled: true
  }]
});
await setMode('popup', { width: 360, height: 600 });
await page.locator('#popupSettings').click();
await page.waitForSelector('#settingsPanels');
await selectSettingsSection(page, 'appearance');
await page.waitForTimeout(300);
const settings = await page.evaluate(() => {
  const card = document.querySelector('.modal-card');
  // The dialog paints one section at a time, so measure the grid of the
  // section that is actually shown.
  const grid = document.querySelector('[data-settings-panel]:not([hidden]) .settings-grid');
  const session = document.querySelector('.session-editor-grid');
  return {
    gridTracks: getComputedStyle(grid).gridTemplateColumns.split(' ').length,
    gridWidth: grid.getBoundingClientRect().width,
    sessionTracks: session ? getComputedStyle(session).gridTemplateColumns.split(' ').length : null,
    cardOverflowX: card.scrollWidth > card.clientWidth + 1,
    docOverflowX: document.documentElement.scrollWidth > innerWidth
  };
});
assert.equal(settings.gridTracks, 1, 'the settings grid is one column inside the popup');
assert.ok(settings.gridWidth > 280, `the one column uses the card width (${settings.gridWidth})`);
assert.ok(settings.sessionTracks === null || settings.sessionTracks <= 3, 'the session editor keeps a usable track count');
assert.equal(settings.cardOverflowX, false, 'the settings card does not overflow horizontally');
assert.equal(settings.docOverflowX, false);
await page.screenshot({ path: path.join(OUT, 'responsive-settings-360.png') });

// ---------- 5. The full surface at the supported display states ----------
// 1280x720 @100 %, 1366x768 @100 %, 1920x1080 @100 %, 1280x720 @125 %,
// 1366x768 @150 % (DIP work area), and a maximized 1366x768 window.
const fullStates = [
  { label: '1280x720', width: 1100, height: 664 },
  { label: '1366x768', width: 1100, height: 712 },
  { label: '1920x1080', width: 1100, height: 780 },
  { label: '1280x720@125', width: 984, height: 528 },
  { label: '1366x768@150', width: 895, height: 469 },
  { label: '1366x768-maximized', width: 1366, height: 768 }
];
await page.locator('.modal-card .modal-close').click();
await page.waitForTimeout(300);
for (const state of fullStates) {
  await setMode('full', { width: state.width, height: state.height });
  const layout = await page.evaluate(() => {
    const stage = document.querySelector('.calendar-stage');
    const grid = document.querySelector('.month-view .days-grid');
    const status = document.querySelector('.status-bar');
    const header = document.querySelector('.full-head');
    const boxes = [...header.children].map((child) => child.getBoundingClientRect().toJSON());
    const overlap = boxes.some((a, index) => boxes.slice(index + 1).some((b) =>
      a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5));
    return {
      viewport: { width: innerWidth, height: innerHeight },
      days: grid ? grid.querySelectorAll('.day').length : 0,
      stage: { scrollHeight: stage.scrollHeight, clientHeight: stage.clientHeight, overflowY: getComputedStyle(stage).overflowY },
      gridBottom: grid ? grid.getBoundingClientRect().bottom : null,
      stageBottom: stage.getBoundingClientRect().bottom,
      statusBottom: status.getBoundingClientRect().bottom,
      headerOverlap: overlap,
      docOverflowX: document.documentElement.scrollWidth > innerWidth,
      docOverflowY: document.documentElement.scrollHeight > innerHeight
    };
  });
  assert.equal(layout.days, 42, `${state.label}: the month grid keeps 42 days`);
  assert.equal(layout.docOverflowX, false, `${state.label}: no horizontal overflow`);
  assert.equal(layout.docOverflowY, false, `${state.label}: no vertical overflow`);
  assert.equal(layout.headerOverlap, false, `${state.label}: the header blocks do not overlap`);
  assert.ok(layout.statusBottom <= layout.viewport.height + 0.5, `${state.label}: the status bar stays inside the window`);
  const fits = layout.gridBottom <= layout.stageBottom + 1;
  if (fits) {
    assert.ok(layout.stage.scrollHeight <= layout.stage.clientHeight + 1, `${state.label}: the fitted stage has no hidden overflow`);
  } else {
    assert.equal(layout.stage.overflowY, 'auto', `${state.label}: a clipped month grid must scroll`);
    const scrolled = await page.evaluate(() => {
      const stage = document.querySelector('.calendar-stage');
      stage.scrollTop = stage.scrollHeight;
      const lastRow = [...document.querySelectorAll('.month-view .day')].at(-1).getBoundingClientRect();
      return { lastRowBottom: lastRow.bottom, stageBottom: stage.getBoundingClientRect().bottom };
    });
    assert.ok(scrolled.lastRowBottom <= scrolled.stageBottom + 1, `${state.label}: the last month row is reachable by scrolling`);
  }
  await page.screenshot({ path: path.join(OUT, `responsive-full-${state.label}.png`) });
}

// Large text at the tightest supported box keeps the header controls usable.
await setPrefs({ textSize: 'large' });
await setMode('full', { width: 895, height: 469 });
const tightLarge = await page.evaluate(() => {
  const header = document.querySelector('.full-head');
  const buttons = [...header.querySelectorAll('.head-actions .icon-btn')].map((button) => button.getBoundingClientRect().toJSON());
  const boxes = [...header.children].map((child) => child.getBoundingClientRect().toJSON());
  return {
    buttonsInside: buttons.every((box) => box.left >= header.getBoundingClientRect().left - 0.5 && box.right <= header.getBoundingClientRect().right + 0.5),
    overlap: boxes.some((a, index) => boxes.slice(index + 1).some((b) =>
      a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5)),
    docOverflowX: document.documentElement.scrollWidth > innerWidth
  };
});
assert.equal(tightLarge.buttonsInside, true, 'every window control stays inside the header');
assert.equal(tightLarge.overlap, false, 'large text does not overlap the full header blocks');
assert.equal(tightLarge.docOverflowX, false);
await page.screenshot({ path: path.join(OUT, 'responsive-full-1366x768-150-large-text.png') });
await setPrefs({ textSize: 'medium' });

// ---------- 6. Genuine fullscreen stays opaque and usable ----------
await setMode('full', { width: 1920, height: 1080 });
await page.evaluate(() => window.ShavinApp.applyWindowState({ fullscreen: true, maximized: false, minimized: false }));
await page.waitForTimeout(300);
const fullscreen = await page.evaluate(() => {
  const full = document.getElementById('fullView');
  const style = getComputedStyle(full);
  const stage = document.querySelector('.calendar-stage');
  return {
    dataset: document.body.dataset.fullscreen,
    background: style.backgroundColor,
    backdrop: style.backdropFilter,
    stageFits: stage.scrollHeight <= stage.clientHeight + 1,
    docOverflowX: document.documentElement.scrollWidth > innerWidth
  };
});
assert.equal(fullscreen.dataset, 'true', 'the page paints the fullscreen state');
assert.notEqual(fullscreen.background, 'rgba(0, 0, 0, 0)', 'a fullscreen surface is opaque');
assert.equal(fullscreen.backdrop, 'none', 'a fullscreen surface has no glass blur');
assert.equal(fullscreen.stageFits, true, 'the month grid fits a 1920x1080 fullscreen');
assert.equal(fullscreen.docOverflowX, false);
await page.screenshot({ path: path.join(OUT, 'responsive-fullscreen-1920x1080.png') });
await page.evaluate(() => window.ShavinApp.applyWindowState({ fullscreen: false, maximized: false, minimized: false }));

// ---------- 7. A notice raised in dock mode waits for a readable surface ----------
await setPrefs({ notificationsEnabled: false });
await setMode('dock', { width: 148, height: 72 });
const dockNotice = await page.evaluate(async () => {
  const app = window.ShavinApp;
  // A real error path: an empty capture reports "nothing to save".
  app.createInboxEntry('   ');
  const toast = document.getElementById('toast');
  const delivered = await app.deliverReminder({
    key: `evt_dock_notice|${app.todayISO}|10:00|5`,
    baseFireAt: Date.now() - 60000,
    title: 'Dock notice',
    body: 'dock',
    date: app.todayISO,
    time: '10:00',
    kind: 'event',
    recordId: 'evt_dock_notice',
    quietHours: app.prefs.reminderQuietHours
  });
  return {
    toastText: toast.textContent,
    toastHidden: toast.classList.contains('hidden'),
    delivered,
    cards: document.querySelectorAll('#reminderTray .reminder-card').length,
    pending: app._reminderTray.pendingCount(),
    trayHidden: document.getElementById('reminderTray').classList.contains('hidden')
  };
});
assert.equal(dockNotice.toastText, '', 'the toast is not painted inside the edge island');
assert.equal(dockNotice.toastHidden, true);
assert.equal(dockNotice.delivered, true, 'the reminder is still delivered');
assert.equal(dockNotice.cards, 0, 'the reminder card is not clipped to the orb');
assert.equal(dockNotice.pending, 1, 'the card waits for a readable surface');
assert.equal(dockNotice.trayHidden, true);
await page.screenshot({ path: path.join(OUT, 'responsive-dock-deferred.png') });

await setMode('popup', { width: 400, height: 650 });
const flushed = await page.evaluate(() => {
  const tray = document.getElementById('reminderTray');
  const toast = document.getElementById('toast');
  const box = tray.getBoundingClientRect();
  return {
    cards: tray.querySelectorAll('.reminder-card').length,
    pending: window.ShavinApp._reminderTray.pendingCount(),
    trayVisible: !tray.classList.contains('hidden'),
    trayInside: box.top >= -0.5 && box.bottom <= innerHeight + 0.5 && box.left >= -0.5 && box.right <= innerWidth + 0.5,
    toastVisible: !toast.classList.contains('hidden'),
    toastText: toast.textContent,
    toastBottom: toast.getBoundingClientRect().bottom,
    viewport: innerHeight
  };
});
assert.equal(flushed.cards, 1, 'the queued reminder card appears when the popup opens');
assert.equal(flushed.pending, 0);
assert.equal(flushed.trayVisible, true);
assert.equal(flushed.trayInside, true, 'the reminder tray stays inside the popup window');
assert.equal(flushed.toastVisible, true, 'the queued notice appears when the popup opens');
assert.ok(flushed.toastText.length > 0, 'the queued message is readable');
assert.ok(flushed.toastBottom <= flushed.viewport + 0.5, 'the toast stays inside the window');
await page.screenshot({ path: path.join(OUT, 'responsive-popup-notice.png') });

// ---------- 8. A dialog owns the stack over a reminder card ----------
// The reported symptom was a due reminder card covering the event editor's
// save button. The card must sit below the dialog and its actions must stay
// the topmost control.
await page.locator('#popupSettings').click();
await page.waitForSelector('.modal-card');
await page.waitForTimeout(300);
const stacking = await page.evaluate(() => {
  const card = document.querySelector('#reminderTray .reminder-card').getBoundingClientRect();
  const trayTop = document.elementFromPoint(card.left + card.width / 2, card.top + card.height / 2);
  return {
    trayIsBelow: !trayTop?.closest('#reminderTray'),
    trayTopIsDialog: Boolean(trayTop?.closest('.modal-backdrop'))
  };
});
assert.equal(stacking.trayIsBelow, true, 'an open dialog covers the interactive reminder card');
assert.equal(stacking.trayTopIsDialog, true, 'the dialog backdrop owns the area over the card');
await page.locator('.modal-card .modal-close').click();
await page.waitForTimeout(300);

await page.evaluate(() => window.ShavinApp.addEvent(window.ShavinApp.todayISO));
await page.waitForSelector('.modal-card');
await page.waitForTimeout(300);
const editorAction = await page.evaluate(() => {
  const card = document.querySelector('.modal-card');
  card.scrollTop = card.scrollHeight;
  const save = card.querySelector('.modal-actions .primary-btn');
  const box = save.getBoundingClientRect();
  const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  const tray = document.getElementById('reminderTray').getBoundingClientRect();
  return {
    insideViewport: box.bottom <= innerHeight + 0.5 && box.top >= -0.5,
    saveClickable: Boolean(top?.closest('.modal-card')),
    trayOverlapsSave: tray.left < box.right && tray.right > box.left && tray.top < box.bottom && tray.bottom > box.top
  };
});
assert.equal(editorAction.insideViewport, true, 'the editor action is inside the window');
assert.equal(editorAction.saveClickable, true, 'the editor action is the topmost control over the reminder card');
await page.screenshot({ path: path.join(OUT, 'responsive-dialog-over-tray.png') });
await page.keyboard.press('Escape');
await page.waitForTimeout(300);

// A toast never swallows a click on the dialog under it.
await page.locator('#popupSettings').click();
await page.waitForSelector('.modal-card');
await page.waitForTimeout(300);
const clickThrough = await page.evaluate(() => {
  const card = document.querySelector('.modal-card');
  card.scrollTop = card.scrollHeight;
  const toast = document.getElementById('toast');
  const button = card.querySelector('.modal-actions .primary-btn');
  const box = button.getBoundingClientRect();
  toast.textContent = 'ذخیره ناموفق بود';
  toast.className = 'toast error';
  toast.style.top = `${box.top + box.height / 2 - 10}px`;
  toast.style.bottom = 'auto';
  const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  const result = {
    pointerEvents: getComputedStyle(toast).pointerEvents,
    clickable: Boolean(top?.closest('.modal-card')),
    toastCoversButton: toast.getBoundingClientRect().top <= box.top + box.height / 2
      && toast.getBoundingClientRect().bottom >= box.top + box.height / 2
  };
  toast.style.top = '';
  toast.style.bottom = '';
  toast.className = 'toast hidden';
  toast.textContent = '';
  return result;
});
assert.equal(clickThrough.toastCoversButton, true, 'the toast is positioned over the dialog action');
assert.equal(clickThrough.pointerEvents, 'none', 'the toast is informational and not a control');
assert.equal(clickThrough.clickable, true, 'a click passes through the toast to the dialog action');
await page.locator('.modal-card .modal-close').click();
await page.waitForTimeout(300);

// ---------- 9. Small and large window states keep the popup usable ----------
// The dock at each persisted scale is still the orb only; the popup never
// overflows at the smallest supported native width.
for (const [width, height] of [[360, 600], [400, 650], [460, 720]]) {
  await setMode('popup', { width, height });
  const overflow = await page.evaluate(() => ({
    x: document.documentElement.scrollWidth > innerWidth,
    y: document.documentElement.scrollHeight > innerHeight
  }));
  assert.deepEqual(overflow, { x: false, y: false }, `the ${width}x${height} popup has no document overflow`);
}

assert.deepEqual(errors, [], `no console or page errors: ${errors.join('; ')}`);
console.log('responsive layout suite OK; screenshots in', OUT);
await browser.close();
