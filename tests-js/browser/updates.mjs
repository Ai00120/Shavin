// ADR-017 — the manual, offline update policy in Chromium.
//
// The app must never open a network channel. This suite proves the two halves
// of the policy against the real settings surface:
//   * with a host, «بررسی بهروزرسانی» posts one `openReleasesPage` with no
//     address in it, the page does not navigate and the host (not the page)
//     opens the browser;
//   * in the browser build (no host) there is no button at all and the address
//     is shown as selectable text;
// and, in both modes, that opening the About panel and pressing the control
// issues no request to any origin other than the local app server.
import { chromium } from 'playwright';
import { selectSettingsSection } from '../support/settings-nav.mjs';
import { createDefaultData } from '../../src/ShavinCalendar.App/Web/js/core/storage.js';
import { APP_VERSION } from '../../src/ShavinCalendar.App/Web/js/core/version.generated.js';
import { RELEASES_URL, VERIFY_COMMAND_HINT } from '../../src/ShavinCalendar.App/Web/js/core/updates.js';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const ORIGIN = new URL(BASE).origin;
const BUILD_DATE = '2026-12-30T10:00:00.0000000Z';
const DATA_PATH = 'C:\\Users\\mock\\AppData\\Local\\ShavinCalendar';

const browser = await chromium.launch();
const failures = [];
const pass = (message) => console.log(`  ok ${message}`);
const fail = (message) => { failures.push(message); console.error(`  not ok ${message}`); };

function hostScript(payload) {
  const { initial, buildDate, dataPath } = payload;
  window.__hostMessages = [];
  window.chrome = window.chrome || {};
  window.chrome.webview = {
    postMessage(message) {
      window.__hostMessages.push(JSON.parse(JSON.stringify(message)));
      setTimeout(() => {
        const host = window.ShavinHost;
        if (!host) return;
        switch (message.action) {
          case 'ready':
            host.receiveData(initial, message.handshakeId);
            host.hostModeChanged('dock');
            break;
          case 'mode':
            host.hostModeChanged(message.mode);
            break;
          case 'save':
            host.saveConfirmed(true, 'mock-saved');
            host.hostEvent({ requestId: message.requestId, ok: true });
            break;
          case 'reminderSchedulerState':
          case 'reminderPlan':
            host.hostEvent({ requestId: message.requestId, ok: true, scheduler: 'in-process' });
            break;
          case 'backupHealth':
            host.hostEvent({ requestId: message.requestId, ok: true, health: { state: 'ok', backups: [] } });
            break;
          case 'listBackups':
            host.hostEvent({ requestId: message.requestId, ok: true, backups: [] });
            break;
          case 'startupState':
            host.hostEvent({ requestId: message.requestId, ok: true, enabled: false });
            break;
          case 'appInfo':
            host.hostEvent({ requestId: message.requestId, ok: true, buildDate, architecture: 'x64' });
            break;
          case 'dataPath':
            host.hostEvent({ requestId: message.requestId, ok: true, path: dataPath });
            break;
          case 'openReleasesPage':
            host.hostEvent({ requestId: message.requestId, ok: true });
            break;
          default:
            host.hostEvent({ requestId: message.requestId, ok: true });
            break;
        }
      }, 5);
    }
  };
}

async function openPage({ withHost = true, beforeNavigate } = {}) {
  const context = await browser.newContext({ viewport: { width: 1100, height: 800 }, locale: 'fa-IR' });
  if (withHost) {
    await context.addInitScript(hostScript, { initial: createDefaultData(), buildDate: BUILD_DATE, dataPath: DATA_PATH });
  }
  if (beforeNavigate) await beforeNavigate(context);
  const page = await context.newPage();
  const errors = [];
  const requests = [];
  const navigations = [];
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('request', (request) => requests.push(request.url()));
  page.on('framenavigated', (frame) => { if (frame === page.mainFrame()) navigations.push(frame.url()); });
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.ShavinApp && (window.ShavinBridge?.isReady ?? true));
  await page.waitForTimeout(350);
  return { context, page, errors, requests, navigations };
}

async function openAbout(page) {
  await page.evaluate(() => window.ShavinBridge.mode('full'));
  await page.waitForFunction(() => document.body.dataset.mode === 'full');
  await page.evaluate(() => document.getElementById('fullSettings').click());
  await page.waitForSelector('#settingsPanels');
  await selectSettingsSection(page, 'about');
  await page.waitForTimeout(200);
}

const about = (page) => page.evaluate(() => {
  const text = (id) => document.getElementById(id)?.textContent?.trim() ?? '';
  return {
    facts: text('aboutFacts'),
    buildDate: text('aboutBuildDate'),
    architecture: text('aboutArchitecture'),
    dataPath: text('aboutDataPath'),
    address: text('updatesUrl'),
    command: text('verifyCommand'),
    browserHint: document.getElementById('updateBrowserHint')?.textContent?.trim() ?? '',
    buttons: document.querySelectorAll('[data-check-updates]').length
  };
});

function expectNoForeignRequest(requests, label) {
  const foreign = requests.filter((url) => !url.startsWith(ORIGIN) && !url.startsWith('data:') && !url.startsWith('blob:'));
  if (foreign.length === 0) pass(`${label}: no request left the app origin`);
  else fail(`${label}: ${foreign.length} foreign request(s): ${foreign.join(', ')}`);
}

// ---------- 1. With a host: the panel reports, the host opens ----------
{
  const { context, page, errors, requests, navigations } = await openPage();
  await openAbout(page);
  const view = await about(page);

  if (view.facts.includes(APP_VERSION)) pass('the installed version comes from version.generated.js');
  else fail(`the About panel does not show ${APP_VERSION}: ${view.facts}`);
  if (view.buildDate === '2026-12-30') pass('the build date is the host build date, shown as a UTC date');
  else fail(`build date is ${view.buildDate}`);
  if (view.architecture === 'x64') pass('the architecture comes from the host');
  else fail(`architecture is ${view.architecture}`);
  if (view.dataPath === DATA_PATH) pass('the data path reuses the existing bridge action');
  else fail(`data path is ${view.dataPath}`);
  if (view.address === RELEASES_URL) pass('the fixed release address is painted as text');
  else fail(`address is ${view.address}`);
  if (view.command === VERIFY_COMMAND_HINT) pass('the certutil instruction is painted');
  else fail(`command is ${view.command}`);
  if (view.buttons === 1) pass('one «بررسی بهروزرسانی» control exists with a host');
  else fail(`expected one update control, found ${view.buttons}`);

  const navigationsBefore = navigations.length;
  await page.locator('[data-check-updates]').click();
  await page.waitForTimeout(250);

  const posted = (await page.evaluate(() => window.__hostMessages.slice()))
    .filter((message) => message.action === 'openReleasesPage');
  if (posted.length === 1) pass('the click posts exactly one openReleasesPage');
  else fail(`the click posted ${posted.length} openReleasesPage message(s)`);
  if (posted.every((message) => !Object.keys(message).some((key) => /url|address|link/i.test(key)))) {
    pass('the message carries no address');
  } else {
    fail(`the message carries an address: ${JSON.stringify(posted)}`);
  }
  if (page.url() === BASE) pass('the page did not navigate');
  else fail(`the page navigated to ${page.url()}`);
  if (navigations.length === navigationsBefore) pass('no frame navigation was triggered');
  else fail(`the click triggered ${navigations.length - navigationsBefore} navigation(s)`);

  const toast = await page.evaluate(() => document.getElementById('toast')?.textContent?.trim() ?? '');
  if (toast.includes('مرورگر')) pass('the answer is reported to the user');
  else fail(`the toast does not report the result: ${toast}`);

  expectNoForeignRequest(requests, 'host mode');
  if (errors.length) fail(`console errors: ${errors.join(' | ')}`);
  await context.close();
}

// ---------- 2. Without a host: text only, no button ----------
{
  const { context, page, errors, requests } = await openPage({ withHost: false });
  await openAbout(page);
  const view = await about(page);

  if (view.buttons === 0) pass('the browser build paints no update button');
  else fail(`the browser build painted ${view.buttons} update control(s)`);
  if (view.browserHint) pass('the browser build explains why there is no button');
  else fail('the browser build shows no explanation');
  if (view.address === RELEASES_URL) pass('the browser build shows the address as text');
  else fail(`address is ${view.address}`);
  if (view.command === VERIFY_COMMAND_HINT) pass('the browser build still shows the SHA-256 command');
  else fail(`command is ${view.command}`);

  // The address is selectable, not a link the page would follow.
  const selectable = await page.evaluate(() => {
    const code = document.getElementById('updatesUrl');
    const style = getComputedStyle(code);
    return {
      tag: code.tagName,
      parentTag: code.parentElement.tagName,
      userSelect: style.userSelect || style.webkitUserSelect,
      href: code.closest('a')?.getAttribute('href') ?? null
    };
  });
  if (selectable.tag === 'CODE' && selectable.parentTag !== 'A' && selectable.href === null) {
    pass('the address is plain text, not a link');
  } else {
    fail(`the address is a link: ${JSON.stringify(selectable)}`);
  }
  if (selectable.userSelect === 'text') pass('the address is selectable text');
  else fail(`the address is not selectable: ${selectable.userSelect}`);

  expectNoForeignRequest(requests, 'browser mode');
  if (errors.length) fail(`console errors: ${errors.join(' | ')}`);
  await context.close();
}

// ---------- 3. No internet: every foreign request is refused, nothing breaks ----------
// The real app serves its own resources from the WebView2 virtual host, so an
// internet disconnect cannot affect it.  Here the same condition is modelled by
// aborting every request that does not belong to the app origin, and the app
// must still boot, paint the About panel and hand the page to the host.
{
  const blocked = [];
  const startedAt = Date.now();
  const { context, page, errors } = await openPage({
    beforeNavigate: (context) => context.route('**', (route) => {
      const url = route.request().url();
      if (url.startsWith(ORIGIN) || url.startsWith('data:') || url.startsWith('blob:')) return route.continue();
      blocked.push(url);
      return route.abort();
    })
  });
  const bootMs = Date.now() - startedAt;
  if (bootMs < 5000) pass(`offline: the app boots in ${bootMs} ms with no internet`);
  else fail(`offline: the boot took ${bootMs} ms`);
  await openAbout(page);
  const view = await about(page);
  if (view.address === RELEASES_URL && view.command === VERIFY_COMMAND_HINT) {
    pass('offline: the About panel renders without a network');
  } else {
    fail('offline: the About panel did not render');
  }
  await page.locator('[data-check-updates]').click();
  await page.waitForTimeout(250);
  const posted = (await page.evaluate(() => window.__hostMessages.slice()))
    .filter((message) => message.action === 'openReleasesPage');
  if (posted.length === 1) pass('offline: the click still posts one openReleasesPage');
  else fail(`offline: the click posted ${posted.length} openReleasesPage message(s)`);
  const toast = await page.evaluate(() => document.getElementById('toast')?.textContent?.trim() ?? '');
  if (toast.includes('مرورگر')) pass('offline: the hand-off is reported, not an error');
  else fail(`offline: the toast shows ${toast}`);
  if (blocked.length === 0) pass('offline: the app never tried to reach the internet');
  else fail(`offline: ${blocked.length} foreign request(s) attempted: ${blocked.join(', ')}`);
  if (errors.length) fail(`offline: console errors: ${errors.join(' | ')}`);
  await context.close();
}

await browser.close();
if (failures.length) {
  console.error(`\n${failures.length} update policy check(s) failed`);
  process.exit(1);
}
console.log('\nupdates: all checks passed');
