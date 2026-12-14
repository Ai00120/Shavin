import { chromium } from 'playwright';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
await page.goto('http://127.0.0.1:8099/index.html', { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.ShavinApp);
await page.evaluate(() => window.ShavinBridge.mode('full'));
await page.waitForTimeout(300);
await page.evaluate(() => window.ShavinApp.setLocale('en'));
await page.waitForTimeout(500);
console.log(await page.evaluate(() => ({
  prefs: window.ShavinApp.prefs,
  secondaryAll: window.ShavinApp.formatSecondaryAll(window.ShavinApp.selectedISO),
  status: document.getElementById('statusZone').textContent,
  panel: document.getElementById('dayPanelSub').textContent,
  selected: window.ShavinApp.selectedISO
})));
await browser.close();
