// Responsive architecture validation in Chromium.
//
// This suite measures CSS layout at the DIP-sized viewports used by the host;
// it does not execute WPF/WebView2 or prove Windows DPI behavior. The final
// deviceScaleFactor section is only a Chromium simulation of independent CSS
// and device-pixel scaling. Real Windows 100/125/150/175/200% and mixed-DPI
// monitor validation remains NOT RUN (see docs/evidence/windows).
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.resolve('evidence/screenshots');
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1200, height: 800 }, locale: 'fa-IR', timezoneId: 'Asia/Tehran'
});
const page = await context.newPage();
const errors = [];
page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
page.on('pageerror', (error) => errors.push(error.message));

const setMode = async (mode, viewport) => {
  if (viewport) await page.setViewportSize(viewport);
  await page.evaluate((next) => window.ShavinBridge.mode(next), mode);
  await page.waitForTimeout(260);
  await page.evaluate(() => {
    for (const selector of ['.calendar-stage', '.full-layout', '.popup-content', '#dayPanelBody']) {
      const element = document.querySelector(selector);
      if (element) element.scrollTop = 0;
    }
  });
};
const setPrefs = async (patch) => {
  await page.evaluate((next) => {
    window.ShavinApp.updatePrefs(next);
    window.ShavinApp.refresh();
  }, patch);
  await page.waitForTimeout(100);
};
const setLocale = async (locale) => {
  await page.evaluate((next) => window.ShavinApp.setLocale(next), locale);
  await page.waitForTimeout(100);
};
const shot = async (name) => page.screenshot({ path: path.join(OUT, `responsive-architecture-${name}.png`) });

async function checkFull(label, viewport, screenshot = false) {
  await setMode('full', viewport);
  const layout = await page.evaluate(() => {
    const q = (selector) => document.querySelector(selector);
    const box = (selector) => {
      const element = q(selector);
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      return {
        left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom,
        width: rect.width, height: rect.height,
        scrollWidth: element.scrollWidth, clientWidth: element.clientWidth,
        scrollHeight: element.scrollHeight, clientHeight: element.clientHeight,
        overflowX: getComputedStyle(element).overflowX,
        overflowY: getComputedStyle(element).overflowY
      };
    };
    const header = q('.full-head');
    const headerBoxes = [...header.children].map((child) => child.getBoundingClientRect());
    const overlaps = (a, b) => a.left < b.right - 0.5 && a.right > b.left + 0.5
      && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;
    const headerOverlap = headerBoxes.some((a, index) =>
      headerBoxes.slice(index + 1).some((b) => overlaps(a, b)));
    const transformScale = (selector) => {
      const transform = getComputedStyle(q(selector)).transform;
      if (transform === 'none') return [1, 1];
      const matrix = new DOMMatrixReadOnly(transform);
      return [matrix.a, matrix.d];
    };
    return {
      viewport: { width: innerWidth, height: innerHeight },
      dir: document.body.dir,
      theme: document.body.dataset.theme,
      textSize: document.documentElement.dataset.textSize,
      density: document.documentElement.dataset.density,
      days: q('#calendarStage')?.querySelectorAll('.day').length || 0,
      docOverflowX: document.documentElement.scrollWidth > innerWidth + 1,
      docOverflowY: document.documentElement.scrollHeight > innerHeight + 1,
      headerOverlap,
      full: box('.full'), header: box('.full-head'), tabs: box('.view-tabs'),
      toolbar: box('.full-toolbar'), layout: box('.full-layout'), stage: box('.calendar-stage'),
      grid: box('.month-view .days-grid'), panel: box('.day-panel'), panelBody: box('#dayPanelBody'), status: box('.status-bar'),
      fullScale: transformScale('.full'),
      appScale: transformScale('#app'),
      preferences: {
        theme: window.ShavinApp.prefs.theme,
        textSize: window.ShavinApp.prefs.textSize,
        density: window.ShavinApp.prefs.density
      },
      lastRowBottom: [...document.querySelectorAll('#calendarStage .day')].at(-1)?.getBoundingClientRect().bottom
    };
  });
  assert.equal(layout.days, 42, `${label}: a complete month is rendered`);
  assert.equal(layout.docOverflowX, false, `${label}: no document horizontal overflow`);
  assert.equal(layout.docOverflowY, false, `${label}: no document vertical overflow`);
  assert.equal(layout.headerOverlap, false, `${label}: header blocks do not overlap`);
  assert.ok(layout.status.bottom <= layout.viewport.height + 1, `${label}: status UI stays inside the window`);
  assert.ok(layout.fullScale.every((scale) => Math.abs(scale - 1) < 0.001), `${label}: no full-surface scale transform`);
  assert.ok(layout.appScale.every((scale) => Math.abs(scale - 1) < 0.001), `${label}: no whole-app scale transform`);
  assert.equal(layout.theme, layout.preferences.theme, `${label}: the rendered theme matches the preference`);
  assert.equal(layout.textSize, layout.preferences.textSize, `${label}: the rendered text size matches the preference`);
  assert.equal(layout.density, layout.preferences.density, `${label}: the rendered density matches the preference`);

  if (layout.grid.bottom > layout.stage.bottom + 1) {
    assert.equal(layout.stage.overflowY, 'auto', `${label}: a clipped month grid has a scroll path`);
    const reachable = await page.evaluate(() => {
      const stage = document.querySelector('.calendar-stage');
      stage.scrollTop = stage.scrollHeight;
      const last = [...document.querySelectorAll('#calendarStage .day')].at(-1).getBoundingClientRect();
      return { lastBottom: last.bottom, stageBottom: stage.getBoundingClientRect().bottom };
    });
    assert.ok(reachable.lastBottom <= reachable.stageBottom + 1, `${label}: the last month row is reachable`);
  } else {
    assert.ok(layout.stage.scrollHeight <= layout.stage.clientHeight + 1
      || layout.stage.overflowY === 'visible', `${label}: a fitted month grid is not hidden`);
  }

  if (layout.layout.scrollHeight > layout.layout.clientHeight + 1) {
    assert.equal(layout.layout.overflowY, 'auto', `${label}: the combined narrow region scrolls`);
    const reachable = await page.evaluate(() => {
      const layoutElement = document.querySelector('.full-layout');
      layoutElement.scrollTop = layoutElement.scrollHeight;
      const panel = document.querySelector('.day-panel').getBoundingClientRect();
      return { panelBottom: panel.bottom, layoutBottom: layoutElement.getBoundingClientRect().bottom };
    });
    assert.ok(reachable.panelBottom <= reachable.layoutBottom + 1, `${label}: the day panel is reachable`);
  }
  if (layout.panelBody.scrollHeight > layout.panelBody.clientHeight + 1) {
    assert.ok(['auto', 'scroll'].includes(layout.panelBody.overflowY), `${label}: day-panel content has its own scroll path`);
    const panelReachable = await page.evaluate(() => {
      const body = document.querySelector('#dayPanelBody');
      body.scrollTop = body.scrollHeight;
      const last = body.lastElementChild;
      const bodyBox = body.getBoundingClientRect();
      const lastBox = last?.getBoundingClientRect();
      return {
        scrollTop: body.scrollTop,
        lastBottom: lastBox?.bottom ?? bodyBox.bottom,
        bodyBottom: bodyBox.bottom
      };
    });
    assert.ok(panelReachable.scrollTop > 0, `${label}: day-panel content actually scrolls`);
    assert.ok(panelReachable.lastBottom <= panelReachable.bodyBottom + 1, `${label}: the final day-panel section is reachable`);
  }
  if (layout.tabs.scrollWidth > layout.tabs.clientWidth + 1) {
    assert.equal(layout.tabs.overflowX, 'auto', `${label}: a narrow tab strip scrolls instead of clipping`);
  }
  if (screenshot) {
    await page.evaluate(() => {
      for (const selector of ['.calendar-stage', '.full-layout', '#dayPanelBody']) {
        const element = document.querySelector(selector);
        if (element) element.scrollTop = 0;
      }
    });
    await page.waitForTimeout(40);
    await shot(`${label.replaceAll(/[^a-z0-9]+/gi, '-')}`);
  }
  return layout;
}

async function checkPopup(label, viewport, screenshot = false) {
  await setMode('popup', viewport);
  const layout = await page.evaluate(() => {
    const q = (selector) => document.querySelector(selector);
    const content = q('.popup-content');
    const popup = q('#popupView');
    const footer = q('.popup-foot');
    content.scrollTop = content.scrollHeight;
    const contentBox = content.getBoundingClientRect();
    const note = q('.quick-note').getBoundingClientRect();
    const foot = footer.getBoundingClientRect();
    const visibleNote = {
      left: Math.max(note.left, contentBox.left), right: Math.min(note.right, contentBox.right),
      top: Math.max(note.top, contentBox.top), bottom: Math.min(note.bottom, contentBox.bottom)
    };
    const overlaps = (a, b) => a.left < b.right - 0.5 && a.right > b.left + 0.5
      && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;
    const popupBox = popup.getBoundingClientRect();
    const headerButtons = [...document.querySelectorAll('.popup-head button')].map((button) => button.getBoundingClientRect());
    const footerButtons = [...footer.querySelectorAll('button')].map((button) => button.getBoundingClientRect());
    const inside = (rect) => rect.left >= -1 && rect.right <= innerWidth + 1
      && rect.top >= -1 && rect.bottom <= innerHeight + 1;
    const transform = getComputedStyle(popup).transform;
    const matrix = transform === 'none' ? null : new DOMMatrixReadOnly(transform);
    return {
      viewport: { width: innerWidth, height: innerHeight },
      days: document.querySelectorAll('#popupGrid .day').length,
      docOverflowX: document.documentElement.scrollWidth > innerWidth + 1,
      popup: { width: popupBox.width, height: popupBox.height },
      content: {
        scrollHeight: content.scrollHeight, clientHeight: content.clientHeight,
        scrollTop: content.scrollTop, overflowY: getComputedStyle(content).overflowY,
        top: contentBox.top, bottom: contentBox.bottom
      },
      popupScrollable: popup.scrollHeight > popup.clientHeight + 1,
      noteReachable: note.top >= contentBox.top - 1 && note.bottom <= foot.top + 1,
      noteFooterOverlap: overlaps(visibleNote, foot),
      footerInside: foot.bottom <= innerHeight + 1 && foot.top >= -1,
      headerButtonsInside: headerButtons.every(inside),
      footerButtonsInside: footerButtons.every(inside),
      popupScale: matrix ? [matrix.a, matrix.d] : [1, 1],
      appScale: (() => {
        const appTransform = getComputedStyle(q('#app')).transform;
        if (appTransform === 'none') return [1, 1];
        const appMatrix = new DOMMatrixReadOnly(appTransform);
        return [appMatrix.a, appMatrix.d];
      })(),
      preferences: {
        theme: window.ShavinApp.prefs.theme,
        textSize: window.ShavinApp.prefs.textSize,
        density: window.ShavinApp.prefs.density
      }
    };
  });
  assert.equal(layout.days, 0, `${label}: the daily panel renders no calendar cells`);
  assert.equal(layout.docOverflowX, false, `${label}: no document horizontal overflow`);
  assert.ok(Math.abs(layout.popup.width - viewport.width) <= 1, `${label}: popup width is preserved`);
  assert.ok(Math.abs(layout.popup.height - viewport.height) <= 1, `${label}: popup height is preserved`);
  assert.equal(layout.popupScrollable, false, `${label}: chrome does not create a second scroll region`);
  assert.ok(['auto', 'scroll'].includes(layout.content.overflowY), `${label}: content has a vertical scroll path`);
  assert.equal(layout.noteReachable, true, `${label}: the note is reachable above the footer`);
  assert.equal(layout.noteFooterOverlap, false, `${label}: the note and footer do not overlap`);
  assert.equal(layout.footerInside, true, `${label}: the footer stays inside the window`);
  assert.equal(layout.headerButtonsInside, true, `${label}: header actions stay inside the window`);
  assert.equal(layout.footerButtonsInside, true, `${label}: every footer action stays inside the window`);
  assert.ok(layout.popupScale.every((scale) => Math.abs(scale - 1) < 0.001), `${label}: no popup scale transform`);
  assert.ok(layout.appScale.every((scale) => Math.abs(scale - 1) < 0.001), `${label}: no whole-app scale transform`);
  assert.equal(await page.evaluate(() => document.body.dataset.theme), layout.preferences.theme, `${label}: the rendered theme matches the preference`);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.textSize), layout.preferences.textSize, `${label}: the rendered text size matches the preference`);
  assert.equal(await page.evaluate(() => document.documentElement.dataset.density), layout.preferences.density, `${label}: the rendered density matches the preference`);
  if (layout.content.scrollHeight > layout.content.clientHeight + 1) {
    assert.ok(layout.content.scrollTop > 0, `${label}: overflowing content was actually scrolled`);
  }
  if (screenshot) {
    await page.evaluate(() => { document.querySelector('.popup-content').scrollTop = 0; });
    await page.waitForTimeout(40);
    await shot(label.replaceAll(/[^a-z0-9]+/gi, '-'));
  }
  return layout;
}

async function checkDialog(label, viewport) {
  await setMode('popup', viewport);
  await page.locator('#popupFull').click();
  await page.waitForTimeout(300);
  await page.locator('#fullSettings').click();
  await page.waitForSelector('.modal-card');
  await page.waitForTimeout(180);
  const dialog = await page.evaluate(() => {
    const card = document.querySelector('.modal-card');
    const actions = [...card.querySelectorAll('.modal-actions')].at(-1);
    const info = (element) => {
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      return {
        left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom,
        clientWidth: element.clientWidth, scrollWidth: element.scrollWidth,
        clientHeight: element.clientHeight, scrollHeight: element.scrollHeight,
        scrollTop: element.scrollTop, overflowY: getComputedStyle(element).overflowY
      };
    };
    const initial = info(card);
    const docOverflowX = document.documentElement.scrollWidth > innerWidth + 1;
    // The dialog shell is fixed and the painted section scrolls, so the
    // scroller is the panel column rather than the card itself.
    const scroller = card.querySelector('#settingsPanels') || card;
    scroller.scrollTop = scroller.scrollHeight;
    const actionButtons = actions
      ? [...actions.querySelectorAll('button')].map((button) => {
        const rect = button.getBoundingClientRect();
        return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
      })
      : [];
    return {
      ...initial,
      docOverflowX,
      viewport: { width: innerWidth, height: innerHeight },
      actions: info(actions),
      actionCard: info(scroller),
      actionButtons
    };
  });
  assert.equal(dialog.docOverflowX, false, `${label}: dialog has no document horizontal overflow`);
  assert.ok(dialog.left >= -1 && dialog.right <= dialog.viewport.width + 1, `${label}: dialog stays horizontally inside`);
  assert.ok(dialog.top >= -1 && dialog.bottom <= dialog.viewport.height + 1, `${label}: dialog stays vertically inside`);
  assert.ok(dialog.scrollWidth <= dialog.clientWidth + 1, `${label}: dialog content does not overflow horizontally`);
  assert.ok(dialog.actions, `${label}: settings footer actions exist`);
  const panelFits = dialog.actionCard.scrollHeight <= dialog.actionCard.clientHeight + 1;
  assert.ok(dialog.actionCard.scrollTop > 0 || panelFits,
    `${label}: the dialog can scroll to its footer`);
  assert.ok(dialog.actions.bottom <= dialog.viewport.height + 1, `${label}: the footer is reachable inside the viewport`);
  assert.ok(dialog.actions.top >= dialog.top - 1 && dialog.actions.bottom <= dialog.bottom + 1,
    `${label}: the footer is reachable inside the dialog`);
  assert.ok(dialog.actionButtons.length > 0, `${label}: the footer has actionable buttons`);
  assert.ok(dialog.actionButtons.every((button) => button.left >= dialog.left - 1
    && button.right <= dialog.right + 1 && button.top >= dialog.top - 1
    && button.bottom <= dialog.bottom + 1), `${label}: every footer action is reachable`);
  await page.evaluate(() => { document.querySelector('.modal-card').scrollTop = 0; });
  await page.waitForTimeout(40);
  await shot(label.replaceAll(/[^a-z0-9]+/gi, '-'));
  await page.locator('.modal-card .modal-close').click();
  await page.waitForTimeout(120);
}

try {
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinCore));
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinCore));
  await page.evaluate(() => { window.ShavinApp.runReminderCheck = async () => 0; });
  await setPrefs({ textSize: 'medium', density: 'comfortable', theme: 'dark' });
  await setLocale('fa');

  // Exact Full surfaces requested by the task.
  for (const [width, height] of [
    [1920, 1080], [1600, 900], [1366, 768], [1280, 720],
    [1024, 768], [960, 700], [800, 600]
  ]) {
    await checkFull(`full-${width}x${height}`, { width, height }, width === 1366 || width === 800);
  }

  // Snap/short and extra-narrow work areas, including the previously failing
  // 720x600 and 600x600 reproductions.
  for (const [width, height] of [[984, 528], [895, 469], [720, 600], [600, 600]]) {
    await checkFull(`snap-${width}x${height}`, { width, height }, width === 600);
  }

  // Text size, density, theme and locale are independent inputs. Cover every
  // text size with both densities, then each theme and both writing directions.
  let index = 0;
  for (const textSize of ['small', 'medium', 'large']) {
    for (const density of ['comfortable', 'compact']) {
      await setPrefs({ textSize, density, theme: index % 2 ? 'light' : 'dark' });
      await setLocale(index % 2 ? 'en' : 'fa');
      await checkFull(`preferences-${textSize}-${density}`, { width: 800, height: 600 }, textSize === 'large' && density === 'compact');
      index += 1;
    }
  }
  for (const theme of ['light', 'dark', 'high-contrast']) {
    await setPrefs({ textSize: 'large', density: 'compact', theme });
    await setLocale('fa');
    await checkFull(`theme-${theme}`, { width: 720, height: 600 }, theme === 'high-contrast');
  }
  for (const locale of ['fa', 'en']) {
    await setPrefs({ textSize: 'medium', density: 'comfortable', theme: 'dark' });
    await setLocale(locale);
    const layout = await checkFull(`locale-${locale}`, { width: 600, height: 600 });
    assert.equal(layout.dir, locale === 'fa' ? 'rtl' : 'ltr', `${locale}: the document direction follows the locale`);
  }

  // Existing popup size contracts, with every text size and alternating density,
  // theme and locale. Short and extra-narrow popups exercise the scroll region.
  let popupIndex = 0;
  for (const [width, height] of [[360, 600], [400, 650], [460, 720]]) {
    for (const textSize of ['small', 'medium', 'large']) {
      await setPrefs({ textSize, density: popupIndex % 2 ? 'compact' : 'comfortable', theme: popupIndex % 3 === 0 ? 'high-contrast' : 'dark' });
      await setLocale(popupIndex % 2 ? 'en' : 'fa');
      await checkPopup(`popup-${width}x${height}-${textSize}`, { width, height }, width === 360 && textSize === 'large');
      popupIndex += 1;
    }
  }
  await setPrefs({ textSize: 'medium', density: 'comfortable', theme: 'dark' });
  await setLocale('fa');
  await checkPopup('popup-short-360x456', { width: 360, height: 456 }, true);
  await setPrefs({ textSize: 'large', density: 'compact', theme: 'high-contrast' });
  await setLocale('en');
  await checkPopup('popup-narrow-320x480', { width: 320, height: 480 }, true);

  // Dialogs use the same narrow layout rules and retain every action.
  await setPrefs({ textSize: 'large', density: 'compact', theme: 'high-contrast' });
  await setLocale('fa');
  await checkDialog('dialog-360x600-large', { width: 360, height: 600 });
  await setPrefs({ textSize: 'large', density: 'compact', theme: 'light' });
  await setLocale('en');
  await checkDialog('dialog-320x480-large', { width: 320, height: 480 });

  // Windows forced-colors emulation is a browser check, not a Windows runtime
  // claim. Keep the layout and essential controls inside the viewport.
  await page.emulateMedia({ forcedColors: 'active' });
  await setPrefs({ textSize: 'large', density: 'compact', theme: 'dark' });
  await setLocale('fa');
  await checkFull('forced-colors-720x600', { width: 720, height: 600 });
  await page.emulateMedia({ forcedColors: 'none' });

  // Chromium deviceScaleFactor changes device pixels only. CSS viewport boxes,
  // typography tokens and layout tracks must not be multiplied by that factor.
  let baseline;
  for (const deviceScaleFactor of [1, 1.25, 1.5, 1.75, 2]) {
    const dpiContext = await browser.newContext({
      viewport: { width: 800, height: 600 }, deviceScaleFactor, locale: 'fa-IR', timezoneId: 'Asia/Tehran'
    });
    const dpiPage = await dpiContext.newPage();
    await dpiPage.goto(BASE, { waitUntil: 'networkidle' });
    await dpiPage.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinCore));
    await dpiPage.evaluate(() => {
      window.ShavinApp.runReminderCheck = async () => 0;
      window.ShavinBridge.mode('full');
    });
    await dpiPage.waitForTimeout(300);
    const measured = await dpiPage.evaluate(() => {
      const full = document.querySelector('.full').getBoundingClientRect();
      const stage = document.querySelector('.calendar-stage').getBoundingClientRect();
      const number = document.querySelector('#calendarStage .day .num');
      return {
        devicePixelRatio,
        cssWidth: full.width,
        stageWidth: stage.width,
        fontSize: number ? parseFloat(getComputedStyle(number).fontSize) : 0,
        textScale: getComputedStyle(document.documentElement).getPropertyValue('--font-scale').trim()
      };
    });
    assert.equal(measured.devicePixelRatio, deviceScaleFactor, `DPR ${deviceScaleFactor}: the simulation is active`);
    assert.equal(measured.textScale, '1', `DPR ${deviceScaleFactor}: user text scale stays independent`);
    if (!baseline) baseline = measured;
    else {
      assert.ok(Math.abs(measured.cssWidth - baseline.cssWidth) < 1.5, `DPR ${deviceScaleFactor}: CSS surface width is unchanged`);
      assert.ok(Math.abs(measured.stageWidth - baseline.stageWidth) < 1.5, `DPR ${deviceScaleFactor}: CSS stage width is unchanged`);
      assert.ok(Math.abs(measured.fontSize - baseline.fontSize) < 0.01, `DPR ${deviceScaleFactor}: CSS typography is unchanged`);
    }
    await dpiContext.close();
  }

  assert.deepEqual(errors, [], 'the architecture suite has no browser errors');
  console.log(`responsive architecture suite OK; screenshots in ${path.relative(process.cwd(), OUT)}`);
} finally {
  await browser.close();
}
