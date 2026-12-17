// Pre-trade plan contract (P6-02 / TRD-02): the form holds the setup, the entry
// rationale, the invalidation condition, the planned risk and a checklist the
// user defines; an incomplete draft is a valid saved record; the plan decision
// is recorded on the same record; the template is editable; and the record has
// no field that could carry a buy/sell recommendation (ADR-010).  Storage stays
// additive: a v3 document without the section keeps loading, `schemaVersion`
// needs no migration step of its own (P8-02 owns the version).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TRADE_FIELDS, TRADE_STATES, TRADE_RISK_MODES, TRADE_TEXT_MAX, TRADE_SETUP_MAX,
  TRADE_CHECKLIST_MAX_ITEMS, TRADE_ENTRIES_MAX, TRADE_DEFAULT_CHECKLIST_KEYS,
  TRADE_FIELD_LABEL_KEYS, TRADE_STATE_LABEL_KEYS,
  TRADE_PNL_UNITS, TRADE_OUTCOMES, TRADE_ADHERENCE_LEVELS, TRADE_POST_TRADE_TEXT_MAX,
  TRADE_OUTCOME_LABEL_KEYS, TRADE_PNL_UNIT_LABEL_KEYS, TRADE_ADHERENCE_LABEL_KEYS,
  TRADE_RULES_MAX, TRADE_RULE_TEXT_MAX, TRADE_RULE_REASON_MAX, TRADE_RULE_STATUSES,
  TRADE_RULE_STATUS_LABEL_KEYS, TRADE_TEMPLATE_VERSION_DEFAULT,
  defaultTradeTemplate, normalizeTradeTemplate, normalizeTradeEntry, createTradeEntry,
  updateTradeEntry, applyTradeTemplate, approveTradePlan, skipTradePlan, tradePlanStatus,
  sortedTradeEntries, tradeEntryCounts, isTradeDecided, tradeStateLabelKey, tradeFieldLabelKey,
  tradeChecklistLabelKey, recordTradeOutcome, tradeOutcomeStatus, tradePostTradeErrors,
  isTradePostTradeEditable, tradeOutcomeLabelKey, tradePnlUnitLabelKey, tradeAdherenceLabelKey,
  evaluateTradeRules, tradeRuleStatusLabelKey, tradeRuleErrors
} from '../src/ShavinCalendar.App/Web/js/core/trade-journal.js';
import {
  attachmentState, attachmentStateMap
} from '../src/ShavinCalendar.App/Web/js/core/attachments.js';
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

test('the section is additive: a v3 document still loads and a damaged plan is quarantined', () => {
  const document_ = createDefaultData();
  assert.deepEqual(document_.trades, []);
  assert.deepEqual(document_.preferences.tradeTemplate, defaultTradeTemplate());
  assert.equal(document_.schemaVersion, SCHEMA_VERSION);

  const entry = completeDraft();
  document_.trades.push(entry);
  const json = serializeData(document_);
  const restored = parseDataJson(json);
  assert.equal(restored.schemaVersion, SCHEMA_VERSION);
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
    'tradeNoRisk', 'tradeRiskLabel',
    ...Object.values(TRADE_OUTCOME_LABEL_KEYS),
    ...Object.values(TRADE_PNL_UNIT_LABEL_KEYS),
    ...Object.values(TRADE_ADHERENCE_LABEL_KEYS),
    'tradeOutcomeTitle', 'tradeOutcomeIntro', 'tradeOutcomePlanSummary', 'tradeOutcomePlanRisk',
    'tradeOutcomeChecklist', 'tradeOutcomeResult', 'tradeOutcomeNone', 'tradePnl', 'tradePnlValue',
    'tradePnlNone', 'tradePnlLabel', 'tradePnlInvalid', 'tradeExitReason', 'tradeExitReasonHint',
    'tradeAdherence', 'tradeOutcomeAdherence', 'tradeLessons', 'tradeLessonsHint', 'tradeChart',
    'tradeChartAdd', 'tradeChartReplace', 'tradeChartRemove', 'tradeChartNone', 'tradeChartAttached',
    'tradeChartStoredHint', 'tradeOutcomeSave', 'tradeOutcomeSaved', 'tradeOutcomeSaveFailed',
    'tradeOutcomeRecorded', 'tradeOutcomeOpen', 'tradeOutcomeEdit', 'tradeOutcomeNoPnl',
    'tradeOutcomeAttachmentCount', 'tradeOutcomeNeedsPlan',
    ...Object.values(TRADE_RULE_STATUS_LABEL_KEYS),
    'tradeRulesTitle', 'tradeRulesIntro', 'tradeRulesEmpty', 'tradeRulesCount', 'tradeRuleText',
    'tradeRuleAddPlaceholder', 'tradeRuleAdd', 'tradeRuleRemove', 'tradeRuleEmptyText',
    'tradeTemplateVersion', 'tradeRulesSnapshot', 'tradeRulesSnapshotNoVersion',
    'tradeRuleReviewTitle', 'tradeRuleReviewIntro', 'tradeRuleStatus', 'tradeRuleReason',
    'tradeRuleReasonHint', 'tradeRuleSummaryFollowed', 'tradeRuleSummaryViolated',
    'tradeRuleSummaryNotCompleted', 'tradeRuleSummaryUnreviewed'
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

// ---------- post-trade outcome (P6-03 / TRD-03) ----------

function approvedPlan() {
  return approveTradePlan(completeDraft(), { now: LATER });
}

const CHART_SHA = 'a'.repeat(64);
const CHART_STORE_ID = `att_${'c'.repeat(32)}`;

function chartAttachment(overrides = {}) {
  return {
    id: 'att_chart',
    type: 'image',
    name: 'نمودار ورود.png',
    storedId: CHART_STORE_ID,
    extension: '.png',
    mime: 'image/png',
    sizeBytes: 2048,
    sha256: CHART_SHA,
    url: null,
    addedAt: '2026-12-16T11:00:00.000Z',
    ...overrides
  };
}

test('a recorded outcome sits on the approved record and leaves the pre-trade plan untouched', () => {
  const approved = approvedPlan();
  const before = clone(approved);
  const recorded = recordTradeOutcome(approved, {
    outcome: 'win',
    pnl: { unit: 'r', value: 2.5 },
    exitReason: 'به سقف مقاومت رسید و حجم فروکش کرد.',
    adherence: 'full',
    lessons: 'حد ضرر را دیر جابه‌جا کردم.'
  }, { now: '2026-12-16T12:00:00.000Z' });

  assert.equal(recorded.id, approved.id, 'the outcome is written on the same record');
  assert.equal(recorded.state, 'approved', 'the plan decision is not re-decided');
  assert.equal(recorded.planDecidedAt, approved.planDecidedAt);
  for (const key of ['setup', 'rationale', 'invalidation', 'plannedRisk', 'requiredFields',
    'checklist', 'date', 'sessionId', 'createdAt']) {
    assert.deepEqual(recorded[key], before[key], `${key} is unchanged by the post-trade record`);
  }
  assert.deepEqual(recorded.postTrade.pnl, { unit: 'r', value: 2.5 });
  assert.equal(recorded.postTrade.outcome, 'win');
  assert.equal(recorded.postTrade.adherence, 'full');
  assert.equal(recorded.postTrade.exitReason, 'به سقف مقاومت رسید و حجم فروکش کرد.');
  assert.equal(recorded.postTrade.lessons, 'حد ضرر را دیر جابه‌جا کردم.');
  assert.equal(recorded.postTrade.closedAt, '2026-12-16T12:00:00.000Z');

  // A later edit keeps the first moment and everything else the user wrote.
  const edited = recordTradeOutcome(recorded, { lessons: 'آموخته‌ی دوم' },
    { now: '2026-12-16T13:00:00.000Z' });
  assert.equal(edited.postTrade.closedAt, recorded.postTrade.closedAt, 'the closing moment is stamped once');
  assert.equal(edited.postTrade.exitReason, recorded.postTrade.exitReason);
  assert.equal(edited.postTrade.lessons, 'آموخته‌ی دوم');
  assert.deepEqual(edited.checklist, before.checklist, 'the original checklist is never dropped');

  const status = tradeOutcomeStatus(edited);
  assert.equal(status.recorded, true);
  assert.equal(status.editable, true);
  assert.equal(status.hasPnl, true);
  assert.equal(status.outcome, 'win');
  assert.equal(tradeOutcomeStatus(approved).recorded, false);

  // A patch wrapped in `{ postTrade }` is unwrapped, so a caller cannot lose
  // the outcome by wrapping it once too often.
  const wrapped = recordTradeOutcome(approved, { postTrade: { outcome: 'loss' } }, { now: LATER });
  assert.equal(wrapped.postTrade.outcome, 'loss');
  assert.equal(wrapped.postTrade.pnl.value, null);
});

test('an outcome is refused for a draft or an abandoned plan', () => {
  const draft = completeDraft();
  assert.throws(() => recordTradeOutcome(draft, { outcome: 'win' }), (error) => {
    assert.equal(error.code, 'trade-not-approved');
    return true;
  });
  const skipped = skipTradePlan(createTradeEntry({ date: '2026-12-16' }, { now: NOW }), { now: LATER });
  assert.throws(() => recordTradeOutcome(skipped, { outcome: 'loss' }), (error) => {
    assert.equal(error.code, 'trade-not-approved');
    return true;
  });
  assert.equal(isTradePostTradeEditable(draft), false);
  assert.equal(isTradePostTradeEditable(skipped), false);
  assert.equal(isTradePostTradeEditable(approvedPlan()), true);
});

test('profit/loss is stored with an explicit unit and is never guessed', () => {
  const approved = approvedPlan();
  const loss = recordTradeOutcome(approved, { pnl: { unit: 'sheep', value: -120.5 } }, { now: LATER });
  assert.deepEqual(loss.postTrade.pnl, { unit: 'percent', value: -120.5 },
    'an unknown unit falls back to the documented default, never to "no unit"');

  const amount = recordTradeOutcome(approved, { pnl: { unit: 'amount', value: -120.5 } }, { now: LATER });
  assert.deepEqual(amount.postTrade.pnl, { unit: 'amount', value: -120.5 }, 'a loss is a negative value with its unit');

  const win = recordTradeOutcome(approved, { pnl: { unit: 'percent', value: 250 } }, { now: LATER });
  assert.deepEqual(win.postTrade.pnl, { unit: 'percent', value: 250 }, 'a percentage winner is not capped like the planned risk');

  const notANumber = recordTradeOutcome(approved, { outcome: 'loss', pnl: { unit: 'pip', value: 'many' } }, { now: LATER });
  assert.deepEqual(notANumber.postTrade.pnl, { unit: 'pip', value: null }, 'an unusable figure is "not recorded"');
  const huge = recordTradeOutcome(approved, { outcome: 'loss', pnl: { unit: 'pip', value: 1e12 } }, { now: LATER });
  assert.equal(huge.postTrade.pnl.value, null);

  assert.deepEqual([...TRADE_PNL_UNITS], ['percent', 'amount', 'pip', 'r']);
  assert.deepEqual([...TRADE_OUTCOMES], ['win', 'loss', 'breakeven']);
  assert.deepEqual([...TRADE_ADHERENCE_LEVELS], ['full', 'partial', 'none']);
  assert.equal(tradeOutcomeLabelKey('win'), 'tradeOutcomeWin');
  assert.equal(tradeOutcomeLabelKey('nope'), null);
  assert.equal(tradePnlUnitLabelKey('pip'), 'tradePnlPip');
  assert.equal(tradePnlUnitLabelKey('nope'), 'tradePnlPercent');
  assert.equal(tradeAdherenceLabelKey('partial'), 'tradeAdherencePartial');
});

test('a chart is a reference to the managed local copy, never a path', () => {
  const approved = approvedPlan();
  const recorded = recordTradeOutcome(approved, {
    outcome: 'win',
    chartAttachmentId: 'att_chart',
    attachments: [chartAttachment({ path: 'C:\\Users\\me\\chart.png' })]
  }, { now: LATER });

  const status = tradeOutcomeStatus(recorded);
  assert.equal(status.chart.id, 'att_chart', 'the chart is one image attachment of the record');
  assert.equal(status.chart.storedId, CHART_STORE_ID, 'the document keeps the store id only');
  assert.equal(status.chart.name, 'نمودار ورود.png', 'a Unicode name is kept verbatim');
  assert.equal(status.chart.sha256, CHART_SHA, 'the integrity digest is kept');
  assert.equal(Object.hasOwn(status.chart, 'path'), false, 'a path is never stored');
  assert.equal(JSON.stringify(recorded).includes('Users'), false);

  const missingChart = recordTradeOutcome(approved, {
    outcome: 'win', chartAttachmentId: 'att_missing', attachments: [chartAttachment()]
  }, { now: LATER });
  assert.equal(tradeOutcomeStatus(missingChart).chart, null, 'an id that is not in the list is not a chart');

  const link = {
    id: 'att_link', type: 'link', name: 'سند', storedId: null, extension: '', mime: '',
    sizeBytes: 0, sha256: null, url: 'https://example.com/a', addedAt: null
  };
  const linked = recordTradeOutcome(approved, {
    outcome: 'win', chartAttachmentId: 'att_link', attachments: [link]
  }, { now: LATER });
  assert.equal(tradeOutcomeStatus(linked).chart, null, 'a link is metadata, not a chart image');
  assert.equal(tradeOutcomeStatus(linked).attachments.length, 1, 'the link itself is still kept');
});

test('a missing or changed copy is reported after a restore, never hidden', () => {
  const document_ = createDefaultData();
  const recorded = recordTradeOutcome(approvedPlan(), {
    outcome: 'loss',
    pnl: { unit: 'percent', value: -1.2 },
    chartAttachmentId: 'att_chart',
    attachments: [chartAttachment()]
  }, { now: LATER });
  document_.trades.push(recorded);

  const restored = parseDataJson(serializeData(document_));
  const entry = restored.trades[0];
  assert.equal(restored.schemaVersion, SCHEMA_VERSION, 'the outcome stayed additive inside the current schema');
  assert.equal(entry.postTrade.attachments[0].sha256, CHART_SHA, 'the integrity digest survives the round-trip');
  assert.equal(entry.postTrade.attachments[0].name, 'نمودار ورود.png');
  assert.deepEqual(entry.postTrade.pnl, { unit: 'percent', value: -1.2 });
  assert.equal(entry.postTrade.chartAttachmentId, 'att_chart', 'the reference is kept so a re-pick is possible');

  const missing = attachmentStateMap([{ storedId: CHART_STORE_ID, state: 'missing' }]);
  assert.equal(attachmentState(entry.postTrade.attachments[0], missing), 'missing');
  const changed = attachmentStateMap([{ storedId: CHART_STORE_ID, state: 'changed' }]);
  assert.equal(attachmentState(entry.postTrade.attachments[0], changed), 'changed');
  assert.equal(attachmentState(entry.postTrade.attachments[0], new Map()), 'unknown',
    'an unanswered status is unknown, not ok');
  assert.deepEqual(validateData(restored).errors, [], 'a document with a missing copy is still valid to save');
});

test('an untouched outcome is omitted so an older record keeps its exact shape', () => {
  const entry = completeDraft();
  assert.equal(Object.hasOwn(entry, 'postTrade'), false, 'a plan without an outcome has no outcome key');
  assert.deepEqual(Object.keys(entry).sort(), [
    'checklist', 'createdAt', 'date', 'id', 'invalidation', 'planDecidedAt', 'plannedRisk',
    'rationale', 'requiredFields', 'sessionId', 'setup', 'state', 'templateVersion', 'updatedAt'
  ]);

  const recorded = recordTradeOutcome(approvedPlan(), { outcome: 'breakeven' }, { now: LATER });
  assert.equal(Object.hasOwn(recorded, 'postTrade'), true);

  const cleared = recordTradeOutcome(recorded, {
    outcome: null, pnl: { unit: 'percent', value: null }, exitReason: '', adherence: null,
    lessons: '', chartAttachmentId: null, attachments: []
  }, { now: LATER });
  assert.equal(Object.hasOwn(cleared, 'postTrade'), false, 'clearing every field removes the empty section');
});

test('the writer refuses an outcome the page cannot render', () => {
  const document_ = createDefaultData();
  document_.trades.push({
    ...approvedPlan(),
    postTrade: {
      outcome: 'maybe',
      pnl: { unit: 'sheep', value: 'many' },
      adherence: 'always',
      exitReason: 5,
      lessons: 'x'.repeat(TRADE_POST_TRADE_TEXT_MAX + 1),
      chartAttachmentId: 'att_nope',
      attachments: [{ id: 'att_bad', type: 'file', name: 'a.pdf' }]
    }
  });
  const result = validateData(document_);
  assert.equal(result.ok, false);
  for (const error of [
    'trades[0].postTrade.outcome', 'trades[0].postTrade.pnl.unit', 'trades[0].postTrade.pnl.value',
    'trades[0].postTrade.adherence', 'trades[0].postTrade.exitReason', 'trades[0].postTrade.lessons',
    'trades[0].postTrade.chartAttachmentId', 'trades[0].postTrade.attachments[0].storedId'
  ]) {
    assert.ok(result.errors.includes(error), `missing ${error}`);
  }

  const notObject = createDefaultData();
  notObject.trades.push({ ...approvedPlan(), postTrade: 'nope' });
  assert.ok(validateData(notObject).errors.includes('trades[0].postTrade'));

  assert.deepEqual(tradePostTradeErrors(undefined), [], 'an absent outcome is valid');
  assert.deepEqual(tradePostTradeErrors(null), []);
});

test('a damaged outcome is quarantined and an import never rewrites a recorded one', () => {
  const document_ = createDefaultData();
  const recorded = recordTradeOutcome(approvedPlan(), {
    outcome: 'win', pnl: { unit: 'r', value: 1.8 }, lessons: 'صبر بیشتر'
  }, { now: LATER });
  document_.trades.push(recorded);

  const damaged = clone(document_);
  damaged.trades.push({
    ...approvedPlan(),
    id: 'trade_bad_outcome',
    postTrade: { outcome: 'win', exitReason: 'x'.repeat(TRADE_POST_TRADE_TEXT_MAX + 1) }
  });
  const repaired = upgradeData(damaged);
  assert.equal(repaired.trades.length, 1, 'only the readable record is kept');
  assert.equal(repaired.meta.invalidTradeEntries.length, 1, 'the damaged outcome is reported, not dropped silently');
  assert.equal(repaired.trades[0].postTrade.lessons, 'صبر بیشتر');

  const target = createDefaultData();
  target.trades.push(recorded);
  const incoming = createDefaultData();
  incoming.trades.push({ ...recorded, postTrade: { ...recorded.postTrade, lessons: 'وارد شده' } });
  mergeEvents(target, incoming);
  assert.equal(target.trades.length, 1, 'the plan is merged by id, never duplicated');
  assert.equal(target.trades[0].postTrade.lessons, 'صبر بیشتر', 'an existing outcome is not rewritten by an import');
});

// ---------- strategy rules (P6-04 / TRD-04) ----------

function rulesTemplate(overrides = {}) {
  return normalizeTradeTemplate({
    version: 7,
    requiredFields: ['setup'],
    checklist: [{ id: 'chk_mine', label: 'ستاپ را با قوانینم تطبیق دادم', required: false }],
    rules: [
      { id: 'rule_trend', text: 'فقط هم‌جهت با روند روزانه وارد می‌شوم.' },
      { id: 'rule_news', text: 'پیش از ورود، خبر مهم امروز را بررسی می‌کنم.' }
    ],
    ...overrides
  });
}

function completeEntry(entry) {
  return updateTradeEntry(entry, {
    setup: 'شکست ساختار',
    rationale: 'دو بار تست شده است.',
    invalidation: 'بسته شدن زیر کف ناحیه.',
    plannedRisk: { mode: 'percent', value: 1 },
    checklist: entry.checklist.map((item) => ({ ...item, checked: true }))
  }, { now: NOW });
}

test('the template is versioned and every rule is the user\'s own text', () => {
  const template = rulesTemplate();
  assert.equal(template.version, 7);
  assert.deepEqual(template.rules.map((rule) => rule.text), [
    'فقط هم‌جهت با روند روزانه وارد می‌شوم.',
    'پیش از ورود، خبر مهم امروز را بررسی می‌کنم.'
  ]);
  assert.equal(defaultTradeTemplate().version, TRADE_TEMPLATE_VERSION_DEFAULT);
  assert.deepEqual(defaultTradeTemplate().rules, [], 'the shipped template suggests no rule');
  assert.equal(createDefaultData().preferences.tradeTemplate.version, 1);

  // Damaged template items are dropped one by one; a broken preference never
  // blocks startup.
  const damaged = normalizeTradeTemplate({
    requiredFields: [],
    version: 0,
    rules: ['nope', { id: 'r1', text: '   ' }, { id: 'r1', text: 'x'.repeat(500) }, { id: 'r1', text: 'دوم' }]
  });
  assert.equal(damaged.version, 1, 'an invalid version falls back to the documented default');
  assert.equal(damaged.rules.length, 2);
  assert.equal(damaged.rules[0].text.length, TRADE_RULE_TEXT_MAX, 'template text is bounded');
  assert.notEqual(damaged.rules[1].id, 'r1', 'a duplicate id is regenerated');

  const many = normalizeTradeTemplate({
    requiredFields: [],
    rules: Array.from({ length: TRADE_RULES_MAX + 5 }, (_, index) => ({ id: `r${index}`, text: `قانون ${index}` }))
  });
  assert.equal(many.rules.length, TRADE_RULES_MAX, 'the rule list is capped');

  const prefs = normalizePreferences({ tradeTemplate: 'broken' });
  assert.deepEqual(prefs.tradeTemplate, defaultTradeTemplate());
});

test('a plan snapshots the template version and rules when it is created', () => {
  const template = rulesTemplate();
  const entry = createTradeEntry({ date: '2026-12-16', template }, { now: NOW });
  assert.equal(entry.templateVersion, 7);
  assert.deepEqual(entry.rules, template.rules);
  assert.notEqual(entry.rules, template.rules, 'the snapshot is a copy, not the live template');
  assert.notEqual(entry.rules[0], template.rules[0]);

  // A draft follows the template; an ordinary edit can never rewrite the
  // snapshot, and a decided record refuses the template outright.
  const edited = rulesTemplate({
    version: 8,
    rules: [{ id: 'rule_trend', text: 'متن تازه‌ی قانون' }]
  });
  const draft = applyTradeTemplate(entry, edited, { now: LATER });
  assert.equal(draft.templateVersion, 8);
  assert.deepEqual(draft.rules, [{ id: 'rule_trend', text: 'متن تازه‌ی قانون' }]);

  const patched = updateTradeEntry(draft, {
    setup: 'ستاپ', rules: [{ id: 'ghost', text: 'قانون جعلی' }], templateVersion: 99
  }, { now: LATER });
  assert.equal(patched.templateVersion, 8, 'an ordinary edit cannot bump the snapshot version');
  assert.deepEqual(patched.rules, draft.rules, 'an ordinary edit cannot rewrite the rule snapshot');

  const approved = approveTradePlan(completeEntry(entry), { now: LATER });
  assert.throws(() => applyTradeTemplate(approved, edited), Error);
});

test('editing the template later never distorts a recorded evaluation', () => {
  const template = rulesTemplate();
  const approved = approveTradePlan(completeEntry(createTradeEntry({ date: '2026-12-16', template }, { now: NOW })),
    { now: LATER });
  const recorded = recordTradeOutcome(approved, {
    outcome: 'win',
    ruleReview: [
      { ruleId: 'rule_trend', status: 'followed', reason: '' },
      { ruleId: 'rule_news', status: 'violated', reason: 'خبر را بررسی نکردم.' }
    ]
  }, { now: LATER });
  const before = clone(recorded);

  // The user later rewrites the template: one rule renamed, one deleted, a new
  // version.  The saved record must still report its own snapshot.
  const edited = rulesTemplate({ version: 12, rules: [{ id: 'rule_trend', text: 'متن کاملاً متفاوت' }] });
  assert.equal(edited.version, 12);

  const reloaded = normalizeTradeEntry(recorded);
  assert.deepEqual(reloaded.rules, before.rules);
  assert.equal(reloaded.templateVersion, 7);

  const evaluation = evaluateTradeRules(reloaded);
  assert.deepEqual(evaluation.items.map((item) => [item.ruleId, item.text, item.status]), [
    ['rule_trend', 'فقط هم‌جهت با روند روزانه وارد می‌شوم.', 'followed'],
    ['rule_news', 'پیش از ورود، خبر مهم امروز را بررسی می‌کنم.', 'violated']
  ]);
  assert.equal(evaluation.items[1].reason, 'خبر را بررسی نکردم.', 'the reason is kept');
  assert.equal(evaluation.templateVersion, 7, 'the historical report keeps the version it was written with');
});

test('the rule evaluation is descriptive and never assumes adherence', () => {
  const template = rulesTemplate();
  const entry = createTradeEntry({ date: '2026-12-16', template }, { now: NOW });
  const fresh = evaluateTradeRules(entry);
  assert.deepEqual(fresh.counts, { total: 2, followed: 0, violated: 0, notCompleted: 0, unreviewed: 2 });
  assert.deepEqual(fresh.items.map((item) => item.status), ['unreviewed', 'unreviewed'],
    'an unrecorded rule is not assumed followed');

  const approved = approveTradePlan(completeEntry(entry), { now: LATER });
  const recorded = recordTradeOutcome(approved, {
    ruleReview: [
      { ruleId: 'rule_news', status: 'not-completed', reason: 'ستاپ هرگز فعال نشد.' },
      { ruleId: 'rule_trend', status: 'followed' }
    ]
  }, { now: LATER });
  const result = evaluateTradeRules(recorded);
  assert.deepEqual(result.counts, { total: 2, followed: 1, violated: 0, notCompleted: 1, unreviewed: 0 });
  assert.equal(result.items[1].reason, 'ستاپ هرگز فعال نشد.', 'the reason travels with its rule');
  assert.equal(result.items[0].reason, '');
  assert.equal(tradeRuleStatusLabelKey('violated'), 'tradeRuleViolated');
  assert.equal(tradeRuleStatusLabelKey('nope'), 'tradeRuleUnreviewed');
  assert.deepEqual([...TRADE_RULE_STATUSES], ['followed', 'violated', 'not-completed']);

  // Nothing the evaluation returns can carry a recommendation.
  const text = JSON.stringify(result);
  for (const term of ['recommendation', 'signal', 'buy', 'sell']) {
    assert.equal(text.includes(term), false, `the evaluation does not carry "${term}"`);
  }
});

test('a rule review cannot rewrite the pre-trade snapshot or name a foreign rule', () => {
  const approved = approveTradePlan(completeEntry(createTradeEntry({ date: '2026-12-16', template: rulesTemplate() },
    { now: NOW })), { now: LATER });

  const recorded = recordTradeOutcome(approved, {
    rules: [{ id: 'ghost', text: 'قانون جعلی' }],
    templateVersion: 99,
    ruleReview: [{ ruleId: 'rule_trend', status: 'violated', reason: 'زود وارد شدم.' }]
  }, { now: LATER });
  assert.deepEqual(recorded.rules, approved.rules, 'a post-trade patch cannot rewrite the rules');
  assert.equal(recorded.templateVersion, approved.templateVersion);

  assert.throws(() => recordTradeOutcome(approved, {
    ruleReview: [{ ruleId: 'rule_ghost', status: 'followed' }]
  }, { now: LATER }), RangeError, 'a review of a rule the record does not keep is refused');
  assert.throws(() => recordTradeOutcome(approved, {
    ruleReview: [{ ruleId: 'rule_trend', status: 'maybe' }]
  }, { now: LATER }), RangeError);
  assert.throws(() => recordTradeOutcome(approved, {
    ruleReview: [{ ruleId: 'rule_trend', status: 'violated', reason: 'x'.repeat(TRADE_RULE_REASON_MAX + 1) }]
  }, { now: LATER }), RangeError, 'an over-long reason is refused instead of being cut');
  assert.throws(() => recordTradeOutcome(approved, { ruleReview: 'nope' }, { now: LATER }), TypeError);
});

test('a damaged rule snapshot is quarantined and the writer refuses an unreadable one', () => {
  const document_ = createDefaultData();
  const entry = createTradeEntry({ date: '2026-12-16', template: rulesTemplate() }, { now: NOW });
  document_.trades.push(entry);
  assert.deepEqual(validateData(document_).errors, []);

  const damaged = clone(document_);
  damaged.trades[0].rules = [{ id: 'rule_trend', text: '' }];
  const repaired = upgradeData(damaged);
  assert.equal(repaired.trades.length, 0, 'the unreadable snapshot is not silently repaired');
  assert.equal(repaired.meta.invalidTradeEntries.length, 1, 'it is reported instead of dropped');

  const duplicated = clone(document_);
  duplicated.trades[0].rules = [
    { id: 'rule_trend', text: 'اول' },
    { id: 'rule_trend', text: 'دوم' }
  ];
  assert.equal(upgradeData(duplicated).meta.invalidTradeEntries.length, 1);

  const badVersion = createDefaultData();
  badVersion.trades.push({ ...entry, templateVersion: 0 });
  assert.ok(validateData(badVersion).errors.includes('trades[0].templateVersion'));

  const foreign = createDefaultData();
  foreign.trades.push({
    ...entry,
    postTrade: { outcome: 'win', ruleReview: [{ ruleId: 'rule_ghost', status: 'followed', reason: '' }] }
  });
  const errors = validateData(foreign).errors;
  assert.ok(errors.includes('trades[0].postTrade.ruleReview[0].ruleId'));

  const badStatus = createDefaultData();
  badStatus.trades.push({
    ...entry,
    postTrade: { outcome: 'win', ruleReview: [{ ruleId: 'rule_trend', status: 'maybe', reason: 5 }] }
  });
  const statusErrors = validateData(badStatus).errors;
  assert.ok(statusErrors.includes('trades[0].postTrade.ruleReview[0].status'));
  assert.ok(statusErrors.includes('trades[0].postTrade.ruleReview[0].reason'));

  assert.deepEqual(tradeRuleErrors(entry, 'trade'), [], 'a readable snapshot has no errors');
  assert.deepEqual(tradeRuleErrors({ id: 'x' }, 'trade'), [], 'a legacy record without rules is valid');
});

test('rules and their review survive a round-trip and an import never rewrites them', () => {
  const document_ = createDefaultData();
  const approved = approveTradePlan(completeEntry(createTradeEntry({
    date: '2026-12-16', template: rulesTemplate()
  }, { now: NOW })), { now: LATER });
  const recorded = recordTradeOutcome(approved, {
    outcome: 'breakeven',
    ruleReview: [{ ruleId: 'rule_trend', status: 'followed', reason: '' }]
  }, { now: LATER });
  document_.trades.push(recorded);

  const restored = parseDataJson(serializeData(document_));
  assert.equal(restored.schemaVersion, SCHEMA_VERSION, 'strategy rules stayed additive inside the current schema');
  assert.equal(restored.trades[0].templateVersion, 7);
  assert.deepEqual(restored.trades[0].rules, recorded.rules);
  assert.deepEqual(restored.trades[0].postTrade.ruleReview, recorded.postTrade.ruleReview);
  assert.deepEqual(evaluateTradeRules(restored.trades[0]), evaluateTradeRules(recorded));

  const target = createDefaultData();
  target.trades.push(recorded);
  const incoming = createDefaultData();
  incoming.trades.push({
    ...recorded,
    rules: [{ id: 'rule_trend', text: 'نسخه‌ی واردشده' }],
    templateVersion: 50,
    postTrade: { ...recorded.postTrade, ruleReview: [{ ruleId: 'rule_trend', status: 'violated', reason: 'واردشده' }] }
  });
  mergeEvents(target, incoming);
  assert.equal(target.trades.length, 1);
  assert.deepEqual(target.trades[0].rules, recorded.rules, 'an import never rewrites the snapshot');
  assert.equal(target.trades[0].templateVersion, 7);
  assert.deepEqual(target.trades[0].postTrade.ruleReview, recorded.postTrade.ruleReview);
});

test('a legacy record without a rule snapshot loads unchanged and reports no version', () => {
  const legacy = {
    id: 'trade_legacy',
    state: 'draft',
    date: '2026-12-15',
    setup: 'قدیمی',
    requiredFields: [...TRADE_FIELDS],
    checklist: [],
    plannedRisk: { mode: 'percent', value: null },
    planDecidedAt: null,
    createdAt: NOW,
    updatedAt: NOW
  };
  const document_ = createDefaultData();
  document_.trades.push(legacy);
  const restored = parseDataJson(serializeData(document_));
  const entry = restored.trades[0];
  assert.equal(Object.hasOwn(entry, 'rules'), false, 'no rule key is invented');
  assert.equal(Object.hasOwn(entry, 'templateVersion'), false, 'no version is invented');
  const evaluation = evaluateTradeRules(entry);
  assert.deepEqual(evaluation.items, []);
  assert.equal(evaluation.templateVersion, null, 'an unknown version stays unknown, not 1');
  assert.deepEqual(validateData(restored).errors, []);
});
