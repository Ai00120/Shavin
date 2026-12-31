// Calendar surface contract for the Phase A audit items: a day/week timeline
// opens on the clock (P2-1), a multi-day value reads as one event (P2-2), two
// short values never cover each other (P2-3), the calendar paints no native
// title balloon (P2-5) and the compact popup cell stays readable (P2-6).
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.resolve('evidence/screenshots');
fs.mkdirSync(OUT, { recursive: true });
const HOUR = 44; // PX_PER_HOUR / --hour-h
const LEAD = 80; // TIMELINE_SCROLL_LEAD_PX
const MIN_HEIGHT = 14; // MIN_EVENT_HEIGHT_PX

const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 1200, height: 800 }, locale: 'fa-IR', timezoneId: 'Asia/Tehran'
});
const errors = [];
page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console: ${msg.text()}`); });
page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinCore));
await page.waitForTimeout(400);

// One short pair, one real conflict and one three-day value, all on the app's
// own today so the week and day views always show them.
const seeded = await page.evaluate(() => {
  const app = window.ShavinApp;
  const normalizeEvent = window.ShavinCore.normalizeEvent;
  const tz = app.prefs.timeZoneId;
  const day = app.todayISO;
  app.data.events = [
    normalizeEvent({ title: 'کوتاه الف', start: { date: day, time: '10:00', tz }, durationMinutes: 15, category: 'work' }),
    normalizeEvent({ title: 'کوتاه ب', start: { date: day, time: '10:15', tz }, durationMinutes: 15, category: 'study' }),
    normalizeEvent({ title: 'هم‌زمان الف', start: { date: day, time: '13:00', tz }, durationMinutes: 60, category: 'work' }),
    normalizeEvent({ title: 'هم‌زمان ب', start: { date: day, time: '13:30', tz }, durationMinutes: 60, category: 'study' }),
    normalizeEvent({ title: 'سه‌روزه', allDay: true, start: { date: day, tz }, durationMinutes: 1440 * 3, category: 'personal' })
  ];
  app.invalidate();
  app.refresh();
  return { day, tz };
});
assert.equal(seeded.tz, 'Asia/Tehran', 'the app uses the zone of the browser context');

await page.evaluate(() => window.ShavinBridge.mode('full'));
await page.waitForTimeout(300);

// ---- P2-1: the day timeline opens on the current hour --------------------
await page.locator('.tab[data-view="day"]').click();
await page.waitForTimeout(400);
const opened = await page.evaluate(({ hour, lead }) => {
  const grid = document.querySelector('#calendarStage .day-view .time-grid');
  const app = window.ShavinApp;
  const [h, m] = String(app.referenceWallTime().time).split(':').map(Number);
  const minuteOfDay = h * 60 + m;
  const max = grid.scrollHeight - grid.clientHeight;
  const wanted = Math.max(0, (minuteOfDay / 60) * hour - lead);
  // The hour mark that contains "now", measured inside the scroller so the
  // assertion is about the current hour and not about the first line.
  const hourTop = Math.floor(minuteOfDay / 60) * hour;
  const line = [...grid.querySelectorAll('.hour-line')].find((el) => Math.abs(parseFloat(el.style.top) - hourTop) < 0.5);
  const offsetInGrid = line
    ? line.getBoundingClientRect().top - grid.getBoundingClientRect().top + grid.scrollTop
    : null;
  return { scrollTop: grid.scrollTop, max, wanted, hourTop, offsetInGrid, clientHeight: grid.clientHeight, minuteOfDay };
}, { hour: HOUR, lead: LEAD });
assert.ok(opened.scrollTop > 0 || opened.minuteOfDay < 120, `the timeline opens below midnight (scrollTop ${opened.scrollTop}, minute ${opened.minuteOfDay})`);
assert.ok(
  Math.abs(opened.scrollTop - Math.min(opened.wanted, opened.max)) < 1.5,
  `the timeline scrolls to the current hour: ${opened.scrollTop} vs ${Math.min(opened.wanted, opened.max)}`
);
assert.ok(opened.offsetInGrid !== null, 'the current hour has a mark inside the scroller');
if (opened.scrollTop < opened.max - 1) {
  // Not clamped by the end of the day: the current hour sits at the top of the
  // viewport, one leading hour of context above it.
  const offset = opened.offsetInGrid - opened.scrollTop;
  assert.ok(offset >= -1 && offset <= 120, `the current hour sits at the top of the viewport (${offset}px)`);
} else {
  // Late in the day the browser clamps the scroll, so the criterion is that
  // the current hour is still visible instead of below the fold.
  const offset = opened.offsetInGrid - opened.scrollTop;
  assert.ok(offset >= 0 && offset <= opened.clientHeight, `a clamped timeline still shows the current hour (${offset} of ${opened.clientHeight}px)`);
}

// A refresh and a resize never move the scroll the user set.
await page.evaluate(() => { document.querySelector('#calendarStage .time-grid').scrollTop = 240; });
await page.evaluate(() => window.ShavinApp.refresh());
await page.waitForTimeout(150);
assert.equal(await page.evaluate(() => Math.round(document.querySelector('#calendarStage .time-grid').scrollTop)), 240, 'a refresh keeps the scroll');
await page.setViewportSize({ width: 1180, height: 800 });
await page.waitForTimeout(250);
assert.equal(await page.evaluate(() => Math.round(document.querySelector('#calendarStage .time-grid').scrollTop)), 240, 'a resize keeps the scroll');
await page.setViewportSize({ width: 1200, height: 800 });
await page.waitForTimeout(250);

// Selecting a day other than today does not scroll either.
await page.evaluate(() => {
  const app = window.ShavinApp;
  const next = new Date(`${app.todayISO}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  app.select(next.toISOString().slice(0, 10));
});
await page.waitForTimeout(250);
assert.equal(await page.evaluate(() => Math.round(document.querySelector('#calendarStage .time-grid').scrollTop)), 240, 'a selection keeps the scroll');
await page.evaluate(() => window.ShavinApp.select(window.ShavinApp.todayISO));
await page.waitForTimeout(250);
await page.screenshot({ path: path.join(OUT, 'calendar-surface-day-open.png') });

// ---- P2-3: two short values never cover each other -----------------------
const dayBoxes = await page.locator('.day-view .timed-event').evaluateAll((nodes) => nodes.map((node) => {
  const rect = node.getBoundingClientRect();
  return {
    label: node.getAttribute('aria-label'), cls: node.className,
    top: rect.top, height: rect.height, x: rect.x, width: rect.width
  };
}));
const shortPair = dayBoxes.filter((box) => box.label.includes('کوتاه'));
assert.equal(shortPair.length, 2, 'the two short values are drawn');
const covered = Math.min(shortPair[0].x + shortPair[0].width, shortPair[1].x + shortPair[1].width) - Math.max(shortPair[0].x, shortPair[1].x);
assert.ok(covered < 2, `the short pair does not cover itself: ${covered}px`);
for (const box of shortPair) {
  assert.ok(box.height >= MIN_HEIGHT - 0.5, `a short value keeps the ${MIN_HEIGHT}px click floor: ${box.height}`);
  assert.doesNotMatch(box.cls, /overlapping/, 'a pair that does not overlap in time is not labelled as overlapping');
}
// The real conflict is still labelled and side by side.
const conflict = dayBoxes.filter((box) => box.label.includes('هم‌زمان'));
assert.equal(conflict.length, 2);
assert.ok(conflict.every((box) => /overlapping/.test(box.cls)), 'the real conflict keeps the overlapping class');
assert.ok(conflict.every((box) => box.label.includes('رویداد هم‌زمان')), 'the conflict is named in the accessible label');

// ---- P2-3 in the week view ----------------------------------------------
await page.locator('.tab[data-view="week"]').click();
await page.waitForTimeout(400);
const weekBoxes = await page.locator('.week-view .timed-event').evaluateAll((nodes) => nodes.map((node) => {
  const rect = node.getBoundingClientRect();
  return { label: node.getAttribute('aria-label'), cls: node.className, x: rect.x, width: rect.width, height: rect.height };
}));
const weekShort = weekBoxes.filter((box) => box.label.includes('کوتاه'));
assert.equal(weekShort.length, 2);
const weekCover = Math.min(weekShort[0].x + weekShort[0].width, weekShort[1].x + weekShort[1].width) - Math.max(weekShort[0].x, weekShort[1].x);
assert.ok(weekCover < 2, `the week pair does not cover itself: ${weekCover}px`);
assert.ok(weekShort.every((box) => box.height >= MIN_HEIGHT - 0.5), 'the week floor is the same 14px');
// A one-hour value is drawn at its real 44px, so the floor never inflates a
// duration the record does not have.
const weekHour = weekBoxes.filter((box) => box.label.includes('هم‌زمان'));
assert.equal(weekHour.length, 2);
assert.ok(weekHour.every((box) => Math.abs(box.height - HOUR) < 1), `an hour is ${HOUR}px: ${weekHour.map((box) => box.height).join(', ')}`);
await page.screenshot({ path: path.join(OUT, 'calendar-surface-week-short.png') });

// ---- P2-1: a view that is not today never scrolls -----------------------
await page.evaluate(() => {
  const app = window.ShavinApp;
  const next = new Date(`${app.todayISO}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  app.select(next.toISOString().slice(0, 10));
  app.setView('month');
});
await page.waitForTimeout(250);
await page.locator('.tab[data-view="day"]').click();
await page.waitForTimeout(350);
assert.equal(
  await page.evaluate(() => Math.round(document.querySelector('#calendarStage .time-grid').scrollTop)),
  0,
  'a day other than today opens at the start of the day'
);
await page.evaluate(() => { window.ShavinApp.select(window.ShavinApp.todayISO); });

// ---- P2-2: one event, three cells ---------------------------------------
await page.locator('.tab[data-view="month"]').click();
await page.waitForTimeout(400);
const chips = await page.evaluate(() => [...document.querySelectorAll('#calendarStage .event-chip')]
  .filter((chip) => chip.textContent.includes('سه‌روزه') || chip.getAttribute('aria-label')?.includes('سه‌روزه'))
  .map((chip) => ({
    cls: chip.className,
    text: chip.textContent,
    label: chip.getAttribute('aria-label'),
    title: chip.getAttribute('title'),
    width: chip.getBoundingClientRect().width
  })));
assert.equal(chips.length, 3, 'a three-day value paints one chip per day');
assert.match(chips[0].cls, /continues-after/, 'the first chip continues into the next day');
assert.doesNotMatch(chips[0].cls, /continues-before/);
assert.match(chips[1].cls, /continues-before/);
assert.match(chips[1].cls, /continues-after/, 'the middle chip continues on both sides');
assert.match(chips[2].cls, /continues-before/);
assert.doesNotMatch(chips[2].cls, /continues-after/);
const fullTitle = chips.filter((chip) => chip.text.includes('سه‌روزه'));
assert.equal(fullTitle.length, 1, 'the title is painted once, on the starting chip');
assert.ok(chips[0].text.includes('سه‌روزه'), 'the starting chip carries the title');
assert.ok(chips[0].label.includes('ادامه در روز بعد'), `the start chip names the continuation: ${chips[0].label}`);
assert.ok(chips[1].label.includes('ادامه از روز قبل') && chips[1].label.includes('ادامه در روز بعد'), 'the middle chip names both sides');
assert.ok(chips[2].label.includes('ادامه از روز قبل'), 'the end chip names the previous day');
assert.ok(chips.every((chip) => chip.title === null), 'no chip carries a native title balloon');
assert.ok(chips.slice(1).every((chip) => chip.width > 20), 'a continuation is still a painted bar, not an empty node');
await page.screenshot({ path: path.join(OUT, 'calendar-surface-multiday.png') });

// The painted shape, not just the class: the chip opens the inline edge that
// continues (flat corners, dashed edge) and keeps the other end rounded, so a
// three-day value reads as one bar cut by the day borders.
const edgeGeometry = (locale) => page.evaluate(() => [...document.querySelectorAll('#calendarStage .event-chip')]
  .filter((chip) => chip.getAttribute('aria-label')?.includes('سه‌روزه') || chip.getAttribute('aria-label')?.includes('three-day'))
  .map((chip) => {
    const style = getComputedStyle(chip);
    return {
      cls: chip.className,
      dir: style.direction,
      inlineStart: style.borderStartStartRadius,
      inlineEnd: style.borderStartEndRadius,
      inlineStartEnd: style.borderEndStartRadius,
      inlineEndEnd: style.borderEndEndRadius,
      startEdge: style.borderInlineStartStyle,
      endEdge: style.borderInlineEndStyle,
      leftEdge: style.borderLeftStyle,
      rightEdge: style.borderRightStyle
    };
  }));
const edges = await edgeGeometry('fa-IR');
assert.equal(edges.length, 3, 'the three chips of the value are measured');
const flat = (value) => Math.abs(parseFloat(value)) < 0.5;
// Start: rounded on the inline-start side, open on the inline-end side.
assert.ok(flat(edges[0].inlineEnd) && flat(edges[0].inlineEndEnd), `the start chip is open towards the next day: ${JSON.stringify(edges[0])}`);
assert.ok(!flat(edges[0].inlineStart) && !flat(edges[0].inlineStartEnd), 'the start chip keeps its inline-start corners rounded');
assert.equal(edges[0].endEdge, 'dashed', 'the open edge is dashed');
assert.equal(edges[0].startEdge, 'solid', 'the closing edge stays solid');
// Continuation: open on both sides.
assert.ok(flat(edges[1].inlineStart) && flat(edges[1].inlineEnd) && flat(edges[1].inlineStartEnd) && flat(edges[1].inlineEndEnd), 'the middle chip is open on both sides');
assert.equal(edges[1].startEdge, 'dashed');
assert.equal(edges[1].endEdge, 'dashed');
// End: open on the inline-start side, rounded on the inline-end side.
assert.ok(flat(edges[2].inlineStart) && flat(edges[2].inlineStartEnd), 'the end chip is open towards the previous day');
assert.ok(!flat(edges[2].inlineEnd) && !flat(edges[2].inlineEndEnd), 'the end chip keeps its inline-end corners rounded');
assert.equal(edges[2].startEdge, 'dashed');
// RTL: the inline-start edge is the right edge, so the physical sides swap.
assert.equal(edges[0].dir, 'rtl');
assert.equal(edges[0].rightEdge, 'solid', 'in RTL the open (inline-end) edge is the left one');
assert.equal(edges[0].leftEdge, 'dashed');

// ---- P2-5: no native title on the calendar surface ----------------------
for (const view of ['month', 'week', 'day', 'year']) {
  await page.locator(`.tab[data-view="${view}"]`).click();
  await page.waitForTimeout(250);
  const titled = await page.evaluate(() => [...document.querySelectorAll('#calendarStage [title]')].map((el) => el.className || el.tagName));
  assert.deepEqual(titled, [], `the ${view} view paints no native title balloon: ${titled.join(', ')}`);
}
await page.locator('.tab[data-view="month"]').click();
await page.waitForTimeout(250);
// The criterion is "every interactive element has an accessible name", so the
// check walks every clickable node in the surface, not a hand-picked list.
const names = await page.evaluate(() => {
  const interactive = [...document.querySelectorAll('#calendarStage button, #calendarStage a, #calendarStage [role="button"], #calendarStage [onclick]')]
    .filter((el) => el.getClientRects().length);
  return {
    total: interactive.length,
    unnamed: interactive
      .filter((el) => !(el.getAttribute('aria-label') || el.textContent.trim()))
      .map((el) => el.className || el.tagName)
  };
});
assert.ok(names.total > 40, `the calendar surface is interactive (${names.total} controls)`);
assert.deepEqual(names.unnamed, [], `every interactive calendar element keeps a name (${names.total} checked)`);

// ---- P2-6: the compact popup cell stays readable ------------------------
await page.setViewportSize({ width: 400, height: 650 });
await page.evaluate(() => window.ShavinBridge.mode('popup'));
await page.waitForTimeout(400);
const popup = await page.evaluate(() => {
  const cells = [...document.querySelectorAll('#popupGrid .day')];
  const visibleText = (root) => [...root.querySelectorAll('*')]
    .filter((el) => !el.children.length && el.textContent.trim() && el.getClientRects().length)
    .map((el) => ({ text: el.textContent.trim(), cls: el.className, size: parseFloat(getComputedStyle(el).fontSize) }));
  const busiest = cells.reduce((best, cell) => (visibleText(cell).length > visibleText(best).length ? cell : best), cells[0]);
  const holiday = cells.find((cell) => cell.classList.contains('holiday'));
  const rect = busiest.getBoundingClientRect();
  return {
    cell: { width: Math.round(rect.width), height: Math.round(rect.height) },
    busiest: visibleText(busiest),
    minFont: Math.min(...cells.flatMap((cell) => visibleText(cell).map((item) => item.size))),
    holiday: holiday ? {
      items: visibleText(holiday),
      underline: getComputedStyle(holiday.querySelector('.num')).textDecorationLine,
      label: holiday.getAttribute('aria-label')
    } : null
  };
});
assert.ok(popup.busiest.length <= 3, `a compact cell carries at most three encodings: ${popup.busiest.length}`);
// The compact grid hides the chips, so the presence dot is the only event cue
// it paints: it must never be suppressed there (P2-6).
const popupCue = await page.evaluate(() => {
  const withEvents = [...document.querySelectorAll('#popupGrid .day')]
    .filter((cell) => /رویداد/.test(cell.getAttribute('aria-label') || ''));
  return {
    days: withEvents.length,
    withDot: withEvents.filter((cell) => cell.querySelector('.dot.event')).length,
    withChip: withEvents.filter((cell) => cell.querySelector('.event-chip')).length
  };
});
assert.ok(popupCue.days > 0, 'the popup shows a day with events');
assert.equal(popupCue.withDot, popupCue.days, `every popup day with events keeps its presence dot: ${JSON.stringify(popupCue)}`);
assert.equal(popupCue.withChip, 0, 'the compact grid paints no chip');
assert.ok(popup.minFont >= 10, `no visible text in a compact cell is under 10px: ${popup.minFont}`);
if (popup.holiday) {
  assert.match(popup.holiday.underline, /underline/, 'the holiday is a shape cue on the number');
  assert.match(popup.holiday.label, /تعطیل/, 'the holiday stays in the accessible name');
  assert.ok(popup.holiday.items.length <= 2, 'the holiday cell carries the number and the secondary date only');
}
await page.screenshot({ path: path.join(OUT, 'calendar-surface-popup-density.png') });

// The month grid paints no event dot when it already paints a chip.
await page.evaluate(() => window.ShavinBridge.mode('full'));
await page.waitForTimeout(300);
const dots = await page.evaluate(() => [...document.querySelectorAll('#calendarStage .day')]
  .filter((cell) => cell.querySelector('.event-chip'))
  .filter((cell) => cell.querySelector('.dot.event')).length);
assert.equal(dots, 0, 'an event chip is never repeated as a dot');

assert.deepEqual(errors, [], `no console or page error: ${errors.join(' | ')}`);

// ---- the same shapes in English/LTR -------------------------------------
// The open edge is an inline edge, so in LTR it must land on the physical
// right side: the mirroring is measured, not assumed.
await page.evaluate(() => window.ShavinApp.setLocale('en'));
await page.waitForTimeout(400);
const ltr = await page.evaluate(() => {
  const chip = [...document.querySelectorAll('#calendarStage .event-chip')]
    .find((el) => /continues-after/.test(el.className) && el.getAttribute('aria-label'));
  if (!chip) return null;
  const style = getComputedStyle(chip);
  return {
    dir: style.direction,
    pageDir: document.documentElement.dir,
    label: chip.getAttribute('aria-label'),
    leftEdge: style.borderLeftStyle,
    rightEdge: style.borderRightStyle,
    inlineEnd: style.borderStartEndRadius
  };
});
assert.ok(ltr, 'the start chip is rendered in English too');
assert.equal(ltr.dir, 'ltr', 'the English grid reads left to right');
assert.equal(ltr.pageDir, 'ltr');
assert.equal(ltr.rightEdge, 'dashed', 'in LTR the open (inline-end) edge is the right one');
assert.equal(ltr.leftEdge, 'solid');
assert.ok(Math.abs(parseFloat(ltr.inlineEnd)) < 0.5, 'the open corner is flat in LTR as well');
assert.match(ltr.label, /Continues into the next day/i, `the English chip names the continuation: ${ltr.label}`);

assert.deepEqual(errors, [], `no console or page error: ${errors.join(' | ')}`);
await browser.close();
console.log('calendar surface: all Phase A checks passed');
