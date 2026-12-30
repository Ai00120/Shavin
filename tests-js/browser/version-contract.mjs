// Product version in the running UI (SHV-12).  The page must display the
// authoritative VERSION.txt value and send a document that carries it; the
// stale runtime constant used to overwrite the correct HTML fallback.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDefaultData } from '../../src/ShavinCalendar.App/Web/js/core/storage.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const version = readFileSync(path.join(ROOT, 'VERSION.txt'), 'utf8').match(/^Version:\s*(\S+)$/m)[1];
const BASE_URL = process.env.SHAVIN_BASE_URL || 'http://127.0.0.1:8099/index.html';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
const errors = [];
page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
page.on('pageerror', (error) => errors.push(error.message));

await page.addInitScript((initial) => {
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
            host.hostEvent({ requestId: message.requestId, ok: true });
            break;
          default:
            break;
        }
      }, 5);
    }
  };
}, createDefaultData());

await page.goto(BASE_URL, { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.ShavinApp && window.ShavinBridge?.isReady);
await page.waitForTimeout(300);

assert.equal(
  await page.evaluate(() => document.getElementById('brandVersion').textContent),
  version,
  'the static fallback already shows the authoritative version'
);
assert.equal(await page.evaluate(() => window.ShavinApp.appVersion), version, 'the runtime app version matches');
assert.equal(await page.evaluate(() => window.ShavinApp.data.appVersion), version, 'a new document carries the product version');

await page.evaluate(() => window.ShavinBridge.mode('full'));
await page.waitForFunction(() => document.body.dataset.mode === 'full');
assert.equal(
  await page.evaluate(() => document.getElementById('brandVersion').textContent),
  version,
  'opening the full surface never replaces the version with an older constant'
);

const saved = await page.evaluate(async () => {
  window.__hostMessages.length = 0;
  await window.ShavinBridge.save(window.ShavinApp.data, 'change');
  return window.__hostMessages.find((message) => message.action === 'save') || null;
});
assert.ok(saved, 'the save request reached the host');
assert.equal(saved.data.appVersion, version, 'the saved document declares the product version');

assert.deepEqual(errors, [], `the page logged errors: ${errors.join('; ')}`);
await browser.close();
console.log(`version-contract: UI, document and save all report ${version}`);
