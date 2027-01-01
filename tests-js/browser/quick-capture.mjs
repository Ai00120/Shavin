// Chromium validation for the global quick-capture shortcut (P4-02): the UI
// reports the stored gesture to the host, a host-opened capture panel focuses
// one text field, a capture lands in the inbox only, Escape keeps the draft,
// an empty capture is rejected visibly, and a host-reported conflict is shown
// without breaking the calendar.  The real Win32 registration is NOT exercised
// here; that needs a Windows host and is reported as NOT TESTED.
import { chromium } from 'playwright';
import { selectSettingsSection } from '../support/settings-nav.mjs';
import assert from 'node:assert/strict';
import { SCHEMA_VERSION } from '../../src/ShavinCalendar.App/Web/js/core/storage.js';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.resolve('evidence/screenshots');
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 420, height: 700 }, locale: 'fa-IR', timezoneId: 'Asia/Tehran'
});
const errors = [];
page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console: ${msg.text()}`); });
page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));

await page.addInitScript(() => {
  window.__hostMessages = [];
  window.__hotkeyAnswer = { ok: true, enabled: true, registered: true, gesture: 'Ctrl+Alt+S', status: 'Registered', reason: 'None', errorCode: 0 };
  window.__mockData = {
    schemaVersion: 3,
    preferences: { uiLocale: 'fa', theme: 'dark', primaryCalendar: 'jalali' },
    notes: {},
    events: [],
    tasks: [],
    inbox: [],
    meta: {}
  };
  window.chrome = window.chrome || {};
  window.chrome.webview = {
    postMessage(message) {
      window.__hostMessages.push(JSON.parse(JSON.stringify(message)));
      setTimeout(() => {
        const host = window.ShavinHost;
        if (!host) return;
        switch (message.action) {
          case 'ready':
            host.receiveData(window.__mockData, message.handshakeId);
            host.hostModeChanged('dock');
            break;
          case 'save':
            host.saveConfirmed(true, 'mock-saved');
            break;
          case 'mode':
            host.hostModeChanged(message.mode);
            break;
          case 'hotkey':
          case 'hotkeyState':
            host.hostEvent({ requestId: message.requestId, ...window.__hotkeyAnswer });
            break;
          case 'startupState':
            host.hostEvent({ requestId: message.requestId, ok: true, enabled: false });
            break;
          case 'quickCapture':
            host.openQuickCapture();
            host.hostEvent({ requestId: message.requestId, ...window.__hotkeyAnswer });
            break;
          default:
            host.hostEvent({ requestId: message.requestId, ok: true });
            break;
        }
      }, 0);
    }
  };
});

const messages = (action) => page.evaluate((name) => window.__hostMessages.filter((m) => m.action === name), action);
const lastMessage = async (action) => {
  const list = await messages(action);
  return list[list.length - 1];
};

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'networkidle' });
await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinBridge));
await page.waitForTimeout(400);

// ---------- the stored gesture is reported to the host (AC-1) ----------
const initialHotkey = await lastMessage('hotkey');
assert.ok(initialHotkey, 'the UI must report the stored shortcut to the host after the handshake');
assert.equal(initialHotkey.enabled, true);
assert.equal(initialHotkey.gesture, 'Ctrl+Alt+S', 'the documented default is sent when nothing is stored');
assert.equal(await page.evaluate(() => window.ShavinApp.hotkeyState.registered), true);

// The host is the owner of registration; the UI never registers by itself.
assert.equal(await page.evaluate(() => window.ShavinApp.data.preferences.quickCaptureHotkey), 'Ctrl+Alt+S');

// ---------- a host-opened capture panel focuses one field (AC-4) ----------
await page.evaluate(() => window.ShavinHost.openQuickCapture());
await page.waitForTimeout(200);
assert.equal(await page.evaluate(() => document.body.dataset.mode), 'popup', 'the panel opens on the popup surface');
assert.equal(await page.locator('#capturePanel').isVisible(), true);
assert.equal(await page.evaluate(() => document.body.dataset.captureOpen), 'true');
assert.equal(await page.evaluate(() => document.activeElement?.id), 'captureText', 'the capture field takes focus');
assert.equal(await page.evaluate(() => window.ShavinApp.viewMode), 'month', 'the calendar behind it is unchanged');
assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.popup-head')).visibility), 'hidden',
  'the covered calendar leaves the tab order while the panel is open');
assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.popup-content')).visibility), 'hidden',
  'the daily content behind the panel is hidden too, even after a re-render');

// ---------- a capture goes to the inbox and nowhere else ----------
const captured = 'زنگ به دکتر — فردا ۱۰ صبح';
await page.fill('#captureText', captured);
await page.click('#captureSave');
await page.waitForTimeout(300);

assert.equal(await page.locator('#capturePanel').isVisible(), false, 'the panel closes after a capture');
assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.popup-head')).visibility), 'visible',
  'the calendar is interactive again after the panel closes');
assert.equal(await page.evaluate(() => window.ShavinApp.data.inbox.length), 1);
const stored = await page.evaluate(() => {
  const item = window.ShavinApp.data.inbox[0];
  return {
    id: item.id, rawText: item.rawText, kind: item.kind, suggestedKind: item.suggestedKind,
    state: item.state, convertedTo: item.convertedTo,
    events: window.ShavinApp.data.events.length,
    tasks: window.ShavinApp.data.tasks.length,
    notes: Object.keys(window.ShavinApp.data.notes).length,
    schemaVersion: window.ShavinApp.data.schemaVersion
  };
});
assert.match(stored.id, /^inbox_/);
assert.equal(stored.rawText, captured, 'the raw text is stored verbatim');
assert.equal(stored.kind, null, 'quick capture never confirms a kind for the user');
assert.equal(stored.state, 'draft');
assert.equal(stored.convertedTo, null);
assert.equal(stored.events, 0, 'no event is created');
assert.equal(stored.tasks, 0, 'no task is created');
assert.equal(stored.notes, 0, 'no note is created');
assert.equal(stored.schemaVersion, SCHEMA_VERSION, 'the schema version is unchanged');
assert.match(await page.locator('#toast').textContent(), /صندوق ورودی/);

// ---------- Escape keeps a half-typed capture ----------
await page.evaluate(() => window.ShavinHost.openQuickCapture());
await page.waitForTimeout(150);
await page.fill('#captureText', 'نیمه‌کاره: خرید نان');
await page.press('#captureText', 'Escape');
await page.waitForTimeout(600);
assert.equal(await page.locator('#capturePanel').isVisible(), false, 'Escape closes the panel');
assert.equal(await page.evaluate(() => window.ShavinApp.data.inbox.length), 1, 'Escape does not save');
assert.equal(await page.evaluate(() => window.ShavinApp.data.preferences.inboxDraftText), 'نیمه‌کاره: خرید نان',
  'the draft is kept in the validated preference');
assert.equal(await page.evaluate(() => window.ShavinApp.data.inbox.length), 1);

// ---------- reopening restores the draft and Ctrl+Enter saves ----------
await page.evaluate(() => window.ShavinHost.openQuickCapture());
await page.waitForTimeout(150);
assert.equal(await page.locator('#captureText').inputValue(), 'نیمه‌کاره: خرید نان');
await page.press('#captureText', 'Control+Enter');
await page.waitForTimeout(300);
assert.equal(await page.evaluate(() => window.ShavinApp.data.inbox.length), 2);
assert.equal(await page.evaluate(() => window.ShavinApp.data.inbox[1].rawText), 'نیمه‌کاره: خرید نان');

// ---------- an empty capture is rejected visibly ----------
await page.evaluate(() => window.ShavinHost.openQuickCapture());
await page.waitForTimeout(150);
await page.click('#captureSave');
await page.waitForTimeout(200);
assert.equal(await page.evaluate(() => window.ShavinApp.data.inbox.length), 2, 'nothing is stored for empty text');
assert.equal(await page.locator('#capturePanel').isVisible(), true, 'the panel stays open to retry');
assert.match(await page.locator('#toast').textContent(), /چیزی برای ذخیره نیست/);

// A user-typed HTML string is text, never markup.
await page.fill('#captureText', '<img src=x onerror="window.__pwned=1">');
await page.click('#captureSave');
await page.waitForTimeout(300);
assert.equal(await page.evaluate(() => window.__pwned), undefined, 'user text is never executed as markup');
assert.equal(await page.evaluate(() => window.ShavinApp.data.inbox[2].rawText), '<img src=x onerror="window.__pwned=1">');

// ---------- the popup surface opens the same panel (hotkey path) ----------
await page.evaluate(() => window.ShavinBridge.mode('popup'));
await page.waitForTimeout(200);
await page.evaluate(() => window.ShavinApp.openQuickCapture());
await page.waitForTimeout(200);
assert.equal(await page.locator('#capturePanel').isVisible(), true);
assert.equal(await page.evaluate(() => document.activeElement?.id), 'captureText');
await page.screenshot({ path: path.join(OUT, 'quick-capture.png') });
await page.click('#captureClose');
await page.waitForTimeout(150);
assert.equal(await page.locator('#capturePanel').isVisible(), false, 'the close button dismisses the panel');

// ---------- a conflict is reported and the calendar keeps working ----------
await page.evaluate(() => window.ShavinHost.hotkeyStateChanged({
  ok: true, enabled: true, registered: false, reason: 'AlreadyRegistered', status: 'Conflict', errorCode: 1409
}));
await page.waitForTimeout(200);
assert.equal(await page.evaluate(() => window.ShavinApp.hotkeyState.registered), false);
assert.match(await page.evaluate(() => window.ShavinApp.hotkeyStateText()), /برنامه دیگری/);
assert.match(await page.locator('#toast').textContent(), /برنامه دیگری/);
assert.equal(await page.locator('#popupView').isVisible(), true, 'a hotkey failure never hides the calendar');
assert.ok((await page.locator('#popupTitle').textContent()).trim().length > 0, 'the daily panel still renders today');

// A denied registration reads as a permission problem, not a conflict.
await page.evaluate(() => window.ShavinHost.hotkeyStateChanged({ ok: true, enabled: true, registered: false, reason: 'AccessDenied' }));
await page.waitForTimeout(150);
assert.match(await page.evaluate(() => window.ShavinApp.hotkeyStateText()), /اجازه/);

// ---------- the settings field changes the gesture through the host ----------
await page.evaluate(() => window.ShavinHost.hotkeyStateChanged({ ok: true, enabled: true, registered: true, gesture: 'Ctrl+Alt+S' }));
await page.click('#popupFull');
await page.waitForTimeout(300);
await page.click('#fullSettings');
await page.waitForSelector('#settingsPanels');
await selectSettingsSection(page, 'automation');
await page.waitForTimeout(250);
assert.equal(await page.locator('#hotkeyGesture').inputValue(), 'Ctrl+Alt+S');
assert.match(await page.locator('#hotkeyState').textContent(), /فعال است/);

await page.fill('#hotkeyGesture', 'ctrl+shift+space');
await page.press('#hotkeyGesture', 'Tab');
await page.waitForTimeout(250);
const changed = await lastMessage('hotkey');
assert.equal(changed.gesture, 'Ctrl+Shift+Space', 'the canonical gesture is sent to the host');
assert.equal(changed.enabled, true);
assert.equal(await page.evaluate(() => window.ShavinApp.data.preferences.quickCaptureHotkey), 'Ctrl+Shift+Space');

// An unusable gesture is refused and the working one is kept.
await page.fill('#hotkeyGesture', 'Shift+S');
await page.press('#hotkeyGesture', 'Tab');
await page.waitForTimeout(200);
assert.equal(await page.evaluate(() => window.ShavinApp.data.preferences.quickCaptureHotkey), 'Ctrl+Shift+Space');
assert.equal(await page.locator('#hotkeyGesture').inputValue(), 'Ctrl+Shift+Space', 'the field falls back to the stored value');
assert.match(await page.locator('#toast').textContent(), /معتبر نیست/);

// Turning the shortcut off is sent as enabled:false and disables the field.
await page.uncheck('#hotkeyEnabled');
await page.waitForTimeout(250);
const disabled = await lastMessage('hotkey');
assert.equal(disabled.enabled, false, 'turning the shortcut off reaches the host');
assert.equal(await page.evaluate(() => window.ShavinApp.data.preferences.quickCaptureEnabled), false);

await page.keyboard.press('Escape');
await page.waitForTimeout(200);
assert.deepEqual(errors, [], `unexpected console errors: ${errors.join(' | ')}`);

await browser.close();
console.log('quick capture browser OK; screenshots: 1');
