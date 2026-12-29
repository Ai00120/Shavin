// Pre-trade plan (P6-02 / TRD-02).  A trade entry is the user's own written
// plan for one trade: the setup they see, why they would enter, the condition
// that invalidates the idea, the risk they are willing to take and a checklist
// they define.  It is not a market opinion: this module reads no price, scores
// no setup, recommends no direction and writes nothing.  The record has no
// buy/sell/signal field at all (ADR-010), and `normalizeTradeEntry` rebuilds
// every entry from its declared keys only, so an advice field can never survive
// a load, a merge or an import.
//
// Strategy rules (P6-04 / TRD-04) extend that same template with a user-written
// rule list and a monotonic `version`.  A new plan snapshots the version and the
// rules it was judged against, so editing the template later never changes what
// an earlier record says.  After the trade the user records, per rule, whether
// it was followed, violated or not completed, with an optional reason.  The
// evaluation is descriptive only: it never scores a setup and never recommends.
//
// The document section is additive and optional (`trades`), and the checklist
// template is an additive preference key (`tradeTemplate`), so schema v3 stays
// v3 and a document written before this existed loads with an empty list and
// the default template (ADR-003).
import { isValidISO } from './civil.js';
import { generateId } from './model.js';
import { attachmentListErrors, normalizeAttachments } from './attachments.js';
import { isRecordDeleted, markRecordDeleted, normalizeDeletedAt, restoreRecord } from './record-lifecycle.js';

export const TRADE_ENTRIES_MAX = 200;
export const TRADE_SETUP_MAX = 120;
export const TRADE_TEXT_MAX = 2000;
export const TRADE_CHECKLIST_MAX_ITEMS = 30;
export const TRADE_CHECKLIST_LABEL_MAX = 120;
export const TRADE_RISK_MAX = 1_000_000_000;
export const TRADE_ID_MAX = 120;
export const TRADE_ID_PREFIX = 'trade';
export const TRADE_CHECKLIST_ID_PREFIX = 'chk';

export const TRADE_RISK_MODES = Object.freeze(['percent', 'amount']);
export const TRADE_RISK_DEFAULT_MODE = 'percent';
export const TRADE_STATES = Object.freeze(['draft', 'approved', 'skipped']);

// Shared references (P6-06 / TRD-06).  A plan may point at the calendar records
// of its own day: an event, a task or that day's note.  A link is a reference
// (kind + id), never a copy (ADR-002), so editing the event never rewrites the
// journal and a deleted target stays a reportable edge instead of silent text.
export const TRADE_LINK_KINDS = Object.freeze(['event', 'task', 'note']);
export const TRADE_LINKS_MAX = 8;
export const TRADE_LINK_ID_MAX = 200;

// Strategy rules (P6-04 / TRD-04).  The rules are written by the user; the
// template version starts at 1 and is bumped by the settings layer on every
// template edit, so a plan can name the exact revision it was measured against.
export const TRADE_RULES_MAX = 20;
export const TRADE_RULE_TEXT_MAX = 300;
export const TRADE_RULE_REASON_MAX = 500;
export const TRADE_RULE_ID_MAX = 64;
export const TRADE_RULE_ID_PREFIX = 'rule';
export const TRADE_TEMPLATE_VERSION_DEFAULT = 1;
export const TRADE_RULE_STATUSES = Object.freeze(['followed', 'violated', 'not-completed']);
export const TRADE_RULE_UNREVIEWED = 'unreviewed';

export const TRADE_RULE_STATUS_LABEL_KEYS = Object.freeze({
  followed: 'tradeRuleFollowed',
  violated: 'tradeRuleViolated',
  'not-completed': 'tradeRuleNotCompleted',
  unreviewed: 'tradeRuleUnreviewed'
});

// Post-trade outcome (P6-03 / TRD-03).  The result is what the user says
// happened, never something this module derives: a profit/loss figure is only
// ever the number the user typed together with the unit they picked, so no
// amount is silently read as a percentage or the other way round.
export const TRADE_PNL_UNITS = Object.freeze(['percent', 'amount', 'pip', 'r']);
export const TRADE_PNL_DEFAULT_UNIT = 'percent';
export const TRADE_PNL_MAX = 1_000_000_000;
export const TRADE_OUTCOMES = Object.freeze(['win', 'loss', 'breakeven']);
export const TRADE_ADHERENCE_LEVELS = Object.freeze(['full', 'partial', 'none']);
export const TRADE_POST_TRADE_TEXT_MAX = 2000;

export const TRADE_OUTCOME_LABEL_KEYS = Object.freeze({
  win: 'tradeOutcomeWin',
  loss: 'tradeOutcomeLoss',
  breakeven: 'tradeOutcomeBreakeven'
});

export const TRADE_PNL_UNIT_LABEL_KEYS = Object.freeze({
  percent: 'tradePnlPercent',
  amount: 'tradePnlAmount',
  pip: 'tradePnlPip',
  r: 'tradePnlR'
});

export const TRADE_ADHERENCE_LABEL_KEYS = Object.freeze({
  full: 'tradeAdherenceFull',
  partial: 'tradeAdherencePartial',
  none: 'tradeAdherenceNone'
});

/** The post-trade keys a patch may touch; nothing pre-trade is in this list. */
export const TRADE_POST_TRADE_KEYS = Object.freeze([
  'outcome', 'pnl', 'exitReason', 'adherence', 'lessons',
  'ruleReview', 'chartAttachmentId', 'attachments', 'closedAt', 'recordedAt'
]);

export const TRADE_LINK_LABEL_KEYS = Object.freeze({
  event: 'tradeLinkEvent',
  task: 'tradeLinkTask',
  note: 'tradeLinkNote'
});

const PRE_TRADE_KEYS = Object.freeze([
  'id', 'state', 'date', 'sessionId', 'setup', 'rationale', 'invalidation',
  'plannedRisk', 'requiredFields', 'checklist', 'templateVersion', 'rules',
  'planDecidedAt', 'createdAt'
]);

/** The form fields.  `plannedRisk` is the only non-text one. */
export const TRADE_FIELDS = Object.freeze(['setup', 'rationale', 'invalidation', 'plannedRisk']);

export const TRADE_FIELD_LABEL_KEYS = Object.freeze({
  setup: 'tradeFieldSetup',
  rationale: 'tradeFieldRationale',
  invalidation: 'tradeFieldInvalidation',
  plannedRisk: 'tradeFieldRisk'
});

export const TRADE_STATE_LABEL_KEYS = Object.freeze({
  draft: 'tradeStateDraft',
  approved: 'tradeStateApproved',
  skipped: 'tradeStateSkipped'
});

// A default item carries no text of its own: its label is a string key, so the
// shipped checklist follows the UI locale.  A renamed item stores the user's
// text in `label` and that text always wins.
export const TRADE_DEFAULT_CHECKLIST_KEYS = Object.freeze({
  chk_setup_match: 'tradeChecklistSetupMatch',
  chk_invalidation: 'tradeChecklistInvalidation',
  chk_risk: 'tradeChecklistRisk',
  chk_news: 'tradeChecklistNews'
});

/** The documented default template: every field required, four process checks. */
export function defaultTradeTemplate() {
  return {
    version: TRADE_TEMPLATE_VERSION_DEFAULT,
    requiredFields: [...TRADE_FIELDS],
    checklist: [
      { id: 'chk_setup_match', label: '', required: true },
      { id: 'chk_invalidation', label: '', required: true },
      { id: 'chk_risk', label: '', required: true },
      { id: 'chk_news', label: '', required: false }
    ],
    rules: []
  };
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isTimestamp(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && !Number.isNaN(Date.parse(value));
}

function nowOf(context) {
  return context.now || new Date().toISOString();
}

function textOf(value, max, name) {
  if (value == null) return '';
  if (typeof value !== 'string') throw new TypeError(`Trade ${name} must be text`);
  // User text is stored verbatim (Persian, ZWNJ, newlines); an over-long value
  // is refused instead of being cut, because a cut-off plan is lost content.
  if (value.length > max) throw new RangeError(`Trade ${name} is too long`);
  return value;
}

function normalizeChecklist(list, withChecked) {
  const items = [];
  const seen = new Set();
  for (const raw of Array.isArray(list) ? list : []) {
    if (!isObject(raw)) continue;
    let id = typeof raw.id === 'string' ? raw.id.trim().slice(0, 64) : '';
    if (!id || seen.has(id)) id = generateId(TRADE_CHECKLIST_ID_PREFIX);
    seen.add(id);
    const item = {
      id,
      label: typeof raw.label === 'string' ? raw.label.slice(0, TRADE_CHECKLIST_LABEL_MAX) : '',
      required: raw.required === true
    };
    if (withChecked) item.checked = raw.checked === true;
    items.push(item);
    if (items.length >= TRADE_CHECKLIST_MAX_ITEMS) break;
  }
  return items;
}

function normalizeTradeLinks(links) {
  if (!Array.isArray(links)) return [];
  const out = [];
  const seen = new Set();
  for (const raw of links) {
    const kind = raw?.kind;
    const id = String(raw?.id ?? '').trim().slice(0, TRADE_LINK_ID_MAX);
    if (!TRADE_LINK_KINDS.includes(kind) || !id) continue;
    const key = `${kind}:${id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ kind, id });
    if (out.length >= TRADE_LINKS_MAX) break;
  }
  return out;
}

function normalizeRequiredFields(value, fallback) {
  if (!Array.isArray(value)) return [...fallback];
  // An empty list is a valid user choice: a template that requires nothing.
  return [...new Set(value.filter((field) => TRADE_FIELDS.includes(field)))];
}

/**
 * Template rules are the user's own text.  A damaged item is dropped here so a
 * broken preference never blocks startup; the entry snapshot below is strict
 * instead, because silently dropping a rule from a saved record would rewrite
 * the history the record is supposed to keep.
 */
function normalizeTemplateRules(list) {
  const rules = [];
  const seen = new Set();
  for (const raw of Array.isArray(list) ? list : []) {
    if (!isObject(raw)) continue;
    const text = typeof raw.text === 'string' ? raw.text.slice(0, TRADE_RULE_TEXT_MAX) : '';
    if (!text.trim()) continue;
    let id = typeof raw.id === 'string' ? raw.id.trim().slice(0, TRADE_RULE_ID_MAX) : '';
    if (!id || seen.has(id)) id = generateId(TRADE_RULE_ID_PREFIX);
    seen.add(id);
    rules.push({ id, text });
    if (rules.length >= TRADE_RULES_MAX) break;
  }
  return rules;
}

function normalizeTemplateVersion(value) {
  return Number.isInteger(value) && value >= 1 && value <= Number.MAX_SAFE_INTEGER
    ? value
    : TRADE_TEMPLATE_VERSION_DEFAULT;
}

function normalizeRuleSnapshot(value) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new TypeError('Trade rules snapshot must be an array');
  if (value.length > TRADE_RULES_MAX) throw new RangeError('Trade rules snapshot is too long');
  const seen = new Set();
  const rules = [];
  for (const raw of value) {
    if (!isObject(raw)) throw new TypeError('Trade rule snapshot must be an object');
    const id = typeof raw.id === 'string' ? raw.id.trim() : '';
    if (!id || id.length > TRADE_RULE_ID_MAX) throw new RangeError('Trade rule id is invalid');
    if (seen.has(id)) throw new RangeError('Trade rule id is duplicated');
    seen.add(id);
    const text = textOf(raw.text, TRADE_RULE_TEXT_MAX, 'rule');
    if (!text.trim()) throw new RangeError('Trade rule text is empty');
    rules.push({ id, text });
  }
  return rules.length ? rules : undefined;
}

function normalizeRuleReview(value, rules) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new TypeError('Trade rule review must be an array');
  const known = new Set(rules.map((rule) => rule.id));
  const seen = new Set();
  const review = [];
  for (const raw of value) {
    if (!isObject(raw)) throw new TypeError('Trade rule review entry must be an object');
    const ruleId = typeof raw.ruleId === 'string' ? raw.ruleId.trim() : '';
    // A review of a rule that is not in this record's snapshot cannot be shown
    // against the rule the plan kept, so it is refused instead of guessed.
    if (!known.has(ruleId)) throw new RangeError('Trade rule review references an unknown rule');
    if (!TRADE_RULE_STATUSES.includes(raw.status)) throw new RangeError('Trade rule review status is invalid');
    if (seen.has(ruleId)) continue;
    seen.add(ruleId);
    review.push({ ruleId, status: raw.status, reason: textOf(raw.reason, TRADE_RULE_REASON_MAX, 'rule reason') });
  }
  return review.length ? review : undefined;
}

/**
 * Validates the checklist and rule template stored in `preferences.tradeTemplate`.
 * Returns `undefined` when the stored value is unusable, so the settings layer
 * falls back to the documented default instead of blocking startup; a single
 * damaged item is dropped rather than poisoning the whole template.
 */
export function normalizeTradeTemplate(value) {
  if (!isObject(value)) return undefined;
  const hasFields = Array.isArray(value.requiredFields);
  const hasChecklist = Array.isArray(value.checklist);
  if (!hasFields && !hasChecklist) return undefined;
  const defaults = defaultTradeTemplate();
  return {
    version: normalizeTemplateVersion(value.version),
    requiredFields: normalizeRequiredFields(value.requiredFields, defaults.requiredFields),
    checklist: hasChecklist ? normalizeChecklist(value.checklist, false) : defaults.checklist,
    rules: normalizeTemplateRules(value.rules)
  };
}

function normalizePlannedRisk(value) {
  const mode = TRADE_RISK_MODES.includes(value?.mode) ? value.mode : TRADE_RISK_DEFAULT_MODE;
  const raw = value?.value;
  let amount = null;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 && raw <= TRADE_RISK_MAX) {
    // A percentage above 100 is not a risk figure the user can mean, so it is
    // reported as empty instead of being clamped to a number they did not type.
    amount = mode === 'percent' && raw > 100 ? null : raw;
  }
  return { mode, value: amount };
}

/**
 * A profit/loss figure is always stored with its unit.  The value may be
 * negative (a loss) and a percentage may exceed 100 (a large winner), so unlike
 * the planned risk there is no percentage ceiling; a value that is not a finite
 * number inside the cap is "not recorded" rather than a guess.
 */
function normalizePnl(value) {
  const unit = TRADE_PNL_UNITS.includes(value?.unit) ? value.unit : TRADE_PNL_DEFAULT_UNIT;
  const raw = value?.value;
  const number = typeof raw === 'number' && Number.isFinite(raw) && Math.abs(raw) <= TRADE_PNL_MAX ? raw : null;
  return { unit, value: number };
}

function normalizePostTrade(raw, rules) {
  if (!isObject(raw)) return null;
  const attachments = normalizeAttachments(raw.attachments);
  // The chart is a reference to one image attachment of this record; a link or
  // an id that is not in the list is not a chart, so it is reported as absent.
  const chartId = typeof raw.chartAttachmentId === 'string' ? raw.chartAttachmentId : null;
  const chart = chartId && attachments.some((item) => item.id === chartId && item.type === 'image') ? chartId : null;
  const outcome = TRADE_OUTCOMES.includes(raw.outcome) ? raw.outcome : null;
  const adherence = TRADE_ADHERENCE_LEVELS.includes(raw.adherence) ? raw.adherence : null;
  const exitReason = textOf(raw.exitReason, TRADE_POST_TRADE_TEXT_MAX, 'exit reason');
  const lessons = textOf(raw.lessons, TRADE_POST_TRADE_TEXT_MAX, 'lessons');
  const pnl = normalizePnl(raw.pnl);
  const ruleReview = normalizeRuleReview(raw.ruleReview, rules);
  const recordedAt = isTimestamp(raw.recordedAt) ? raw.recordedAt : (isTimestamp(raw.closedAt) ? raw.closedAt : null);
  const closedAt = isTimestamp(raw.closedAt) ? raw.closedAt : recordedAt;
  const empty = !outcome && !adherence && pnl.value === null && chart === null
    && !exitReason.trim() && !lessons.trim() && attachments.length === 0 && !ruleReview;
  // An untouched outcome is omitted instead of stored empty, so a record written
  // before this section existed keeps its exact shape after a load and save.
  if (empty) return null;
  return {
    outcome,
    pnl,
    exitReason,
    adherence,
    lessons,
    ...(ruleReview ? { ruleReview } : {}),
    chartAttachmentId: chart,
    attachments,
    closedAt,
    recordedAt
  };
}

export function tradeFieldFilled(entry, field) {
  if (field === 'plannedRisk') {
    const value = entry?.plannedRisk?.value;
    return typeof value === 'number' && Number.isFinite(value);
  }
  if (!TRADE_FIELDS.includes(field)) return false;
  return typeof entry?.[field] === 'string' && entry[field].trim() !== '';
}

/**
 * Completeness of a plan against its own snapshot of the template.  The entry
 * keeps `requiredFields` and the `required` flag of each checklist item, so a
 * later template edit never changes what an earlier plan was measured against.
 */
export function tradePlanStatus(entry) {
  const requiredFields = Array.isArray(entry?.requiredFields) ? entry.requiredFields : TRADE_FIELDS;
  const missingFields = requiredFields.filter((field) => !tradeFieldFilled(entry, field));
  const checklist = Array.isArray(entry?.checklist) ? entry.checklist : [];
  const uncheckedItems = checklist.filter((item) => item.required && !item.checked).map((item) => item.id);
  return {
    complete: missingFields.length === 0 && uncheckedItems.length === 0,
    missingFields,
    uncheckedItems,
    itemCount: checklist.length,
    checkedCount: checklist.filter((item) => item.checked).length,
    requiredCount: checklist.filter((item) => item.required).length
  };
}

export function isTradeDecided(entry) {
  return entry?.state === 'approved' || entry?.state === 'skipped';
}

/**
 * Descriptive rule evaluation (P6-04 / TRD-04).  The rules come from the
 * record's own snapshot and the status from what the user recorded, so editing
 * the template later changes nothing here.  A rule with no recorded status is
 * `unreviewed`, never assumed followed, and nothing is scored or recommended.
 */
export function evaluateTradeRules(entry) {
  const rules = Array.isArray(entry?.rules) ? entry.rules : [];
  const review = Array.isArray(entry?.postTrade?.ruleReview) ? entry.postTrade.ruleReview : [];
  const recorded = new Map(review.map((item) => [item.ruleId, item]));
  const items = rules.map((rule) => {
    const item = recorded.get(rule.id);
    return {
      ruleId: rule.id,
      text: rule.text,
      status: TRADE_RULE_STATUSES.includes(item?.status) ? item.status : TRADE_RULE_UNREVIEWED,
      reason: typeof item?.reason === 'string' ? item.reason : ''
    };
  });
  const counts = { total: items.length, followed: 0, violated: 0, notCompleted: 0, unreviewed: 0 };
  for (const item of items) {
    if (item.status === 'followed') counts.followed += 1;
    else if (item.status === 'violated') counts.violated += 1;
    else if (item.status === 'not-completed') counts.notCompleted += 1;
    else counts.unreviewed += 1;
  }
  return {
    templateVersion: Number.isInteger(entry?.templateVersion) ? entry.templateVersion : null,
    items,
    counts
  };
}

export function tradeRuleStatusLabelKey(status) {
  return TRADE_RULE_STATUS_LABEL_KEYS[status] || TRADE_RULE_STATUS_LABEL_KEYS.unreviewed;
}

/**
 * Normalises one stored entry.  Only the declared keys are kept, so a record
 * that carries `signal`, `recommendation`, `side` or `action` loses it on load.
 */
export function normalizeTradeEntry(input, context = {}) {
  if (!isObject(input)) throw new TypeError('Trade entry must be an object');
  const now = nowOf(context);
  const date = typeof input.date === 'string' ? input.date : '';
  if (!isValidISO(date)) throw new RangeError('Trade entry date is invalid');
  const id = typeof input.id === 'string' && input.id.trim() ? input.id.trim().slice(0, TRADE_ID_MAX) : generateId(TRADE_ID_PREFIX);
  const sessionId = typeof input.sessionId === 'string' && input.sessionId.trim()
    ? input.sessionId.trim().slice(0, 64)
    : null;
  const createdAt = isTimestamp(input.createdAt) ? input.createdAt : now;
  // A decided state without its timestamp would be a decision nobody can date,
  // so it falls back to an editable draft instead of being displayed as final.
  const decided = (input.state === 'approved' || input.state === 'skipped') && isTimestamp(input.planDecidedAt);
  const state = decided ? input.state : 'draft';
  // The rule snapshot is pre-trade history: it is read before the outcome so a
  // review can only name a rule this record actually kept.
  const rules = normalizeRuleSnapshot(input.rules);
  const templateVersion = Number.isInteger(input.templateVersion) && input.templateVersion >= 1
    ? input.templateVersion
    : undefined;
  const postTrade = normalizePostTrade(input.postTrade, rules || []);
  const links = normalizeTradeLinks(input.links);
  return {
    id,
    state,
    date,
    sessionId,
    setup: textOf(input.setup, TRADE_SETUP_MAX, 'setup'),
    rationale: textOf(input.rationale, TRADE_TEXT_MAX, 'rationale'),
    invalidation: textOf(input.invalidation, TRADE_TEXT_MAX, 'invalidation'),
    plannedRisk: normalizePlannedRisk(input.plannedRisk),
    requiredFields: normalizeRequiredFields(input.requiredFields, TRADE_FIELDS),
    checklist: normalizeChecklist(input.checklist, true),
    ...(links.length ? { links } : {}),
    ...(templateVersion ? { templateVersion } : {}),
    ...(rules ? { rules } : {}),
    planDecidedAt: decided ? input.planDecidedAt : null,
    // A soft-deleted plan keeps its whole record (checklist ticks, rule review,
    // outcome and attachment references); only the marker is added.
    ...(normalizeDeletedAt(input.deletedAt) ? { deletedAt: normalizeDeletedAt(input.deletedAt) } : {}),
    createdAt,
    updatedAt: isTimestamp(input.updatedAt) ? input.updatedAt : createdAt,
    ...(postTrade ? { postTrade } : {})
  };
}

/** Marks one plan deleted; Undo clears the marker and nothing else changed. */
export function markTradeDeleted(entry, context = {}) {
  return normalizeTradeEntry(markRecordDeleted(entry, context), context);
}

/** Restores a deleted plan by dropping the marker. */
export function restoreTradeEntry(entry, context = {}) {
  return normalizeTradeEntry(restoreRecord(entry), context);
}

/** A new draft: the template is snapshotted, every check starts unchecked. */
export function createTradeEntry(input = {}, context = {}) {
  const template = normalizeTradeTemplate(input.template) || defaultTradeTemplate();
  const date = isValidISO(input.date) ? input.date : (isValidISO(context.date) ? context.date : '');
  if (!date) throw new RangeError('Trade entry needs a date');
  const now = nowOf(context);
  return normalizeTradeEntry({
    date,
    sessionId: input.sessionId ?? null,
    setup: input.setup ?? '',
    rationale: input.rationale ?? '',
    invalidation: input.invalidation ?? '',
    plannedRisk: { mode: input.riskMode ?? TRADE_RISK_DEFAULT_MODE, value: null },
    requiredFields: template.requiredFields,
    checklist: template.checklist.map((item) => ({ ...item, checked: false })),
    templateVersion: template.version,
    rules: template.rules.map((rule) => ({ ...rule })),
    state: 'draft',
    createdAt: now,
    updatedAt: now
  }, { ...context, now });
}

function assertDraft(entry) {
  if (!isObject(entry)) throw new TypeError('Trade entry must be an object');
  if (entry.state !== 'draft') throw new Error(`Trade entry is not editable in state "${entry.state}"`);
}

/**
 * Applies an edit to a draft.  Any field may stay empty: an incomplete plan is
 * a valid, saved draft (that is the point of the draft state), and only the
 * decision below refuses to run on one.
 */
export function updateTradeEntry(entry, patch = {}, context = {}) {
  assertDraft(entry);
  // The template snapshot is not a form field: only `applyTradeTemplate` may
  // refresh it, so an ordinary edit can never rewrite what the plan kept.
  const { rules: _rules, templateVersion: _version, ...rest } = isObject(patch) ? patch : {};
  const next = { ...entry, ...rest };
  return normalizeTradeEntry({ ...next, updatedAt: nowOf(context) }, context);
}

/**
 * Replaces the record's shared references.  A link is a reference, not plan
 * content, so attaching an already decided record to the calendar does not
 * rewrite the plan it kept: the same writer serves a draft, an approved plan
 * and an abandoned one.
 */
export function updateTradeLinks(entry, links, context = {}) {
  if (!isObject(entry)) throw new TypeError('Trade entry must be an object');
  return normalizeTradeEntry({ ...entry, links, updatedAt: nowOf(context) }, context);
}

/**
 * Re-applies the user's template to a draft: the order, the required flags and
 * the rule list come from the template, an existing tick survives by item id,
 * and an item the template no longer has is dropped.  A decided entry keeps its
 * snapshot, including the template version it was measured against.
 */
export function applyTradeTemplate(entry, template, context = {}) {
  assertDraft(entry);
  const normalized = normalizeTradeTemplate(template) || defaultTradeTemplate();
  const checked = new Map((Array.isArray(entry.checklist) ? entry.checklist : []).map((item) => [item.id, item.checked]));
  return normalizeTradeEntry({
    ...entry,
    requiredFields: normalized.requiredFields,
    checklist: normalized.checklist.map((item) => ({ ...item, checked: checked.get(item.id) === true })),
    templateVersion: normalized.version,
    rules: normalized.rules.map((rule) => ({ ...rule })),
    updatedAt: nowOf(context)
  }, context);
}

/** Records the user's approval of the plan.  An incomplete plan is refused. */
export function approveTradePlan(entry, context = {}) {
  assertDraft(entry);
  const status = tradePlanStatus(entry);
  if (!status.complete) {
    const error = new Error('Trade plan is incomplete');
    error.code = 'trade-plan-incomplete';
    error.status = status;
    throw error;
  }
  const now = nowOf(context);
  return normalizeTradeEntry({ ...entry, state: 'approved', planDecidedAt: now, updatedAt: now }, { ...context, now });
}

/**
 * Records that the plan was not taken.  This is allowed on an incomplete draft
 * on purpose: dropping an idea is not a decision that needs a full plan, and
 * the record keeps whatever the user had written.
 */
export function skipTradePlan(entry, context = {}) {
  assertDraft(entry);
  const now = nowOf(context);
  return normalizeTradeEntry({ ...entry, state: 'skipped', planDecidedAt: now, updatedAt: now }, { ...context, now });
}

// ---------- post-trade outcome (P6-03 / TRD-03) ----------

/** Only an approved plan describes a trade that happened. */
export function isTradePostTradeEditable(entry) {
  return entry?.state === 'approved';
}

function pickPostTradePatch(source) {
  const out = {};
  if (!isObject(source)) return out;
  for (const key of TRADE_POST_TRADE_KEYS) {
    if (Object.hasOwn(source, key)) out[key] = source[key];
  }
  return out;
}

function assertPreTradeUnchanged(before, after) {
  for (const key of PRE_TRADE_KEYS) {
    if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) {
      throw new Error(`Trade outcome would rewrite the pre-trade field "${key}"`);
    }
  }
}

/**
 * Records what happened on the approved plan.  The patch is reduced to the
 * post-trade keys, the pre-trade part is then proven unchanged, and the first
 * record stamps `closedAt`/`recordedAt` once so a later edit keeps the original
 * moment.  Nothing here scores the trade or suggests anything (ADR-010).
 */
export function recordTradeOutcome(entry, patch = {}, context = {}) {
  if (!isObject(entry)) throw new TypeError('Trade entry must be an object');
  if (entry.state !== 'approved') {
    const error = new Error('A trade outcome needs an approved plan');
    error.code = 'trade-not-approved';
    throw error;
  }
  const now = nowOf(context);
  const current = isObject(entry.postTrade) ? entry.postTrade : {};
  // Accept both the post-trade keys and a `{ postTrade: … }` wrapper, so a
  // caller can never silently lose the outcome by wrapping it once too often.
  const source = isObject(patch) && isObject(patch.postTrade) ? patch.postTrade : patch;
  const merged = { ...current, ...pickPostTradePatch(source) };
  if (!isTimestamp(merged.closedAt)) merged.closedAt = now;
  if (!isTimestamp(merged.recordedAt)) merged.recordedAt = merged.closedAt;
  const next = normalizeTradeEntry({ ...entry, postTrade: merged, updatedAt: now }, { ...context, now });
  assertPreTradeUnchanged(entry, next);
  return next;
}

/** A read model for the page: what the user recorded, and what is still open. */
export function tradeOutcomeStatus(entry) {
  const post = isObject(entry?.postTrade) ? entry.postTrade : null;
  const attachments = Array.isArray(post?.attachments) ? post.attachments : [];
  const chart = attachments.find((item) => item.id === post?.chartAttachmentId && item.type === 'image') || null;
  return {
    recorded: Boolean(post),
    editable: isTradePostTradeEditable(entry),
    outcome: post?.outcome ?? null,
    pnl: post?.pnl ?? { unit: TRADE_PNL_DEFAULT_UNIT, value: null },
    hasPnl: typeof post?.pnl?.value === 'number',
    exitReason: post?.exitReason ?? '',
    adherence: post?.adherence ?? null,
    lessons: post?.lessons ?? '',
    chartAttachmentId: chart ? chart.id : null,
    chart,
    attachments,
    closedAt: post?.closedAt ?? null
  };
}

/** Structural problems a stored outcome must not have (used by validateData). */
export function tradePostTradeErrors(postTrade, label = 'postTrade') {
  if (postTrade === undefined || postTrade === null) return [];
  if (!isObject(postTrade)) return [label];
  const errors = [];
  if (postTrade.outcome != null && !TRADE_OUTCOMES.includes(postTrade.outcome)) errors.push(`${label}.outcome`);
  if (postTrade.adherence != null && !TRADE_ADHERENCE_LEVELS.includes(postTrade.adherence)) {
    errors.push(`${label}.adherence`);
  }
  const pnl = postTrade.pnl;
  if (!isObject(pnl)) errors.push(`${label}.pnl`);
  else {
    if (!TRADE_PNL_UNITS.includes(pnl.unit)) errors.push(`${label}.pnl.unit`);
    const value = pnl.value;
    if (value !== null && !(typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= TRADE_PNL_MAX)) {
      errors.push(`${label}.pnl.value`);
    }
  }
  for (const key of ['exitReason', 'lessons']) {
    if (typeof postTrade[key] !== 'string' || postTrade[key].length > TRADE_POST_TRADE_TEXT_MAX) {
      errors.push(`${label}.${key}`);
    }
  }
  for (const key of ['closedAt', 'recordedAt']) {
    if (postTrade[key] != null && !isTimestamp(postTrade[key])) errors.push(`${label}.${key}`);
  }
  const attachments = Array.isArray(postTrade.attachments) ? postTrade.attachments : [];
  errors.push(...attachmentListErrors(postTrade.attachments, `${label}.attachments`));
  if (postTrade.chartAttachmentId != null) {
    const chart = attachments.find((item) => item?.id === postTrade.chartAttachmentId);
    if (!chart || chart.type !== 'image') errors.push(`${label}.chartAttachmentId`);
  }
  return errors;
}

export function tradeOutcomeLabelKey(outcome) {
  return TRADE_OUTCOME_LABEL_KEYS[outcome] || null;
}

/**
 * Structural problems a stored rule snapshot or review must not have.  A rule
 * list that cannot be rendered, or a review that names a rule the record does
 * not keep, is a writer bug or a damaged import, never something to hide.
 */
export function tradeRuleErrors(entry, label = 'trade') {
  const errors = [];
  if (entry?.templateVersion !== undefined
    && !(Number.isInteger(entry.templateVersion) && entry.templateVersion >= 1)) {
    errors.push(`${label}.templateVersion`);
  }
  if (entry?.rules !== undefined) {
    if (!Array.isArray(entry.rules)) errors.push(`${label}.rules`);
    else {
      if (entry.rules.length > TRADE_RULES_MAX) errors.push(`${label}.rules`);
      const seen = new Set();
      entry.rules.forEach((rule, index) => {
        const at = `${label}.rules[${index}]`;
        const id = rule?.id;
        if (typeof id !== 'string' || !id.trim() || id.length > TRADE_RULE_ID_MAX) errors.push(`${at}.id`);
        else if (seen.has(id)) errors.push(`${at}.id`);
        else seen.add(id);
        if (typeof rule?.text !== 'string' || !rule.text.trim() || rule.text.length > TRADE_RULE_TEXT_MAX) {
          errors.push(`${at}.text`);
        }
      });
    }
  }
  const review = entry?.postTrade?.ruleReview;
  if (review !== undefined) {
    if (!Array.isArray(review)) errors.push(`${label}.postTrade.ruleReview`);
    else {
      const ruleIds = new Set((Array.isArray(entry?.rules) ? entry.rules : []).map((rule) => rule?.id));
      const seen = new Set();
      review.forEach((item, index) => {
        const at = `${label}.postTrade.ruleReview[${index}]`;
        if (typeof item?.ruleId !== 'string' || !ruleIds.has(item.ruleId)) errors.push(`${at}.ruleId`);
        else if (seen.has(item.ruleId)) errors.push(`${at}.ruleId`);
        else seen.add(item.ruleId);
        if (!TRADE_RULE_STATUSES.includes(item?.status)) errors.push(`${at}.status`);
        if (typeof item?.reason !== 'string' || item.reason.length > TRADE_RULE_REASON_MAX) errors.push(`${at}.reason`);
      });
    }
  }
  return errors;
}

/**
 * Structural problems a stored link list must not have.  A link the page cannot
 * resolve is still renderable (it is shown as missing), but a malformed kind, a
 * blank id or a duplicate is a writer bug, so it is a document error.
 */
export function tradeLinkErrors(entry, label = 'trade') {
  const links = entry?.links;
  if (links === undefined) return [];
  if (!Array.isArray(links)) return [`${label}.links`];
  const errors = [];
  if (links.length > TRADE_LINKS_MAX) errors.push(`${label}.links`);
  const seen = new Set();
  links.forEach((link, index) => {
    const at = `${label}.links[${index}]`;
    if (!TRADE_LINK_KINDS.includes(link?.kind)) errors.push(`${at}.kind`);
    const id = link?.id;
    if (typeof id !== 'string' || !id.trim() || id.length > TRADE_LINK_ID_MAX) {
      errors.push(`${at}.id`);
      return;
    }
    const key = `${link.kind}:${id}`;
    if (seen.has(key)) errors.push(`${at}.id`);
    else seen.add(key);
  });
  return errors;
}

export function tradeLinkLabelKey(kind) {
  return TRADE_LINK_LABEL_KEYS[kind] || null;
}

export function tradePnlUnitLabelKey(unit) {
  return TRADE_PNL_UNIT_LABEL_KEYS[unit] || TRADE_PNL_UNIT_LABEL_KEYS.percent;
}

export function tradeAdherenceLabelKey(level) {
  return TRADE_ADHERENCE_LABEL_KEYS[level] || null;
}

// A deleted plan is not a view row.  The full document still holds it, so
// Undo and an export see the same record; only a caller that explicitly asks
// for deleted entries (a future trash view) receives them.
export function tradeEntries(items, { includeDecided = true, includeDeleted = false } = {}) {
  const list = (Array.isArray(items) ? items : []).filter(isObject);
  const active = includeDeleted ? list : list.filter((entry) => !isRecordDeleted(entry));
  return includeDecided ? active : active.filter((entry) => !isTradeDecided(entry));
}

/** Newest first; the id breaks ties so the order is stable across reloads. */
export function sortedTradeEntries(items, options = {}) {
  return [...tradeEntries(items, options)].sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))
    || String(b.id || '').localeCompare(String(a.id || '')));
}

export function tradeEntryCounts(items = []) {
  const counts = { total: 0, draft: 0, approved: 0, skipped: 0 };
  for (const entry of Array.isArray(items) ? items : []) {
    if (!isObject(entry) || isRecordDeleted(entry)) continue;
    counts.total += 1;
    if (TRADE_STATES.includes(entry.state)) counts[entry.state] += 1;
  }
  return counts;
}

export function tradeStateLabelKey(state) {
  return TRADE_STATE_LABEL_KEYS[state] || TRADE_STATE_LABEL_KEYS.draft;
}

export function tradeFieldLabelKey(field) {
  return TRADE_FIELD_LABEL_KEYS[field] || TRADE_FIELD_LABEL_KEYS.setup;
}

/** String key of a default checklist item, or `null` for a user-written label. */
export function tradeChecklistLabelKey(item) {
  if (typeof item?.label === 'string' && item.label.trim()) return null;
  return TRADE_DEFAULT_CHECKLIST_KEYS[item?.id] || null;
}
