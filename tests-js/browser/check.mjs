import { chromium } from 'playwright';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
await page.goto('http://127.0.0.1:8099/index.html', { waitUntil: 'networkidle' });
await page.waitForFunction(() => window.ShavinApp);
const out = await page.evaluate(() => {
  const a = window.ShavinApp;
  return {
    today: a.todayISO, selected: a.selectedISO,
    prefs: a.prefs,
    secondaryAll: a.formatSecondaryAll(a.selectedISO),
    secondary: a.formatSecondary(a.selectedISO),
    parts: a.secondaryParts(a.selectedISO),
    status: document.getElementById('statusZone').textContent,
    panel: document.getElementById('dayPanelSub').textContent
  };
});
console.log(JSON.stringify(out, null, 2));
await browser.close();
