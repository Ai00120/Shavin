// Computed-style acceptance for the six genuine theme identities.  Chromium
// proves the painted token differences and preview isolation; it is not Windows
// WPF/WebView2, native DPI, or screen-reader runtime evidence.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { selectSettingsSection } from '../support/settings-nav.mjs';
import { createDefaultData } from '../../src/ShavinCalendar.App/Web/js/core/storage.js';
import { THEME_IDS, THEME_LABEL_KEYS, THEME_ACCENTS, THEME_BACKGROUNDS, resolveAccent } from '../../src/ShavinCalendar.App/Web/js/core/appearance.js';
import { STRINGS } from '../../src/ShavinCalendar.App/Web/js/core/i18n.js';
import { parseColor, compositeOver, contrastRatio, A11Y_TEXT_CONTRAST_MIN } from '../../src/ShavinCalendar.App/Web/js/core/a11y.js';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const LOCALES = [{ id: 'fa', browser: 'fa-IR' }, { id: 'en', browser: 'en-US' }];
const BOX = { dock: { width: 88, height: 88 }, popup: { width: 400, height: 650 }, full: { width: 1180, height: 820 } };
const dateParts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Tehran', year: 'numeric', month: '2-digit', day: '2-digit'
}).formatToParts(new Date()).map(({ type, value }) => [type, value]));
const TODAY = `${dateParts.year}-${dateParts.month}-${dateParts.day}`;
const browser = await chromium.launch();
const errors = [];
let checks = 0;

function expect(condition, message) {
  checks += 1;
  assert.ok(condition, message);
}

function equal(actual, expected, message) {
  checks += 1;
  assert.equal(actual, expected, message);
}

function sameSet(values, label) {
  expect(new Set(values).size === THEME_IDS.length, `${label}: all six identities differ (${values.join(' | ')})`);
}

function atLeast(values, count, label) {
  expect(new Set(values).size >= count, `${label}: at least ${count} identities differ (${values.join(' | ')})`);
}

const normalizeHex = (value) => value.toLowerCase().replace(/^#(.)(.)(.)$/, '#$1$1$2$2$3$3');
const settle = (page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

async function open(locale) {
  const data = createDefaultData({ preferences: { theme: 'dark', accent: '', uiLocale: locale, timeZoneId: 'Asia/Tehran',
    tradingSessions: [{ id: 'theme-session', label: 'Theme session', timeZoneId: 'Asia/Tehran', weekdays: [0, 1, 2, 3, 4, 5, 6],
      start: '09:00', end: '17:00', enabled: true, exceptions: [] }] } });
  data.events = [{ id: 'theme-event', uid: 'theme-event@test', title: 'Theme record', allDay: false,
    start: { date: TODAY, time: '10:00', tz: 'Asia/Tehran' }, durationMinutes: 60, category: 'personal' }];
  const context = await browser.newContext({ viewport: BOX.full, locale: LOCALES.find((item) => item.id === locale).browser,
    timezoneId: 'Asia/Tehran', reducedMotion: 'reduce' });
  await context.addInitScript((initial) => {
    window.chrome = window.chrome || {};
    window.chrome.webview = { postMessage(message) {
      setTimeout(() => {
        const host = window.ShavinHost;
        if (!host) return;
        switch (message.action) {
          case 'ready': host.receiveData(initial, message.handshakeId); host.hostModeChanged('dock'); break;
          case 'mode': host.hostModeChanged(message.mode); break;
          case 'save': window.__themeLastSave = message.data; host.saveConfirmed(true, 'mock-saved'); break;
          case 'startupState': host.hostEvent({ requestId: message.requestId, ok: true, enabled: false }); break;
          case 'listBackups': host.hostEvent({ requestId: message.requestId, ok: true, backups: [] }); break;
          case 'dataPath': host.hostEvent({ requestId: message.requestId, ok: true, path: 'C:\\mock' }); break;
          default: if (message.requestId) host.hostEvent({ requestId: message.requestId, ok: true });
        }
      }, 5);
    } };
  }, data);
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(`${locale}: ${error.message}`));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(`${locale}: ${message.text()}`); });
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.ShavinApp && window.ShavinBridge?.isReady);
  await settle(page);
  return { context, page };
}

async function theme(page, id) {
  await page.evaluate((value) => window.ShavinApp.updatePrefs({ theme: value }), id);
  await page.waitForFunction((value) => document.body.dataset.theme === value, id);
  await settle(page);
}

async function mode(page, id, viewport = BOX[id]) {
  await page.setViewportSize(viewport);
  await page.evaluate((value) => window.ShavinBridge.mode(value), id);
  await page.waitForFunction((value) => document.body.dataset.mode === value && !document.body.classList.contains('surface-switching'), id);
  await page.locator(`#${id}View`).waitFor({ state: 'visible' });
  await settle(page);
}

async function openSettings(page, from = 'full') {
  if (await page.locator('.modal-card').count()) {
    await page.keyboard.press('Escape');
    await page.locator('.modal-card').waitFor({ state: 'detached' });
  }
  if (from !== 'full') {
    await page.locator('#popupFull').click();
    await page.waitForTimeout(250);
  }
  await page.locator('#fullSettings').click();
  await page.locator('#themePicker').waitFor({ state: 'visible' });
  await page.mouse.move(1, 1);
  await settle(page);
}

async function snapshot(page) {
  return page.evaluate(() => {
    const tokens = ['--bg', '--accent', '--card', '--field', '--panel-radius', '--card-radius', '--card-pad', '--card-gap',
      '--field-radius', '--control-radius', '--control-radius-lg', '--control-radius-sm', '--heading-weight', '--display-weight', '--label-weight',
      '--day-radius', '--day-radius-lg', '--day-number-radius', '--card-shadow', '--field-shadow', '--primary-shadow',
      '--dialog-shadow', '--selection-fill', '--selection-text', '--island-mark-radius', '--island-mark-ring'];
    const style = (selector) => {
      const node = document.querySelector(selector);
      if (!node) return null;
      const value = getComputedStyle(node);
      return { background: value.backgroundColor, image: value.backgroundImage, border: value.borderTopColor,
        borderWidth: value.borderTopWidth, radius: value.borderTopLeftRadius, bottomRadius: value.borderBottomLeftRadius, shadow: value.boxShadow,
        color: value.color, weight: value.fontWeight, tracking: value.letterSpacing, padding: value.paddingTop,
        gap: value.gap, transition: value.transitionDuration, animation: value.animationName };
    };
    const body = getComputedStyle(document.body);
    return {
      tokens: Object.fromEntries(tokens.map((name) => [name, body.getPropertyValue(name).trim()])),
      dock: style('#dockBtn'), mark: style('.dock-mark'), primaryLine: style('#dockPrimary'),
      popup: style('#popupView'), popupPrimary: style('#popupFull'), popupField: style('#popupNote'),
      panel: style('.day-panel'), panelBody: style('.day-panel-body'), panelFade: style('.day-panel-fade'), heading: style('.day-panel h2'),
      full: style('#fullView'), primary: style('#todayBtn'), field: style('#fullNote'), tab: style('.tab.active'),
      brand: style('.brand-logo'), monthNav: style('.month-nav'), monthLabel: style('.month-label'), eventChip: style('.month-view .event-chip'),
      day: style('.month-view .day'), dayNumber: style('.month-view .day .num'), selectedDay: style('.month-view .day.selected'),
      modal: style('.modal-card'), settingsField: style('#fontFamilySelect'), section: style('#appearanceSection h4'),
      profile: style('#profileKindSelect'), profileName: style('#profileNameInput'), zone: style('.zone-add select'),
      session: style('.session-label'), sessionZone: style('.session-editor-grid select'), sessionTime: style('.session-editor-grid input[type="time"]'),
      sessionException: style('.session-exception-add input'), checkbox: style('#modalRoot .check-row input[type="checkbox"]')
    };
  });
}

async function previews(page) {
  return page.evaluate(() => [...document.querySelectorAll('#themePicker .theme-option')].map((button) => {
    const root = button.querySelector('.theme-preview');
    const read = (selector) => {
      const node = root.querySelector(selector);
      const value = getComputedStyle(node);
      return { background: value.backgroundColor, image: value.backgroundImage, border: value.borderTopColor,
        borderWidth: value.borderTopWidth, radius: value.borderTopLeftRadius, shadow: value.boxShadow,
        color: value.color, weight: value.fontWeight, width: node.getBoundingClientRect().width };
    };
    const style = getComputedStyle(root);
    const outer = getComputedStyle(button);
    const rect = root.getBoundingClientRect();
    const buttonRect = button.getBoundingClientRect();
    const heading = root.querySelector('.theme-preview-heading');
    const range = document.createRange();
    range.selectNodeContents(heading);
    const headingTextWidth = range.getBoundingClientRect().width;
    return { id: button.dataset.themeChoice, theme: root.dataset.theme, hidden: root.getAttribute('aria-hidden'),
      name: button.getAttribute('aria-label'), selected: button.getAttribute('aria-pressed'),
      outerRadius: outer.borderTopLeftRadius, outerBorder: outer.borderTopColor, outerShadow: outer.boxShadow,
      canvas: { background: style.backgroundColor, image: style.backgroundImage, radius: style.borderTopLeftRadius,
        width: rect.width, inside: rect.left >= buttonRect.left && rect.right <= buttonRect.right },
      accent: style.getPropertyValue('--accent').trim(), bg: style.getPropertyValue('--bg').trim(),
      panel: read('.theme-preview-panel'), heading: read('.theme-preview-heading'), field: read('.theme-preview-field'),
      day: read('.theme-preview-day'), primary: read('.theme-preview-primary'), secondary: read('.theme-preview-secondary'),
      title: heading.textContent.trim(), headingFits: headingTextWidth <= heading.getBoundingClientRect().width + 0.5,
      digit: root.querySelector('.theme-preview-day').textContent.trim()
    };
  }));
}

function scaled(actual, token, factor, label) {
  expect(Math.abs(parseFloat(actual) - parseFloat(token) * factor) <= 0.05, `${label}: ${actual} is ${factor} × ${token}`);
}

function color(value) {
  const parsed = parseColor(value);
  assert.ok(parsed, `usable colour: ${value}`);
  return parsed;
}

function readable(foreground, background, label) {
  const ratio = contrastRatio(foreground, background);
  expect(ratio >= A11Y_TEXT_CONTRAST_MIN, `${label}: ${ratio.toFixed(2)}:1 must stay at or above ${A11Y_TEXT_CONTRAST_MIN}:1`);
}

function geometry(snapshot) {
  return [snapshot.panel.radius, snapshot.panel.borderWidth, snapshot.panel.shadow, snapshot.panelBody.padding, snapshot.panelBody.gap,
    snapshot.field.radius, snapshot.field.shadow, snapshot.primary.radius, snapshot.primary.image, snapshot.primary.shadow,
    snapshot.day.radius, snapshot.dayNumber.radius, snapshot.heading.weight, snapshot.dock.mark.radius, snapshot.dock.primaryLine.weight];
}

try {
  const localeGeometry = {};
  for (const locale of LOCALES) {
    const { context, page } = await open(locale.id);
    try {
      const snapshots = {};
      const previewMatrix = {};
      for (const id of THEME_IDS) {
        await theme(page, id);
        await mode(page, 'dock');
        const dock = await snapshot(page);
        equal(dock.dock.radius, '50%', `${locale.id}/${id}: the native circle remains a full circle`);
        equal(dock.mark.radius, dock.tokens['--island-mark-radius'], `${locale.id}/${id}: dock mark uses its own corner token`);
        equal(dock.primaryLine.weight, dock.tokens['--display-weight'], `${locale.id}/${id}: dock primary line uses the display role`);
        expect(dock.dock.shadow !== 'none', `${locale.id}/${id}: the circle retains its visible ring`);

        await mode(page, 'popup');
        const popup = await snapshot(page);
        equal(popup.popup.radius, popup.tokens['--panel-radius'], `${locale.id}/${id}: popup uses the floating radius`);
        equal(popup.popupField.radius, popup.tokens['--field-radius'], `${locale.id}/${id}: popup field uses its field radius`);
        equal(popup.popupPrimary.radius, popup.tokens['--control-radius-lg'], `${locale.id}/${id}: popup primary keeps the control role`);

        await mode(page, 'full');
        const full = await snapshot(page);
        equal(full.panel.radius, full.tokens['--card-radius'], `${locale.id}/${id}: the day panel uses the card radius`);
        equal(full.panelFade.radius, '0px', `${locale.id}/${id}: panel fade leaves the top corners square`);
        equal(full.panelFade.bottomRadius, full.tokens['--card-radius'], `${locale.id}/${id}: panel fade follows the card corner`);
        equal(full.panel.borderWidth, id === 'high-contrast' ? '2px' : '1px', `${locale.id}/${id}: card border weight is intentional`);
        equal(full.panelBody.padding, full.tokens['--card-pad'], `${locale.id}/${id}: the panel padding follows the theme density`);
        equal(full.panelBody.gap, full.tokens['--card-gap'], `${locale.id}/${id}: the panel gap follows the theme density`);
        equal(full.heading.weight, full.tokens['--display-weight'], `${locale.id}/${id}: the panel heading uses the display role`);
        equal(full.field.radius, full.tokens['--field-radius'], `${locale.id}/${id}: full field uses its field radius`);
        equal(full.day.radius, full.tokens['--day-radius-lg'], `${locale.id}/${id}: full day uses its calendar geometry`);
        equal(full.dayNumber.radius, full.tokens['--day-number-radius'], `${locale.id}/${id}: calendar marker uses its own shape`);
        const selectedFill = await page.evaluate(() => {
          const element = document.querySelector('.month-view .day.selected');
          const probe = document.createElement('span');
          probe.style.backgroundColor = 'var(--day-selection-fill)';
          element.append(probe);
          const value = getComputedStyle(probe).backgroundColor;
          probe.remove();
          return value;
        });
        equal(full.selectedDay.background, selectedFill, `${locale.id}/${id}: selected calendar day uses its own selection token`);
        equal(full.primary.radius, full.tokens['--control-radius-lg'], `${locale.id}/${id}: primary control geometry is theme-owned`);
        equal(full.primary.image, popup.popupPrimary.image, `${locale.id}/${id}: the primary treatment matches across popup and full`);
        equal(full.primary.shadow, popup.popupPrimary.shadow, `${locale.id}/${id}: primary elevation matches across popup and full`);
        equal(full.brand.radius, full.tokens['--control-radius-lg'], `${locale.id}/${id}: brand mark uses the control geometry`);
        equal(full.brand.image, full.primary.image, `${locale.id}/${id}: brand mark follows the primary treatment`);
        equal(full.brand.shadow, full.primary.shadow, `${locale.id}/${id}: brand elevation follows the primary treatment`);
        equal(full.brand.weight, full.tokens['--display-weight'], `${locale.id}/${id}: brand mark uses the display role`);
        equal(full.monthNav.radius, full.tokens['--control-radius-lg'], `${locale.id}/${id}: calendar navigator uses the control geometry`);
        equal(full.monthLabel.radius, full.tokens['--control-radius'], `${locale.id}/${id}: calendar label uses the control geometry`);
        equal(full.monthLabel.weight, full.tokens['--display-weight'], `${locale.id}/${id}: calendar label uses the display role`);
        scaled(full.eventChip.radius, full.tokens['--control-radius-sm'], 0.625, `${locale.id}/${id}: calendar event chip`);
        equal(full.full.radius, '0px', `${locale.id}/${id}: full still fills its native square window`);
        equal(full.primary.transition, '0s', `${locale.id}/${id}: OS reduced motion remains instant`);

        for (const [view, head] of [['week', '.week-head .col-head'], ['day', '.day-head .col-head']]) {
          await page.locator(`[data-view="${view}"]`).click();
          await page.waitForSelector(head);
          await page.waitForSelector('.timed-event', { state: 'attached' });
          await settle(page);
          const geometry = await page.evaluate((selector) => Object.fromEntries([selector, '.all-day-cell', '.timed-event'].map((target) => {
            const element = document.querySelector(target);
            return [target, element ? getComputedStyle(element).borderTopLeftRadius : null];
          })), head);
          for (const [target, radius] of Object.entries(geometry)) {
            equal(radius, full.tokens['--control-radius-sm'], `${locale.id}/${id}: ${view} ${target} uses control geometry`);
          }
        }
        await page.locator('[data-view="month"]').click();
        await page.waitForSelector('.month-view .days-grid');
        await settle(page);

        await openSettings(page);
        const settings = await snapshot(page);
        equal(settings.modal.radius, settings.tokens['--panel-radius'], `${locale.id}/${id}: dialog shares the popup radius`);
        equal(settings.settingsField.radius, settings.tokens['--field-radius'], `${locale.id}/${id}: settings field uses the same geometry`);
        equal(settings.settingsField.border, full.field.border, `${locale.id}/${id}: field borders match across full and settings`);
        equal(settings.settingsField.shadow, full.field.shadow, `${locale.id}/${id}: field elevation matches across full and settings`);
        for (const key of ['profile', 'profileName', 'zone', 'session', 'sessionZone', 'sessionTime', 'sessionException']) {
          expect(settings[key] !== null, `${locale.id}/${id}: ${key} field exists`);
          equal(settings[key].radius, settings.tokens['--field-radius'], `${locale.id}/${id}: ${key} field uses the field geometry`);
          equal(settings[key].border, full.field.border, `${locale.id}/${id}: ${key} field matches the field border`);
          equal(settings[key].shadow, full.field.shadow, `${locale.id}/${id}: ${key} field matches the field elevation`);
        }
        scaled(settings.checkbox.radius, settings.tokens['--control-radius-sm'], 0.75, `${locale.id}/${id}: checkbox corner`);
        if (id === 'high-contrast') equal(settings.modal.shadow, 'none', `${locale.id}/${id}: high contrast has no decorative dialog elevation`);
        else expect(settings.modal.shadow !== 'none', `${locale.id}/${id}: dialog elevation is deliberate`);
        const list = await previews(page);
        equal(list.length, 6, `${locale.id}/${id}: all six previews exist`);
        equal(list.filter((item) => item.selected === 'true').length, 1, `${locale.id}/${id}: exactly one preview is selected`);
        equal(list.find((item) => item.selected === 'true').id, id, `${locale.id}/${id}: selection follows the stored ID`);
        for (const item of list) {
          equal(item.theme, item.id, `${locale.id}/${id}: ${item.id} preview has its own scope`);
          equal(item.hidden, 'true', `${locale.id}/${id}: ${item.id} miniature is decorative`);
          equal(item.name, STRINGS[locale.id][THEME_LABEL_KEYS[item.id]], `${locale.id}/${id}: ${item.id} has its localized accessible name`);
          equal(normalizeHex(item.bg), normalizeHex(THEME_BACKGROUNDS[item.id]), `${locale.id}/${id}: ${item.id} preview uses its own canvas`);
          equal(item.accent, THEME_ACCENTS[item.id], `${locale.id}/${id}: ${item.id} preview uses its own curated accent`);
          equal(item.title, STRINGS[locale.id].today, `${locale.id}/${id}: ${item.id} preview heading is localized`);
          expect(item.canvas.inside && item.canvas.width > 50 && item.panel.width > 0 && item.field.width > 0,
            `${locale.id}/${id}: ${item.id} miniature paints without overflowing`);
          expect(item.headingFits, `${locale.id}/${id}: ${item.id} miniature heading is not ellipsized`);
        }
        previewMatrix[id] = list;
        snapshots[id] = { ...full, ...{ dock, popup, settings } };
        await page.keyboard.press('Escape');
        await page.locator('.modal-card').waitFor({ state: 'detached' });
      }

      sameSet(THEME_IDS.map((id) => snapshots[id].panel.radius), `${locale.id} card radius`);
      sameSet(THEME_IDS.map((id) => snapshots[id].panel.shadow), `${locale.id} card elevation`);
      sameSet(THEME_IDS.map((id) => snapshots[id].panelBody.padding), `${locale.id} card padding`);
      sameSet(THEME_IDS.map((id) => snapshots[id].dayNumber.radius), `${locale.id} calendar marker geometry`);
      sameSet(THEME_IDS.map((id) => snapshots[id].dock.mark.radius), `${locale.id} dock mark geometry`);
      atLeast(THEME_IDS.map((id) => snapshots[id].primary.shadow), 5, `${locale.id} primary elevation`);
      sameSet(THEME_IDS.map((id) => snapshots[id].field.shadow), `${locale.id} field elevation`);
      expect(new Set(THEME_IDS.map((id) => snapshots[id].heading.weight)).size >= 2, `${locale.id}: headings use more than one weight`);
      expect(new Set(THEME_IDS.map((id) => snapshots[id].tokens['--label-weight'])).size >= 2, `${locale.id}: label roles use more than one weight`);

      for (const active of THEME_IDS) {
        for (const item of previewMatrix[active]) {
          const target = snapshots[item.id];
          equal(item.panel.background, target.panel.background, `${locale.id}/${active}: ${item.id} preview card matches the real card`);
          equal(item.panel.border, target.panel.border, `${locale.id}/${active}: ${item.id} preview border matches the real card`);
          equal(item.field.background, target.field.background, `${locale.id}/${active}: ${item.id} preview field matches the real field`);
          equal(item.field.border, target.field.border, `${locale.id}/${active}: ${item.id} preview field border matches the real field`);
          equal(item.primary.image, target.primary.image, `${locale.id}/${active}: ${item.id} preview button matches the real button`);
          equal(item.day.radius, target.dayNumber.radius, `${locale.id}/${active}: ${item.id} preview day matches the real marker`);
          equal(item.heading.weight, target.settings.section.weight, `${locale.id}/${active}: ${item.id} preview heading matches the section role`);
          scaled(item.canvas.radius, target.tokens['--panel-radius'], 0.4, `${locale.id}/${active}: ${item.id} preview canvas`);
          scaled(item.panel.radius, target.tokens['--card-radius'], 0.55, `${locale.id}/${active}: ${item.id} preview card`);
          scaled(item.field.radius, target.tokens['--field-radius'], 0.55, `${locale.id}/${active}: ${item.id} preview field`);
          scaled(item.primary.radius, target.tokens['--control-radius-lg'], 0.6, `${locale.id}/${active}: ${item.id} preview primary`);
        }
      }

      for (const id of THEME_IDS) {
        const state = snapshots[id];
        const bg = color(state.tokens['--bg']);
        const card = compositeOver(state.tokens['--card'], bg);
        const field = compositeOver(state.tokens['--field'], bg);
        const accent = resolveAccent('', id);
        readable(color(state.heading.color), card, `${locale.id}/${id} heading on card`);
        readable(color(state.field.color), field, `${locale.id}/${id} field text`);
        const fullSurface = compositeOver(state.full.background, bg);
        readable(color(state.selectedDay.color), compositeOver(state.selectedDay.background, fullSurface), `${locale.id}/${id} selected calendar day`);
        readable(color(state.primary.color), color(accent.accent), `${locale.id}/${id} primary label`);
        readable(color(state.primary.color), color(accent.accent2), `${locale.id}/${id} primary gradient endpoint`);
        readable(color(state.tab.color), state.tab.background === 'rgba(0, 0, 0, 0)' ? bg : compositeOver(state.tab.background, bg),
          `${locale.id}/${id} selected tab`);
      }
      localeGeometry[locale.id] = Object.fromEntries(THEME_IDS.map((id) => [id, geometry(snapshots[id])]));

      // The saved accent remains independent of the previews and high contrast.
      await theme(page, 'dark');
      await page.evaluate(() => window.ShavinApp.updatePrefs({ accent: '#ff8800' }));
      await openSettings(page);
      equal(await page.evaluate(() => getComputedStyle(document.body).getPropertyValue('--accent').trim()), '#ff8800', `${locale.id}: custom accent is painted`);
      equal((await previews(page)).find((item) => item.id === 'dark').accent, THEME_ACCENTS.dark, `${locale.id}: the preview keeps the curated identity`);
      await page.locator('[data-theme-choice="high-contrast"]').click();
      equal(await page.evaluate(() => window.ShavinApp.prefs.accent), '#ff8800', `${locale.id}: high contrast does not overwrite the saved accent`);
      equal(await page.evaluate(() => getComputedStyle(document.body).getPropertyValue('--accent').trim()), THEME_ACCENTS['high-contrast'], `${locale.id}: high contrast owns its accent`);
      await page.locator('[data-theme-choice="dark"]').click();
      equal(await page.evaluate(() => getComputedStyle(document.body).getPropertyValue('--accent').trim()), '#ff8800', `${locale.id}: custom accent returns with the theme`);
      equal(await page.evaluate(() => window.ShavinApp.data.events[0].title), 'Theme record', `${locale.id}: theme changes preserve event data`);
      await page.keyboard.press('Escape');
      await page.locator('.modal-card').waitFor({ state: 'detached' });

      await mode(page, 'popup', { width: 360, height: 600 });
      await openSettings(page, 'popup');
      const narrow = await page.evaluate(() => ({ columns: getComputedStyle(document.getElementById('themePicker')).gridTemplateColumns.split(' ').length,
        overflow: document.querySelector('.modal-card').scrollWidth > document.querySelector('.modal-card').clientWidth + 1 }));
      equal(narrow.columns, 2, `${locale.id}: narrow settings keeps two preview columns`);
      equal(narrow.overflow, false, `${locale.id}: narrow previews never create horizontal dialog overflow`);
      await page.keyboard.press('Escape');
      await page.locator('.modal-card').waitFor({ state: 'detached' });

      await mode(page, 'full');
      await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' });
      await openSettings(page);
      await page.keyboard.press('Tab');
      // Each control lives in its own section of the split dialog, and a
      // hidden control cannot take focus, so the section is painted first.
      const targets = [
        { selector: '.theme-option.on', section: 'general' },
        { selector: '[data-theme-choice="light"]', section: 'general' },
        { selector: '#fontFamilySelect', section: 'appearance' },
        { selector: '#profileKindSelect', section: 'profiles' },
        { selector: '[data-settings-panel]:not([hidden]) .check-row input[type="checkbox"]', section: 'dock' }
      ];
      const forced = [];
      for (const target of targets) {
        await selectSettingsSection(page, target.section);
        forced.push(await page.evaluate((selector) => {
          const element = document.querySelector(selector);
          element.focus();
          const style = getComputedStyle(element);
          return { selector, outline: style.outlineStyle, width: parseFloat(style.outlineWidth), offset: style.outlineOffset,
            shadow: style.boxShadow, focused: element.matches(':focus-visible') };
        }, target.selector));
      }
      for (const item of forced) {
        equal(item.focused, true, `${locale.id}: forced colors ${item.selector} is keyboard focused`);
        equal(item.outline, 'solid', `${locale.id}: forced colors preserves ${item.selector} outline`);
        equal(item.width, item.selector.includes('checkbox') ? 2 : 3, `${locale.id}: forced colors preserves ${item.selector} focus width`);
        equal(item.offset, '2px', `${locale.id}: forced colors separates ${item.selector} focus from the control`);
        equal(item.shadow, 'none', `${locale.id}: forced colors drops ${item.selector} decorative shadow`);
      }
      await page.emulateMedia({ forcedColors: 'none', reducedMotion: 'reduce' });
    } finally {
      await context.close();
    }
  }
  for (const id of THEME_IDS) {
    assert.deepEqual(localeGeometry.fa[id], localeGeometry.en[id], `${id}: visual geometry is stable across Persian and English`);
    checks += 1;
  }
  assert.deepEqual(errors, []);
  checks += 1;
  console.log(`Theme identities OK; ${checks} computed-style checks across ${THEME_IDS.length} themes and ${LOCALES.length} locales (Chromium only).`);
} finally {
  await browser.close();
}
