// Verifies that editing one field of an event never rewrites duration,
// reminders, recurrence details, EXDATE/override data or all-day semantics.
// Runs against the real UI (Chromium) and checks both the in-memory document
// and the persisted JSON after a reload.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
const errors = [];
page.on('console', (msg) => { if (msg.type() === 'error') errors.push('console: ' + msg.text()); });
page.on('pageerror', (err) => errors.push('pageerror: ' + err.message));

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinCore));
await page.evaluate(() => window.ShavinApp.setLocale('en'));
await page.waitForTimeout(300);

const row = (label) => page.locator('.modal-card .form-row').filter({ has: page.locator('label', { hasText: label }) });

const seeded = await page.evaluate(() => {
  const app = window.ShavinApp;
  const ev = (input) => window.ShavinCore.normalizeEvent(input);
  const addDays = (iso, days) => {
    const date = new Date(`${iso}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  };
  const today = app.todayISO;
  const events = [
    ev({
      id: 'evt_short',
      title: 'Short sync',
      start: { date: today, time: '09:00', tz: 'Asia/Tehran' },
      durationMinutes: 45,
      reminders: [
        { minutesBefore: 10, method: 'popup' },
        { minutesBefore: 30, method: 'notification' },
        { minutesBefore: 1440, method: 'popup' }
      ],
      recurrence: 'FREQ=WEEKLY;INTERVAL=2;COUNT=8;BYDAY=MO;BYMONTH=3;BYMONTHDAY=15;WKST=SU;BYSETPOS=1',
      unsupportedProperties: ['X-CUSTOM-PROP']
    }),
    ev({ id: 'evt_trip', title: 'Trip', allDay: true, start: { date: today, tz: 'Asia/Tehran' }, durationMinutes: 3 * 1440 }),
    ev({
      id: 'evt_series',
      title: 'Daily standup',
      start: { date: today, time: '08:00', tz: 'Asia/Tehran' },
      durationMinutes: 75,
      reminders: [{ minutesBefore: 5, method: 'popup' }],
      recurrence: { freq: 'DAILY', interval: 1, count: 6, until: null },
      exdates: [addDays(today, 2)]
    })
  ];
  app.data.events.push(...events);
  app.invalidate();
  app.persist();
  app.refresh();
  return { today, events: JSON.parse(JSON.stringify(events)) };
});
await page.waitForTimeout(400);

const readEvent = (id) => page.evaluate((eventId) => {
  const fromMemory = window.ShavinApp.data.events.find((event) => event.id === eventId);
  const stored = JSON.parse(localStorage.getItem('shavin.calendar.v3')).events.find((event) => event.id === eventId);
  return { memory: JSON.parse(JSON.stringify(fromMemory)), stored: JSON.parse(JSON.stringify(stored)) };
}, id);

async function openEditor(eventId, occurrenceDate = null) {
  await page.evaluate(({ id, date }) => {
    const app = window.ShavinApp;
    const event = app.data.events.find((item) => item.id === id);
    const occurrence = date ? app.occurrencesInRange(date, date).find((entry) => entry.event.id === id)?.occurrence || null : null;
    app.openEvent(event, occurrence);
  }, { id: eventId, date: occurrenceDate });
  await page.waitForSelector('.modal-card');
}

async function saveEditor() {
  await page.locator('.modal-card .primary-btn').last().click();
  await page.waitForTimeout(600);
}

const [short, trip, series] = seeded.events;

// 1. Unrelated edit on a 45 minute recurring event.
await openEditor('evt_short');
assert.equal(await row('End').locator('input[type="number"]').inputValue(), '0.75', 'editor shows the real 45 minute duration');
// P5-03: the editor lists every reminder instead of only the first one.
const reminderOffsets = await row('Reminders').locator('.reminder-row [data-role="minutes"]').evaluateAll(
  (nodes) => nodes.map((node) => node.value)
);
assert.deepEqual(reminderOffsets, ['10', '30', '1440'], 'editor shows every stored reminder offset');
const warning = await page.locator('.modal-card .warning-box').textContent();
assert.match(warning, /X-CUSTOM-PROP/);
assert.match(warning, /BYSETPOS=1/);
await page.locator('.modal-card input[type="text"]').first().fill('Short sync (renamed)');
await saveEditor();

const shortAfter = await readEvent('evt_short');
for (const copy of [shortAfter.memory, shortAfter.stored]) {
  assert.equal(copy.title, 'Short sync (renamed)');
  assert.equal(copy.durationMinutes, 45);
  assert.deepEqual(copy.reminders, short.reminders);
  assert.deepEqual(copy.recurrence, short.recurrence);
  assert.deepEqual(copy.unsupportedProperties, ['X-CUSTOM-PROP']);
  assert.deepEqual(copy.start, short.start);
  assert.deepEqual(copy.end, short.end);
}

// 2. All-day multi-day event keeps date-only semantics.
await openEditor('evt_trip');
await page.locator('.modal-card input[type="text"]').first().fill('Trip (renamed)');
await saveEditor();
const tripAfter = await readEvent('evt_trip');
for (const copy of [tripAfter.memory, tripAfter.stored]) {
  assert.equal(copy.title, 'Trip (renamed)');
  assert.equal(copy.allDay, true);
  assert.equal(copy.start.time, null);
  assert.equal(copy.durationMinutes, 4320);
  assert.equal(copy.end.date, trip.end.date);
  assert.equal(copy.end.time, null);
}

// 3. "Whole series" edit started from an occurrence keeps the series start.
await openEditor('evt_series', seeded.today);
await row('Recurring series').locator('select').selectOption('series');
await page.locator('.modal-card input[type="text"]').first().fill('Daily standup (series)');
await saveEditor();
const seriesAfter = await readEvent('evt_series');
for (const copy of [seriesAfter.memory, seriesAfter.stored]) {
  assert.equal(copy.title, 'Daily standup (series)');
  assert.equal(copy.start.date, series.start.date, 'series start must not move to the edited occurrence');
  assert.equal(copy.start.time, '08:00');
  assert.equal(copy.durationMinutes, 75);
  assert.deepEqual(copy.reminders, series.reminders);
  assert.deepEqual(copy.recurrence, series.recurrence);
  assert.deepEqual(copy.exdates, series.exdates);
}

// 4. "This occurrence only" edit keeps master data and writes an override.
const occurrenceDate = await page.evaluate(({ today }) => {
  const app = window.ShavinApp;
  const entry = app.occurrencesInRange(today, today).find((item) => item.event.id === 'evt_series');
  return entry?.occurrence.date || null;
}, { today: seeded.today });
assert.ok(occurrenceDate);
await openEditor('evt_series', occurrenceDate);
assert.equal(await row('End').locator('input[type="number"]').inputValue(), '1.25');
await page.locator('.modal-card input[type="text"]').first().fill('Daily standup (moved)');
await saveEditor();
const overrideAfter = await readEvent('evt_series');
for (const copy of [overrideAfter.memory, overrideAfter.stored]) {
  assert.equal(copy.title, 'Daily standup (series)', 'master title is untouched by an occurrence edit');
  assert.equal(copy.durationMinutes, 75);
  assert.deepEqual(copy.reminders, series.reminders);
  assert.deepEqual(copy.recurrence, series.recurrence);
  assert.deepEqual(copy.exdates, series.exdates);
  assert.equal(copy.overrides.length, 1);
  assert.equal(copy.overrides[0].recurrenceId, occurrenceDate);
  assert.equal(copy.overrides[0].title, 'Daily standup (moved)');
  assert.equal(copy.overrides[0].durationMinutes, 75);
  assert.deepEqual(copy.overrides[0].reminders, series.reminders);
}

// 5. Everything above survives a reload from persisted storage.
await page.reload({ waitUntil: 'networkidle' });
await page.waitForFunction(() => Boolean(window.ShavinApp));
await page.waitForTimeout(600);
const reloaded = await page.evaluate(() => JSON.parse(JSON.stringify(window.ShavinApp.data.events)));
const byId = (id) => reloaded.find((event) => event.id === id);
assert.equal(byId('evt_short').durationMinutes, 45);
assert.deepEqual(byId('evt_short').reminders, short.reminders);
assert.deepEqual(byId('evt_short').recurrence, short.recurrence);
assert.deepEqual(byId('evt_short').unsupportedProperties, ['X-CUSTOM-PROP']);
assert.equal(byId('evt_trip').durationMinutes, 4320);
assert.equal(byId('evt_trip').start.time, null);
assert.equal(byId('evt_series').start.date, series.start.date);
assert.equal(byId('evt_series').overrides.length, 1);
assert.equal(byId('evt_series').overrides[0].durationMinutes, 75);

assert.deepEqual(errors, []);
console.log('event edit preservation OK');
await browser.close();
