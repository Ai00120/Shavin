// Browser integration for startup recovery: the host delivers a document whose
// settings are missing, null, the wrong type, out of range, extended with
// unknown keys, or written by a newer schema.  In every case the calendar must
// start, keep its events, default the settings and say so; a newer schema must
// never be written back.  A restart replays the document that was saved.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const FIXTURE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'preferences');
const FIXTURES = readdirSync(FIXTURE_DIR).filter((name) => name.endsWith('.json')).sort();
const fixture = (name) => JSON.parse(readFileSync(join(FIXTURE_DIR, name), 'utf8'));

const EXPECTED_TITLES = ['رویداد یک', 'رویداد دو'];
const DEFAULT_THEME = 'dark';

const browser = await chromium.launch();

async function openPage(document) {
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  await context.addInitScript((initial) => {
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
            case 'save':
              host.saveConfirmed(true, 'mock-saved');
              host.hostEvent({ requestId: message.requestId, ok: true });
              break;
            case 'startupState':
              host.hostEvent({ requestId: message.requestId, ok: true, enabled: false });
              break;
            default:
              break;
          }
        }, 5);
      }
    };
  }, document);
  const page = await context.newPage();
  const errors = [];
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.ShavinApp && window.ShavinBridge?.isReady);
  await page.waitForTimeout(500);
  return { context, page, errors };
}

const snapshot = (page) => page.evaluate(() => ({
  titles: window.ShavinApp.data.events.map((event) => event.title),
  preferences: window.ShavinApp.data.preferences,
  readOnlyReason: window.ShavinApp._readOnlyReason,
  issues: window.ShavinApp.data.meta?.preferenceIssues,
  bodyText: document.body.textContent,
  toast: document.getElementById('toast')?.textContent || '',
  saves: window.__hostMessages.filter((message) => message.action === 'save').map((message) => message.data)
}));

let failures = 0;
for (const name of FIXTURES) {
  const document = fixture(name);
  const { context, page, errors } = await openPage(document);
  const result = await snapshot(page);

  try {
    assert.equal(result.bodyText.includes('failed to start'), false, `${name}: the UI must start`);
    assert.deepEqual(result.titles, EXPECTED_TITLES, `${name}: events are delivered to the calendar`);
    assert.ok(Array.isArray(result.preferences.secondaryCalendars), `${name}: secondary calendars are an array`);
    assert.ok(Number.isInteger(result.preferences.hijriAdjust), `${name}: hijri adjustment is an integer`);
    assert.deepEqual(errors, [], `${name}: no console or page errors`);

    if (name === 'future-schema.json') {
      assert.equal(result.readOnlyReason, 'future-schema', `${name}: document is read-only`);
      assert.equal(result.saves.length, 0, `${name}: nothing is written back`);
      assert.match(result.toast, /نسخه/, `${name}: the read-only state is announced`);
    } else {
      assert.equal(result.readOnlyReason, null, `${name}: normal documents stay writable`);
      assert.ok(result.saves.length >= 1, `${name}: the startup save happens`);
      const saved = result.saves.at(-1);
      assert.deepEqual(saved.events.map((event) => event.title), EXPECTED_TITLES, `${name}: the save keeps every event`);
      assert.ok(saved.preferences && typeof saved.preferences === 'object' && !Array.isArray(saved.preferences),
        `${name}: the save writes a normalised preferences object`);
      assert.equal(saved.preferences.theme, name === 'unknown-keys.json' ? 'light' : DEFAULT_THEME,
        `${name}: the saved theme is either the stored valid value or the default`);
    }

    if (name === 'missing.json' || name === 'null.json' || name === 'wrong-type.json' ||
        name === 'out-of-range.json' || name === 'unknown-keys.json') {
      assert.match(result.toast, /تنظیمات|settings/i, `${name}: the settings recovery is announced`);
    }
    if (name === 'unknown-keys.json') {
      assert.equal(result.preferences.futureToggle, true, `${name}: unknown keys are kept in memory`);
      assert.deepEqual(result.issues?.unknown, ['futureLabel', 'futureNested', 'futureToggle']);
    }
    if (name === 'future-schema.json') {
      assert.equal(result.preferences.futureToggle, true, `${name}: newer keys are kept for display`);
    }
    if (name === 'out-of-range.json') {
      assert.deepEqual(result.preferences.weekendDays, [5], `${name}: weekend days are repaired`);
      assert.equal(result.preferences.weekNumbers, true, `${name}: valid keys in the same block survive`);
    }

    // Restart: the next launch receives the document that was saved (or the
    // original file for the read-only case) and must behave the same way.
    const nextDocument = result.saves.length ? result.saves.at(-1) : document;
    await context.close();
    const restarted = await openPage(nextDocument);
    const second = await snapshot(restarted.page);
    assert.deepEqual(second.titles, EXPECTED_TITLES, `${name}: events survive a restart`);
    assert.equal(second.bodyText.includes('failed to start'), false, `${name}: restart starts cleanly`);
    assert.deepEqual(restarted.errors, [], `${name}: restart logs no errors`);
    if (name === 'future-schema.json') {
      assert.equal(second.readOnlyReason, 'future-schema', `${name}: read-only survives a restart`);
    }
    await restarted.context.close();
    console.log(`${name}: OK`);
  } catch (error) {
    failures += 1;
    console.log(`${name}: FAIL ${error.message}`);
    await context.close();
  }
}

// Reset scope: only settings are replaced; events and the chosen language stay.
{
  const { context, page, errors } = await openPage(fixture('out-of-range.json'));
  await page.evaluate(() => window.ShavinApp.resetSettings());
  await page.waitForTimeout(700);
  const result = await snapshot(page);
  const saved = result.saves.at(-1);
  try {
    assert.deepEqual(result.titles, EXPECTED_TITLES, 'reset keeps every event in memory');
    assert.deepEqual(saved.events.map((event) => event.title), EXPECTED_TITLES, 'reset keeps every event in the save');
    assert.equal(result.preferences.theme, DEFAULT_THEME, 'reset restores the default theme');
    assert.equal(result.preferences.weekNumbers, false, 'reset restores the default week numbers');
    assert.equal(result.preferences.uiLocale, 'fa', 'reset keeps the chosen language');
    assert.deepEqual(errors, [], 'reset logs no errors');
    console.log('reset scope: OK');
  } catch (error) {
    failures += 1;
    console.log(`reset scope: FAIL ${error.message}`);
  }
  await context.close();
}

await browser.close();
if (failures) {
  console.log(`preferences recovery integration FAILED (${failures} case(s))`);
  process.exit(1);
}
console.log('preferences recovery integration OK');
