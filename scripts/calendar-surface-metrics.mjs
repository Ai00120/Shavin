// Calendar surface metrics (P2 audit).  Prints one JSON object with the numbers
// the audit quotes, so a change can be compared before/after with one command:
//
//   python3 -m http.server 8099 --bind 127.0.0.1 --directory src/ShavinCalendar.App/Web &
//   node scripts/calendar-surface-metrics.mjs
//
// Every number is measured, never assumed: the seeded fixture is two adjacent
// 15-minute values, two concurrent 1-hour values and one three-day value.
import { chromium } from 'playwright';

const BASE = process.env.SHAVIN_BASE_URL || 'http://127.0.0.1:8099/index.html';

function coverArea(a, b) {
  const height = Math.max(0, Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top));
  const width = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  return Math.round(height * width);
}

const boxes = (nodes) => nodes.map((node) => {
  const rect = node.getBoundingClientRect();
  return {
    top: Math.round(rect.top),
    height: Math.round(rect.height),
    x: Math.round(rect.x),
    width: Math.round(rect.width),
    label: node.getAttribute('aria-label') || node.textContent.trim(),
    className: node.className
  };
});

const browser = await chromium.launch();
const out = {};
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 }, locale: 'fa-IR', timezoneId: 'Asia/Tehran' });
  const requests = [];
  page.on('request', (request) => requests.push(request.url()));
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.ShavinApp));
  await page.waitForTimeout(400);
  const resources = await page.evaluate(() => performance.getEntriesByType('resource')
    .map((entry) => ({ name: entry.name, bytes: entry.transferSize || entry.encodedBodySize })));
  out.requests = {
    total: requests.length,
    js: requests.filter((url) => url.endsWith('.js')).length,
    bytes: resources.reduce((sum, entry) => sum + entry.bytes, 0),
    jsBytes: resources.filter((entry) => entry.name.endsWith('.js')).reduce((sum, entry) => sum + entry.bytes, 0)
  };

  await page.evaluate(() => window.ShavinBridge.mode('full'));
  await page.waitForTimeout(300);

  await page.evaluate(() => document.body.focus());
  out.tabStopsToDayPanel = { stops: 0, reached: false };
  for (let press = 0; press < 220; press += 1) {
    await page.keyboard.press('Tab');
    out.tabStopsToDayPanel.stops += 1;
    out.tabStopsToDayPanel.reached = await page.evaluate(() => Boolean(document.activeElement?.closest('#dayPanel')));
    if (out.tabStopsToDayPanel.reached) break;
  }

  out.titles = await page.evaluate(() => ({
    calendarSurface: document.querySelectorAll('#calendarStage [title]').length,
    equalToAccessibleName: [...document.querySelectorAll('[title]')]
      .filter((el) => el.getAttribute('title') === el.getAttribute('aria-label')).length
  }));

  await page.evaluate(() => {
    const app = window.ShavinApp;
    const make = window.ShavinCore.normalizeEvent;
    const tz = app.prefs.timeZoneId;
    const day = app.todayISO;
    app.data.events = [
      make({ title: 'short a', start: { date: day, time: '10:00', tz }, durationMinutes: 15, category: 'work' }),
      make({ title: 'short b', start: { date: day, time: '10:15', tz }, durationMinutes: 15, category: 'study' }),
      make({ title: 'hour a', start: { date: day, time: '12:00', tz }, durationMinutes: 60, category: 'work' }),
      make({ title: 'hour b', start: { date: day, time: '12:30', tz }, durationMinutes: 60, category: 'study' }),
      make({ title: 'three days', allDay: true, start: { date: day, tz }, durationMinutes: 1440 * 3, category: 'personal' })
    ];
    app.invalidate();
    app.refresh();
  });
  await page.waitForTimeout(200);

  await page.locator('.tab[data-view="day"]').click();
  await page.waitForTimeout(400);
  out.dayView = await page.evaluate(() => {
    const grid = document.querySelector('#calendarStage .time-grid');
    const [hour, minute] = String(window.ShavinApp.referenceWallTime().time).split(':').map(Number);
    return {
      scrollTop: Math.round(grid.scrollTop),
      scrollMax: Math.round(grid.scrollHeight - grid.clientHeight),
      minuteOfDay: hour * 60 + minute
    };
  });
  const dayBoxes = await page.locator('.day-view .timed-event').evaluateAll(boxes);
  out.dayView.blocks = dayBoxes;
  const shortDay = dayBoxes.filter((box) => box.label.includes('short'));
  out.dayView.shortPairCoverArea = shortDay.length === 2 ? coverArea(shortDay[0], shortDay[1]) : null;

  await page.locator('.tab[data-view="week"]').click();
  await page.waitForTimeout(400);
  const weekBoxes = await page.locator('.week-view .timed-event').evaluateAll(boxes);
  out.weekView = { blocks: weekBoxes };
  const shortWeek = weekBoxes.filter((box) => box.label.includes('short'));
  const hourWeek = weekBoxes.filter((box) => box.label.includes('hour'));
  out.weekView.shortPairCoverArea = shortWeek.length === 2 ? coverArea(shortWeek[0], shortWeek[1]) : null;
  out.weekView.hourHeight = hourWeek.length ? Math.round(hourWeek[0].height) : null;
  out.weekView.shortHeight = shortWeek.length ? Math.round(shortWeek[0].height) : null;

  await page.locator('.tab[data-view="month"]').click();
  await page.waitForTimeout(300);
  out.monthChips = await page.evaluate(() => [...document.querySelectorAll('#calendarStage .event-chip')]
    .map((chip) => ({ className: chip.className, text: chip.textContent.trim(), name: chip.getAttribute('aria-label') })));

  await page.setViewportSize({ width: 400, height: 650 });
  await page.evaluate(() => window.ShavinBridge.mode('popup'));
  await page.waitForTimeout(400);
  out.popupCell = await page.evaluate(() => {
    const visibleText = (root) => [...root.querySelectorAll('*')]
      .filter((el) => !el.children.length && el.textContent.trim() && el.getClientRects().length);
    const cells = [...document.querySelectorAll('#popupGrid .day')];
    const busiest = cells.reduce((best, cell) => (visibleText(cell).length > visibleText(best).length ? cell : best), cells[0]);
    const rect = busiest.getBoundingClientRect();
    const sizes = cells.flatMap((cell) => visibleText(cell).map((el) => parseFloat(getComputedStyle(el).fontSize)));
    return {
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      encodings: visibleText(busiest).length,
      smallestFont: Math.min(...sizes),
      eventDaysWithDot: [...document.querySelectorAll('#popupGrid .day')]
        .filter((cell) => /رویداد|event/i.test(cell.getAttribute('aria-label') || ''))
        .filter((cell) => cell.querySelector('.dot.event')).length
    };
  });
  await page.close();
} finally {
  await browser.close();
}
console.log(JSON.stringify(out, null, 2));
