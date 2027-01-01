// P7-04 / A11Y-01 + LOC-01 browser evidence.
//
// Chromium is not Windows runtime evidence: this proves the DOM contract
// (names, roles, focus order, keyboard-only paths, RTL/LTR labels, reduced
// motion, non-colour cues).  NVDA/Narrator and Windows high contrast stay a
// manual Windows check and are reported as NOT RUN in the PR.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { auditControls } from '../../src/ShavinCalendar.App/Web/js/core/a11y.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const SHOTS = path.join(ROOT, 'evidence/screenshots');
fs.mkdirSync(SHOTS, { recursive: true });

const collect = () => {
  const text = (node) => (node ? (node.innerText || node.textContent || '').replace(/\s+/g, ' ').trim() : '');
  const nameOf = (el) => {
    const labelledby = el.getAttribute('aria-labelledby');
    return {
      ariaLabelledby: labelledby ? labelledby.split(/\s+/).map((id) => text(document.getElementById(id))).filter(Boolean).join(' ') : '',
      ariaLabel: el.getAttribute('aria-label') || '',
      label: el.labels ? [...el.labels].map(text).filter(Boolean).join(' ') : '',
      text: text(el),
      title: el.getAttribute('title') || ''
    };
  };
  return [...document.querySelectorAll('button,a[href],input,select,textarea,[role="tab"],[role="menuitem"],[tabindex]:not([tabindex="-1"])')]
    .filter((el) => el.getClientRects().length > 0 && !el.closest('.hidden'))
    .map((el, index) => ({
      id: el.id || `${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]}#${index}`,
      tag: el.tagName.toLowerCase(),
      role: el.getAttribute('role') || '',
      ariaSelected: el.getAttribute('aria-selected'),
      ...nameOf(el)
    }));
};

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
const pageErrors = [];
page.on('pageerror', (error) => pageErrors.push(String(error)));
page.on('console', (message) => { if (message.type() === 'error') pageErrors.push(message.text()); });
await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.ShavinApp?.data && window.ShavinCore);
await page.waitForTimeout(600);

const app = (fn, arg) => page.evaluate(fn, arg);

async function scan(label) {
  const controls = await page.evaluate(collect);
  const result = auditControls(controls);
  assert.deepEqual(result.issues, [], `${label}: ${JSON.stringify(result.issues)}`);
  assert.deepEqual(result.warnings, [], `${label}: ${JSON.stringify(result.warnings)}`);
  return result.checked;
}

async function openModalAndCheckFocus() {
  await page.locator('#fullAddEvent').focus();
  await page.keyboard.press('Enter');
  await page.waitForSelector('#modalRoot .modal-card');
  const dialog = await page.evaluate(() => {
    const card = document.querySelector('#modalRoot .modal-card');
    return {
      role: card.getAttribute('role'),
      modal: card.getAttribute('aria-modal'),
      labelledby: card.getAttribute('aria-labelledby'),
      heading: document.getElementById(card.getAttribute('aria-labelledby'))?.textContent.trim(),
      focused: document.activeElement === card
    };
  });
  assert.equal(dialog.role, 'dialog');
  assert.equal(dialog.modal, 'true');
  assert.ok(dialog.heading, 'the dialog is named by its heading');
  assert.equal(dialog.focused, true, 'focus moves into the dialog');
  return dialog;
}

async function tabUntil(match, max = 120) {
  for (let index = 0; index < max; index += 1) {
    await page.keyboard.press('Tab');
    if (await page.evaluate(match)) return true;
  }
  return false;
}

// ---- seed a real day, then audit every shipped surface -------------------
await app(() => {
  const today = window.ShavinApp.todayISO;
  const tz = window.ShavinApp.prefs.timeZoneId;
  window.ShavinApp.data.events.push(window.ShavinCore.normalizeEvent({
    title: 'جلسه تیم', category: 'work', color: '#5b8cff',
    start: { date: today, time: '09:00', tz }, durationMinutes: 60
  }));
  window.ShavinApp.data.events.push(window.ShavinCore.normalizeEvent({
    title: 'Dentist appointment', category: 'health',
    start: { date: today, time: '14:30', tz }, durationMinutes: 45
  }));
  window.ShavinApp.data.tasks.push(window.ShavinCore.normalizeTask({ title: 'خرید کتاب', dueDate: today, priority: 'high' }));
  window.ShavinApp.data.tasks.push(window.ShavinCore.normalizeTask({ title: 'Send report', dueDate: today }));
  window.ShavinApp.data.notes[window.ShavinApp.noteKey(today)] = 'یادداشت امروز';
  window.ShavinApp.data.preferences.tradingSessions = [{
    id: 'session_a11y', label: 'بازار', timeZoneId: 'Asia/Tehran',
    weekdays: [0, 1, 2, 3, 4, 5, 6], start: '09:00', end: '16:00', enabled: true
  }];
  window.ShavinApp.invalidate();
  window.ShavinApp.refresh();
});

const scans = {};
scans.dock = await scan('dock');

await page.locator('#dockBtn').click();
await page.waitForSelector('#popupView:not(.hidden)');
scans.popup = await scan('popup');
await page.screenshot({ path: path.join(SHOTS, 'accessibility-popup-fa.png') });

await page.locator('#popupFull').click();
await page.waitForSelector('#fullView:not(.hidden)');
for (const view of ['month', 'week', 'day', 'year', 'agenda', 'nownext', 'inbox', 'history', 'focus', 'review', 'reports', 'trades', 'search']) {
  await app((mode) => window.ShavinApp.setView(mode), view);
  scans[`full-${view}`] = await scan(`full-${view}`);
}

await app(() => window.ShavinApp.setView('month'));
await page.locator('#fullAddEvent').click();
await page.waitForSelector('#modalRoot .modal-card');
scans['modal-event'] = await scan('modal-event');
await page.keyboard.press('Escape');
await page.waitForFunction(() => !document.querySelector('#modalRoot .modal-card'));

await page.locator('.task-open').first().click();
await page.waitForSelector('#modalRoot .modal-card');
scans['modal-task'] = await scan('modal-task');
await page.keyboard.press('Escape');

await page.locator('#fullSettings').click();
await page.waitForSelector('#modalRoot .modal-card');
scans['modal-settings'] = await scan('modal-settings');
await page.locator('#modalRoot .modal-close').click();

// The header search control opens the search page now (ADR-019); the record
// search dialog is still reachable from the quick menu, so it stays scanned.
await page.evaluate(() => window.ShavinApp.activateQuickMenuItem('search'));
await page.waitForSelector('#modalRoot .modal-card');
scans['modal-search'] = await scan('modal-search');
await page.keyboard.press('Escape');

// The grouped view menu is its own popover surface and gets its own scan.
await page.evaluate(() => window.ShavinApp.openViewMenu());
await page.waitForSelector('#viewMenu:not(.hidden)');
scans['view-menu'] = await scan('view-menu');
await page.keyboard.press('Escape');

await page.locator('#periodLabel').click();
await page.waitForSelector('#modalRoot .modal-card');
scans['modal-date'] = await scan('modal-date');
await page.keyboard.press('Escape');

// Popup quick menu and quick capture are separate surfaces.
await app(() => window.ShavinApp.applyMode('popup'));
await page.waitForSelector('#popupView:not(.hidden)');
await page.locator('#popupGrid .day').nth(10).click({ button: 'right' });
await page.waitForSelector('#quickMenu:not(.hidden)');
scans['quick-menu'] = await scan('quick-menu');
await page.keyboard.press('Escape');

await page.locator('#popupCapture').click();
await page.waitForSelector('#capturePanel:not(.hidden)');
scans['quick-capture'] = await scan('quick-capture');
await page.keyboard.press('Escape');

// ---- focus order, dialog trap and restore --------------------------------
await app(() => window.ShavinApp.applyMode('full'));
await page.waitForSelector('#fullView:not(.hidden)');
await app(() => window.ShavinApp.setView('month'));
const dialog = await openModalAndCheckFocus();
for (let index = 0; index < 45; index += 1) {
  await page.keyboard.press('Tab');
  const inside = await page.evaluate(() => Boolean(document.activeElement?.closest('#modalRoot .modal-card')));
  assert.equal(inside, true, 'Tab stays inside the open dialog');
}
await page.screenshot({ path: path.join(SHOTS, 'accessibility-dialog-focus-fa.png') });
await page.keyboard.press('Escape');
await page.waitForFunction(() => !document.querySelector('#modalRoot .modal-card'));
assert.equal(await page.evaluate(() => document.activeElement?.id), 'fullAddEvent', 'Escape returns focus to the opener');

// Focus indicator: a real Tab press must match :focus-visible and draw a ring.
await page.evaluate(() => document.activeElement?.blur());
await page.keyboard.press('Tab');
const ring = await page.evaluate(() => {
  const el = document.activeElement;
  const style = getComputedStyle(el);
  return { visible: el.matches(':focus-visible'), shadow: style.boxShadow, outline: style.outlineStyle };
});
assert.equal(ring.visible, true, 'keyboard focus matches :focus-visible');
assert.ok(ring.shadow !== 'none' || (ring.outline !== 'none' && ring.outline !== ''), `a visible focus ring is drawn (${JSON.stringify(ring)})`);

// ---- tablist: one Tab stop, arrow keys, Home/End -------------------------
const tabState = await page.evaluate(() => {
  const tabs = [...document.querySelectorAll('.view-tabs .tab')];
  return {
    selected: tabs.filter((tab) => tab.getAttribute('aria-selected') === 'true').map((tab) => tab.dataset.view),
    tabbable: tabs.filter((tab) => tab.tabIndex === 0).map((tab) => tab.dataset.view)
  };
});
assert.deepEqual(tabState.selected, ['month']);
assert.deepEqual(tabState.tabbable, ['month']);
await page.evaluate(() => document.querySelector('.view-tabs .tab[data-view="month"]').focus());
await page.keyboard.press('ArrowLeft');
assert.equal(await app(() => window.ShavinApp.viewMode), 'week', 'RTL ArrowLeft moves to the next tab');
assert.equal(await page.evaluate(() => document.activeElement?.dataset.view), 'week');
await page.keyboard.press('Home');
assert.equal(await app(() => window.ShavinApp.viewMode), 'month');
await page.keyboard.press('End');
assert.equal(await app(() => window.ShavinApp.viewMode), 'agenda', 'End reaches the last primary tab');

// ---- keyboard-only create flow ------------------------------------------
await app(() => window.ShavinApp.setView('month'));
const before = await app(() => window.ShavinApp.data.events.length);
await page.locator('#fullAddEvent').focus();
await page.keyboard.press('Enter');
await page.waitForSelector('#modalRoot .modal-card');
await page.keyboard.press('Tab');
await page.keyboard.type('Keyboard only event');
assert.equal(await tabUntil(() => document.activeElement?.textContent?.trim() === 'ذخیره'), true, 'Save is reachable with Tab only');
await page.keyboard.press('Enter');
await page.waitForFunction(() => !document.querySelector('#modalRoot .modal-card'));
const after = await app(() => window.ShavinApp.data.events.length);
assert.equal(after, before + 1, 'the keyboard-only flow saved one event');
assert.ok(await app(() => window.ShavinApp.data.events.some((event) => event.title === 'Keyboard only event')));

// ---- day cell: Enter selects, double action stays available -------------
await app(() => window.ShavinApp.setView('month'));
const dayPick = await page.evaluate(() => {
  const days = [...document.querySelectorAll('#fullView .days-grid .day')];
  const target = days.find((day) => (day.getAttribute('aria-label') || '').includes('رویداد')) || days[Math.floor(days.length / 2)];
  target.focus();
  return target.getAttribute('aria-label');
});
assert.ok(dayPick.includes('رویداد'), 'the day name carries the event count');
await page.keyboard.press('Enter');
const selected = await app(() => window.ShavinApp.selectedISO);
assert.ok(selected, 'Enter on a day cell selects it');
const dayModal = await page.evaluate(() => { const card = document.querySelector('#modalRoot .modal-card'); return card ? { heading: card.querySelector('h1,h2,h3,h4')?.textContent, label: card.getAttribute('aria-labelledby') } : null; });
assert.equal(dayModal, null, `Enter on a day cell does not open the editor (${JSON.stringify(dayModal)})`);

// ---- non-colour cues -----------------------------------------------------
const cues = await page.evaluate(() => {
  const weekend = document.querySelector('#fullView .day.weekend .num');
  const weekdayHead = document.querySelector('#fullView .weekdays span.weekend');
  return {
    weekendUnderline: weekend ? getComputedStyle(weekend).textDecorationLine : '',
    weekdayUnderline: weekdayHead ? getComputedStyle(weekdayHead).textDecorationLine : ''
  };
});
assert.match(cues.weekendUnderline, /underline/);
assert.match(cues.weekdayUnderline, /underline/);
await app(() => window.ShavinApp.select('2026-03-21'));
await page.waitForFunction(() => document.querySelector('.day.holiday .day-mark'));
assert.ok(await page.locator('.day.holiday .day-mark').count() > 0, 'a holiday carries a visible mark, not only colour');

// ---- reduced motion: OS query and the stored preference ------------------
await page.emulateMedia({ reducedMotion: 'reduce' });
const osReduced = await page.evaluate(() => {
  const probe = document.createElement('div');
  probe.className = 'toast';
  document.body.append(probe);
  const orb = getComputedStyle(document.querySelector('.dock-orb'));
  const toast = getComputedStyle(probe);
  const result = { transition: orb.transitionDuration, animation: toast.animationDuration };
  probe.remove();
  return result;
});
assert.equal(osReduced.transition, '0s');
assert.equal(osReduced.animation, '0s');
await page.emulateMedia({ reducedMotion: 'no-preference' });
await app(() => window.ShavinApp.updatePrefs({ reducedMotion: true }));
const storedReduced = await page.evaluate(() => ({
  class: document.body.classList.contains('reduced-motion'),
  transition: getComputedStyle(document.querySelector('.dock-orb')).transitionDuration
}));
assert.equal(storedReduced.class, true);
assert.equal(storedReduced.transition, '0s');
await app(() => window.ShavinApp.updatePrefs({ reducedMotion: false }));

// ---- RTL/LTR labels, mixed direction, data preservation ------------------
const dataBefore = await app(() => JSON.stringify({
  events: window.ShavinApp.data.events,
  tasks: window.ShavinApp.data.tasks,
  notes: window.ShavinApp.data.notes,
  inbox: window.ShavinApp.data.inbox,
  trades: window.ShavinApp.data.trades
}));
await app(() => window.ShavinApp.setLocale('en'));
await page.waitForFunction(() => document.body.dir === 'ltr');
await app(() => window.ShavinApp.updatePrefs({ theme: 'light' }));
await page.waitForFunction(() => document.body.dataset.theme === 'light');
await page.waitForTimeout(400);
const english = await page.evaluate(() => ({
  dir: document.body.dir,
  lang: document.documentElement.lang,
  labels: Object.fromEntries(['dockView', 'popupView', 'popupClose', 'popupFocus', 'popupPrev', 'popupNext',
    'fullView', 'fullSearch', 'fullPopup', 'fullClose', 'fullPrev', 'fullNext',
    'taskStatusFilter', 'taskPriorityFilter', 'reminderTray', 'popupGrid', 'popupEvents']
    .map((id) => [id, document.getElementById(id)?.getAttribute('aria-label') || '']))
}));
assert.equal(english.dir, 'ltr');
assert.equal(english.lang, 'en');
for (const [id, label] of Object.entries(english.labels)) {
  assert.ok(label, `${id} has an English accessible name`);
  assert.doesNotMatch(label, /[\u0600-\u06FF]/, `${id} is not announced with a Persian name in English mode`);
}
scans['full-en'] = await scan('full-en');
const dataAfter = await app(() => JSON.stringify({
  events: window.ShavinApp.data.events,
  tasks: window.ShavinApp.data.tasks,
  notes: window.ShavinApp.data.notes,
  inbox: window.ShavinApp.data.inbox,
  trades: window.ShavinApp.data.trades
}));
assert.equal(dataAfter, dataBefore, 'switching locale never mutates records');
await page.evaluate(() => document.querySelectorAll('.toast').forEach((toast) => toast.remove()));
await page.screenshot({ path: path.join(SHOTS, 'accessibility-full-en-light.png') });

await app(() => window.ShavinApp.setLocale('fa'));
await app(() => window.ShavinApp.updatePrefs({ theme: 'dark' }));
await page.waitForFunction(() => document.body.dataset.theme === 'dark');
await page.waitForFunction(() => document.body.dir === 'rtl');
const persian = await page.evaluate(() => document.getElementById('popupClose').getAttribute('aria-label'));
assert.match(persian, /[\u0600-\u06FF]/, 'the Persian locale restores Persian names');

// Mixed-direction strings: an English title inside an RTL day still renders,
// and the day-view session band keeps its clock text LTR.
await app(() => window.ShavinApp.today());
await app(() => window.ShavinApp.setView('day'));
await page.waitForFunction(() => document.querySelector('.session-band-hours'));
const mixed = await page.evaluate(() => ({
  dir: document.body.dir,
  latinTitle: [...document.querySelectorAll('.day-view .timed-event, .timed-event')].some((el) => el.textContent.includes('Dentist appointment')),
  bandDir: document.querySelector('.session-band-hours')?.getAttribute('dir'),
  zoneDir: document.querySelector('.session-band-zone')?.getAttribute('dir')
}));
assert.equal(mixed.dir, 'rtl');
assert.equal(mixed.latinTitle, true, 'a Latin title stays readable in the RTL day view');
assert.equal(mixed.bandDir, 'ltr');
assert.equal(mixed.zoneDir, 'ltr');

// ---- zoom / large text: no horizontal clipping ---------------------------
await page.setViewportSize({ width: 1024, height: 720 });
await app(() => { document.documentElement.dataset.textSize = 'large'; window.ShavinApp.refresh(); });
await app(() => window.ShavinApp.applyMode('full'));
const overflow = await page.evaluate(() => {
  const boxes = ['.full-head', '.status-bar', '.view-tabs', '.modal-card'].map((selector) => {
    const el = document.querySelector(selector);
    return el ? { selector, overflow: el.scrollWidth - el.clientWidth } : null;
  }).filter(Boolean);
  return boxes;
});
for (const box of overflow) assert.ok(box.overflow <= 2, `${box.selector} does not clip horizontally (${box.overflow}px)`);
await page.screenshot({ path: path.join(SHOTS, 'accessibility-large-text-fa.png') });
await app(() => { document.documentElement.dataset.textSize = 'medium'; });

assert.deepEqual(pageErrors, [], `no console errors: ${pageErrors.join(' | ')}`);
await browser.close();
console.log(`accessibility OK; surfaces: ${Object.keys(scans).length}; controls: ${Object.values(scans).reduce((a, b) => a + b, 0)}; screenshots: 4`);
