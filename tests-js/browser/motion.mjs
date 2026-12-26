// UI-08 + dock residue, Chromium side.
//
// Reproduces the reported sequence against a mocked native host: the dock is
// visible, the pointer opens the popup, the popup closes and the user is back
// on the desktop. The page must not paint the previous surface in the new
// native box, so it stays transparent (opacity only) until the host confirms
// the new mode. Repeated cycles must leave no guard, no stale surface and no
// page error.
//
// Chromium is not Windows runtime evidence: real WPF/WebView2 composition is
// still NOT RUN. The native shape/blur cleanup is checked by
// tests-js/motion.test.js and the Core WindowSurface tests.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { createDefaultData } from '../../src/ShavinCalendar.App/Web/js/core/storage.js';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const browser = await chromium.launch();
const failures = [];
let checks = 0;

async function check(label, fn) {
  checks += 1;
  try {
    await fn();
    console.log(`ok - ${label}`);
  } catch (error) {
    failures.push(`${label}: ${error?.message || error}`);
    console.log(`not ok - ${label}`);
    console.log(`    ${error?.message || error}`);
  }
}

async function openPage({ reducedMotion = 'no-preference' } = {}) {
  const context = await browser.newContext({ viewport: { width: 1100, height: 800 }, locale: 'fa-IR', reducedMotion });
  await context.addInitScript((initial) => {
    window.__hostTrace = [];
    window.__hostMessages = [];
    window.chrome = window.chrome || {};
    window.chrome.webview = {
      postMessage(message) {
        window.__hostMessages.push(JSON.parse(JSON.stringify(message)));
        // Snapshot the page at the exact moment the host is asked to move the
        // window: this is the frame that used to leave the residue.
        const app = document.getElementById('app');
        window.__hostTrace.push({
          action: message.action,
          mode: message.mode || message.size || '',
          bodyMode: document.body.dataset.mode,
          switching: document.body.classList.contains('surface-switching'),
          opacity: app ? getComputedStyle(app).opacity : '',
          visibility: app ? getComputedStyle(app).visibility : '',
          display: app ? getComputedStyle(app).display : '',
          popupHidden: document.getElementById('popupView')?.classList.contains('hidden') ?? null,
          dockHidden: document.getElementById('dockView')?.classList.contains('hidden') ?? null,
          target: window.ShavinApp?._surfaceSwitchTarget ?? null
        });
        setTimeout(() => {
          const host = window.ShavinHost;
          if (!host) return;
          switch (message.action) {
            case 'ready':
              host.receiveData(initial, message.handshakeId);
              host.hostModeChanged('dock');
              host.windowStateChanged({ mode: 'dock', fullscreen: false, maximized: false, minimized: false });
              break;
            case 'mode':
              host.hostModeChanged(message.mode);
              host.windowStateChanged({ mode: message.mode, fullscreen: false, maximized: false, minimized: false });
              break;
            case 'close':
              host.hostModeChanged('dock');
              host.windowStateChanged({ mode: 'dock', fullscreen: false, maximized: false, minimized: false });
              break;
            case 'save':
              host.saveConfirmed(true, 'mock-saved');
              host.hostEvent({ requestId: message.requestId, ok: true });
              break;
            case 'startupState':
              host.hostEvent({ requestId: message.requestId, ok: true, enabled: false });
              break;
            default:
              if (message.requestId) host.hostEvent({ requestId: message.requestId, ok: true, scheduler: 'in-process', health: { state: 'ok', backups: [] }, backups: [] });
              break;
          }
        }, 10);
      }
    };
  }, createDefaultData());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.ShavinApp && window.ShavinBridge?.isReady && document.body.dataset.mode === 'dock');
  await page.waitForTimeout(250);
  return { context, page, errors };
}

const mode = (page) => page.evaluate(() => document.body.dataset.mode);
const guard = (page) => page.evaluate(() => ({
  switching: document.body.classList.contains('surface-switching'),
  target: window.ShavinApp._surfaceSwitchTarget,
  opacity: getComputedStyle(document.getElementById('app')).opacity,
  visibility: getComputedStyle(document.getElementById('app')).visibility,
  display: getComputedStyle(document.getElementById('app')).display,
  mode: document.body.dataset.mode
}));
const trace = (page, action) => page.evaluate((name) => window.__hostTrace.filter((entry) => entry.action === name), action);

const { context, page, errors } = await openPage();

await check('the dock opens with no surface guard', async () => {
  const state = await guard(page);
  assert.equal(state.switching, false);
  assert.equal(state.opacity, '1');
  assert.equal(state.mode, 'dock');
  assert.equal(await page.evaluate(() => window.ShavinBridge.isHost), true);
});

await check('the popup is requested before it is painted and the page stays transparent', async () => {
  await page.evaluate(() => { window.__hostTrace.length = 0; });
  const started = Date.now();
  await page.click('#dockBtn');
  await page.waitForFunction(() => document.body.dataset.mode === 'popup');
  const [request] = await trace(page, 'mode');
  assert.ok(request, 'the host received a mode request');
  assert.equal(request.mode, 'popup');
  // The popup tree is already selected, but the page is transparent while the
  // dock-sized native box is still the one on screen, so the popup is never
  // visible at the dock size.
  assert.equal(request.switching, true);
  assert.equal(request.target, 'popup');
  assert.equal(request.opacity, '0');
  assert.equal(request.visibility, 'visible', 'the guard is paint-only, not a hidden app');
  assert.notEqual(request.display, 'none');
  assert.ok(Date.now() - started < 400, 'the healthy path never waits for the 400 ms fallback');
});

await check('the host confirmation reveals the popup exactly once', async () => {
  await page.waitForFunction(() => document.body.dataset.mode === 'popup' && !document.body.classList.contains('surface-switching'));
  const state = await guard(page);
  assert.equal(state.switching, false);
  assert.equal(state.target, null);
  assert.equal(state.opacity, '1');
  assert.equal(await page.evaluate(() => !document.getElementById('popupView').classList.contains('hidden')), true);
  assert.equal(await page.evaluate(() => document.getElementById('dockView').classList.contains('hidden')), true);
});

await check('closing paints the dock before the host shrinks the window', async () => {
  await page.evaluate(() => { window.__hostTrace.length = 0; });
  await page.click('#popupClose');
  await page.waitForFunction(() => document.body.dataset.mode === 'dock');
  const [request] = await trace(page, 'close');
  assert.ok(request, 'the host received the close request');
  // The dock tree is already the painted one when the window starts shrinking,
  // so the popup can never be shown in the 88 DIP box.
  assert.equal(request.bodyMode, 'dock');
  assert.equal(request.switching, true);
  assert.equal(request.target, 'dock');
  assert.equal(request.popupHidden, true);
  assert.equal(request.dockHidden, false);
});

await check('the dock reveal leaves no guard and no stale surface', async () => {
  await page.waitForFunction(() => document.body.dataset.mode === 'dock' && !document.body.classList.contains('surface-switching'));
  const state = await guard(page);
  assert.equal(state.switching, false);
  assert.equal(state.opacity, '1');
  assert.equal(state.visibility, 'visible');
  assert.equal(await page.evaluate(() => document.getElementById('popupView').classList.contains('hidden')), true);
  assert.equal(await page.evaluate(() => document.getElementById('dockView').classList.contains('hidden')), false);
  assert.equal(await page.evaluate(() => window.ShavinApp._surfaceSwitchTimer), null);
  const hittable = await page.evaluate(() => {
    const rect = document.getElementById('dockBtn').getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    return Boolean(hit && document.getElementById('dockBtn').contains(hit));
  });
  assert.equal(hittable, true, 'the orb is hit-testable after the hop');
});

await check('repeated dock/popup cycles stay stable', async () => {
  for (let cycle = 0; cycle < 6; cycle += 1) {
    await page.click('#dockBtn');
    await page.waitForFunction(() => document.body.dataset.mode === 'popup' && !document.body.classList.contains('surface-switching'));
    assert.equal((await guard(page)).opacity, '1', `cycle ${cycle}: popup painted at full opacity`);
    await page.click('#popupClose');
    await page.waitForFunction(() => document.body.dataset.mode === 'dock' && !document.body.classList.contains('surface-switching'));
    const state = await guard(page);
    assert.equal(state.opacity, '1', `cycle ${cycle}: dock painted at full opacity`);
    assert.equal(state.switching, false, `cycle ${cycle}: guard cleared`);
    assert.equal(state.target, null, `cycle ${cycle}: no pending target`);
    assert.equal(await page.evaluate(() => document.getElementById('popupView').classList.contains('hidden')), true);
  }
});

await check('a hover-opened popup and its close leave no residue', async () => {
  await page.evaluate(() => window.ShavinApp.updatePrefs({ hoverOpenDelayMs: 100, hoverCloseDelayMs: 200 }));
  const box = await page.locator('#dockBtn').boundingBox();
  assert.ok(box, 'the dock orb is laid out');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForFunction(() => document.body.dataset.mode === 'popup' && !document.body.classList.contains('surface-switching'), null, { timeout: 3000 });
  // The native window owns the real cursor; the host sample is the authority
  // once the pointer leaves both boxes.
  await page.evaluate(() => window.ShavinApp.onBridgeEvent('hover-pointer-region', { region: 'outside', seq: 1 }));
  await page.waitForFunction(() => document.body.dataset.mode === 'dock' && !document.body.classList.contains('surface-switching'), null, { timeout: 3000 });
  const state = await guard(page);
  assert.equal(state.opacity, '1');
  assert.equal(state.switching, false);
  assert.equal(await page.evaluate(() => window.ShavinApp._dismiss.open), false);
  await page.mouse.move(5, 5);
});

await check('a stale host confirmation cannot reveal the pending surface', async () => {
  const outcome = await page.evaluate(() => {
    const app = window.ShavinApp;
    app.beginSurfaceSwitch('full');
    const stale = app.endSurfaceSwitch('popup');
    const stillGuarded = document.body.classList.contains('surface-switching');
    const current = app.endSurfaceSwitch('full');
    const cleared = !document.body.classList.contains('surface-switching');
    return { stale, stillGuarded, current, cleared };
  });
  assert.equal(outcome.stale, false);
  assert.equal(outcome.stillGuarded, true);
  assert.equal(outcome.current, true);
  assert.equal(outcome.cleared, true);
});

await check('a lost host confirmation is bounded, never a blank app', async () => {
  const started = Date.now();
  await page.evaluate(() => window.ShavinApp.beginSurfaceSwitch('full'));
  assert.equal((await guard(page)).opacity, '0');
  await page.waitForFunction(() => !document.body.classList.contains('surface-switching'), null, { timeout: 2000 });
  const elapsed = Date.now() - started;
  assert.equal((await guard(page)).opacity, '1');
  assert.ok(elapsed >= 350 && elapsed < 1500, `the fallback fires once, got ${elapsed}ms`);
  assert.equal(await page.evaluate(() => window.ShavinApp._surfaceSwitchTarget), null);
});

await check('the dialog and the scrim share the short entrance', async () => {
  await page.click('#dockBtn');
  await page.waitForFunction(() => document.body.dataset.mode === 'popup' && !document.body.classList.contains('surface-switching'));
  await page.click('#popupFull');
  await page.waitForFunction(() => document.body.dataset.mode === 'full' && !document.body.classList.contains('surface-switching'));
  await page.click('#fullSettings');
  await page.waitForSelector('#modalRoot .modal-card');
  const motion = await page.evaluate(() => {
    const card = getComputedStyle(document.querySelector('#modalRoot .modal-card'));
    const scrim = getComputedStyle(document.querySelector('#modalRoot .modal-backdrop'));
    return {
      cardName: card.animationName,
      cardMs: card.animationDuration,
      scrimName: scrim.animationName,
      scrimMs: scrim.animationDuration
    };
  });
  assert.equal(motion.cardName, 'dialog-enter');
  assert.equal(motion.cardMs, '0.16s');
  assert.equal(motion.scrimName, 'scrim-enter');
  assert.equal(motion.scrimMs, '0.11s');
  await page.keyboard.press('Escape');
  await page.waitForSelector('#modalRoot .modal-card', { state: 'detached' });
});

await check('a view change animates once and a repeat click does not', async () => {
  await page.click('[data-view="week"]');
  assert.equal(await page.evaluate(() => document.getElementById('calendarStage').classList.contains('view-enter')), true);
  await page.waitForTimeout(240);
  assert.equal(await page.evaluate(() => document.getElementById('calendarStage').classList.contains('view-enter')), false);
  await page.evaluate(() => { window.__viewClasses = []; });
  await page.click('[data-view="week"]');
  assert.equal(await page.evaluate(() => document.getElementById('calendarStage').classList.contains('view-enter')), false, 'an unchanged view is a re-render, not a transition');
  await page.click('[data-view="month"]');
  assert.equal(await page.evaluate(() => document.getElementById('calendarStage').classList.contains('view-enter')), true);
  await page.waitForTimeout(240);
});

await check('the capsule never moves on hover or press: paint changes only', async () => {
  await page.evaluate(() => document.getElementById('fullClose').click());
  await page.waitForFunction(() => document.body.dataset.mode === 'dock' && !document.body.classList.contains('surface-switching'));
  // Hover-open would take the capsule away, so only the pointer motion is measured.
  await page.evaluate(() => window.ShavinApp.updatePrefs({ hoverOpenEnabled: false }));
  const rest = await page.evaluate(() => ({
    transform: getComputedStyle(document.getElementById('dockBtn')).transform,
    shadow: getComputedStyle(document.getElementById('dockBtn')).boxShadow
  }));
  assert.equal(rest.transform, 'none', 'the island is stationary at rest');
  await page.hover('#dockBtn');
  await page.waitForTimeout(220);
  const hover = await page.evaluate(() => ({
    transform: getComputedStyle(document.getElementById('dockBtn')).transform,
    shadow: getComputedStyle(document.getElementById('dockBtn')).boxShadow
  }));
  // The island must not move or scale: its painted surface and the native
  // hit-test rectangle have to stay exactly where the pointer left them.
  assert.equal(hover.transform, 'none', `hover must not transform the capsule, got ${hover.transform}`);
  assert.notEqual(hover.shadow, rest.shadow, 'hover still gives feedback through the shadow/ring');
  await page.mouse.down();
  // The press value is transitioned, so read it after the 150 ms token.
  await page.waitForTimeout(220);
  const pressed = await page.evaluate(() => getComputedStyle(document.getElementById('dockBtn')).transform);
  assert.equal(pressed, 'none', `press must not scale the capsule, got ${pressed}`);
  await page.mouse.up();
});

await check('no page error was logged', async () => {
  assert.deepEqual(errors, []);
});

await context.close();

// ---- reduced motion -------------------------------------------------------
const reduced = await openPage({ reducedMotion: 'reduce' });
await check('reduced motion keeps the entrance instant but the residue guard works', async () => {
  const { page } = reduced;
  await page.click('#dockBtn');
  await page.waitForFunction(() => document.body.dataset.mode === 'popup' && !document.body.classList.contains('surface-switching'));
  const motion = await page.evaluate(() => ({
    popup: getComputedStyle(document.getElementById('popupView')).animationName,
    orb: getComputedStyle(document.getElementById('dockBtn')).transitionDuration
  }));
  assert.equal(motion.popup, 'none');
  assert.equal(motion.orb, '0s');
  // The transparent hop is a rendering guard, not decoration: it still runs.
  const request = (await trace(page, 'mode')).at(-1);
  assert.equal(request.switching, true);
  assert.equal(request.opacity, '0');
  assert.equal((await guard(page)).opacity, '1');
  await page.click('#popupFull');
  await page.waitForFunction(() => document.body.dataset.mode === 'full' && !document.body.classList.contains('surface-switching'));
  await page.click('[data-view="day"]');
  assert.equal(await page.evaluate(() => document.getElementById('calendarStage').classList.contains('view-enter')), false, 'no view motion when motion is reduced');
  assert.deepEqual(reduced.errors, []);
});
await reduced.context.close();

// ---- high contrast --------------------------------------------------------
const highContrast = await openPage();
await check('high contrast stays still and keeps the surface guard paint-only', async () => {
  const { page } = highContrast;
  await page.evaluate(() => window.ShavinApp.updatePrefs({ theme: 'high-contrast' }));
  await page.waitForTimeout(150);
  const still = await page.evaluate(() => {
    const dock = getComputedStyle(document.getElementById('dockBtn'));
    return {
      animation: dock.animationName,
      transition: dock.transitionDuration,
      theme: document.body.dataset.theme
    };
  });
  assert.equal(still.theme, 'high-contrast');
  assert.equal(still.animation, 'none');
  assert.equal(still.transition, '0s');
  await page.click('#dockBtn');
  await page.waitForFunction(() => document.body.dataset.mode === 'popup' && !document.body.classList.contains('surface-switching'));
  const request = (await trace(page, 'mode')).at(-1);
  assert.equal(request.switching, true);
  assert.equal(request.opacity, '0');
  assert.equal(request.visibility, 'visible');
  const state = await guard(page);
  assert.equal(state.opacity, '1');
  assert.notEqual(state.display, 'none');
  // The dock capsule never transforms, high contrast included.
  const transform = await page.evaluate(() => getComputedStyle(document.getElementById('dockBtn')).transform);
  assert.equal(transform, 'none');
  assert.deepEqual(highContrast.errors, []);
});
await highContrast.context.close();

await browser.close();

if (failures.length) {
  console.error(`\n${failures.length} motion check(s) failed`);
  process.exit(1);
}
console.log(`\nmotion + dock residue browser validation OK (${checks} checks)`);
