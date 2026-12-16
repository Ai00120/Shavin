// Pre-trade plan contract (P6-02 / TRD-02): the form holds the setup, the entry
// rationale, the invalidation condition, the planned risk and a checklist the
// user defines; an incomplete draft is a valid saved record; the plan decision
// is recorded on the same record; the template is editable; and the record has
// no field that could carry a buy/sell recommendation (ADR-010).  Storage stays
// additive: a v3 document without the section keeps loading, `schemaVersion`
// stays 3 and no migration step is required.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TRADE_FIELDS, TRADE_STATES, TRADE_RISK_MODES, TRADE_TEXT_MAX, TRADE_SETUP_MAX,
  TRADE_CHECKLIST_MAX_ITEMS, TRADE_ENTRIES_MAX, TRADE_DEFAULT_CHECKLIST_KEYS,
  TRADE_FIELD_LABEL_KEYS, TRADE_STATE_LABEL_KEYS,
  defaultTradeTemplate, normalizeTradeTemplate, normalizeTradeEntry, createTradeEntry,
  updateTradeEntry, applyTradeTemplate, approveTradePlan, skipTradePlan, tradePlanStatus,
  sortedTradeEntries, tradeEntryCounts, isTradeDecided, tradeStateLabelKey, tradeFieldLabelKey,
  tradeChecklistLabelKey
} from '../src/ShavinCalendar.App/Web/js/core/trade-journal.js';
import {
  SCHEMA_VERSION, createDefaultData, upgradeData, validateData, serializeData,
  parseDataJson, importDocument, mergeEvents, normalizePreferences, describePreferenceIssues
} from '../src/ShavinCalendar.App/Web/js/core/storage.js';
import { STRINGS } from '../src/ShavinCalendar.App/Web/js/core/i18n.js';

const clone = (value) => JSON.parse(JSON.stringify(value));
const NOW = '2026-12-16T09:00:00.000Z';
const LATER = '2026-12-16T10:30:00.000Z';

function completeDraft() {
  let entry = createTradeEntry({ date: '2026-12-16' }, { now: NOW });
  entry = updateTradeEntry(entry, {
    setup: 'شکست ساختار در ناحیه‌ی تقاضا',
    rationale: 'دو بار تست شده و بازگشته است.',
    invalidation: 'بسته شدن روزانه زیر کف ناحیه.',
    plannedRisk: { mode: 'percent', value: 1.5 },
    checklist: entry.checklist.map((item) => ({ ...item, checked: true }))
  }, { now: NOW });
  return entry;
}

test('the default template requires every field and ships four process checks', () => {
  const template = defaultTradeTemplate();
  assert.deepEqual(template.requiredFields, [...TRADE_FIELDS]);
  assert.equal(template.checklist.length, 4);
  assert.equal(template.checklist.filter((item) => item.required).length, 3);
  for (const item of template.checklist) {
    assert.equal(item.label, '', 'a default item carries no text of its own');
    assert.equal(typeof TRADE_DEFAULT_CHECKLIST_KEYS[item.id], 'string', `${item.id} has a string key`);
  }
});

test('a template is user configurable and a damaged one falls back instead of blocking startup', () => {
  const template = normalizeTradeTemplate({
    requiredFields: ['setup', 'setup', 'invalidation', 'unknown'],
    checklist: [
      { id: 'chk_a', label: '  قانون من  ', required: true },
      { id: 'chk_a', label: 'duplicate id', required: false },
      'nope',
      { label: 'x'.repeat(500), required: 'yes' }
    ]
  });
  assert.deepEqual(template.requiredFields, ['setup', 'invalidation'], 'unknown and duplicate fields are dropped');
  assert.equal(template.checklist.length, 3, 'unusable entries are dropped, the rest survives');
  assert.equal(template.checklist[0].id, 'chk_a');
  assert.equal(template.checklist[1].id.startsWith('chk_'), true, 'a duplicate id is regenerated');
  assert.equal(template.checklist[1].required, false, 'only a real true marks an item required');
  assert.equal(template.checklist[2].label.length, 120, 'a template label is bounded');

  assert.deepEqual(normalizeTradeTemplate({ requiredFields: [] }).requiredFields, [],
    'a template that requires nothing is a valid choice');
  assert.equal(normalizeTradeTemplate('nope'), undefined);
  assert.equal(normalizeTradeTemplate({}), undefined);

  const defaults = createDefaultData();
  const prefs = normalizePreferences({ ...defaults.preferences, tradeTemplate: 'broken' });
  assert.deepEqual(prefs.tradeTemplate, defaultTradeTemplate(), 'a broken template falls back to the default');
  const issues = describePreferenceIssues({ tradeTemplate: 'broken' });
  assert.deepEqual(issues.invalid, ['tradeTemplate'], 'the issue is reported by key name only');
  assert.equal(JSON.stringify(issues).includes('broken'), false, 'no stored value is copied into diagnostics');
});

test('a new plan is a draft that snapshots the template and requires nothing', () => {
  const template = normalizeTradeTemplate({
    requiredFields: ['setup'],
    checklist: [{ id: 'chk_mine', label: 'قانون من', required: true }]
  });
  const entry = createTradeEntry({ date: '2026-12-16', template }, { now: NOW });

  assert.match(entry.id, /^trade_/);
  assert.equal(entry.state, 'draft');
  assert.equal(entry.date, '2026-12-16');
  assert.equal(entry.setup, '');
  assert.equal(entry.rationale, '');
  assert.equal(entry.invalidation, '');
  assert.deepEqual(entry.plannedRisk, { mode: 'percent', value: null });
  assert.deepEqual(entry.requiredFields, ['setup']);
  assert.deepEqual(entry.checklist, [{ id: 'chk_mine', label: 'قانون من', required: true, checked: false }]);
  assert.equal(entry.planDecidedAt, null);
  assert.equal(entry.createdAt, NOW);
  assert.throws(() => createTradeEntry({ date: 'not-a-date' }, { now: NOW }), RangeError);
});

test('an incomplete draft is saved, updated and measured field by field', () => {
  let entry = createTradeEntry({ date: '2026-12-16' }, { now: NOW });
  let status = tradePlanStatus(entry);
  assert.equal(status.complete, false);
  assert.deepEqual(status.missingFields, [...TRADE_FIELDS]);
  assert.equal(status.uncheckedItems.length, 3);

  entry = updateTradeEntry(entry, { setup: 'ستاپ' }, { now: LATER });
  assert.equal(entry.setup, 'ستاپ');
  assert.equal(entry.rationale, '', 'an untouched field stays empty');
  assert.equal(entry.updatedAt, LATER);
  status = tradePlanStatus(entry);
  assert.deepEqual(status.missingFields, ['rationale', 'invalidation', 'plannedRisk']);

  entry = updateTradeEntry(entry, { plannedRisk: { mode: 'amount', value: 250 } }, { now: LATER });
  assert.deepEqual(entry.plannedRisk, { mode: 'amount', value: 250 });
  assert.equal(tradePlanStatus(entry).missingFields.includes('plannedRisk'), false);

  // A percentage above 100 is reported as not recorded, never clamped.
  const odd = normalizeTradeEntry({ ...entry, plannedRisk: { mode: 'percent', value: 150 } });
  assert.equal(odd.plannedRisk.value, null);
  const notANumber = normalizeTradeEntry({ ...entry, plannedRisk: { mode: 'percent', value: 'many' } });
  assert.equal(notANumber.plannedRisk.value, null);

  assert.throws(() => updateTradeEntry(entry, { setup: 'x'.repeat(TRADE_SETUP_MAX + 1) }), RangeError,
    'user text is refused, never cut');
  assert.throws(() => updateTradeEntry(entry, { rationale: 'x'.repeat(TRADE_TEXT_MAX + 1) }), RangeError);
});

test('the checklist gates the approval, and the approval is recorded on the same record', () => {
  let entry = createTradeEntry({ date: '2026-12-16' }, { now: NOW });
  entry = updateTradeEntry(entry, {
    setup: 'ستاپ', rationale: 'دلیل', invalidation: 'ابطال', plannedRisk: { mode: 'percent', value: 2 }
  }, { now: NOW });

  const incomplete = tradePlanStatus(entry);
  assert.equal(incomplete.complete, false);
  assert.equal(incomplete.uncheckedItems.length, 3, 'only required items block the decision');
  assert.throws(() => approveTradePlan(entry, { now: LATER }), (error) => {
    assert.equal(error.code, 'trade-plan-incomplete');
    assert.deepEqual(error.status.uncheckedItems, incomplete.uncheckedItems);
    return true;
  });

  entry = updateTradeEntry(entry, {
    checklist: entry.checklist.map((item) => ({ ...item, checked: true }))
  }, { now: NOW });
  assert.equal(tradePlanStatus(entry).complete, true);

  const approved = approveTradePlan(entry, { now: LATER });
  assert.equal(approved.state, 'approved');
  assert.equal(approved.planDecidedAt, LATER);
  assert.equal(approved.id, entry.id, 'the decision is recorded on the same record');
  assert.equal(approved.setup, entry.setup);
  assert.equal(isTradeDecided(approved), true);
  assert.throws(() => updateTradeEntry(approved, { setup: 'دیگر' }), Error, 'a decided plan is not rewritten');
});

test('an incomplete plan can be abandoned, and a decision needs its timestamp', () => {
  const entry = createTradeEntry({ date: '2026-12-16' }, { now: NOW });
  const skipped = skipTradePlan(entry, { now: LATER });
  assert.equal(skipped.state, 'skipped');
  assert.equal(skipped.planDecidedAt, LATER);
  assert.equal(skipped.setup, '', 'abandoning keeps whatever was written');
  assert.equal(skipped.id, entry.id);

  const undated = normalizeTradeEntry({ ...skipped, planDecidedAt: null });
  assert.equal(undated.state, 'draft', 'a decision without a date is not shown as final');
  assert.equal(undated.planDecidedAt, null);

  assert.throws(() => skipTradePlan(skipped), Error);
});

test('editing the template follows the draft and leaves a decided plan alone', () => {
  let entry = createTradeEntry({ date: '2026-12-16' }, { now: NOW });
  entry = updateTradeEntry(entry, {
    checklist: entry.checklist.map((item) => (item.id === 'chk_risk' ? { ...item, checked: true } : item))
  }, { now: NOW });

  const next = applyTradeTemplate(entry, {
    requiredFields: ['setup'],
    checklist: [
      { id: 'chk_risk', label: '', required: true },
      { id: 'chk_new', label: 'مورد تازه', required: true }
    ]
  }, { now: LATER });

  assert.deepEqual(next.requiredFields, ['setup']);
  assert.equal(next.checklist.length, 2);
  assert.equal(next.checklist.find((item) => item.id === 'chk_risk').checked, true, 'a tick survives by item id');
  assert.equal(next.checklist.find((item) => item.id === 'chk_new').checked, false, 'a new item starts unchecked');
  assert.equal(next.checklist.some((item) => item.id === 'chk_news'), false, 'a removed item is dropped');
  assert.equal(next.id, entry.id);
  assert.equal(next.updatedAt, LATER);

  const decided = skipTradePlan(entry, { now: LATER });
  assert.throws(() => applyTradeTemplate(decided, defaultTradeTemplate()), Error);
});

test('a record has no field that could carry a recommendation', () => {
  const entry = normalizeTradeEntry({
    id: 'trade_x', date: '2026-12-16', setup: 'ستاپ',
    signal: 'buy', recommendation: 'sell', action: 'long', side: 'short', direction: 'up'
  }, { now: NOW });
  const keys = Object.keys(entry).sort();
  assert.deepEqual(keys, [
    'checklist', 'createdAt', 'date', 'id', 'invalidation', 'planDecidedAt', 'plannedRisk',
    'rationale', 'requiredFields', 'sessionId', 'setup', 'state', 'updatedAt'
  ]);
  assert.equal(JSON.stringify(entry).includes('buy'), false);
  assert.equal(JSON.stringify(entry).includes('sell'), false);
  assert.deepEqual([...TRADE_STATES], ['draft', 'approved', 'skipped']);
  assert.deepEqual([...TRADE_RISK_MODES], ['percent', 'amount']);
});

test('the section is additive: v3 stays v3 and a damaged plan is quarantined', () => {
  const document_ = createDefaultData();
  assert.deepEqual(document_.trades, []);
  assert.deepEqual(document_.preferences.tradeTemplate, defaultTradeTemplate());
  assert.equal(document_.schemaVersion, SCHEMA_VERSION);

  const entry = completeDraft();
  document_.trades.push(entry);
  const json = serializeData(document_);
  const restored = parseDataJson(json);
  assert.equal(restored.schemaVersion, 3);
  assert.deepEqual(restored.trades, [entry], 'the plan round-trips unchanged');
  assert.equal(restored.trades[0].setup, 'شکست ساختار در ناحیه‌ی تقاضا', 'Persian text is kept verbatim');

  // A document written before this section existed still loads.
  const legacy = clone(document_);
  delete legacy.trades;
  assert.deepEqual(upgradeData(legacy).trades, []);

  const damaged = clone(document_);
  damaged.trades.push({ id: 'trade_bad', date: 'not-a-date', state: 'draft' });
  damaged.trades.push({ id: 'trade_bad2', date: '2026-12-16', setup: 'x'.repeat(TRADE_SETUP_MAX + 1) });
  const repaired = upgradeData(damaged);
  assert.equal(repaired.trades.length, 1, 'only the readable plan is kept');
  assert.equal(repaired.meta.invalidTradeEntries.length, 2, 'the damaged ones are reported, not deleted silently');
  assert.equal(repaired.trades[0].id, entry.id);
});

test('the writer refuses an entry the page cannot render', () => {
  const document_ = createDefaultData();
  document_.trades.push({ id: 'trade_x', state: 'unknown', date: '2026-12-16', plannedRisk: { mode: 'x' } });
  const result = validateData(document_);
  assert.equal(result.ok, false);
  assert.ok(result.errors.includes('trades[0].state'));
  assert.ok(result.errors.includes('trades[0].plannedRisk'));
  assert.ok(result.errors.includes('trades[0].requiredFields'));
  assert.ok(result.errors.includes('trades[0].checklist'));

  const undated = createDefaultData();
  undated.trades.push({ ...completeDraft(), state: 'approved', planDecidedAt: null });
  assert.ok(validateData(undated).errors.includes('trades[0].planDecidedAt'));

  const notAnArray = createDefaultData();
  notAnArray.trades = {};
  assert.ok(validateData(notAnArray).errors.includes('trades'));
});

test('an import merges plans by id without duplicating or rewriting them', () => {
  const target = createDefaultData();
  const entry = completeDraft();
  target.trades.push(entry);

  const incoming = createDefaultData();
  incoming.trades.push({ ...entry, setup: 'نسخه‌ی وارد‌شده' });
  const second = createTradeEntry({ date: '2026-12-17' }, { now: NOW });
  incoming.trades.push(second);

  const result = mergeEvents(target, incoming);
  assert.equal(result.added, 0);
  assert.equal(target.trades.length, 2, 'the existing plan is not duplicated');
  assert.equal(target.trades[0].setup, entry.setup, 'an existing plan is not rewritten by an import');
  assert.equal(target.trades[1].id, second.id);

  const exported = importDocument(JSON.stringify({ format: 'shavin-calendar', data: target }));
  assert.equal(exported.data.trades.length, 2);
});

test('the cap is reported instead of being exceeded silently', () => {
  const document_ = createDefaultData();
  for (let index = 0; index < TRADE_ENTRIES_MAX + 3; index += 1) {
    document_.trades.push({ ...createTradeEntry({ date: '2026-12-16' }, { now: NOW }), id: `trade_${index}` });
  }
  const repaired = upgradeData(document_);
  assert.equal(repaired.trades.length, TRADE_ENTRIES_MAX);
  assert.equal(repaired.meta.invalidTradeEntries.length, 3);
  assert.equal(repaired.meta.invalidTradeEntries[0].reason, 'trade-over-limit');
});

test('the list helpers order plans and count states', () => {
  const older = skipTradePlan(createTradeEntry({ date: '2026-12-15' }, { now: NOW }), { now: NOW });
  const newer = updateTradeEntry(createTradeEntry({ date: '2026-12-16' }, { now: NOW }), { setup: 'تازه' }, { now: LATER });
  const list = [older, newer];

  assert.deepEqual(sortedTradeEntries(list).map((entry) => entry.id), [newer.id, older.id]);
  assert.deepEqual(sortedTradeEntries(list, { includeDecided: false }).map((entry) => entry.id), [newer.id]);
  assert.deepEqual(tradeEntryCounts(list), { total: 2, draft: 1, approved: 0, skipped: 1 });
  assert.equal(tradeStateLabelKey('approved'), 'tradeStateApproved');
  assert.equal(tradeStateLabelKey('nope'), 'tradeStateDraft');
  assert.equal(tradeFieldLabelKey('plannedRisk'), 'tradeFieldRisk');
  assert.equal(tradeChecklistLabelKey({ id: 'chk_risk', label: '' }), 'tradeChecklistRisk');
  assert.equal(tradeChecklistLabelKey({ id: 'chk_risk', label: 'متن من' }), null);
  assert.equal(tradeChecklistLabelKey({ id: 'chk_custom', label: '' }), null);
});

test('every label key exists in both locales and no string recommends a direction', () => {
  const keys = [
    'trades', 'tradesTitle', 'tradesIntro', 'tradeFormTitle',
    ...Object.values(TRADE_FIELD_LABEL_KEYS),
    ...Object.values(TRADE_STATE_LABEL_KEYS),
    ...Object.values(TRADE_DEFAULT_CHECKLIST_KEYS),
    'tradeChecklistTitle', 'tradeChecklistEmpty', 'tradeChecklistItemFallback', 'tradeChecklistRequired',
    'tradeRiskPercent', 'tradeRiskAmount', 'tradeRiskValue', 'tradeSession', 'tradeSessionNone',
    'tradeSessionMissing', 'tradeCompleteness', 'tradeMissingFields', 'tradeUnchecked', 'tradeComplete',
    'tradeIncomplete', 'tradeApprove', 'tradeApproveConfirm', 'tradeApproveConfirmOk', 'tradeApproved',
    'tradeSkip', 'tradeSkipConfirm', 'tradeSkipConfirmOk', 'tradeSkipped', 'tradeSaveState',
    'tradeDraftSaved', 'tradeNewPlan', 'tradeReadOnly', 'tradeFull', 'tradeTextTooLong',
    'tradeTemplateTitle', 'tradeTemplateIntro', 'tradeTemplateRequiredFields', 'tradeTemplateChecklist',
    'tradeTemplateAddPlaceholder', 'tradeTemplateAdd', 'tradeTemplateRemove', 'tradeTemplateItemLabel',
    'tradeTemplateItemRequired', 'tradeTemplateEmptyLabel', 'tradeTemplateSaved', 'tradeListTitle',
    'tradeListEmpty', 'tradeListCount', 'tradePlanDate', 'tradeDecidedAt', 'tradeEditDraft',
    'tradeNoRisk', 'tradeRiskLabel'
  ];
  for (const key of keys) {
    assert.equal(typeof STRINGS.fa[key], 'string', `fa.${key}`);
    assert.equal(typeof STRINGS.en[key], 'string', `en.${key}`);
  }
  const tradeStrings = Object.entries(STRINGS)
    .flatMap(([locale, strings]) => Object.entries(strings)
      .filter(([key]) => key.startsWith('trade'))
      .map(([key, value]) => [`${locale}.${key}`, value]));
  for (const [name, value] of tradeStrings) {
    for (const term of ['خرید', 'فروش', 'بخر', 'بفروش', 'buy', 'sell']) {
      assert.equal(value.toLowerCase().includes(term.toLowerCase()), false, `${name} does not say "${term}"`);
    }
  }
});
