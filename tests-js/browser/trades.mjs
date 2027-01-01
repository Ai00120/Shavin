// Chromium validation for the pre-trade plan (P6-02 / TRD-02): the form takes
// the setup, the entry rationale, the invalidation condition, the planned risk
// and a user-defined checklist; an incomplete draft is saved and comes back
// after a reload; the plan decision is recorded on the same record; the
// template is editable; and nothing on the page recommends a direction.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { SCHEMA_VERSION } from '../../src/ShavinCalendar.App/Web/js/core/storage.js';
import fs from 'node:fs';
import path from 'node:path';
import { openView, activeViewName } from './support/open-view.mjs';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.resolve('evidence/screenshots');
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 1280, height: 900 }, locale: 'fa-IR', timezoneId: 'Asia/Tehran'
});
const errors = [];
const logs = [];
page.on('console', (msg) => {
  logs.push(msg.text());
  if (msg.type() === 'error') errors.push(`console: ${msg.text()}`);
});
page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));

const ready = async () => {
  await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinCore));
  await page.waitForTimeout(400);
};
const t = (key, params = {}) => page.evaluate(([k, p]) => window.ShavinApp.t(k, p), [key, params]);
const openTrades = async () => {
  await page.evaluate(() => window.ShavinBridge.mode('full'));
  await page.waitForTimeout(250);
  await openView(page, 'trades');
  await page.waitForTimeout(250);
};
const trades = () => page.evaluate(() => window.ShavinApp.data.trades.map((entry) => ({ ...entry })));
const confirmDialog = async () => {
  await page.locator('#modalRoot .modal-actions .primary-btn').click();
  await page.waitForTimeout(300);
};

await page.goto(BASE, { waitUntil: 'networkidle' });
await ready();
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'networkidle' });
await ready();

// ---------- the page and its empty state ----------
await openTrades();
assert.equal(await page.evaluate(() => window.ShavinApp.viewMode), 'trades');
assert.equal(await activeViewName(page), await t('trades'));
assert.equal(await page.locator('#periodLabel').textContent(), await t('trades'));
assert.equal(await page.evaluate(() => document.documentElement.dir), 'rtl', 'RTL is preserved');
assert.equal(await page.locator('#tradeSetup').count(), 1);
assert.equal(await page.locator('#tradeRationale').count(), 1);
assert.equal(await page.locator('#tradeInvalidation').count(), 1);
assert.equal(await page.locator('#tradeRiskValue').count(), 1);
assert.equal(await page.locator('#tradeSessionSelect').count(), 1);
assert.equal(await page.locator('#tradeList').textContent(), await t('tradeListEmpty'));
assert.equal((await trades()).length, 0, 'opening the page creates no record');
assert.equal(await page.locator('#tradeApprove').isDisabled(), true, 'nothing to approve yet');
assert.equal(await page.locator('#tradeSkip').isDisabled(), true, 'nothing to abandon yet');

// The checklist of a fresh form is the documented template.
assert.equal(await page.locator('.trade-check-item').count(), 4);
assert.equal(await page.locator('.trade-check-item .trade-required').count(), 3, 'three default items are required');
assert.equal(await page.locator('.trade-check-item').first().locator('.trade-check-label').textContent(),
  await t('tradeChecklistSetupMatch'), 'a default item follows the UI locale');

// ---------- AC-2: an incomplete draft is saved ----------
const setup = 'شکست ساختار در ناحیه‌ی تقاضا';
const rationale = 'قیمت دو بار ناحیه را تست کرده و بازگشته است.';
const invalidation = 'بسته شدن روزانه زیر کف ناحیه، ایده را باطل می‌کند.';
await page.fill('#tradeSetup', setup);
await page.waitForTimeout(600);
let stored = await trades();
assert.equal(stored.length, 1, 'the first edit created one draft');
assert.equal(stored[0].state, 'draft');
assert.equal(stored[0].setup, setup);
assert.equal(stored[0].rationale, '', 'an empty field is not invented');
assert.equal(await page.locator('#tradeApprove').isDisabled(), true, 'an incomplete plan cannot be approved');

await page.fill('#tradeRationale', rationale);
await page.fill('#tradeInvalidation', invalidation);
await page.fill('#tradeRiskValue', '1.5');
await page.waitForTimeout(600);
stored = await trades();
assert.equal(stored.length, 1, 'the same draft is updated, never duplicated');
assert.equal(stored[0].rationale, rationale);
assert.equal(stored[0].invalidation, invalidation);
assert.equal(stored[0].plannedRisk.mode, 'percent');
assert.equal(stored[0].plannedRisk.value, 1.5);
assert.equal(await page.locator('#tradeCompleteness').getAttribute('data-complete'), 'false');
assert.match(await page.locator('#tradeCompleteness').textContent(), /[۳3]/, 'the three required checks are still open');

// ---------- AC-1/AC-3: the checklist gates the approval ----------
for (const box of await page.locator('.trade-check-item input[type="checkbox"]').all()) {
  const required = await box.evaluate((el) => el.closest('.trade-check-item').querySelector('.trade-required') !== null);
  if (required) await box.check();
}
await page.waitForTimeout(400);
assert.equal(await page.locator('#tradeCompleteness').getAttribute('data-complete'), 'true');
assert.equal(await page.locator('#tradeCompleteness').textContent(), await t('tradeComplete'));
assert.equal(await page.locator('#tradeApprove').isDisabled(), false);

// ---------- AC-2: reload restores the half-written plan ----------
await page.waitForTimeout(600);
await page.reload({ waitUntil: 'networkidle' });
await ready();
await openTrades();
assert.equal(await page.locator('#tradeSetup').inputValue(), setup, 'the setup survived the reload');
assert.equal(await page.locator('#tradeRationale').inputValue(), rationale);
assert.equal(await page.locator('#tradeInvalidation').inputValue(), invalidation);
assert.equal(await page.locator('#tradeRiskValue').inputValue(), '1.5');
assert.equal(await page.locator('.trade-check-item input[type="checkbox"]:checked').count(), 3,
  'the ticks survived the reload');
assert.equal(await page.locator('#tradeCompleteness').getAttribute('data-complete'), 'true');
assert.equal(await page.locator('#tradeApprove').isDisabled(), false);

// ---------- AC-3: the plan decision is recorded on the same record ----------
await page.locator('#tradeApprove').click();
await page.waitForTimeout(300);
assert.equal(await page.locator('#modalRoot .modal-backdrop').count(), 1, 'the decision is confirmed first');
await confirmDialog();
const approved = (await trades())[0];
assert.equal(approved.state, 'approved');
assert.match(approved.planDecidedAt, /^\d{4}-\d{2}-\d{2}T/, 'the decision carries its timestamp');
assert.equal(approved.setup, setup, 'the record is the same record, not a copy');
assert.equal(await page.locator('.trade-row[data-state="approved"]').count(), 1);
assert.equal(await page.locator('#tradeSetup').inputValue(), '', 'the form is free for the next plan');
assert.equal(await page.locator('#toast').textContent(), await t('tradeApproved'));

// The decision is refused while the plan is incomplete.
await page.fill('#tradeSetup', 'ستاپ دوم');
await page.waitForTimeout(600);
assert.equal((await trades()).length, 2);
assert.equal(await page.locator('#tradeApprove').isDisabled(), true);
await page.locator('#tradeSkip').click();
await page.waitForTimeout(300);
await confirmDialog();
const skipped = (await trades()).find((entry) => entry.setup === 'ستاپ دوم');
assert.equal(skipped.state, 'skipped', 'an incomplete plan can be abandoned on purpose');
assert.match(skipped.planDecidedAt, /^\d{4}-\d{2}-\d{2}T/);
assert.equal(await page.locator('.trade-row[data-state="skipped"]').count(), 1);

// ---------- AC-1: the template is user configurable ----------
await page.locator('.trade-template-field input[data-field="invalidation"]').uncheck();
await page.waitForTimeout(400);
let template = await page.evaluate(() => window.ShavinApp.data.preferences.tradeTemplate);
assert.equal(template.requiredFields.includes('invalidation'), false, 'a field can be made optional');
assert.equal(template.requiredFields.includes('setup'), true);

await page.fill('#tradeTemplateNew', 'قوانین شخصی من را بررسی کردم');
await page.press('#tradeTemplateNew', 'Enter');
await page.waitForTimeout(400);
template = await page.evaluate(() => window.ShavinApp.data.preferences.tradeTemplate);
assert.equal(template.checklist.length, 5, 'a checklist item was added');
const added = template.checklist[template.checklist.length - 1];
assert.equal(added.label, 'قوانین شخصی من را بررسی کردم');

await page.locator('.trade-template-item[data-item-id="chk_news"] input[type="checkbox"]').check();
await page.waitForTimeout(400);
template = await page.evaluate(() => window.ShavinApp.data.preferences.tradeTemplate);
assert.equal(template.checklist.find((item) => item.id === 'chk_news').required, true, 'an item can be made required');

await page.locator(`.trade-template-item[data-item-id="${added.id}"] .trade-template-remove`).click();
await page.waitForTimeout(400);
template = await page.evaluate(() => window.ShavinApp.data.preferences.tradeTemplate);
assert.equal(template.checklist.some((item) => item.id === added.id), false, 'an item can be removed');

// The template applies to the next draft: the required flags come from it.
await page.fill('#tradeSetup', 'ستاپ سوم');
await page.waitForTimeout(600);
const draft = (await trades()).find((entry) => entry.setup === 'ستاپ سوم');
assert.equal(draft.state, 'draft');
assert.equal(draft.requiredFields.includes('invalidation'), false, 'the draft follows the template');
assert.equal(draft.checklist.find((item) => item.id === 'chk_news').required, true);

// ---------- AC-4: nothing on the page recommends a direction ----------
const visibleText = await page.locator('.trade-view').innerText();
for (const term of ['خرید', 'فروش', 'بخر', 'بفروش', 'buy', 'sell']) {
  assert.equal(visibleText.toLowerCase().includes(term.toLowerCase()), false, `the page does not say "${term}"`);
}
const keys = await page.evaluate(() => {
  const entry = window.ShavinApp.data.trades[0];
  return Object.keys(entry);
});
for (const forbidden of ['signal', 'recommendation', 'action', 'side', 'direction', 'advice']) {
  assert.equal(keys.includes(forbidden), false, `the record has no "${forbidden}" field`);
}

// ---------- screenshot + storage shape ----------
await page.screenshot({ path: path.join(OUT, 'trades-pretrade-plan-fa-dark.png'), fullPage: false });
const document_ = await page.evaluate(() => JSON.parse(localStorage.getItem('shavin.calendar.v3')));
assert.equal(document_.schemaVersion, SCHEMA_VERSION, 'the document stays on the current schema');
assert.equal(document_.trades.length, 3);
assert.equal(document_.preferences.tradeTemplate.requiredFields.includes('invalidation'), false);

// ---------- privacy: the typed text never reaches a log line ----------
for (const line of logs) {
  assert.equal(line.includes(setup), false, 'the setup text is never logged');
  assert.equal(line.includes(invalidation), false, 'the invalidation text is never logged');
}

assert.deepEqual(errors, [], `no console errors: ${errors.join(' | ')}`);
await browser.close();
console.log('trades browser OK; screenshots: 1');
