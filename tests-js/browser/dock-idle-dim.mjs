// Chromium validation for dock idle dimming (SHV-11).  The native opacity is
// painted by the WPF host (NOT RUN here), so this suite covers everything the
// page owns: the two preferences are stored and forwarded, the pointer boundary
// over the island is reported, the settings surface shows the switch with a
// live miniature, high contrast keeps it opaque, and the general window
// transparency is never touched by the dim.
import { chromium } from 'playwright';
import { selectSettingsSection } from '../support/settings-nav.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createDefaultData } from '../../src/ShavinCalendar.App/Web/js/core/storage.js';
import {
  DOCK_IDLE_DELAY_DEFAULT_MS, DOCK_IDLE_OPACITY_DEFAULT_PERCENT, DOCK_IDLE_PREVIEW_FLOOR
} from '../../src/ShavinCalendar.App/Web/js/core/appearance.js';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.resolve('evidence/screenshots');
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
const failures = [];

function documentWithSettings() {
  const document = createDefaultData();
  document.preferences.uiLocale = 'fa';
  document.preferences.theme = 'dark';
  return document;
}

async function openPage(document, viewport = { width: 400, height: 650 }) {
  const context = await browser.newContext({ viewport, locale: 'fa-IR' });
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
  await page.waitForTimeout(400);
  return { context, page, errors };
}

const lastAction = (messages, action) => messages.filter((message) => message.action === action).at(-1);

async function openSettings(page) {
  await page.evaluate(async () => {
  document.getElementById('popupFull')?.click();
  await new Promise((resolve) => setTimeout(resolve, 300));
  document.getElementById('fullSettings')?.click();
});
  await page.waitForSelector('#settingsPanels');
  await selectSettingsSection(page, 'dockIdle');
  await page.waitForTimeout(200);
}

const previewOpacity = (page) => page.evaluate(() => {
  const el = document.getElementById('dockIdlePreview');
  return el ? Number(getComputedStyle(el).opacity) : null;
});

const appOpacity = (page) => page.evaluate(() => Number(getComputedStyle(document.getElementById('app')).opacity));

try {
  // ---------- defaults: off, forwarded once, and independent ----------
  {
    const { context, page, errors } = await openPage(documentWithSettings());
    const load = await page.evaluate(() => window.__hostMessages.slice());
    const idle = lastAction(load, 'dockIdle');
    assert.ok(idle, 'the host receives the dock idle preference on load');
    assert.equal(idle.enabled, false, 'idle dimming is off until the user enables it');
    assert.equal(idle.delayMs, DOCK_IDLE_DELAY_DEFAULT_MS);
    assert.equal(idle.opacity, DOCK_IDLE_OPACITY_DEFAULT_PERCENT);
    assert.equal(lastAction(load, 'opacity')?.value, 100, 'the window transparency keeps its own message');
    assert.equal(await appOpacity(page), 1, 'the window is fully opaque by default');

    // The pointer boundary over the island is reported, so the host can restore
    // at once and start the delay without guessing.
    const dockBox = await page.locator('#dockBtn').boundingBox();
    await page.mouse.move(dockBox.x + dockBox.width / 2, dockBox.y + dockBox.height / 2);
    await page.waitForTimeout(200);
    assert.equal(lastAction(await page.evaluate(() => window.__hostMessages.slice()), 'dockPointer')?.inside, true,
      'arriving on the island is reported');
    await page.mouse.move(2, 2);
    await page.waitForTimeout(300);
    assert.equal(lastAction(await page.evaluate(() => window.__hostMessages.slice()), 'dockPointer')?.inside, false,
      'leaving the island is reported');
    assert.deepEqual(errors, []);
    await context.close();
  }

  // ---------- the settings surface: switch, values, live preview ----------
  const { context, page, errors } = await openPage(documentWithSettings());
  await openSettings(page);
  await page.locator('#dockIdleSection').scrollIntoViewIfNeeded();
  await page.waitForTimeout(150);

  assert.equal(await page.locator('#dockIdleDimSetting').count(), 1, 'the switch exists');
  assert.equal(await page.locator('#dockIdleDimSetting').isChecked(), false, 'the switch starts off');
  assert.equal(await page.locator('#dockIdleDelaySelect').isDisabled(), true, 'the delay waits for the switch');
  assert.equal(await page.locator('#dockIdleOpacitySelect').isDisabled(), true, 'the opacity waits for the switch');
  assert.equal(await previewOpacity(page), 1, 'a disabled feature previews the untouched transparency');

  // Enable: the switch is stored, forwarded and the miniature dims at once.
  await page.locator('#dockIdleDimSetting').check();
  await page.waitForTimeout(300);
  let state = await page.evaluate(() => window.__hostMessages.slice());
  assert.equal(lastAction(state, 'dockIdle')?.enabled, true, 'enabling is forwarded to the host');
  assert.equal(lastAction(state, 'dockIdle')?.opacity, DOCK_IDLE_OPACITY_DEFAULT_PERCENT);
  assert.equal(await page.locator('#dockIdleDelaySelect').isDisabled(), false);
  assert.equal(await page.locator('#dockIdleOpacitySelect').isDisabled(), false);
  const dimmedPreview = await previewOpacity(page);
  assert.ok(Math.abs(dimmedPreview - 0.55) < 0.02, `the miniature previews the 55% target (${dimmedPreview})`);
  assert.equal(await appOpacity(page), 1, 'the general window opacity is untouched by the dim');
  await page.screenshot({ path: path.join(OUT, 'dock-idle-dim-01-settings.png') });

  // Change both values: the preview and the host follow the stored pair.
  await page.locator('#dockIdleDelaySelect').selectOption('30000');
  await page.waitForTimeout(250);
  await page.locator('#dockIdleOpacitySelect').selectOption('40');
  await page.waitForTimeout(300);
  state = await page.evaluate(() => window.__hostMessages.slice());
  const updated = lastAction(state, 'dockIdle');
  assert.equal(updated.delayMs, 30000, 'the delay is forwarded');
  assert.equal(updated.opacity, 40, 'the target opacity is forwarded');
  const fortyPreview = await previewOpacity(page);
  assert.ok(Math.abs(fortyPreview - 0.4) < 0.02, `the live preview follows the new target (${fortyPreview})`);
  const stored = await page.evaluate(() => JSON.parse(JSON.stringify(window.ShavinApp.prefs)));
  assert.equal(stored.dockIdleDimEnabled, true);
  assert.equal(stored.dockIdleDelayMs, 30000);
  assert.equal(stored.dockIdleOpacity, 40);
  assert.equal(stored.windowOpacity, 100, 'the window transparency stays the user choice');

  // High contrast keeps the miniature fully opaque, like the host keeps the
  // dock opaque.
  await page.evaluate(() => window.ShavinApp.updatePrefs({ theme: 'high-contrast' }));
  await page.waitForTimeout(300);
  assert.equal(await previewOpacity(page), 1, 'high contrast owns an opaque island');

  // A hand-edited value outside the presets still renders (it is clamped by the
  // validators, never silently replaced in the control).
  await page.evaluate(() => window.ShavinApp.updatePrefs({ theme: 'dark', dockIdleOpacity: 65, dockIdleDelayMs: 45000 }));
  await page.waitForTimeout(300);
  state = await page.evaluate(() => window.__hostMessages.slice());
  assert.equal(lastAction(state, 'dockIdle')?.opacity, 65);
  assert.equal(lastAction(state, 'dockIdle')?.delayMs, 45000);

  // Damaged values are refused and fall back to the documented defaults.
  await page.evaluate(() => window.ShavinApp.updatePrefs({ dockIdleOpacity: 0, dockIdleDelayMs: 5 }));
  await page.waitForTimeout(250);
  state = await page.evaluate(() => window.__hostMessages.slice());
  assert.equal(lastAction(state, 'dockIdle')?.opacity, DOCK_IDLE_OPACITY_DEFAULT_PERCENT,
    'a zero target is refused; the dock is never invisible');
  assert.equal(lastAction(state, 'dockIdle')?.delayMs, DOCK_IDLE_DELAY_DEFAULT_MS);

  // Persistence: the saved document carries the keys and a reload restores them.
  await page.evaluate(() => window.ShavinApp.updatePrefs({
    dockIdleDimEnabled: true, dockIdleOpacity: 40, dockIdleDelayMs: 30000
  }));
  await page.waitForTimeout(700);
  state = await page.evaluate(() => window.__hostMessages.slice());
  const saved = state.filter((message) => message.action === 'save').at(-1)?.data;
  assert.equal(saved.preferences.dockIdleDimEnabled, true);
  assert.equal(saved.preferences.dockIdleOpacity, 40);
  assert.equal(saved.preferences.dockIdleDelayMs, 30000);
  assert.equal(saved.schemaVersion, 5, 'the idle keys are additive; schema v5 is unchanged');
  assert.deepEqual(errors, []);

  const { context: restarted, page: reloaded } = await openPage(saved);
  const reloadMessages = await reloaded.evaluate(() => window.__hostMessages.slice());
  const reloadedIdle = lastAction(reloadMessages, 'dockIdle');
  assert.equal(reloadedIdle.enabled, true, 'the switch survives a restart');
  assert.equal(reloadedIdle.opacity, 40);
  assert.equal(reloadedIdle.delayMs, 30000);
  await openSettings(reloaded);
  assert.equal(await reloaded.locator('#dockIdleDimSetting').isChecked(), true);
  const restoredPreview = await previewOpacity(reloaded);
  assert.ok(Math.abs(restoredPreview - 0.4) < 0.02, `the preview is restored after a restart (${restoredPreview})`);
  assert.ok(restoredPreview >= DOCK_IDLE_PREVIEW_FLOOR);
  await restarted.close();

  // ---------- not dimmed in any other surface ----------
  await page.evaluate(() => window.ShavinBridge.mode('popup'));
  await page.waitForTimeout(300);
  const popupVisible = await page.locator('#popupView').isVisible();
  assert.equal(popupVisible, true, 'the popup surface is not affected by the dock preference');
  assert.equal(await appOpacity(page), 1, 'the popup keeps the configured opacity');

  await context.close();
  console.log('dock idle dimming browser contract OK');
} catch (error) {
  failures.push(error);
  throw error;
} finally {
  if (failures.length) console.error(failures.map((error) => error.message).join('\n'));
  await browser.close();
}
