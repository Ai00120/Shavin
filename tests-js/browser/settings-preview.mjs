// Chromium validation for settings preview and scoped reset (P7-03): a
// preview paints the draft without writing the document, Cancel returns the
// exact prior object, Apply is the only persist point and survives a restart,
// an unapplied preview never survives one, Escape cancels and Enter applies,
// and "reset appearance" is a confirmed scope that never reaches a
// non-appearance preference (reset all keeps its own confirmation).
import { chromium } from 'playwright';
import { selectSettingsSection } from '../support/settings-nav.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createDefaultData, SCHEMA_VERSION } from '../../src/ShavinCalendar.App/Web/js/core/storage.js';
import { THEME_ACCENTS } from '../../src/ShavinCalendar.App/Web/js/core/appearance.js';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.resolve('evidence/screenshots');
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
const failures = [];

function documentWithRecords(overrides = {}) {
  const document = createDefaultData({ preferences: { timeZoneId: 'Asia/Tehran', ...overrides } });
  document.events = [{
    id: 'evt-preview-1',
    uid: 'evt-preview-1@test',
    title: 'رویداد نمونه',
    allDay: false,
    start: { date: '2026-12-17', time: '10:00', tz: 'Asia/Tehran' },
    durationMinutes: 60,
    category: 'personal'
  }];
  return document;
}

async function openPage(document) {
  const context = await browser.newContext({ viewport: { width: 1100, height: 860 }, locale: 'fa-IR', timezoneId: 'Asia/Tehran' });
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
            case 'setStartup':
              host.hostEvent({ requestId: message.requestId, ok: true });
              break;
            case 'setHotkey':
              host.hostEvent({ requestId: message.requestId, ok: true, enabled: message.enabled });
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
  return {
    prefs: JSON.parse(JSON.stringify(window.ShavinApp.prefs)),
    stored: JSON.parse(JSON.stringify(window.ShavinApp.data.preferences)),
    previewActive: window.ShavinApp.previewActive,
    banner: Boolean(document.getElementById('settingsPreviewBanner')),
    accentDataset: document.body.dataset.accent,
    accentVar: bodyStyle.getPropertyValue('--accent').trim(),
    textSizeDataset: document.documentElement.dataset.textSize,
    densityDataset: document.documentElement.dataset.density,
    fontScale: rootStyle.getPropertyValue('--font-scale').trim(),
    densityVar: rootStyle.getPropertyValue('--density').trim(),
    themeDataset: document.body.dataset.theme,
    messages: window.__hostMessages.slice(),
    titles: window.ShavinApp.data.events.map((event) => event.title)
  };
});

const lastSave = (messages) => messages.filter((message) => message.action === 'save').at(-1)?.data;
const lastAction = (messages, action) => messages.filter((message) => message.action === action).at(-1);
const savesWithAccent = (messages, accent) => messages
  .filter((message) => message.action === 'save')
  .filter((message) => message.data?.preferences?.accent === accent);

async function openSettings(page) {
  await page.evaluate(async () => {
  document.getElementById('popupFull')?.click();
  await new Promise((resolve) => setTimeout(resolve, 300));
  document.getElementById('fullSettings')?.click();
});
  await page.waitForSelector('#settingsPanels');
  await selectSettingsSection(page, 'appearance');
  await page.waitForTimeout(150);
}

async function startPreview(page) {
  await page.locator('[data-settings-preview]').click();
  await page.waitForSelector('#settingsPreviewBanner');
  await page.waitForTimeout(120);
}

async function changeAppearance(page, { accent, textSize, density, popupSize, opacity, font } = {}) {
  // The dialog paints one section at a time: the look controls live in
  // `appearance`, the size and opacity controls in `dock`.
  if (accent || font || textSize || density) {
    await selectSettingsSection(page, 'appearance');
    if (accent) {
      await page.locator('#accentColor').fill(accent);
      await page.waitForTimeout(120);
    }
    if (font) {
      await page.locator('#fontFamilySelect').selectOption(font);
      await page.waitForTimeout(120);
    }
    if (textSize) {
      await page.locator(`#textSizeControl button[data-value="${textSize}"]`).click();
      await page.waitForTimeout(120);
    }
    if (density) {
      await page.locator(`#densityControl button[data-value="${density}"]`).click();
      await page.waitForTimeout(120);
    }
  }
  if (popupSize || opacity) {
    await selectSettingsSection(page, 'dock');
    if (popupSize) {
      await page.locator('#popupSizeSelect').selectOption(popupSize);
      await page.waitForTimeout(120);
    }
    if (opacity) {
      await page.locator('#windowOpacitySelect').selectOption(String(opacity));
      await page.waitForTimeout(200);
    }
  }
}

try {
  // ---------- preview -> cancel -> apply -> restart ----------
  const { context, page, errors } = await openPage(documentWithRecords({
    weekNumbers: true,
    dockSnapDistance: 0,
    firstDayOfWeek: 'saturday'
  }));
  const before = await snapshot(page);
  assert.equal(before.previewActive, false);
  assert.deepEqual(before.titles, ['رویداد نمونه']);

  await openSettings(page);
  assert.equal(await page.locator('#settingsPreviewBanner').count(), 0, 'no banner before Preview');
  assert.equal(await page.locator('[data-settings-apply]').count(), 0, 'Apply appears only in preview');
  await startPreview(page);
  let state = await snapshot(page);
  assert.equal(state.previewActive, true);
  assert.equal(state.banner, true, 'the preview is visible');
  assert.deepEqual(state.prefs, before.stored, 'entering a preview changes nothing');
  await page.screenshot({ path: path.join(OUT, 'settings-preview-01-banner.png') });

  // Two appearance settings and two host-owned settings are previewed.
  await changeAppearance(page, {
    accent: '#ff8800', textSize: 'large', density: 'compact', popupSize: 'large', opacity: 70
  });
  state = await snapshot(page);
  assert.equal(state.prefs.accent, '#ff8800', 'the draft carries the accent');
  assert.equal(state.prefs.textSize, 'large');
  assert.equal(state.prefs.density, 'compact');
  assert.equal(state.stored.accent, before.stored.accent, 'the stored document is untouched');
  assert.equal(state.stored.textSize, before.stored.textSize);
  assert.equal(state.accentDataset, 'custom', 'the preview is painted live');
  assert.equal(state.accentVar, '#ff8800');
  assert.equal(state.textSizeDataset, 'large');
  assert.equal(Number(state.fontScale), 1.15, 'the previewed text scale reaches the CSS token');
  assert.equal(state.densityDataset, 'compact');
  assert.equal(Number(state.densityVar), 0.85);
  assert.deepEqual(lastAction(state.messages, 'popupSize'), { protocol: 1, action: 'popupSize', size: 'large' },
    'the previewed popup size reaches the host');
  assert.equal(lastAction(state.messages, 'opacity').value, 70, 'the previewed opacity reaches the host');

  await page.waitForTimeout(700);
  state = await snapshot(page);
  assert.equal(savesWithAccent(state.messages, '#ff8800').length, 0, 'a preview never saves');
  assert.equal(state.stored.accent, before.stored.accent);
  await page.screenshot({ path: path.join(OUT, 'settings-preview-02-live.png') });

  // Cancel restores the exact prior object and the painted values.
  await page.locator('[data-settings-cancel]').click();
  await page.waitForSelector('[data-settings-preview]');
  await page.waitForTimeout(250);
  state = await snapshot(page);
  assert.equal(state.previewActive, false);
  assert.equal(state.banner, false);
  assert.deepEqual(state.prefs, before.stored, 'Cancel restores the full prior preferences object');
  assert.deepEqual(state.stored, before.stored, 'Cancel never wrote the document');
  assert.equal(state.accentDataset, 'theme', 'the stored accent is painted again');
  assert.equal(state.accentVar, THEME_ACCENTS.dark, 'the theme accent is painted again');
  assert.equal(state.textSizeDataset, 'medium');
  assert.equal(state.densityDataset, 'comfortable');
  assert.equal(lastAction(state.messages, 'popupSize').size, 'medium', 'the host is told the stored size again');
  assert.equal(lastAction(state.messages, 'opacity').value, 100, 'the host is told the stored opacity again');
  assert.equal(savesWithAccent(state.messages, '#ff8800').length, 0, 'Cancel saved nothing');
  await page.screenshot({ path: path.join(OUT, 'settings-preview-03-cancelled.png') });

  // Preview again and Apply: the draft becomes the stored document.
  await startPreview(page);
  await changeAppearance(page, { accent: '#ff8800', textSize: 'large', density: 'compact', popupSize: 'large', opacity: 70 });
  await page.locator('[data-settings-apply]').click();
  await page.waitForSelector('[data-settings-preview]');
  await page.waitForTimeout(800);
  state = await snapshot(page);
  assert.equal(state.previewActive, false);
  assert.equal(state.stored.accent, '#ff8800', 'Apply persists the previewed accent');
  assert.equal(state.stored.textSize, 'large');
  assert.equal(state.stored.density, 'compact');
  assert.equal(state.stored.popupSize, 'large');
  assert.equal(state.stored.windowOpacity, 70);
  assert.equal(state.stored.weekNumbers, true, 'a non-appearance preference is untouched');
  assert.equal(state.stored.dockSnapDistance, 0);
  assert.equal(state.stored.firstDayOfWeek, 'saturday');
  const appliedSave = lastSave(state.messages);
  assert.equal(appliedSave.preferences.accent, '#ff8800', 'the applied values are saved');
  assert.equal(appliedSave.preferences.textSize, 'large');
  assert.equal(appliedSave.preferences.weekNumbers, true);
  assert.equal(appliedSave.schemaVersion, SCHEMA_VERSION, 'the document stays on the current schema');
  assert.deepEqual(appliedSave.events.map((event) => event.title), ['رویداد نمونه'], 'preview never touches data');
  await page.screenshot({ path: path.join(OUT, 'settings-preview-04-applied.png') });
  assert.deepEqual(errors, []);
  await context.close();

  // Restart from the applied document: Apply survives, and the painted values
  // return without opening settings.
  const restarted = await openPage(appliedSave);
  const afterRestart = await snapshot(restarted.page);
  assert.equal(afterRestart.prefs.accent, '#ff8800', 'the applied accent survives a restart');
  assert.equal(afterRestart.prefs.textSize, 'large');
  assert.equal(afterRestart.prefs.density, 'compact');
  assert.equal(afterRestart.prefs.popupSize, 'large');
  assert.equal(afterRestart.prefs.windowOpacity, 70);
  assert.equal(afterRestart.accentDataset, 'custom', 'the restored accent is painted');
  assert.equal(afterRestart.textSizeDataset, 'large');
  assert.equal(afterRestart.prefs.weekNumbers, true);
  assert.deepEqual(restarted.errors, []);

  // ---------- an unapplied preview never survives a restart ----------
  await openSettings(restarted.page);
  await startPreview(restarted.page);
  await changeAppearance(restarted.page, { accent: '#00ff00', textSize: 'small' });
  let pending = await snapshot(restarted.page);
  assert.equal(pending.prefs.accent, '#00ff00');
  assert.equal(pending.stored.accent, '#ff8800', 'the stored accent is still the applied one');
  await restarted.page.waitForTimeout(700);
  pending = await snapshot(restarted.page);
  assert.equal(savesWithAccent(pending.messages, '#00ff00').length, 0, 'an unapplied preview is not saved');
  await restarted.context.close();

  // Restart mid-preview: the same document that was last saved comes back with
  // the applied values, not the previewed ones.
  const midPreview = await openPage(appliedSave);
  const recovered = await snapshot(midPreview.page);
  assert.equal(recovered.prefs.accent, '#ff8800', 'the previewed accent did not survive the restart');
  assert.equal(recovered.prefs.textSize, 'large', 'the previewed text size did not survive the restart');

  // Escape cancels; the exact prior object returns and the dialog closes.
  await openSettings(midPreview.page);
  await startPreview(midPreview.page);
  await changeAppearance(midPreview.page, { accent: '#0000ff', textSize: 'small' });
  await midPreview.page.keyboard.press('Escape');
  await midPreview.page.waitForTimeout(300);
  const escaped = await snapshot(midPreview.page);
  assert.equal(escaped.previewActive, false, 'Escape ends the preview');
  assert.equal(await midPreview.page.locator('#modalRoot .modal-backdrop').count(), 0, 'Escape closes the dialog');
  assert.equal(escaped.stored.accent, '#ff8800');
  assert.deepEqual(escaped.prefs, recovered.prefs, 'Escape restored the exact prior object');
  assert.equal(escaped.accentDataset, 'custom');
  assert.equal(escaped.accentVar, '#ff8800', 'the stored accent is painted again');

  // Enter applies a preview.
  await openSettings(midPreview.page);
  await startPreview(midPreview.page);
  await changeAppearance(midPreview.page, { accent: '#123456' });
  await midPreview.page.locator('#profileNameInput').focus();
  await midPreview.page.keyboard.press('Enter');
  await midPreview.page.waitForSelector('[data-settings-preview]');
  await midPreview.page.waitForTimeout(800);
  const entered = await snapshot(midPreview.page);
  assert.equal(entered.previewActive, false, 'Enter applied the preview');
  assert.equal(entered.stored.accent, '#123456', 'Enter is the Apply action');
  assert.equal(lastSave(entered.messages).preferences.accent, '#123456');
  assert.equal(await midPreview.page.locator('#settingsPreviewBanner').count(), 0);
  assert.deepEqual(midPreview.errors, []);
  await midPreview.context.close();

  // ---------- scoped reset vs reset all ----------
  const scoped = documentWithRecords({
    theme: 'light',
    accent: '#ff8800',
    fontFamily: 'tahoma',
    textSize: 'large',
    density: 'compact',
    popupSize: 'large',
    windowOpacity: 70,
    dockSize: 'small',
    weekNumbers: true,
    dockSnapDistance: 0,
    firstDayOfWeek: 'monday',
    tradingSessions: [{
      id: 'nyse', label: 'NYSE', timeZoneId: 'America/New_York',
      weekdays: [1, 2, 3, 4, 5], start: '09:30', end: '16:00', enabled: true
    }]
  });
  const scopedPage = await openPage(scoped);
  await openSettings(scopedPage.page);
  await scopedPage.page.locator('#appearanceSection').scrollIntoViewIfNeeded();
  await scopedPage.page.waitForTimeout(150);

  // The scoped reset asks first; cancelling writes nothing.
  await scopedPage.page.locator('[data-reset-appearance]').click();
  await scopedPage.page.waitForSelector('#modalRoot .modal-card .danger-btn');
  const resetAppearanceText = await scopedPage.page.locator('#modalRoot .modal-card p').first().textContent();
  const resetAppearanceTitle = await scopedPage.page.locator('#modalRoot .modal-card h3').textContent();
  assert.notEqual(resetAppearanceTitle, 'حذف', 'the scoped reset is not labelled as a delete');
  await scopedPage.page.screenshot({ path: path.join(OUT, 'settings-preview-05-reset-confirm.png') });
  await scopedPage.page.locator('#modalRoot .modal-card button.subtle-btn').first().click();
  await scopedPage.page.waitForSelector('#settingsPanels');
  await selectSettingsSection(scopedPage.page, 'appearance');
  await scopedPage.page.waitForTimeout(300);
  let scopedState = await snapshot(scopedPage.page);
  assert.equal(scopedState.stored.accent, '#ff8800', 'cancelling the reset changes nothing');
  assert.equal(scopedState.stored.textSize, 'large');

  // Confirming resets exactly the appearance keys.
  await scopedPage.page.locator('[data-reset-appearance]').click();
  await scopedPage.page.waitForSelector('#modalRoot .modal-card .danger-btn');
  await scopedPage.page.locator('#modalRoot .modal-card .danger-btn').click();
  await scopedPage.page.waitForSelector('#settingsPanels');
  await selectSettingsSection(scopedPage.page, 'appearance');
  await scopedPage.page.waitForTimeout(800);
  scopedState = await snapshot(scopedPage.page);
  assert.equal(scopedState.stored.accent, '', 'the accent returns to the theme');
  assert.equal(scopedState.stored.fontFamily, 'auto');
  assert.equal(scopedState.stored.textSize, 'medium');
  assert.equal(scopedState.stored.density, 'comfortable');
  assert.equal(scopedState.stored.popupSize, 'medium');
  assert.equal(scopedState.stored.windowOpacity, 100);
  assert.equal(scopedState.stored.dockSize, 'medium');
  // Nothing outside the appearance scope moved.
  assert.equal(scopedState.stored.theme, 'light', 'the theme is not part of the appearance reset');
  assert.equal(scopedState.stored.weekNumbers, true);
  assert.equal(scopedState.stored.dockSnapDistance, 0);
  assert.equal(scopedState.stored.firstDayOfWeek, 'monday');
  assert.equal(scopedState.stored.timeZoneId, 'Asia/Tehran');
  assert.equal(scopedState.stored.tradingSessions.length, 1);
  assert.equal(lastSave(scopedState.messages).preferences.accent, '', 'the scoped reset is persisted');
  await scopedPage.page.screenshot({ path: path.join(OUT, 'settings-preview-06-reset-appearance.png') });

  // Reset all has its own confirmation and a wider scope.
  await selectSettingsSection(scopedPage.page, 'about');
  await scopedPage.page.locator('[data-reset-all-settings]').scrollIntoViewIfNeeded();
  await scopedPage.page.locator('[data-reset-all-settings]').click();
  await scopedPage.page.waitForSelector('#modalRoot .modal-card .danger-btn');
  const resetAllText = await scopedPage.page.locator('#modalRoot .modal-card p').first().textContent();
  const resetAllTitle = await scopedPage.page.locator('#modalRoot .modal-card h3').textContent();
  assert.notEqual(resetAllText, resetAppearanceText, 'reset appearance and reset all say different things');
  assert.notEqual(resetAllTitle, resetAppearanceTitle, 'the two confirmations name themselves differently');
  await scopedPage.page.locator('#modalRoot .modal-card button.subtle-btn').first().click();
  await scopedPage.page.waitForSelector('#settingsPanels');
  await selectSettingsSection(scopedPage.page, 'appearance');
  await scopedPage.page.waitForTimeout(300);
  scopedState = await snapshot(scopedPage.page);
  assert.equal(scopedState.stored.weekNumbers, true, 'cancelling reset all changes nothing');
  assert.equal(scopedState.stored.dockSnapDistance, 0);

  await selectSettingsSection(scopedPage.page, 'about');
  await scopedPage.page.locator('[data-reset-all-settings]').click();
  await scopedPage.page.waitForSelector('#modalRoot .modal-card .danger-btn');
  await scopedPage.page.locator('#modalRoot .modal-card .danger-btn').click();
  await scopedPage.page.waitForSelector('#settingsPanels');
  await selectSettingsSection(scopedPage.page, 'appearance');
  await scopedPage.page.waitForTimeout(800);
  scopedState = await snapshot(scopedPage.page);
  assert.equal(scopedState.stored.weekNumbers, false, 'reset all reaches non-appearance preferences');
  assert.equal(scopedState.stored.dockSnapDistance, 24);
  assert.equal(scopedState.stored.firstDayOfWeek, 'saturday');
  assert.equal(scopedState.stored.tradingSessions.length, 0);
  assert.equal(scopedState.stored.theme, 'dark');
  assert.equal(scopedState.stored.timeZoneId, 'Asia/Tehran', 'the machine time zone is kept');
  assert.equal(scopedState.stored.uiLocale, 'fa', 'the language is kept');

  // A scoped reset inside a preview is still only a draft until Apply.
  await scopedPage.page.evaluate(() => window.ShavinApp.updatePrefs({ accent: '#abcdef', textSize: 'large' }));
  await scopedPage.page.waitForTimeout(800);
  const beforePreviewReset = await snapshot(scopedPage.page);
  assert.equal(beforePreviewReset.stored.accent, '#abcdef');
  await openSettings(scopedPage.page);
  await startPreview(scopedPage.page);
  await changeAppearance(scopedPage.page, { accent: '#112233', density: 'compact' });
  await scopedPage.page.locator('[data-reset-appearance]').click();
  await scopedPage.page.waitForSelector('#modalRoot .modal-card .danger-btn');
  await scopedPage.page.locator('#modalRoot .modal-card .danger-btn').click();
  await scopedPage.page.waitForSelector('#settingsPanels');
  await selectSettingsSection(scopedPage.page, 'appearance');
  await scopedPage.page.waitForTimeout(200);
  const previewReset = await snapshot(scopedPage.page);
  assert.equal(previewReset.prefs.accent, '', 'the scoped reset applies to the draft');
  assert.equal(previewReset.stored.accent, '#abcdef', 'the stored document is still untouched');
  assert.equal(previewReset.previewActive, true);
  await scopedPage.page.locator('[data-settings-cancel]').click();
  await scopedPage.page.waitForSelector('[data-settings-preview]');
  await scopedPage.page.waitForTimeout(300);
  const cancelledReset = await snapshot(scopedPage.page);
  assert.deepEqual(cancelledReset.prefs, beforePreviewReset.stored,
    'Cancel restores the exact object after a previewed reset');
  assert.equal(cancelledReset.stored.accent, '#abcdef');
  assert.equal(cancelledReset.accentVar, '#abcdef');
  assert.deepEqual(scopedPage.errors, []);
  await scopedPage.context.close();

  console.log('settings preview browser validation OK');
} catch (error) {
  failures.push(error);
  console.log(`FAIL ${error.message}`);
}

for (const failure of failures) console.error(failure);
await browser.close();
if (failures.length) process.exit(1);
