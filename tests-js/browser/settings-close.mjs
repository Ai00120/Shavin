// Settings exit paths in Chromium.
//
// The settings dialog is a body-level overlay. Before this pass the scrim took
// every pointer event, so the first click on the full "back to dock" control
// only closed the dialog and the second one left the surface. Each exit now
// works on the first click:
//   * the dialog close (x) button and Escape close the dialog and stay in mode;
//   * an outside press closes the dialog and is swallowed, so a covered
//     calendar control never runs;
//   * the full "back to dock" and the popup close controls close the dialog and
//     leave the surface in the same click.
// Repeated open/close cycles must not leave a backdrop or a focus trap behind.
import { chromium } from 'playwright';
import { selectSettingsSection } from '../support/settings-nav.mjs';
import { createDefaultData } from '../../src/ShavinCalendar.App/Web/js/core/storage.js';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';

const browser = await chromium.launch();
const failures = [];
const pass = (message) => console.log(`  ok ${message}`);
const fail = (message) => { failures.push(message); console.error(`  not ok ${message}`); };

function hostScript(initial) {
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
          case 'mode':
            host.hostModeChanged(message.mode);
            break;
          case 'close':
            host.hostModeChanged('dock');
            break;
          case 'save':
            host.saveConfirmed(true, 'mock-saved');
            host.hostEvent({ requestId: message.requestId, ok: true });
            break;
          case 'reminderSchedulerState':
          case 'reminderPlan':
            host.hostEvent({ requestId: message.requestId, ok: true, scheduler: 'in-process' });
            break;
          case 'backupHealth':
            host.hostEvent({ requestId: message.requestId, ok: true, health: { state: 'ok', backups: [] } });
            break;
          case 'listBackups':
            host.hostEvent({ requestId: message.requestId, ok: true, backups: [] });
            break;
          case 'startupState':
            host.hostEvent({ requestId: message.requestId, ok: true, enabled: false });
            break;
          case 'dataPath':
            host.hostEvent({ requestId: message.requestId, ok: true, path: 'C:\\mock\\ShavinCalendar.data.json' });
            break;
          default:
            host.hostEvent({ requestId: message.requestId, ok: true });
            break;
        }
      }, 5);
    }
  };
}

async function openPage() {
  const context = await browser.newContext({ viewport: { width: 1100, height: 800 }, locale: 'fa-IR' });
  await context.addInitScript(hostScript, createDefaultData());
  const page = await context.newPage();
  const errors = [];
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.ShavinApp && window.ShavinBridge?.isReady);
  await page.waitForTimeout(350);
  return { context, page, errors };
}

const mode = (page) => page.evaluate(() => document.body.dataset.mode);
const messages = (page) => page.evaluate(() => window.__hostMessages.slice());
const closeMessages = async (page) => (await messages(page)).filter((message) => message.action === 'close').length;

async function setMode(page, next) {
  await page.evaluate((value) => window.ShavinBridge.mode(value), next);
  await page.waitForFunction((value) => document.body.dataset.mode === value, next);
  await page.waitForTimeout(80);
}

async function openFullSettings(page) {
  await setMode(page, 'full');
  await page.evaluate(() => document.getElementById('fullSettings').click());
  await page.waitForSelector('#settingsPanels');
  await page.waitForTimeout(120);
}

async function openPopupSettings(page) {
  await setMode(page, 'popup');
  await page.evaluate(async () => {
  document.getElementById('popupFull')?.click();
  await new Promise((resolve) => setTimeout(resolve, 300));
  document.getElementById('fullSettings')?.click();
});
  await page.waitForSelector('#settingsPanels');
  await page.waitForTimeout(120);
}

async function overlayState(page) {
  return page.evaluate(() => {
    const closeButton = document.getElementById('fullClose');
    const box = closeButton.getBoundingClientRect();
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    return {
      mode: document.body.dataset.mode,
      rootChildren: document.getElementById('modalRoot').childElementCount,
      backdrops: document.querySelectorAll('.modal-backdrop').length,
      cards: document.querySelectorAll('.modal-card').length,
      fullCloseHit: hit?.id || '',
      exits: document.querySelectorAll('[data-overlay-exit]').length,
      viewMode: window.ShavinApp.viewMode
    };
  });
}

function expectClosed(state, expectedMode, label) {
  if (state.mode === expectedMode) pass(`${label}: mode is ${expectedMode}`);
  else fail(`${label}: expected mode ${expectedMode}, got ${state.mode}`);
  if (state.rootChildren === 0 && state.backdrops === 0 && state.cards === 0) {
    pass(`${label}: no stale overlay remains`);
  } else {
    fail(`${label}: stale overlay (root ${state.rootChildren}, backdrops ${state.backdrops}, cards ${state.cards})`);
  }
  if (expectedMode === 'full' && state.fullCloseHit !== 'fullClose') {
    fail(`${label}: fullClose is covered by ${state.fullCloseHit || 'nothing'}`);
  }
  if (state.exits !== 2) fail(`${label}: expected two overlay exit controls, got ${state.exits}`);
}

// ---------- 1. The close (x) button stays in the surface ----------
{
  const { context, page, errors } = await openPage();
  await openFullSettings(page);
  const before = await closeMessages(page);
  await page.locator('.modal-card .modal-close').click();
  await page.waitForTimeout(150);
  expectClosed(await overlayState(page), 'full', 'close button');
  if (await closeMessages(page) === before) pass('close button does not post a mode close');
  else fail('close button posted a mode close');
  if (errors.length) fail(`console errors: ${errors.join(' | ')}`);
  await context.close();
}

// ---------- 2. Escape stays in the surface ----------
{
  const { context, page, errors } = await openPage();
  await openFullSettings(page);
  const before = await closeMessages(page);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);
  expectClosed(await overlayState(page), 'full', 'Escape');
  if (await closeMessages(page) === before) pass('Escape does not post a mode close');
  else fail('Escape posted a mode close');
  if (errors.length) fail(`console errors: ${errors.join(' | ')}`);
  await context.close();
}

// ---------- 3. A backdrop press closes the dialog only ----------
{
  const { context, page, errors } = await openPage();
  await openFullSettings(page);
  const before = await closeMessages(page);
  await page.mouse.click(5, 5);
  await page.waitForTimeout(150);
  expectClosed(await overlayState(page), 'full', 'backdrop');
  if (await closeMessages(page) === before) pass('backdrop does not post a mode close');
  else fail('backdrop posted a mode close');
  if (errors.length) fail(`console errors: ${errors.join(' | ')}`);
  await context.close();
}

// ---------- 4. A press over a covered control closes the dialog and is swallowed ----------
{
  const { context, page, errors } = await openPage();
  await openFullSettings(page);
  const point = await page.evaluate(() => {
    const button = document.getElementById('fullSearch').getBoundingClientRect();
    return { x: button.x + button.width / 2, y: button.y + button.height / 2 };
  });
  await page.mouse.click(point.x, point.y);
  await page.waitForTimeout(150);
  const state = await overlayState(page);
  expectClosed(state, 'full', 'covered control');
  if (state.viewMode === 'month') pass('the covered search control did not run');
  else fail(`the covered control changed the view to ${state.viewMode}`);
  if (errors.length) fail(`console errors: ${errors.join(' | ')}`);
  await context.close();
}

// ---------- 5. "Back to dock" leaves on the first click ----------
{
  const { context, page, errors } = await openPage();
  await openFullSettings(page);
  const before = await closeMessages(page);
  await page.locator('#fullClose').click();
  await page.waitForFunction(() => document.body.dataset.mode === 'dock');
  await page.waitForTimeout(120);
  expectClosed(await overlayState(page), 'dock', 'back to dock');
  if (await closeMessages(page) === before + 1) pass('back to dock posted exactly one close');
  else fail(`back to dock posted ${await closeMessages(page) - before} close message(s)`);
  if (errors.length) fail(`console errors: ${errors.join(' | ')}`);
  await context.close();
}

// ---------- 6. The popup close also leaves on the first click ----------
{
  const { context, page, errors } = await openPage();
  await openPopupSettings(page);
  const before = await closeMessages(page);
  await page.locator('#popupClose').click();
  await page.waitForFunction(() => document.body.dataset.mode === 'dock');
  await page.waitForTimeout(120);
  const state = await overlayState(page);
  expectClosed(state, 'dock', 'popup close');
  if (await closeMessages(page) === before + 1) pass('popup close posted exactly one close');
  else fail(`popup close posted ${await closeMessages(page) - before} close message(s)`);
  if (errors.length) fail(`console errors: ${errors.join(' | ')}`);
  await context.close();
}

// ---------- 7. Repeated open/close cycles leave no stale overlay ----------
{
  const { context, page, errors } = await openPage();
  for (let cycle = 0; cycle < 3; cycle += 1) {
    await openFullSettings(page);
    await page.locator('.modal-card .modal-close').click();
    await page.waitForTimeout(80);
    expectClosed(await overlayState(page), 'full', `cycle ${cycle + 1} close`);
  }
  for (let cycle = 0; cycle < 3; cycle += 1) {
    await openFullSettings(page);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(80);
    expectClosed(await overlayState(page), 'full', `cycle ${cycle + 1} Escape`);
  }
  for (let cycle = 0; cycle < 3; cycle += 1) {
    await openFullSettings(page);
    await page.locator('#fullClose').click();
    await page.waitForFunction(() => document.body.dataset.mode === 'dock');
    await page.waitForTimeout(80);
    expectClosed(await overlayState(page), 'dock', `cycle ${cycle + 1} back to dock`);
  }
  // The last dock state still opens the full surface and the dialog normally.
  await openFullSettings(page);
  await page.locator('.modal-card .modal-close').click();
  await page.waitForTimeout(80);
  expectClosed(await overlayState(page), 'full', 'after cycles');
  if (errors.length) fail(`console errors: ${errors.join(' | ')}`);
  await context.close();
}

await browser.close();
if (failures.length) {
  console.error(`\n${failures.length} settings close failure(s)`);
  process.exit(1);
}
console.log('\nsettings close paths passed');
