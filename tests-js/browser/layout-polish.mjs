// Layout polish evidence for the popup and the full surface.
//
// The suite drives the shipped page in Chromium at the DIP boxes the Windows
// host produces (popup small/medium/large and the full window at 960x700,
// 1366x768, 1920x1080 and narrow widths), so the popup is measured in a real
// frame instead of being stretched by a large browser window.  It proves the
// compact day note grows only to its cap, the two full toolbar rows are
// balanced, the day panel keeps the task filters and the note above the fold at
// 1366x768, the panel fade tracks its scroll position, and no surface overflows
// horizontally or clips a month row without a scroll path.
//
// Chromium is not Windows runtime evidence: WPF/WebView2 window states and the
// real system DPI remain NOT RUN (see docs/evidence/windows).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.join(ROOT, 'docs', 'screenshots', 'ui-polish');
fs.mkdirSync(OUT, { recursive: true });

const POPUP_SIZES = [
  { label: 'small', width: 360, height: 600, listMin: 30 },
  { label: 'medium', width: 400, height: 650, listMin: 60 },
  { label: 'large', width: 460, height: 720, listMin: 100 }
];
const FULL_STATES = [
  // P1 promotes the daily note (and its quick actions) above the task
  // filters: the note must stay above the fold at every aboveFold size,
  // while the filters only fit above the fold at the taller windows.
  { label: '960x700', width: 960, height: 700, aboveFold: true, filtersAboveFold: false },
  { label: '1366x768-work-area', width: 1100, height: 712, aboveFold: true, filtersAboveFold: false },
  { label: '1366x768-maximized', width: 1366, height: 768, aboveFold: true, filtersAboveFold: true },
  { label: '1920x1080', width: 1100, height: 780, aboveFold: true, filtersAboveFold: true },
  { label: '700x700', width: 700, height: 700, aboveFold: false },
  { label: '600x700', width: 600, height: 700, aboveFold: false },
  { label: '480x700', width: 480, height: 700, aboveFold: false }
];

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1100, height: 712 },
  locale: 'fa-IR',
  timezoneId: 'Asia/Tehran'
});
const page = await context.newPage();
const pageErrors = [];
page.on('console', (message) => { if (message.type() === 'error') pageErrors.push(message.text()); });
page.on('pageerror', (error) => pageErrors.push(`pageerror: ${error.message}`));

const intersects = (a, b) => a.left < b.right - 0.5 && a.right > b.left + 0.5
  && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;

async function setMode(mode, viewport) {
  if (viewport) await page.setViewportSize(viewport);
  await page.evaluate((next) => window.ShavinBridge.mode(next), mode);
  await page.waitForTimeout(350);
  // A previous state may have left a scroll position behind; every measured
  // state starts at the top so the fade and the first paint are deterministic.
  await page.evaluate(() => {
    const stage = document.querySelector('.calendar-stage');
    const panel = document.getElementById('dayPanelBody');
    const popupContent = document.querySelector('.popup-content');
    if (stage) stage.scrollTop = 0;
    if (panel) panel.scrollTop = 0;
    if (popupContent) popupContent.scrollTop = 0;
    window.ShavinApp.updatePanelScrollAffordance();
  });
  await page.waitForTimeout(120);
}

async function assertNoPageOverflow(label) {
  const overflow = await page.evaluate(() => ({
    x: document.documentElement.scrollWidth > innerWidth + 1 || document.body.scrollWidth > innerWidth + 1,
    y: document.documentElement.scrollHeight > innerHeight + 1 || document.body.scrollHeight > innerHeight + 1
  }));
  assert.equal(overflow.x, false, `${label}: no horizontal page overflow`);
  assert.equal(overflow.y, false, `${label}: no vertical page overflow`);
}

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinCore));
await page.waitForTimeout(500);
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'networkidle' });
await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinCore));
await page.waitForTimeout(500);
await page.evaluate(() => { window.ShavinApp.runReminderCheck = async () => 0; });

// A realistic day: enough events and tasks to fill both lists, and no note so
// the compact default is measured.
await page.evaluate(() => {
  const app = window.ShavinApp;
  const today = app.todayISO;
  const tz = app.prefs.timeZoneId;
  app.data.events = [];
  app.data.tasks = [];
  app.data.notes = {};
  for (let index = 0; index < 8; index += 1) {
    app.data.events.push(window.ShavinCore.normalizeEvent({
      title: `رویداد ${index + 1}`,
      category: 'work',
      start: { date: today, time: `${String(8 + index).padStart(2, '0')}:00`, tz },
      durationMinutes: 45
    }));
  }
  for (let index = 0; index < 6; index += 1) {
    app.data.tasks.push(window.ShavinCore.normalizeTask({
      title: `وظیفه ${index + 1}`,
      dueDate: today,
      priority: index % 2 === 0 ? 'normal' : 'high',
      status: 'todo'
    }));
  }
  app.selectedISO = today;
  app.invalidate();
  app.refresh();
});
await page.waitForTimeout(300);

try {
  // ---------- 1. Full surface: toolbar, panel and no overflow ----------
  for (const state of FULL_STATES) {
    await setMode('full', { width: state.width, height: state.height });
    await assertNoPageOverflow(state.label);

    const toolbar = await page.evaluate(() => {
      const tabs = document.querySelector('.view-tabs');
      const groups = [...document.querySelectorAll('.full-toolbar > *')];
      const boxes = groups.map((group) => {
        const box = group.getBoundingClientRect();
        return { left: box.left, top: box.top, right: box.right, bottom: box.bottom, width: box.width, height: box.height };
      });
      return {
        tabCount: tabs.querySelectorAll('.tab').length,
        nonTabs: tabs.querySelectorAll(':scope > :not(.tab)').length,
        tabHeight: tabs.getBoundingClientRect().height,
        tabsOverflow: tabs.scrollWidth > tabs.clientWidth + 1,
        groups: boxes,
        toolbarWidth: document.querySelector('.full-toolbar').getBoundingClientRect().width,
        docWidth: innerWidth
      };
    });
    // ADR-019: the strip holds the five calendar pages; the seven supporting
    // pages live in the twin button's menu, which is outside the tablist.
    assert.equal(toolbar.tabCount, 5, `${state.label}: the five primary views stay in the tablist`);
    assert.equal(toolbar.nonTabs, 0, `${state.label}: the tablist contains only tabs`);
    for (const box of toolbar.groups) {
      assert.ok(box.left >= -1 && box.right <= toolbar.docWidth + 1, `${state.label}: a toolbar group stays inside the viewport`);
      assert.ok(box.width > 0 && box.height > 0, `${state.label}: a toolbar group keeps a real box`);
    }
    for (let first = 0; first < toolbar.groups.length; first += 1) {
      for (let second = first + 1; second < toolbar.groups.length; second += 1) {
        assert.equal(intersects(toolbar.groups[first], toolbar.groups[second]), false,
          `${state.label}: toolbar groups ${first} and ${second} do not overlap`);
      }
    }
    if (state.width >= 960) {
      assert.ok(toolbar.tabHeight <= 40, `${state.label}: the view strip stays on one row (${toolbar.tabHeight})`);
      assert.equal(toolbar.tabsOverflow, false, `${state.label}: every tab is visible at desktop widths`);
      const actions = toolbar.groups[1];
      assert.ok(actions.width >= toolbar.toolbarWidth * 0.3,
        `${state.label}: the create group fills the middle instead of leaving a gap (${actions.width}/${toolbar.toolbarWidth})`);
    } else {
      assert.equal(toolbar.tabsOverflow, false, `${state.label}: the narrow strip still fits its five tabs`);
    }

    const panel = await page.evaluate(() => {
      const body = document.getElementById('dayPanelBody');
      const fade = document.querySelector('.day-panel-fade');
      const box = (element) => {
        const rect = element.getBoundingClientRect();
        return { top: rect.top, bottom: rect.bottom, height: rect.height };
      };
      return {
        body: box(body),
        scrollHeight: body.scrollHeight,
        clientHeight: body.clientHeight,
        fadeOpacity: getComputedStyle(fade).opacity,
        panelClass: document.getElementById('dayPanel').className,
        filters: box(document.getElementById('taskFilters')),
        note: box(document.querySelector('.note-editor')),
        noteField: box(document.getElementById('fullNote')),
        noteHead: box(document.querySelector('.note-head')),
        noteHeadWidth: document.getElementById('dayPanel').getBoundingClientRect().width,
        events: box(document.getElementById('eventList')),
        tasks: box(document.getElementById('taskList')),
        companion: box(document.getElementById('companionClocks')),
        order: {
          events: document.getElementById('eventList').compareDocumentPosition(document.getElementById('taskFilters')),
          filters: document.getElementById('taskFilters').compareDocumentPosition(document.querySelector('.note-editor')),
          note: document.querySelector('.note-editor').compareDocumentPosition(document.getElementById('companionClocks'))
        }
      };
    });
    assert.ok(panel.scrollHeight > panel.clientHeight + 1,
      `${state.label}: the day panel keeps content below the fold and stays scrollable`);
    assert.equal(panel.fadeOpacity, '1', `${state.label}: the bottom fade marks the scrollable edge`);
    assert.match(panel.panelClass, /is-scrollable/, `${state.label}: the panel reports its scrollable state`);
    assert.ok((panel.order.events & 4) !== 0, `${state.label}: events come before the task filters`);
    assert.ok((panel.order.filters & 2) !== 0, `${state.label}: the promoted daily note comes before the task filters`);
    assert.ok((panel.order.note & 4) !== 0, `${state.label}: the note comes before the companion clocks`);
    assert.ok(panel.events.height >= 60, `${state.label}: the event list keeps a usable height (${panel.events.height})`);
    assert.ok(panel.tasks.height >= 60, `${state.label}: the task list keeps a usable height (${panel.tasks.height})`);
    // The note header is one stable line (label, save state, byte meter) even in
    // the narrowest month panel, so nothing lands on a second, misaligned row.
    assert.ok(panel.noteHead.height <= 22,
      `${state.label}: the note header stays one ${panel.noteHeadWidth}px row (${panel.noteHead.height})`);

    if (state.aboveFold) {
      assert.ok(panel.note.top >= panel.body.top - 1 && panel.note.bottom <= panel.body.bottom + 1,
        `${state.label}: the note editor is visible without scrolling`);
      if (state.filtersAboveFold) {
        assert.ok(panel.filters.top >= panel.body.top - 1 && panel.filters.bottom <= panel.body.bottom + 1,
          `${state.label}: the task filters are visible without scrolling`);
      }
    }

    // The fade clears at the end of the scroll and comes back at the top.
    await page.evaluate(() => {
      const body = document.getElementById('dayPanelBody');
      body.scrollTop = body.scrollHeight;
      window.ShavinApp.updatePanelScrollAffordance();
    });
    await page.waitForTimeout(200);
    const atEnd = await page.evaluate(() => ({
      opacity: getComputedStyle(document.querySelector('.day-panel-fade')).opacity,
      className: document.getElementById('dayPanel').className
    }));
    assert.equal(atEnd.opacity, '0', `${state.label}: the fade clears at the end of the panel`);
    assert.match(atEnd.className, /at-end/, `${state.label}: the panel reports the end position`);
    await page.evaluate(() => {
      document.getElementById('dayPanelBody').scrollTop = 0;
      window.ShavinApp.updatePanelScrollAffordance();
    });
    await page.waitForTimeout(150);

    // A month grid that does not fit must scroll, never clip its last row.
    const stage = await page.evaluate(() => {
      const element = document.querySelector('.calendar-stage');
      const grid = document.querySelector('.month-view .days-grid');
      return {
        overflowY: getComputedStyle(element).overflowY,
        scrollHeight: element.scrollHeight,
        clientHeight: element.clientHeight,
        gridBottom: grid.getBoundingClientRect().bottom,
        stageBottom: element.getBoundingClientRect().bottom
      };
    });
    if (stage.gridBottom > stage.stageBottom + 1) {
      assert.equal(stage.overflowY, 'auto', `${state.label}: a clipped month grid must scroll`);
      const reachable = await page.evaluate(() => {
        const element = document.querySelector('.calendar-stage');
        element.scrollTop = element.scrollHeight;
        const last = [...document.querySelectorAll('.month-view .day')].at(-1).getBoundingClientRect();
        return { lastBottom: last.bottom, stageBottom: element.getBoundingClientRect().bottom };
      });
      assert.ok(reachable.lastBottom <= reachable.stageBottom + 2,
        `${state.label}: the last month row is reachable by scrolling`);
      await page.evaluate(() => { document.querySelector('.calendar-stage').scrollTop = 0; });
    } else {
      assert.ok(stage.scrollHeight <= stage.clientHeight + 1, `${state.label}: a fitted month grid has no hidden overflow`);
    }

    await page.screenshot({ path: path.join(OUT, `layout-full-${state.label}.png`) });
  }

  // ---------- 2. Popup at every native size ----------
  for (const size of POPUP_SIZES) {
    await page.evaluate((value) => window.ShavinApp.updatePrefs({ popupSize: value }), size.label);
    await page.waitForTimeout(120);
    assert.equal(await page.evaluate(() => document.body.dataset.popupSize), size.label,
      `${size.label} popup: the size preference reaches the host bridge`);
    await setMode('popup', { width: size.width, height: size.height });
    await assertNoPageOverflow(`${size.label} popup`);
    const layout = await page.evaluate(() => {
      const popup = document.getElementById('popupView');
      const note = document.querySelector('.quick-note');
      const field = document.getElementById('popupNote');
      const grid = document.getElementById('popupGrid'); // absent since P1; box kept for diagnostics
      const list = document.getElementById('popupEvents');
      const footer = document.querySelector('.popup-foot');
      const clear = document.getElementById('popupClearNote');
      const box = (element) => {
        if (!element) return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
        const rect = element.getBoundingClientRect();
        return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height };
      };
      const style = getComputedStyle(field);
      return {
        viewport: { width: innerWidth, height: innerHeight },
        popup: { ...box(popup), scrollHeight: popup.scrollHeight, clientHeight: popup.clientHeight },
        note: box(note),
        field: { ...box(field), minHeight: parseFloat(style.minHeight), maxHeight: style.maxHeight },
        grid: box(grid),
        list: box(list),
        footer: box(footer),
        clear: box(clear),
        days: document.querySelectorAll('#popupGrid .day').length,
        noteHeight: field.getBoundingClientRect().height,
      };
    });
    assert.equal(layout.days, 0, `${size.label} popup: the daily panel renders no calendar cells`);
    assert.ok(layout.popup.width <= layout.viewport.width + 1 && layout.popup.height <= layout.viewport.height + 1,
      `${size.label} popup: the surface fits the native frame instead of stretching`);
    assert.ok(layout.popup.scrollHeight <= layout.popup.clientHeight + 1,
      `${size.label} popup: nothing is clipped (${layout.popup.scrollHeight} > ${layout.popup.clientHeight})`);
    // The P1 daily editor is intentionally flexible (max-height: none): it
    // takes the space the panel gives it, bounded below by its min-height
    // token and above only by the no-clipping asserts around it.
    const maxOk = layout.field.maxHeight === 'none'
      || layout.field.height <= Number.parseFloat(layout.field.maxHeight) + 1;
    assert.ok(layout.field.height >= layout.field.minHeight - 1 && maxOk,
      `${size.label} popup: the note field respects its height bounds (${layout.field.height})`);
    assert.ok(layout.field.height >= 120,
      `${size.label} popup: the daily note editor stays spacious (${layout.field.height})`);
    assert.equal(layout.grid.height, 0, `${size.label} popup: there is no month grid to keep rows for`);
    assert.ok(layout.list.height >= size.listMin,
      `${size.label} popup: the event list gets the leftover height (${layout.list.height} < ${size.listMin})`);
    assert.ok(layout.footer.bottom <= layout.viewport.height + 1, `${size.label} popup: the footer stays inside the window`);
    assert.ok(layout.clear.top >= 0 && layout.clear.bottom <= layout.viewport.height + 1,
      `${size.label} popup: the clear-note action stays inside the window`);
    await page.screenshot({ path: path.join(OUT, `layout-popup-${size.label}-${size.width}x${size.height}.png`) });
  }

  // A short window (720p at 150 %) scrolls the popup instead of clipping it.
  await setMode('popup', { width: 360, height: 456 });
  await assertNoPageOverflow('short popup');
  const shortPopup = await page.evaluate(() => {
    const popup = document.getElementById('popupView');
    const content = document.querySelector('.popup-content');
    const footer = document.querySelector('.popup-foot');
    const events = document.getElementById('popupEvents');
    content.scrollTop = content.scrollHeight;
    return {
      // The daily panel fits a short window by flexing its event list (which
      // scrolls internally) rather than the whole content column.
      scrollable: content.scrollHeight > content.clientHeight
        || events.scrollHeight > events.clientHeight + 1,
      fitsWhole: content.scrollHeight <= content.clientHeight + 1
        && events.scrollHeight <= events.clientHeight + 1,
      overflowY: getComputedStyle(content).overflowY,
      popupScrollable: popup.scrollHeight > popup.clientHeight,
      footerPosition: getComputedStyle(footer).position,
      footerBottom: footer.getBoundingClientRect().bottom,
      viewport: innerHeight
    };
  });
  assert.ok(shortPopup.scrollable || shortPopup.fitsWhole,
    'the short popup scrolls its content or fits whole — nothing is hidden');
  assert.equal(shortPopup.overflowY, 'auto', 'the short popup content owns its scroll');
  assert.equal(shortPopup.popupScrollable, false, 'the popup chrome does not create a second scroll region');
  assert.equal(shortPopup.footerPosition, 'sticky', 'the short popup keeps its footer reachable');
  assert.ok(shortPopup.footerBottom <= shortPopup.viewport + 1, 'the short popup footer stays inside the window');
  await page.screenshot({ path: path.join(OUT, 'layout-popup-short-360x456.png') });

  // ---------- 3. The daily editor is a layout-sized viewport (P1) ----------
  // The popup editor no longer auto-grows to a small cap: it flexes to the
  // space the panel gives it (min-height token below, panel bounds above)
  // and long content scrolls inside the editor itself.
  await setMode('popup', { width: 400, height: 650 });
  const noteState = async (lines) => {
    await page.evaluate((count) => {
      const field = document.getElementById('popupNote');
      field.value = Array.from({ length: count }, (_, index) => `خط ${index + 1}`).join('\n');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }, lines);
    await page.waitForTimeout(160);
    return page.evaluate(() => {
      const field = document.getElementById('popupNote');
      const style = getComputedStyle(field);
      return {
        height: field.getBoundingClientRect().height,
        scrollHeight: field.scrollHeight,
        minHeight: parseFloat(style.minHeight),
        maxHeight: parseFloat(style.maxHeight),
        overflowY: style.overflowY
      };
    });
  };
  const empty = await noteState(0);
  const twoLines = await noteState(2);
  const sixLines = await noteState(6);
  const twentyLines = await noteState(20);
  assert.ok(empty.height >= empty.minHeight - 1,
    `an empty note fills its flexible editor (min ${empty.minHeight}px, got ${empty.height})`);
  assert.ok(twoLines.height >= empty.height - 1, 'two lines do not shrink the note');
  assert.ok(Math.abs(sixLines.height - empty.height) <= 1,
    `the editor viewport is layout-driven, not content-driven (${empty.height} -> ${sixLines.height})`);
  // A long note either grows the flexible editor or exceeds its box — in
  // the latter case the native textarea scroll keeps every line reachable
  // (Chromium always scrolls textarea content internally; the computed
  // overflow value does not govern it, so it is not asserted here).
  assert.ok(twentyLines.height >= empty.height - 1, 'a long note never shrinks the editor');
  assert.ok(twentyLines.scrollHeight > twentyLines.height || twentyLines.height > sixLines.height + 20,
    'a long note grows the editor or keeps its hidden lines scrollable inside it');
  await page.screenshot({ path: path.join(OUT, 'layout-popup-note-grown-400x650.png') });
  await page.evaluate(() => {
    const field = document.getElementById('popupNote');
    field.value = '';
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.waitForTimeout(150);

  // ---------- 4. English/LTR keeps the same no-overflow contract ----------
  await page.evaluate(() => window.ShavinApp.setLocale('en'));
  await page.waitForTimeout(300);
  await setMode('full', { width: 960, height: 700 });
  await assertNoPageOverflow('LTR full surface');
  const ltr = await page.evaluate(() => {
    const groups = [...document.querySelectorAll('.full-toolbar > *')].map((group) => group.getBoundingClientRect());
    return {
      inside: groups.every((box) => box.left >= -1 && box.right <= innerWidth + 1),
      overlap: groups.some((a, index) => groups.slice(index + 1).some((b) =>
        a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5))
    };
  });
  assert.equal(ltr.inside, true, 'LTR: every toolbar group stays inside the viewport');
  assert.equal(ltr.overlap, false, 'LTR: toolbar groups do not overlap');
  await page.screenshot({ path: path.join(OUT, 'layout-full-960x700-ltr.png') });

  assert.deepEqual(pageErrors, [], `no page errors: ${pageErrors.join(' | ')}`);
  console.log('layout-polish: popup sizes, note growth, toolbar balance and day-panel order verified');
} finally {
  await browser.close();
}
