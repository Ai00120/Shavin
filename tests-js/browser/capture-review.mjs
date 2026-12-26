// Chromium validation for the capture confirmation UI (P4-04 / CAP-04).
//
// The parser only suggests, so this suite proves the user-visible contract:
// every extracted field is shown and editable, an ambiguous reading stays
// unresolved until it is chosen, a timed event is created only by an explicit
// confirm, and cancelling or sending the text to the inbox never loses it.
// It also checks the Persian RTL surface, error focus and that user text is
// never treated as markup.  Windows/WebView2 behaviour is NOT exercised here.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { SCHEMA_VERSION } from '../../src/ShavinCalendar.App/Web/js/core/storage.js';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.resolve('evidence/screenshots');
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 460, height: 760 }, locale: 'fa-IR', timezoneId: 'Asia/Tehran'
});
const errors = [];
page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console: ${msg.text()}`); });
page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));

await page.addInitScript(() => {
  window.__hostMessages = [];
  window.__hotkeyAnswer = { ok: true, enabled: true, registered: true, gesture: 'Ctrl+Alt+S', status: 'Registered', reason: 'None', errorCode: 0 };
  window.__mockData = {
    schemaVersion: 3,
    preferences: { uiLocale: 'fa', theme: 'dark', primaryCalendar: 'jalali', timeZoneId: 'Asia/Tehran' },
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

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'networkidle' });
await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinBridge));
await page.waitForTimeout(400);

const counts = () => page.evaluate(() => ({
  events: window.ShavinApp.data.events.length,
  tasks: window.ShavinApp.data.tasks.length,
  inbox: window.ShavinApp.data.inbox.length
}));
const lastEvent = () => page.evaluate(() => {
  const list = window.ShavinApp.data.events;
  const event = list[list.length - 1];
  return event && {
    title: event.title, allDay: event.allDay, date: event.start.date, time: event.start.time,
    tz: event.start.tz, durationMinutes: event.durationMinutes,
    reminders: event.reminders.map((item) => item.minutesBefore)
  };
});
const tomorrowISO = () => page.evaluate(() => {
  const date = new Date(`${window.ShavinApp.todayISO}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
});

async function openCapture() {
  await page.evaluate(() => window.ShavinHost.openQuickCapture());
  await page.waitForTimeout(180);
  assert.equal(await page.locator('#capturePanel').isVisible(), true, 'the capture panel opens');
}

async function startReview(text) {
  await openCapture();
  await page.fill('#captureText', text);
  await page.click('#captureReview');
  await page.waitForTimeout(200);
  assert.equal(await page.locator('#captureReviewDialog').isVisible(), true, 'the review dialog opens');
}

// ---------- the extracted fields are shown and editable (AC-1) ----------

await startReview('فردا ساعت ۹ صبح جلسه یادآور ۳۰ دقیقه قبل');
const expectedDate = await tomorrowISO();

assert.equal(await page.locator('#captureReviewTitle').inputValue(), 'جلسه', 'the extracted title is shown');
assert.equal(await page.locator('#captureReviewKind').inputValue(), 'event', 'a structured capture proposes an event');
assert.equal(await page.locator('#captureReviewDate').inputValue(), expectedDate, 'the extracted date is shown');
assert.equal(await page.locator('#captureReviewTime').inputValue(), '09:00', 'the extracted time is shown');
assert.equal(await page.locator('#captureReviewZone').inputValue(), 'Asia/Tehran', 'the reference zone is shown and selectable');
assert.equal(await page.locator('#captureReviewReminder').inputValue(), '30', 'the extracted reminder is shown');
assert.equal(await page.locator('#captureReviewAllDay').isChecked(), false);
const dateLabelText = await page.locator('#captureReviewDateLabel').textContent();
assert.match(dateLabelText, /[\u06F0-\u06F9]/, 'the chosen date is also shown in the product calendar');
assert.match(dateLabelText, /میلادی/, 'the secondary calendar is shown next to it');
assert.equal(await page.locator('#captureReviewRaw').textContent(), 'فردا ساعت ۹ صبح جلسه یادآور ۳۰ دقیقه قبل', 'the raw text is shown verbatim');
assert.equal(await page.locator('#captureReviewErrors li').count(), 0, 'a resolved parse has no blocking error');
assert.equal(await page.locator('#captureReviewConfirm').textContent(), 'ساخت رویداد');
assert.equal(await page.locator('#captureReview').textContent(), 'بررسی و ثبت', 'the capture panel offers the review action');

// ---------- Persian RTL surface ----------

assert.equal(await page.evaluate(() => document.documentElement.dir), 'rtl');
assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('captureReviewDialog')).direction), 'rtl',
  'the confirmation dialog inherits the RTL direction');
assert.equal(await page.evaluate(() => document.activeElement?.id), 'captureReviewTitle', 'the first field takes focus');

await page.screenshot({ path: path.join(OUT, 'capture-review-confirm.png') });

// ---------- an explicit confirm is the only path to a timed event (AC-3) ----------

await page.click('#captureReviewConfirm');
await page.waitForTimeout(300);
assert.deepEqual(await counts(), { events: 1, tasks: 0, inbox: 0 }, 'one event and nothing else is created');
const created = await lastEvent();
assert.equal(created.title, 'جلسه');
assert.equal(created.allDay, false);
assert.equal(created.date, expectedDate);
assert.equal(created.time, '09:00');
assert.equal(created.tz, 'Asia/Tehran');
assert.equal(created.durationMinutes, 60);
assert.deepEqual(created.reminders, [30]);
assert.equal(await page.locator('#captureReviewDialog').count(), 0, 'the dialog closes after the confirm');
assert.equal(await page.locator('#capturePanel').isVisible(), false, 'the capture panel closes too');
assert.equal(await page.evaluate(() => window.ShavinApp.data.preferences.inboxDraftText), '', 'the confirmed capture leaves no stale draft');

// ---------- the user can correct every field before confirming ----------

await startReview('فردا ساعت ۹ صبح جلسه');
await page.fill('#captureReviewTitle', 'جلسه با تیم');
await page.fill('#captureReviewDate', '2027-01-11');
await page.fill('#captureReviewTime', '11:30');
await page.selectOption('#captureReviewReminder', '');
await page.click('#captureReviewConfirm');
await page.waitForTimeout(300);
const edited = await lastEvent();
assert.equal(edited.title, 'جلسه با تیم', 'the edited title is what gets stored');
assert.equal(edited.date, '2027-01-11', 'the edited date is what gets stored');
assert.equal(edited.time, '11:30', 'the edited time is what gets stored');
assert.deepEqual(edited.reminders, [], 'the cleared reminder is not re-added');
assert.equal((await counts()).events, 2);

// ---------- an ambiguous date stays unresolved (AC-2) ----------

await startReview('جمعه زنگ به دکتر');
assert.equal(await page.locator('#captureReviewDate').inputValue(), '', 'no reading is picked for the user');
assert.equal(await page.locator('#captureReviewDate').isEditable(), true, 'the date can be corrected');
const dateRadios = page.locator('#captureReviewDialog fieldset.capture-candidates input[type=radio]');
assert.equal(await dateRadios.count(), 2, 'both weekday readings are offered');
assert.equal(await page.evaluate(() => [...document.querySelectorAll('#captureReviewDialog fieldset.capture-candidates input[type=radio]')].some((r) => r.checked)), false,
  'nothing is preselected');
assert.match(await page.locator('#captureReviewIssues').textContent(), /تاریخ چند خوانش/, 'the ambiguity is stated');
await page.screenshot({ path: path.join(OUT, 'capture-review-ambiguous.png') });

await page.emulateMedia({ forcedColors: 'active' });
await page.keyboard.press('Tab');
await dateRadios.first().evaluate((radio) => { radio.focus(); radio.checked = true; });
await page.waitForFunction(() => {
  const radio = document.querySelector('#captureReviewDialog fieldset.capture-candidates input[type=radio]');
  const probe = document.createElement('span');
  probe.style.color = 'Highlight';
  radio.parentElement.append(probe);
  const expected = getComputedStyle(probe).color;
  probe.remove();
  return radio.checked && getComputedStyle(radio).backgroundColor === expected;
}, null, { timeout: 3000 });
const radioFocus = await dateRadios.first().evaluate((radio) => {
  const style = getComputedStyle(radio);
  const dot = getComputedStyle(radio, '::after');
  const system = document.createElement('span');
  system.style.color = 'Highlight';
  system.style.backgroundColor = 'HighlightText';
  radio.parentElement.append(system);
  const colors = getComputedStyle(system);
  const result = { focused: radio.matches(':focus-visible'), outline: style.outlineStyle, width: style.outlineWidth,
    shadow: style.boxShadow, fill: style.backgroundColor, dot: dot.backgroundColor,
    highlight: colors.color, highlightText: colors.backgroundColor };
  system.remove();
  radio.checked = false;
  return result;
});
assert.equal(radioFocus.focused, true, 'a real capture radio is keyboard focused in forced colors');
assert.equal(radioFocus.outline, 'solid', 'forced colors does not let the radio component suppress its outline');
assert.equal(radioFocus.width, '2px', 'forced colors keeps the radio focus ring visible');
assert.equal(radioFocus.shadow, 'none', 'forced colors drops the decorative radio shadow');
assert.equal(radioFocus.fill, radioFocus.highlight, 'the checked radio uses the system highlight');
assert.equal(radioFocus.dot, radioFocus.highlightText, 'the checked radio dot uses the system highlight text');
await page.emulateMedia({ forcedColors: 'none' });

await page.click('#captureReviewConfirm');
await page.waitForTimeout(200);
assert.equal(await page.locator('#captureReviewDialog').isVisible(), true, 'an unresolved date blocks the confirm');
assert.equal((await counts()).events, 2, 'no event is created while the date is unresolved');
assert.equal(await page.locator('#captureReviewErrors li').count(), 1);
assert.match(await page.locator('#captureReviewErrors').textContent(), /تاریخ مبهم/);
assert.equal(await page.evaluate(() => document.activeElement?.id), 'captureReviewDate', 'the blocking field takes focus');

const chosenDate = await page.evaluate(() => document.querySelector('#captureReviewDialog fieldset.capture-candidates input[type=radio]').value);
await page.locator('#captureReviewDialog fieldset.capture-candidates input[type=radio]').first().check();
await page.waitForTimeout(120);
assert.equal(await page.locator('#captureReviewDate').inputValue(), chosenDate, 'picking a reading fills the field');
assert.equal(await page.locator('#captureReviewErrors li').count(), 0, 'the error clears once a reading is chosen');
await page.click('#captureReviewConfirm');
await page.waitForTimeout(300);
const ambiguousEvent = await lastEvent();
assert.equal(ambiguousEvent.date, chosenDate, 'the reading the user chose is stored');
assert.equal(ambiguousEvent.allDay, true, 'a date without a time stays an all-day event');
assert.equal((await counts()).events, 3);

// ---------- an ambiguous time stays unresolved too (AC-2) ----------

await startReview('فردا ساعت ۱۰ زنگ به دکتر');
assert.equal(await page.locator('#captureReviewTime').inputValue(), '');
const timeRadios = page.locator('#captureReviewDialog fieldset.capture-candidates input[type=radio]');
assert.equal(await timeRadios.count(), 2, 'both hour readings are offered');
await page.click('#captureReviewConfirm');
await page.waitForTimeout(200);
assert.equal((await counts()).events, 3, 'no event is created while the time is unresolved');
assert.match(await page.locator('#captureReviewErrors').textContent(), /ساعت مبهم/);
assert.equal(await page.evaluate(() => document.activeElement?.id), 'captureReviewTime');
await page.locator('#captureReviewDialog fieldset.capture-candidates input[type=radio]').nth(1).check();
await page.waitForTimeout(120);
assert.equal(await page.locator('#captureReviewTime').inputValue(), '22:00');
assert.equal(await page.locator('#captureReviewAllDay').isChecked(), false, 'picking a time turns the all-day default off');
await page.click('#captureReviewConfirm');
await page.waitForTimeout(300);
assert.equal((await lastEvent()).time, '22:00');
assert.equal((await counts()).events, 4);

// ---------- cancelling never loses the raw text (AC-4) ----------

const cancelledText = 'فردا ساعت ۹ صبح تماس با حسابدار';
await startReview(cancelledText);
await page.keyboard.press('Escape');
await page.waitForTimeout(250);
assert.equal(await page.locator('#captureReviewDialog').count(), 0, 'Escape closes the review');
assert.equal((await counts()).events, 4, 'Escape creates nothing');
assert.equal(await page.locator('#capturePanel').isVisible(), true, 'the capture panel is still open');
assert.equal(await page.locator('#captureText').inputValue(), cancelledText, 'the raw text is still in the field');
assert.equal(await page.evaluate(() => window.ShavinApp.data.preferences.inboxDraftText), cancelledText,
  'the raw text is still in the validated draft');

// The cancel button behaves the same way.
await page.click('#captureReview');
await page.waitForTimeout(200);
await page.click('#captureReviewCancel');
await page.waitForTimeout(200);
assert.equal(await page.locator('#captureReviewDialog').count(), 0);
assert.equal((await counts()).events, 4);
assert.equal(await page.locator('#captureText').inputValue(), cancelledText);
assert.equal(await page.evaluate(() => document.activeElement?.id), 'captureText', 'focus returns to the capture field');

// ---------- the same text can still go to the inbox unchanged (AC-4) ----------

await page.click('#captureReview');
await page.waitForTimeout(200);
await page.click('#captureReviewToInbox');
await page.waitForTimeout(300);
assert.deepEqual(await counts(), { events: 4, tasks: 0, inbox: 1 }, 'the raw text lands in the inbox and nothing else');
assert.equal(await page.evaluate(() => window.ShavinApp.data.inbox[0].rawText), cancelledText, 'the raw text is stored verbatim');
assert.equal(await page.evaluate(() => window.ShavinApp.data.inbox[0].kind), null, 'the inbox still keeps the kind unconfirmed');
assert.equal(await page.locator('#capturePanel').isVisible(), false);

// ---------- a capture with no structure is not turned into an event ----------

await startReview('خرید نان');
assert.equal(await page.locator('#captureReviewKind').inputValue(), 'task', 'a bare capture proposes a task');
assert.equal(await page.locator('#captureReviewDate').inputValue(), '', 'no date is invented');
assert.match(await page.locator('#captureReviewIssues').textContent(), /تاریخ یا ساعتی پیدا نشد/);
await page.click('#captureReviewConfirm');
await page.waitForTimeout(300);
assert.deepEqual(await counts(), { events: 4, tasks: 1, inbox: 1 }, 'the confirmed task is created once');
const task = await page.evaluate(() => {
  const item = window.ShavinApp.data.tasks[0];
  return { title: item.title, dueDate: item.dueDate, dueTime: item.dueTime };
});
assert.deepEqual(task, { title: 'خرید نان', dueDate: null, dueTime: null });

// ---------- a failed parse is visible and keeps the text ----------

await openCapture();
const tooLong = await page.evaluate(() => {
  const text = 'x'.repeat(2100);
  document.getElementById('captureText').value = text;
  return text;
});
await page.click('#captureReview');
await page.waitForTimeout(250);
assert.equal(await page.locator('#captureReviewDialog').isVisible(), true, 'a failed parse still opens the review');
assert.match(await page.locator('#captureReviewIssues').textContent(), /تحلیل متن کامل نشد/, 'the failure is reported');
assert.equal(await page.locator('#captureReviewTitle').inputValue(), '', 'no title is invented');
assert.equal(await page.locator('#captureReviewDate').inputValue(), '');
await page.click('#captureReviewToInbox');
await page.waitForTimeout(250);
assert.equal((await counts()).inbox, 1, 'an over-long capture is refused instead of truncated');
assert.match(await page.locator('#toast').textContent(), /بیش از/);
assert.equal(await page.locator('#captureText').inputValue().then((value) => value.length), tooLong.length, 'the raw text is still there');
await page.click('#captureClose');
await page.waitForTimeout(150);

// ---------- user text is text, never markup ----------

await startReview('<img src=x onerror="window.__pwned=1"> فردا ساعت ۹ صبح');
assert.equal(await page.evaluate(() => window.__pwned), undefined, 'user text is never executed as markup');
assert.equal(await page.locator('#captureReviewTitle').inputValue(), '<img src=x onerror="window.__pwned=1">');
assert.equal(await page.locator('#captureReviewDialog img').count(), 0, 'no markup from user text reaches the DOM');
await page.click('#captureReviewCancel');
await page.waitForTimeout(150);
await page.click('#captureClose');
await page.waitForTimeout(150);

// ---------- nothing was created without a confirm ----------

assert.deepEqual(await counts(), { events: 4, tasks: 1, inbox: 1 },
  'the four confirmed events, one confirmed task and one inbox item are the only records');
assert.equal(await page.evaluate(() => window.ShavinApp.data.schemaVersion), SCHEMA_VERSION, 'the schema version is unchanged');
assert.equal(await page.evaluate(() => window.ShavinApp.data.preferences.inboxDraftText),
  '<img src=x onerror="window.__pwned=1"> فردا ساعت ۹ صبح',
  'a cancelled review leaves the draft untouched');

assert.deepEqual(errors, [], `unexpected console errors: ${errors.join(' | ')}`);
await browser.close();
console.log('capture review browser OK; screenshots: 2');
