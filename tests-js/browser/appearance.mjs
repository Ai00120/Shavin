// Chromium validation for the appearance settings (P7-01): the accent, font,
// text size, density, popup size and window opacity are changed from the real
// settings surface, applied live, saved through the host bridge and restored
// after a restart; a damaged document falls back to the safe defaults and every
// setting has its own reset.
import { chromium } from 'playwright';
import { selectSettingsSection } from '../support/settings-nav.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createDefaultData, SCHEMA_VERSION } from '../../src/ShavinCalendar.App/Web/js/core/storage.js';
import {
  THEME_ACCENTS, THEME_BACKGROUNDS, THEME_IDS, LIGHT_THEME_IDS, ACCENT_CONTRAST_MIN,
  contrastRatio, TEXT_SIZES, DENSITIES
} from '../../src/ShavinCalendar.App/Web/js/core/appearance.js';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.resolve('evidence/screenshots');
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
const failures = [];

function documentWithEvents() {
  const document = createDefaultData();
  document.events = [
    {
      id: 'evt-appearance-1',
      uid: 'evt-appearance-1@test',
      title: 'رویداد نمونه',
      allDay: false,
      start: { date: '2026-12-17', time: '10:00', tz: 'UTC' },
      durationMinutes: 60,
      category: 'personal'
    }
  ];
  return document;
}

async function openPage(document) {
  const context = await browser.newContext({ viewport: { width: 1100, height: 800 }, locale: 'fa-IR' });
  await context.addInitScript((initial) => {
    window.__hostMessages = [];
    window.chrome = window.chrome || {};
    window.chrome.webview = {
      postMessage(message) {
        window.__hostMessages.push(JSON.parse(JSON.stringify(message)));
        setTimeout(() => {
          const host = window.ShavinHost;
          if (!host) return;
          switch (message.action) {
            case 'ready':
              host.receiveData(initial, message.handshakeId);
              host.hostModeChanged('dock');
              break;
            case 'save':
              host.saveConfirmed(true, 'mock-saved');
              host.hostEvent({ requestId: message.requestId, ok: true });
              break;
            case 'startupState':
              host.hostEvent({ requestId: message.requestId, ok: true, enabled: false });
              break;
            case 'listBackups':
              host.hostEvent({ requestId: message.requestId, ok: true, backups: [] });
              break;
            case 'dataPath':
              host.hostEvent({ requestId: message.requestId, ok: true, path: 'C:\\mock' });
              break;
            default:
              break;
          }
        }, 5);
      }
    };
  }, document);
  const page = await context.newPage();
  const errors = [];
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.ShavinApp && window.ShavinBridge?.isReady);
  await page.waitForTimeout(500);
  return { context, page, errors };
}

const snapshot = (page) => page.evaluate(() => {
  const bodyStyle = getComputedStyle(document.body);
  const rootStyle = getComputedStyle(document.documentElement);
  const muted = document.querySelector('.muted');
  const popup = document.getElementById('popupView');
  const primary = document.querySelector('.primary-btn');
  return {
    prefs: JSON.parse(JSON.stringify(window.ShavinApp.prefs)),
    accentDataset: document.body.dataset.accent,
    fontDataset: document.body.dataset.font,
    textSizeDataset: document.documentElement.dataset.textSize,
    densityDataset: document.documentElement.dataset.density,
    popupSizeDataset: document.body.dataset.popupSize,
    accentVar: bodyStyle.getPropertyValue('--accent').trim(),
    onAccentVar: bodyStyle.getPropertyValue('--on-accent').trim(),
    inlineOnAccent: document.body.style.getPropertyValue('--on-accent').trim(),
    fontScale: rootStyle.getPropertyValue('--font-scale').trim(),
    densityVar: rootStyle.getPropertyValue('--density').trim(),
    fontFamily: bodyStyle.fontFamily,
    mutedFontSize: muted ? parseFloat(getComputedStyle(muted).fontSize) : null,
    popupPaddingTop: popup ? parseFloat(getComputedStyle(popup).paddingTop) : null,
    primaryColor: primary ? getComputedStyle(primary).color : null,
    bodyOpacity: getComputedStyle(document.body).opacity,
    messages: window.__hostMessages.slice(),
    issues: window.ShavinApp.data.meta?.preferenceIssues ?? null,
    titles: window.ShavinApp.data.events.map((event) => event.title)
  };
});

const lastSave = (messages) => messages.filter((message) => message.action === 'save').at(-1)?.data;
const lastAction = (messages, action) => messages.filter((message) => message.action === action).at(-1);

async function openSettingsFromPopup(page) {
  await page.evaluate(async () => {
  document.getElementById('popupFull')?.click();
  await new Promise((resolve) => setTimeout(resolve, 300));
  document.getElementById('fullSettings')?.click();
});
  await page.waitForSelector('#settingsPanels');
  await selectSettingsSection(page, 'appearance');
  await page.waitForTimeout(150);
}

try {
  // ---------- defaults: nothing changes until the user chooses ----------
  {
    const { context, page, errors } = await openPage(documentWithEvents());
    const start = await snapshot(page);
    assert.equal(start.accentDataset, 'theme', 'the default accent is the theme accent');
    assert.equal(start.accentVar, THEME_ACCENTS.dark, 'the dark theme accent is painted');
    assert.match(start.onAccentVar, /^#[0-9a-f]{6}$/, 'the theme declares the label colour it draws on its accent');
    assert.ok(contrastRatio(start.onAccentVar, start.accentVar) >= ACCENT_CONTRAST_MIN,
      'the theme label keeps the accent contrast floor');
    assert.equal(start.inlineOnAccent, '', 'the app inlines no accent variable while the theme owns the accent');
    assert.equal(start.fontDataset, 'auto');
    assert.equal(start.textSizeDataset, 'medium');
    assert.equal(start.densityDataset, 'comfortable');
    assert.equal(Number(start.fontScale), 1, 'medium text is the untouched scale');
    assert.equal(Number(start.densityVar), 1, 'comfortable density is the untouched spacing');
    assert.equal(start.mutedFontSize, 12, 'the shipped typography is unchanged at medium');
    assert.equal(Math.round(start.popupPaddingTop), 12, 'the shipped spacing is unchanged at comfortable');
    assert.equal(start.popupSizeDataset, 'medium');
    assert.equal(lastAction(start.messages, 'popupSize')?.size, 'medium', 'the host receives the popup size on load');
    assert.equal(lastAction(start.messages, 'opacity')?.value, 100, 'the host receives the opacity on load');
    assert.deepEqual(errors, []);
    await page.screenshot({ path: path.join(OUT, 'appearance-01-default.png') });
    await context.close();
  }

  // ---------- live changes from the settings surface ----------
  const { context, page, errors } = await openPage(documentWithEvents());
  await openSettingsFromPopup(page);
  await page.locator('#appearanceSection').scrollIntoViewIfNeeded();
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(OUT, 'appearance-02-settings.png') });

  // Accent: the colour input writes the preference and paints the variables.
  await page.locator('#accentColor').fill('#ff8800');
  await page.waitForTimeout(500);
  let state = await snapshot(page);
  assert.equal(state.prefs.accent, '#ff8800', 'the accent is stored');
  assert.equal(state.accentDataset, 'custom', 'a user accent switches the painted variables on');
  assert.equal(state.accentVar, '#ff8800', 'the accent variable is applied live');
  assert.ok(['#ffffff', '#000000'].includes(state.onAccentVar), 'label text on the accent is derived');
  assert.equal(state.inlineOnAccent, state.onAccentVar, 'a user accent inlines the derived label colour');
  assert.ok(contrastRatio(state.onAccentVar, state.accentVar) >= ACCENT_CONTRAST_MIN, 'label contrast keeps the floor');
  assert.equal(state.primaryColor, state.onAccentVar === '#ffffff' ? 'rgb(255, 255, 255)' : 'rgb(0, 0, 0)',
    'primary buttons use the readable label colour');

  // Font family.
  await page.locator('#fontFamilySelect').selectOption('tahoma');
  await page.waitForTimeout(300);
  state = await snapshot(page);
  assert.equal(state.prefs.fontFamily, 'tahoma');
  assert.equal(state.fontDataset, 'tahoma');
  assert.match(state.fontFamily, /Tahoma/, 'the chosen family is painted');

  // Text size: one multiplier rescales the typography tokens.
  await page.locator('#textSizeControl button[data-value="large"]').click();
  await page.waitForTimeout(300);
  state = await snapshot(page);
  assert.equal(state.prefs.textSize, 'large');
  assert.equal(state.textSizeDataset, 'large');
  assert.equal(Number(state.fontScale), TEXT_SIZES.large);
  assert.ok(Math.abs(state.mutedFontSize - 12 * TEXT_SIZES.large) < 0.1,
    `text size applies to real text (${state.mutedFontSize}px)`);

  // Density: the spacing of the popup and the lists follows.
  await page.locator('#densityControl button[data-value="compact"]').click();
  await page.waitForTimeout(300);
  state = await snapshot(page);
  assert.equal(state.prefs.density, 'compact');
  assert.equal(state.densityDataset, 'compact');
  assert.equal(Number(state.densityVar), DENSITIES.compact);
  assert.ok(Math.abs(state.popupPaddingTop - 12 * DENSITIES.compact) < 0.2,
    `density applies to real spacing (${state.popupPaddingTop}px)`);

  // Large text must reflow instead of clipping: the full surface and the
  // settings grid stay inside their own boxes at the largest scale.
  await page.evaluate(() => window.ShavinBridge.mode('full'));
  await page.waitForTimeout(400);
  const layout = await page.evaluate(() => {
    const full = document.getElementById('fullView');
    const grid = document.querySelector('#appearanceSection .settings-grid');
    return {
      mode: document.body.dataset.mode,
      fullScroll: full.scrollWidth,
      fullClient: full.clientWidth,
      gridScroll: grid ? grid.scrollWidth : 0,
      gridClient: grid ? grid.clientWidth : 0
    };
  });
  assert.equal(layout.mode, 'full', 'the full surface opened');
  assert.ok(layout.fullScroll <= layout.fullClient + 1,
    `the full view must not overflow (${layout.fullScroll} > ${layout.fullClient})`);
  assert.ok(layout.gridScroll <= layout.gridClient + 1,
    `the appearance grid must not overflow (${layout.gridScroll} > ${layout.gridClient})`);

  // Popup size and window opacity are host-owned, so the message is the proof.
  await selectSettingsSection(page, 'dock');
  await page.locator('#popupSizeSelect').selectOption('large');
  await page.waitForTimeout(300);
  await page.locator('#windowOpacitySelect').selectOption('70');
  await page.waitForTimeout(600);
  state = await snapshot(page);
  assert.equal(state.prefs.popupSize, 'large');
  assert.equal(state.popupSizeDataset, 'large');
  assert.deepEqual(lastAction(state.messages, 'popupSize'), { protocol: 1, action: 'popupSize', size: 'large' });
  assert.equal(state.prefs.windowOpacity, 70);
  assert.equal(lastAction(state.messages, 'opacity').value, 70, 'the host receives the transparency');
  await selectSettingsSection(page, 'appearance');
  await page.locator('#appearanceSection').scrollIntoViewIfNeeded();
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(OUT, 'appearance-03-applied.png') });

  const saved = lastSave(state.messages);
  assert.ok(saved, 'the appearance changes are saved');
  assert.equal(saved.preferences.accent, '#ff8800');
  assert.equal(saved.preferences.fontFamily, 'tahoma');
  assert.equal(saved.preferences.textSize, 'large');
  assert.equal(saved.preferences.density, 'compact');
  assert.equal(saved.preferences.popupSize, 'large');
  assert.equal(saved.preferences.windowOpacity, 70);
  assert.deepEqual(saved.events.map((event) => event.title), ['رویداد نمونه'], 'appearance never touches the data');
  assert.equal(saved.schemaVersion, SCHEMA_VERSION, 'the document stays on the current schema');
  assert.deepEqual(errors, []);

  // ---------- restart: the saved document restores every choice ----------
  await context.close();
  const restarted = await openPage(saved);
  const afterRestart = await snapshot(restarted.page);
  assert.equal(afterRestart.prefs.accent, '#ff8800', 'the accent survives a restart');
  assert.equal(afterRestart.prefs.fontFamily, 'tahoma');
  assert.equal(afterRestart.prefs.textSize, 'large');
  assert.equal(afterRestart.prefs.density, 'compact');
  assert.equal(afterRestart.prefs.popupSize, 'large');
  assert.equal(afterRestart.prefs.windowOpacity, 70);
  assert.equal(afterRestart.accentVar, '#ff8800', 'the restored accent is painted');
  assert.equal(Number(afterRestart.fontScale), TEXT_SIZES.large, 'the restored text size is painted');
  assert.equal(Number(afterRestart.densityVar), DENSITIES.compact, 'the restored density is painted');
  assert.equal(lastAction(afterRestart.messages, 'popupSize')?.size, 'large', 'the host is told the popup size after a restart');
  assert.equal(lastAction(afterRestart.messages, 'opacity')?.value, 70, 'the host is told the opacity after a restart');
  assert.deepEqual(afterRestart.titles, ['رویداد نمونه'], 'events survive the restart');
  assert.deepEqual(restarted.errors, []);

  // LOC-01: the chosen font and scale follow the language switch (RTL/LTR)
  // without touching the stored records.
  await restarted.page.evaluate(() => window.ShavinApp.setLocale('en'));
  await restarted.page.waitForTimeout(400);
  const english = await restarted.page.evaluate(() => ({
    dir: document.body.getAttribute('dir'),
    font: document.body.dataset.font,
    family: getComputedStyle(document.body).fontFamily,
    scale: Number(getComputedStyle(document.documentElement).getPropertyValue('--font-scale')),
    titles: window.ShavinApp.data.events.map((event) => event.title),
    locale: window.ShavinApp.prefs.uiLocale
  }));
  assert.equal(english.locale, 'en');
  assert.equal(english.dir, 'ltr', 'English switches the layout direction');
  assert.equal(english.font, 'tahoma', 'the chosen family is kept across the language switch');
  assert.match(english.family, /Tahoma/);
  assert.equal(english.scale, TEXT_SIZES.large, 'the text scale is kept across the language switch');
  assert.deepEqual(english.titles, ['رویداد نمونه'], 'a language switch never rewrites data');

  // ---------- high contrast owns the accent and the window opacity ----------
  await restarted.page.evaluate(() => window.ShavinApp.updatePrefs({ theme: 'high-contrast' }));
  await restarted.page.waitForTimeout(300);
  const highContrast = await snapshot(restarted.page);
  assert.equal(highContrast.accentDataset, 'theme', 'high contrast ignores the stored accent');
  assert.equal(highContrast.accentVar, THEME_ACCENTS['high-contrast'], 'the high contrast accent is painted');
  assert.equal(highContrast.prefs.accent, '#ff8800', 'the stored accent is kept for when the theme changes back');
  assert.equal(lastAction(highContrast.messages, 'opacity').value, 100, 'high contrast needs an opaque window');
  assert.deepEqual(restarted.errors, []);

  // ---------- the premium identities paint every surface and keep the
  // native colour scheme in step ----------
  for (const theme of THEME_IDS) {
    await restarted.page.evaluate((name) => window.ShavinApp.updatePrefs({ theme: name }), theme);
    await restarted.page.waitForTimeout(260);
    const painted = await restarted.page.evaluate(() => ({
      theme: document.body.dataset.theme,
      bodyBg: getComputedStyle(document.body).getPropertyValue('--bg').trim(),
      colorScheme: document.documentElement.style.colorScheme,
      cardBg: getComputedStyle(document.body).getPropertyValue('--card').trim()
    }));
    const background = painted.bodyBg.toLowerCase().replace(/^#(.)(.)(.)$/, '#$1$1$2$2$3$3');
    assert.equal(painted.theme, theme, `${theme} reaches the rendered theme attribute`);
    assert.equal(background, THEME_BACKGROUNDS[theme], `${theme} paints its own page background`);
    assert.ok(painted.cardBg, `${theme} declares the shared card surface`);
    assert.equal(painted.colorScheme, LIGHT_THEME_IDS.includes(theme) ? 'light' : 'dark',
      `${theme} keeps the native colour scheme in step`);
  }
  await restarted.page.evaluate(() => window.ShavinApp.updatePrefs({ theme: 'high-contrast' }));
  await restarted.page.waitForTimeout(220);

  // ---------- per-setting reset ----------
  await openSettingsFromPopup(restarted.page);
  await restarted.page.locator('[data-reset-setting="accent"]').click();
  await restarted.page.waitForSelector('#settingsPanels');
  await selectSettingsSection(restarted.page, 'appearance');
  await restarted.page.waitForTimeout(200);
  const afterAccentReset = await snapshot(restarted.page);
  assert.equal(afterAccentReset.prefs.accent, '', 'the accent reset restores the theme accent');
  assert.equal(afterAccentReset.prefs.textSize, 'large', 'the accent reset leaves the other settings alone');
  assert.equal(afterAccentReset.prefs.fontFamily, 'tahoma', 'the accent reset leaves the font alone');

  await restarted.page.locator('[data-reset-setting="textSize"]').click();
  await restarted.page.waitForSelector('#settingsPanels');
  await selectSettingsSection(restarted.page, 'appearance');
  await restarted.page.waitForTimeout(200);
  const afterTextReset = await snapshot(restarted.page);
  assert.equal(afterTextReset.prefs.textSize, 'medium', 'the text size reset restores the default');
  assert.equal(Number(afterTextReset.fontScale), 1, 'the default scale is painted again');
  assert.equal(afterTextReset.prefs.fontFamily, 'tahoma', 'the text reset leaves the font alone');
  assert.equal(afterTextReset.prefs.density, 'compact', 'the text reset leaves the density alone');

  await selectSettingsSection(restarted.page, 'dock');
  await restarted.page.locator('[data-reset-setting="windowOpacity"]').click();
  await restarted.page.waitForSelector('#settingsPanels');
  await selectSettingsSection(restarted.page, 'appearance');
  await restarted.page.waitForTimeout(200);
  const afterOpacityReset = await snapshot(restarted.page);
  assert.equal(afterOpacityReset.prefs.windowOpacity, 100, 'the opacity reset restores the default');
  assert.equal(afterOpacityReset.prefs.popupSize, 'large', 'the opacity reset leaves the popup size alone');
  await restarted.context.close();

  // ---------- a damaged document defaults per key and keeps its data ----------
  const damaged = documentWithEvents();
  Object.assign(damaged.preferences, {
    accent: 'blue', fontFamily: 'comic', textSize: 'huge',
    density: 'ultra', popupSize: 'giant', windowOpacity: 12
  });
  const broken = await openPage(damaged);
  const repaired = await snapshot(broken.page);
  assert.equal(repaired.prefs.accent, '', 'an unusable accent falls back to the theme');
  assert.equal(repaired.prefs.fontFamily, 'auto');
  assert.equal(repaired.prefs.textSize, 'medium');
  assert.equal(repaired.prefs.density, 'comfortable');
  assert.equal(repaired.prefs.popupSize, 'medium');
  assert.equal(repaired.prefs.windowOpacity, 100);
  assert.deepEqual(repaired.titles, ['رویداد نمونه'], 'a damaged settings block never drops data');
  assert.deepEqual(repaired.issues?.invalid.sort(),
    ['accent', 'density', 'fontFamily', 'popupSize', 'textSize', 'windowOpacity']);
  assert.equal(JSON.stringify(repaired.issues).includes('comic'), false, 'diagnostics never carry values');
  assert.equal(repaired.accentDataset, 'theme', 'the repaired accent is painted');
  assert.equal(Number(repaired.fontScale), 1, 'the repaired text size is painted');
  assert.deepEqual(broken.errors, []);
  await broken.context.close();

  // ---------- an unreadable accent is adjusted, not hidden ----------
  const lowContrast = documentWithEvents();
  lowContrast.preferences.accent = '#101820';
  const adjusted = await openPage(lowContrast);
  const adjustedState = await snapshot(adjusted.page);
  assert.equal(adjustedState.accentDataset, 'custom');
  assert.ok(contrastRatio(adjustedState.accentVar, THEME_BACKGROUNDS.dark) >= ACCENT_CONTRAST_MIN,
    `the painted accent keeps the contrast floor (${adjustedState.accentVar})`);
  assert.notEqual(adjustedState.accentVar, '#101820', 'the unreadable colour is not painted as stored');
  await adjusted.context.close();

  console.log('appearance browser validation OK');
} catch (error) {
  failures.push(error);
  console.log(`FAIL ${error.message}`);
}

for (const failure of failures) console.error(failure);
await browser.close();
if (failures.length) process.exit(1);
