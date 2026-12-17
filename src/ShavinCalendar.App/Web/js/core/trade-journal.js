// Pre-trade plan (P6-02 / TRD-02).  A trade entry is the user's own written
// plan for one trade: the setup they see, why they would enter, the condition
// that invalidates the idea, the risk they are willing to take and a checklist
// they define.  It is not a market opinion: this module reads no price, scores
// no setup, recommends no direction and writes nothing.  The record has no
// buy/sell/signal field at all (ADR-010), and `normalizeTradeEntry` rebuilds
// every entry from its declared keys only, so an advice field can never survive
// a load, a merge or an import.
//
// The document section is additive and optional (`trades`), and the checklist
// template is an additive preference key (`tradeTemplate`), so schema v3 stays
// v3 and a document written before this existed loads with an empty list and
// the default template (ADR-003).
import { isValidISO } from './civil.js';
import { generateId } from './model.js';
import { attachmentListErrors, normalizeAttachments } from './attachments.js';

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
  'chartAttachmentId', 'attachments', 'closedAt', 'recordedAt'
]);

const PRE_TRADE_KEYS = Object.freeze([
  'id', 'state', 'date', 'sessionId', 'setup', 'rationale', 'invalidation',
  'plannedRisk', 'requiredFields', 'checklist', 'planDecidedAt', 'createdAt'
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
    requiredFields: [...TRADE_FIELDS],
    checklist: [
      { id: 'chk_setup_match', label: '', required: true },
      { id: 'chk_invalidation', label: '', required: true },
      { id: 'chk_risk', label: '', required: true },
      { id: 'chk_news', label: '', required: false }
    ]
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

function normalizeRequiredFields(value, fallback) {
  if (!Array.isArray(value)) return [...fallback];
  // An empty list is a valid user choice: a template that requires nothing.
  return [...new Set(value.filter((field) => TRADE_FIELDS.includes(field)))];
}

/**
 * Validates the checklist template stored in `preferences.tradeTemplate`.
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
    requiredFields: normalizeRequiredFields(value.requiredFields, defaults.requiredFields),
    checklist: hasChecklist ? normalizeChecklist(value.checklist, false) : defaults.checklist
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

function normalizePostTrade(raw) {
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
  const recordedAt = isTimestamp(raw.recordedAt) ? raw.recordedAt : (isTimestamp(raw.closedAt) ? raw.closedAt : null);
  const closedAt = isTimestamp(raw.closedAt) ? raw.closedAt : recordedAt;
  const empty = !outcome && !adherence && pnl.value === null && chart === null
    && !exitReason.trim() && !lessons.trim() && attachments.length === 0;
  // An untouched outcome is omitted instead of stored empty, so a record written
  // before this section existed keeps its exact shape after a load and save.
  if (empty) return null;
  return {
    outcome,
    pnl,
    exitReason,
    adherence,
    lessons,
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
  const postTrade = normalizePostTrade(input.postTrade);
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
    planDecidedAt: decided ? input.planDecidedAt : null,
    createdAt,
    updatedAt: isTimestamp(input.updatedAt) ? input.updatedAt : createdAt,
    ...(postTrade ? { postTrade } : {})
  };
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
  const next = { ...entry, ...(isObject(patch) ? patch : {}) };
  return normalizeTradeEntry({ ...next, updatedAt: nowOf(context) }, context);
}

/**
 * Re-applies the user's template to a draft: the order and the required flags
 * come from the template, an existing tick survives by item id, and an item the
 * template no longer has is dropped.  A decided entry keeps its snapshot.
 */
export function applyTradeTemplate(entry, template, context = {}) {
  assertDraft(entry);
  const normalized = normalizeTradeTemplate(template) || defaultTradeTemplate();
  const checked = new Map((Array.isArray(entry.checklist) ? entry.checklist : []).map((item) => [item.id, item.checked]));
  return normalizeTradeEntry({
    ...entry,
    requiredFields: normalized.requiredFields,
    checklist: normalized.checklist.map((item) => ({ ...item, checked: checked.get(item.id) === true })),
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

export function tradePnlUnitLabelKey(unit) {
  return TRADE_PNL_UNIT_LABEL_KEYS[unit] || TRADE_PNL_UNIT_LABEL_KEYS.percent;
}

export function tradeAdherenceLabelKey(level) {
  return TRADE_ADHERENCE_LABEL_KEYS[level] || null;
}

export function tradeEntries(items, { includeDecided = true } = {}) {
  const list = (Array.isArray(items) ? items : []).filter(isObject);
  return includeDecided ? list : list.filter((entry) => !isTradeDecided(entry));
}

/** Newest first; the id breaks ties so the order is stable across reloads. */
export function sortedTradeEntries(items, options = {}) {
  return [...tradeEntries(items, options)].sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))
    || String(b.id || '').localeCompare(String(a.id || '')));
}

export function tradeEntryCounts(items = []) {
  const counts = { total: 0, draft: 0, approved: 0, skipped: 0 };
  for (const entry of Array.isArray(items) ? items : []) {
    if (!isObject(entry)) continue;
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
