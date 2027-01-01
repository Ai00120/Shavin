// Chromium validation for strategy rules and discipline review (P6-04 / TRD-04).
//
// The template is versioned and the rules are written by the user.  A plan
// snapshots the version and the rule text it was written against, so editing
// the template later changes neither the record nor its review.  The review
// records, per rule, followed / violated / not carried out plus an optional
// reason, and nothing on the page recommends a trade.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { SCHEMA_VERSION } from '../../src/ShavinCalendar.App/Web/js/core/storage.js';
import fs from 'node:fs';
import path from 'node:path';
import { openView } from './support/open-view.mjs';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.resolve('evidence/screenshots');
fs.mkdirSync(OUT, { recursive: true });

const RULE_ONE = 'فقط هم‌جهت با روند روزانه وارد می‌شوم.';
const RULE_TWO = 'پیش از ورود، خبر مهم امروز را بررسی می‌کنم.';
const RULE_ONE_EDITED = 'متن تازه‌ی قانون اول.';
const REASON = 'قانون دوم را رعایت نکردم و پیش از ورود خبر را ندیدم.';
const SETUP = 'شکست ساختار در ناحیه‌ی تقاضا';

const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 1280, height: 960 }, locale: 'fa-IR', timezoneId: 'Asia/Tehran'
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
const openTrades = async () => {
  await page.evaluate(() => window.ShavinBridge.mode('full'));
  await page.waitForTimeout(250);
  await openView(page, 'trades');
  await page.waitForTimeout(250);
};
const template = () => page.evaluate(() => window.ShavinApp.data.preferences.tradeTemplate);
const trades = () => page.evaluate(() => window.ShavinApp.data.trades.map((entry) => ({ ...entry })));
const confirmDialog = async () => {
  await page.locator('#modalRoot .modal-actions .primary-btn').click();
  await page.waitForTimeout(300);
};
const renameRule = async (ruleId, text) => {
  const input = page.locator(`.trade-template-rules .trade-template-item[data-rule-id="${ruleId}"] input`);
  await input.fill(text);
  await input.press('Tab');
  await page.waitForTimeout(400);
};

await page.goto(BASE, { waitUntil: 'networkidle' });
await ready();
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: 'networkidle' });
await ready();
await openTrades();

// ---------- AC-1: the rules are the user's own text ----------
assert.equal(await page.locator('#tradeTemplateVersion').textContent(),
  await page.evaluate(() => window.ShavinApp.t('tradeTemplateVersion', { n: window.ShavinApp.localize(1) })),
  'the template starts at version 1');
assert.equal(await page.locator('#tradeTemplateRules .trade-template-item').count(), 0,
  'the shipped template suggests no rule');

await page.fill('#tradeRuleNew', RULE_ONE);
await page.press('#tradeRuleNew', 'Enter');
await page.waitForTimeout(400);
await page.fill('#tradeRuleNew', RULE_TWO);
await page.press('#tradeRuleNew', 'Enter');
await page.waitForTimeout(400);
let current = await template();
assert.equal(current.rules.length, 2, 'both rules were added');
assert.deepEqual(current.rules.map((rule) => rule.text), [RULE_ONE, RULE_TWO]);
assert.equal(current.version, 3, 'each template edit is a new version');
const [ruleOneId, ruleTwoId] = current.rules.map((rule) => rule.id);
assert.equal(await page.locator('#tradeTemplateRules .trade-template-item').count(), 2);

// The rules survive a reload; the template version does too.
await page.reload({ waitUntil: 'networkidle' });
await ready();
await openTrades();
current = await template();
assert.equal(current.version, 3);
assert.deepEqual(current.rules.map((rule) => rule.text), [RULE_ONE, RULE_TWO]);

// ---------- AC-4: a plan snapshots the version and the rules ----------
await page.fill('#tradeSetup', SETUP);
await page.fill('#tradeRationale', 'دو بار ناحیه را تست کرده و بازگشته است.');
await page.fill('#tradeInvalidation', 'بسته شدن روزانه زیر کف ناحیه.');
await page.fill('#tradeRiskValue', '1.5');
for (const box of await page.locator('.trade-check-item input[type="checkbox"]').all()) {
  const required = await box.evaluate((el) => el.closest('.trade-check-item').querySelector('.trade-required') !== null);
  if (required) await box.check();
}
await page.waitForTimeout(600);
assert.equal(await page.locator('#tradePlanRules li').count(), 2, 'the plan shows the rules it will keep');
assert.equal(await page.locator('#tradeApprove').isDisabled(), false);
await page.locator('#tradeApprove').click();
await page.waitForTimeout(300);
await confirmDialog();

const approved = (await trades())[0];
assert.equal(approved.state, 'approved');
assert.equal(approved.templateVersion, 3, 'the plan records the template version');
assert.deepEqual(approved.rules.map((rule) => rule.text), [RULE_ONE, RULE_TWO]);
const snapshot = JSON.stringify(approved.rules);

// ---------- AC-4: editing the template never rewrites the record ----------
await renameRule(ruleOneId, RULE_ONE_EDITED);
await page.locator(`.trade-template-rules .trade-template-item[data-rule-id="${ruleTwoId}"] .trade-template-remove`).click();
await page.waitForTimeout(400);
current = await template();
assert.equal(current.version, 5, 'renaming and removing bumped the version');
assert.deepEqual(current.rules.map((rule) => rule.text), [RULE_ONE_EDITED]);

let afterEdit = (await trades()).find((entry) => entry.id === approved.id);
assert.equal(JSON.stringify(afterEdit.rules), snapshot, 'the approved plan keeps its own rule text');
assert.equal(afterEdit.templateVersion, 3, 'the approved plan keeps its own version');

// ---------- AC-3: a violation and its reason are recorded ----------
await page.locator('.trade-row-outcome-open').click();
await page.waitForTimeout(300);
assert.equal(await page.locator('#tradeOutcomeRules .trade-rule-row').count(), 2,
  'the review lists the plan snapshot, not the edited template');
assert.equal(await page.locator(`#tradeOutcomeRules .trade-rule-row[data-rule-id="${ruleOneId}"] .trade-rule-text`).textContent(),
  RULE_ONE, 'the review shows the rule text the plan kept');
assert.equal(await page.locator(`#tradeOutcomeRules .trade-rule-row[data-rule-id="${ruleTwoId}"] .trade-rule-text`).textContent(),
  RULE_TWO);

await page.selectOption(`#tradeOutcomeRules .trade-rule-row[data-rule-id="${ruleOneId}"] select.trade-rule-status`, 'followed');
await page.selectOption(`#tradeOutcomeRules .trade-rule-row[data-rule-id="${ruleTwoId}"] select.trade-rule-status`, 'violated');
const reason = page.locator(`#tradeOutcomeRules .trade-rule-row[data-rule-id="${ruleTwoId}"] textarea.trade-rule-reason`);
assert.equal(await reason.isDisabled(), false, 'a violation offers a reason field');
await reason.fill(REASON);
await page.locator('.trade-outcome-save').click();
await page.waitForTimeout(500);

let recorded = (await trades()).find((entry) => entry.id === approved.id);
assert.deepEqual(recorded.postTrade.ruleReview, [
  { ruleId: ruleOneId, status: 'followed', reason: '' },
  { ruleId: ruleTwoId, status: 'violated', reason: REASON }
], 'the review stores a status per rule and the reason of the violation');
assert.equal(recorded.templateVersion, 3);
assert.equal(JSON.stringify(recorded.rules), snapshot);

// ---------- the review survives a reload and stays descriptive ----------
await page.reload({ waitUntil: 'networkidle' });
await ready();
await openTrades();
const rowRules = page.locator(`.trade-row[data-trade-id="${approved.id}"] .trade-row-rules`);
assert.equal(await rowRules.getAttribute('data-violated'), '1');
assert.equal(await rowRules.getAttribute('data-not-completed'), '0');
assert.equal(await rowRules.getAttribute('data-unreviewed'), '0');

await page.locator('.trade-row-outcome-open').click();
await page.waitForTimeout(300);
assert.equal(await page.locator(`#tradeOutcomeRules .trade-rule-row[data-rule-id="${ruleTwoId}"] select.trade-rule-status`).inputValue(),
  'violated', 'the recorded status comes back');
assert.equal(await page.locator(`#tradeOutcomeRules .trade-rule-row[data-rule-id="${ruleTwoId}"] textarea.trade-rule-reason`).inputValue(),
  REASON, 'the reason comes back');

// Nothing on the page recommends a direction, and the record has no advice key.
const visibleText = await page.locator('.trade-view').innerText();
for (const term of ['خرید', 'فروش', 'بخر', 'بفروش', 'buy', 'sell']) {
  assert.equal(visibleText.toLowerCase().includes(term.toLowerCase()), false, `the page does not say "${term}"`);
}
for (const forbidden of ['signal', 'recommendation', 'action', 'side', 'direction', 'advice']) {
  assert.equal(Object.hasOwn(recorded, forbidden), false, `the record has no "${forbidden}" field`);
}
assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('shavin.calendar.v3')).schemaVersion), SCHEMA_VERSION,
  'strategy rules stay inside schema v3');

await page.screenshot({ path: path.join(OUT, 'trades-strategy-rules-fa-dark.png'), fullPage: false });

// ---------- privacy: the typed rule and reason never reach a log line ----------
for (const line of logs) {
  assert.equal(line.includes(RULE_ONE), false, 'the rule text is never logged');
  assert.equal(line.includes(REASON), false, 'the reason is never logged');
}

assert.deepEqual(errors, [], `no console errors: ${errors.join(' | ')}`);
await browser.close();
console.log('strategy rules browser OK; screenshots: 1');
