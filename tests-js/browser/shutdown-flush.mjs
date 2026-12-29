// Browser integration for the shutdown flush contract. The mock host mirrors
// MainWindow: it answers `ready`, confirms every `save` through both
// saveConfirmed (UI state) and hostEvent (request resolution), and records the
// `shutdownComplete` acknowledgement the UI posts after flushing.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const DEBOUNCE_MS = 350;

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

async function openPage() {
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  await context.addInitScript((document) => {
    window.__hostMessages = [];
    window.__failSave = false;
    window.__shutdownRequestedAt = null;
    window.__shutdownCompleteAt = null;
    window.chrome = window.chrome || {};
    window.chrome.webview = {
      postMessage(message) {
        window.__hostMessages.push(JSON.parse(JSON.stringify(message)));
        if (message.action === 'shutdownComplete') window.__shutdownCompleteAt = performance.now();
        setTimeout(() => {
          const host = window.ShavinHost;
          if (!host) return;
          switch (message.action) {
            case 'ready':
              host.receiveData(document, message.handshakeId);
              host.hostModeChanged('dock');
              break;
            case 'save':
              if (window.__failSave) {
                host.saveConfirmed(false, 'disk-full');
                host.hostEvent({ requestId: message.requestId, ok: false, error: 'disk-full' });
              } else {
                host.saveConfirmed(true, 'mock-saved');
                host.hostEvent({ requestId: message.requestId, ok: true });
              }
              break;
            case 'startupState':
              host.hostEvent({ requestId: message.requestId, ok: true, enabled: false });
              break;
            // The failed flush writes the emergency journal (SHV-03); the mock
            // answers it so the flush is not held by the request timeout.
            case 'saveEmergency':
              host.hostEvent({ requestId: message.requestId, ok: true, size: 2048 });
              break;
            case 'emergencyState':
              host.hostEvent({ requestId: message.requestId, ok: true, exists: false });
              break;
            default:
              break;
          }
        }, 5);
      }
    };
  }, MOCK_DOCUMENT);
  const page = await context.newPage();
  const consoleErrors = [];
  page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()); });
  page.on('pageerror', (error) => consoleErrors.push(`pageerror: ${error.message}`));
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.ShavinApp && window.ShavinBridge?.isReady);
  // Let the startup save and the migration follow-up settle before measuring.
  await page.waitForTimeout(400);
  return { context, page, consoleErrors };
}

const shutdownOutcome = (page) => page.evaluate(() => {
  const messages = window.__hostMessages;
  const firstShutdown = messages.findIndex((message) => message.action === 'shutdownComplete');
  const saves = messages.slice(0, firstShutdown).filter((message) => message.action === 'save');
  return {
    shutdown: messages[firstShutdown],
    lastSave: saves.at(-1),
    shutdownCount: messages.filter((message) => message.action === 'shutdownComplete').length,
    delta: window.__shutdownRequestedAt === null ? null : window.__shutdownCompleteAt - window.__shutdownRequestedAt
  };
});

// 1. Save → exit inside the 350 ms debounce window must not lose the edit.
{
  const { context, page, consoleErrors } = await openPage();
  await page.evaluate(() => {
    const event = window.ShavinCore.normalizeEvent({
      title: 'خروج فوری',
      start: { date: '2026-12-20', time: '11:00', tz: 'UTC' },
      durationMinutes: 30
    });
    window.ShavinApp.saveEvent(event, {});
    window.__shutdownRequestedAt = performance.now();
    window.ShavinHost.prepareForShutdown();
  });
  await page.waitForFunction(() => window.__hostMessages.some((m) => m.action === 'shutdownComplete'), null, { timeout: 5000 });

  const outcome = await shutdownOutcome(page);
  assert.equal(outcome.shutdown.ok, true, 'the host must receive a positive acknowledgement');
  assert.equal(outcome.lastSave.reason, 'change');
  assert.ok(outcome.lastSave.data.events.some((event) => event.title === 'خروج فوری'),
    'the flushed document must contain the edit made inside the debounce window');
  assert.ok(outcome.delta < DEBOUNCE_MS, `flush must not wait for the debounce (took ${outcome.delta} ms)`);
  assert.deepEqual(consoleErrors, []);
  console.log(`save->exit flush acknowledged in ${outcome.delta.toFixed(1)} ms`);
  await context.close();
}

// 2. A note edit still pending in its own debounce is flushed too.
{
  const { context, page, consoleErrors } = await openPage();
  await page.evaluate(() => {
    window.ShavinApp._noteDebounced('2026-12-15', 'یادداشت خروج');
    window.__shutdownRequestedAt = performance.now();
    window.ShavinHost.prepareForShutdown();
  });
  await page.waitForFunction(() => window.__hostMessages.some((m) => m.action === 'shutdownComplete'), null, { timeout: 5000 });

  const outcome = await shutdownOutcome(page);
  assert.equal(outcome.shutdown.ok, true);
  assert.ok(Object.values(outcome.lastSave.data.notes).includes('یادداشت خروج'),
    'the pending note edit must reach the host document');
  assert.deepEqual(consoleErrors, []);
  await context.close();
}

// 3. A rejected save must be reported, never a silent exit.
{
  const { context, page, consoleErrors } = await openPage();
  await page.evaluate(() => {
    window.__failSave = true;
    window.ShavinApp.scheduleSave();
    window.__shutdownRequestedAt = performance.now();
    window.ShavinHost.prepareForShutdown();
  });
  await page.waitForFunction(() => window.__hostMessages.some((m) => m.action === 'shutdownComplete'), null, { timeout: 5000 });

  const outcome = await shutdownOutcome(page);
  assert.equal(outcome.shutdown.ok, false, 'a failed save must be acknowledged as a failure');
  assert.deepEqual(consoleErrors, []);
  await context.close();
}

// 4. Repeated shutdown requests share one flush.
{
  const { context, page, consoleErrors } = await openPage();
  await page.evaluate(() => {
    window.__triggerIndex = window.__hostMessages.length;
    window.ShavinApp.scheduleSave();
    window.__shutdownRequestedAt = performance.now();
    window.ShavinHost.prepareForShutdown();
    window.ShavinHost.prepareForShutdown();
  });
  await page.waitForFunction(() => window.__hostMessages.filter((m) => m.action === 'shutdownComplete').length >= 2, null, { timeout: 5000 });

  const outcome = await shutdownOutcome(page);
  const saves = await page.evaluate(() => {
    const messages = window.__hostMessages;
    const lastShutdown = messages.map((m) => m.action).lastIndexOf('shutdownComplete');
    return messages
      .slice(window.__triggerIndex, lastShutdown)
      .filter((m) => m.action === 'save').length;
  });
  assert.equal(outcome.shutdownCount, 2);
  assert.equal(outcome.shutdown.ok, true);
  assert.equal(saves, 1, 'both shutdown requests must share a single flush save');
  assert.deepEqual(consoleErrors, []);
  await context.close();
}

console.log('shutdown flush integration OK');
await browser.close();
