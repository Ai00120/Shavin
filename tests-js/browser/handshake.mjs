// Browser integration for the ready/initial-data handshake contract:
// cold start, silent host, invalid payload, save-before-ready and reload.
// The mock host mirrors MainWindow.PushInitialDataAsync: it answers a `ready`
// message with receiveData(payload, handshakeId).
import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
// The default contract is 8000 ms x 3 attempts; the mock host uses a short
// window so the failure scenarios finish quickly.
const FAST_HANDSHAKE = { timeoutMs: 150, attempts: 2, retryDelayMs: 40 };

const MOCK_DOCUMENT = {
  schemaVersion: 3,
  preferences: { uiLocale: 'fa', theme: 'dark', primaryCalendar: 'jalali' },
  notes: {},
  events: [
    {
      id: 'mock-1', uid: 'mock-1', title: 'رویداد میزبان', allDay: false,
      start: { date: '2026-12-13', time: '10:00', tz: 'UTC' }, durationMinutes: 60,
      reminders: [], recurrence: null, exdates: [], rdates: [], overrides: [],
      category: null, priority: 'normal', status: 'confirmed', description: '', location: '', url: ''
    }
  ],
  tasks: [],
  meta: { migratedFrom: 2 }
};

const browser = await chromium.launch();

async function openPage({ behavior, handshake = FAST_HANDSHAKE }) {
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  await context.addInitScript(({ behavior, document }) => {
    window.__hostMessages = [];
    window.chrome = window.chrome || {};
    window.chrome.webview = {
      postMessage(message) {
        window.__hostMessages.push(JSON.parse(JSON.stringify(message)));
        setTimeout(() => {
          const host = window.ShavinHost;
          if (!host) return;
          if (message.action === 'startupState') {
            host.hostEvent({ requestId: message.requestId, ok: true, enabled: false });
            return;
          }
          if (message.action === 'save') {
            host.hostEvent({ requestId: message.requestId, ok: true });
            return;
          }
          if (message.action !== 'ready' || behavior === 'silent') return;
          if (behavior === 'invalid') {
            host.receiveData({ schemaVersion: 3 }, message.handshakeId);
            return;
          }
          host.receiveData(document, message.handshakeId);
          host.hostModeChanged('dock');
        }, 5);
      }
    };
  }, { behavior, document: MOCK_DOCUMENT });
  await context.addInitScript((config) => { window.SHAVIN_BRIDGE_HANDSHAKE = config; }, handshake);
  const page = await context.newPage();
  const consoleErrors = [];
  page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()); });
  page.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.message}`));
  return { context, page, consoleErrors };
}

const readyMessages = (page) => page.evaluate(() => window.__hostMessages.filter((message) => message.action === 'ready'));
const actions = (page) => page.evaluate(() => window.__hostMessages.map((message) => message.action));

// 1. Cold start: the host echoes the handshake id and the UI loads that document.
{
  const { context, page, consoleErrors } = await openPage({ behavior: 'valid' });
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.ShavinApp?.data?.events?.length === 1);

  const ready = await readyMessages(page);
  assert.equal(ready.length, 1);
  assert.equal(ready[0].action, 'ready');
  assert.equal(ready[0].protocol, 1);
  assert.equal(ready[0].bridgeVersion, 1);
  assert.match(ready[0].handshakeId, /^hs_1_/);

  const state = await page.evaluate(() => window.ShavinBridge.handshakeState());
  assert.equal(state.state, 'ready');
  assert.equal(state.attempts, 1);
  assert.equal(await page.evaluate(() => window.ShavinApp.data.events[0].title), 'رویداد میزبان');

  const order = await actions(page);
  await page.waitForFunction(() => window.__hostMessages.some((message) => message.action === 'save'));
  const saveOrder = await actions(page);
  assert.ok(saveOrder.indexOf('save') > saveOrder.indexOf('ready'), 'no save may be posted before the handshake completed');
  assert.ok(order.indexOf('ready') >= 0);
  assert.deepEqual(consoleErrors, []);
  await context.close();
  console.log('cold start: OK');
}

// 2. Silent host: retries, then a visible error instead of an empty document.
{
  const { context, page, consoleErrors } = await openPage({ behavior: 'silent' });
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.textContent.includes('failed to start'), null, { timeout: 5000 });

  const ready = await readyMessages(page);
  assert.equal(ready.length, 2, 'the handshake must retry before failing');
  assert.equal((await actions(page)).filter((action) => action === 'save').length, 0);
  const body = await page.evaluate(() => document.body.textContent);
  assert.match(body, /after 2 attempt\(s\)/);
  assert.match(body, /timeout/);
  assert.equal(await page.evaluate(() => window.ShavinBridge.isReady), false);
  assert.ok(consoleErrors.some((text) => text.includes('Initial data was not delivered')));
  await context.close();
  console.log('silent host: OK');
}

// 3. Invalid payload: rejected, retried, then a visible error; nothing is saved.
{
  const { context, page } = await openPage({ behavior: 'invalid' });
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.body.textContent.includes('failed to start'), null, { timeout: 5000 });

  assert.equal((await readyMessages(page)).length, 2);
  assert.equal((await actions(page)).filter((action) => action === 'save').length, 0);
  assert.equal(await page.evaluate(() => window.ShavinBridge.handshakeState().lastError), 'payload-events');
  assert.match(await page.evaluate(() => document.body.textContent), /payload-events/);
  await context.close();
  console.log('invalid payload: OK');
}

// 4. Save before ready is rejected locally and never reaches the host.
{
  const { context, page } = await openPage({
    behavior: 'silent',
    handshake: { timeoutMs: 2000, attempts: 3, retryDelayMs: 100 }
  });
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.ShavinBridge));

  const result = await page.evaluate(() => window.ShavinBridge.save(
    { schemaVersion: 3, preferences: {}, notes: {}, events: [], tasks: [] },
    'change'
  ));
  assert.deepEqual(result, { ok: false, error: 'handshake-not-ready' });
  assert.equal((await actions(page)).filter((action) => action === 'save').length, 0);
  assert.equal(await page.evaluate(() => window.ShavinApp.persist().ok), false);
  await context.close();
  console.log('save before ready: OK');
}

// 5. Reload: a fresh document performs a new handshake and receives the data again.
{
  const { context, page, consoleErrors } = await openPage({ behavior: 'valid' });
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.ShavinBridge?.isReady);
  const firstId = await page.evaluate(() => window.ShavinBridge.handshakeState().handshakeId);

  await page.waitForTimeout(20);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.ShavinBridge?.isReady);
  const secondId = await page.evaluate(() => window.ShavinBridge.handshakeState().handshakeId);

  assert.notEqual(firstId, secondId, 'each page load must start a new handshake');
  assert.equal((await readyMessages(page)).length, 1);
  assert.equal(await page.evaluate(() => window.ShavinApp.data.events.length), 1);
  assert.deepEqual(consoleErrors, []);
  await context.close();
  console.log('reload: OK');
}

await browser.close();
console.log('handshake integration OK');
