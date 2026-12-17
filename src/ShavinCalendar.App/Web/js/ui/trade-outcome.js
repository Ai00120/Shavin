// Post-trade record (P6-03 / TRD-03).
//
// One dialog records what happened on an approved plan: the result, the
// profit/loss with its unit, why the position was closed, how closely the plan
// was followed, what was learned and the chart image.  The pre-trade plan is
// shown read-only, so the form cannot rewrite what the user decided before the
// trade (AC-1/AC-4), and the chart is a reference to the managed local copy from
// the attachment store, never a path (ADR-009).
import { h, button, formRow, openModal } from './dom.js';
import { attachmentErrorKey, createAttachmentSection } from './attachments.js';
import {
  TRADE_ADHERENCE_LEVELS, TRADE_OUTCOMES, TRADE_PNL_UNITS, TRADE_POST_TRADE_TEXT_MAX,
  TRADE_RULE_REASON_MAX, TRADE_RULE_STATUSES,
  tradeAdherenceLabelKey, tradeOutcomeLabelKey, tradeOutcomeStatus, tradePnlUnitLabelKey,
  evaluateTradeRules, tradeRuleStatusLabelKey
} from '../core/trade-journal.js';
import {
  attachmentFromStore, attachmentState, attachmentStateMap, formatAttachmentSize
} from '../core/attachments.js';

function plannedRiskText(state, entry) {
  const value = entry.plannedRisk?.value;
  if (typeof value !== 'number') return state.t('tradeNoRisk');
  return state.t('tradeRiskLabel', {
    value: state.localize(value),
    unit: state.t(entry.plannedRisk.mode === 'percent' ? 'tradeRiskPercent' : 'tradeRiskAmount')
  });
}

export function openTradeOutcomeDialog(state, entry) {
  const t = state.t;
  const status = tradeOutcomeStatus(entry);
  const ruleEvaluation = evaluateTradeRules(entry);
  let attachments = status.attachments;
  let chartId = status.chartAttachmentId;
  let statuses = new Map();

  const errorEl = h('p', { id: 'tradeOutcomeError', class: 'trade-outcome-error hidden', role: 'status' });
  const setError = (message) => {
    errorEl.textContent = message || '';
    errorEl.classList.toggle('hidden', !message);
  };

  const checked = entry.checklist.filter((item) => item.checked).length;
  const summary = h('section', { id: 'tradeOutcomePlan', class: 'trade-outcome-plan', 'aria-label': t('tradeOutcomePlanSummary') }, [
    h('h4', {}, t('tradeOutcomePlanSummary')),
    h('p', { class: 'trade-outcome-setup' }, entry.setup.trim() || '—'),
    h('ul', { class: 'trade-outcome-facts' }, [
      h('li', {}, t('tradePlanDate', { date: state.formatDate(entry.date) })),
      h('li', {}, t('tradeOutcomePlanRisk', { risk: plannedRiskText(state, entry) })),
      h('li', {}, t('tradeOutcomeChecklist', {
        checked: state.localize(checked), total: state.localize(entry.checklist.length)
      })),
      h('li', {}, ruleEvaluation.templateVersion
        ? t('tradeRulesSnapshot', { n: state.localize(ruleEvaluation.templateVersion) })
        : t('tradeRulesSnapshotNoVersion'))
    ])
  ]);

  // The rules are the record's own snapshot.  Each row records one descriptive
  // status the user chooses; a reason is offered for a violation or a rule that
  // was not carried out, and nothing here judges the setup (ADR-010).
  const ruleRows = ruleEvaluation.items.map((rule) => {
    const recorded = (Array.isArray(entry.postTrade?.ruleReview) ? entry.postTrade.ruleReview : [])
      .find((item) => item.ruleId === rule.ruleId);
    const initialStatus = TRADE_RULE_STATUSES.includes(recorded?.status) ? recorded.status : '';
    const reason = h('textarea', {
      class: 'trade-input trade-rule-reason',
      rows: '2',
      maxlength: String(TRADE_RULE_REASON_MAX),
      placeholder: t('tradeRuleReasonHint'),
      'aria-label': `${t('tradeRuleReason')}: ${rule.text}`
    }, recorded?.reason || '');
    const select = h('select', {
      class: 'trade-select trade-rule-status',
      'aria-label': `${t('tradeRuleStatus')}: ${rule.text}`
    }, [
      h('option', { value: '' }, t('tradeRuleUnreviewed')),
      ...TRADE_RULE_STATUSES.map((value) => h('option', { value, selected: initialStatus === value },
        t(tradeRuleStatusLabelKey(value))))
    ]);
    const reasonWrap = h('div', { class: 'trade-rule-reason-wrap' }, reason);
    const sync = () => {
      const needsReason = select.value === 'violated' || select.value === 'not-completed';
      reason.disabled = !needsReason;
      reasonWrap.classList.toggle('hidden', !needsReason);
    };
    select.addEventListener('change', sync);
    sync();
    return h('div', { class: 'trade-rule-row', dataset: { ruleId: rule.ruleId } }, [
      h('span', { class: 'trade-rule-text' }, rule.text),
      select,
      reasonWrap
    ]);
  });

  const ruleSection = ruleRows.length
    ? h('section', { id: 'tradeOutcomeRules', class: 'trade-outcome-rules', 'aria-label': t('tradeRuleReviewTitle') }, [
      h('h4', {}, t('tradeRuleReviewTitle')),
      h('p', { class: 'muted trade-rules-intro' }, t('tradeRuleReviewIntro')),
      ...ruleRows
    ])
    : null;

  const outcomeSelect = h('select', { id: 'tradeOutcomeSelect', class: 'trade-select' }, [
    h('option', { value: '' }, t('tradeOutcomeNone')),
    ...TRADE_OUTCOMES.map((value) => h('option', { value, selected: status.outcome === value },
      t(tradeOutcomeLabelKey(value))))
  ]);
  const pnlValueInput = h('input', {
    id: 'tradePnlValue',
    type: 'number',
    step: 'any',
    class: 'trade-input',
    value: status.hasPnl ? String(status.pnl.value) : '',
    placeholder: t('tradePnlNone'),
    'aria-label': t('tradePnlValue')
  });
  const pnlUnitSelect = h('select', { id: 'tradePnlUnit', class: 'trade-select', 'aria-label': t('tradePnlUnit') },
    TRADE_PNL_UNITS.map((unit) => h('option', { value: unit, selected: status.pnl.unit === unit },
      t(tradePnlUnitLabelKey(unit)))));
  const adherenceSelect = h('select', { id: 'tradeAdherence', class: 'trade-select' }, [
    h('option', { value: '' }, t('tradeOutcomeNone')),
    ...TRADE_ADHERENCE_LEVELS.map((level) => h('option', { value: level, selected: status.adherence === level },
      t(tradeAdherenceLabelKey(level))))
  ]);
  const exitReasonInput = h('textarea', {
    id: 'tradeExitReason',
    class: 'trade-input',
    rows: '3',
    maxlength: String(TRADE_POST_TRADE_TEXT_MAX),
    placeholder: t('tradeExitReasonHint'),
    'aria-label': t('tradeExitReason')
  }, status.exitReason);
  const lessonsInput = h('textarea', {
    id: 'tradeLessons',
    class: 'trade-input',
    rows: '3',
    maxlength: String(TRADE_POST_TRADE_TEXT_MAX),
    placeholder: t('tradeLessonsHint'),
    'aria-label': t('tradeLessons')
  }, status.lessons);

  const chartChip = h('div', { id: 'tradeChartChip', class: 'trade-chart-chip' });
  const chartEmpty = h('p', { class: 'muted trade-chart-empty' }, t('tradeChartNone'));
  const chartPick = button(t(status.chart ? 'tradeChartReplace' : 'tradeChartAdd'),
    'text-btn trade-chart-pick', () => pickChart());
  const chartRemove = button(t('tradeChartRemove'), 'text-btn danger trade-chart-remove',
    () => removeChart());

  function renderChart() {
    const chart = attachments.find((item) => item.id === chartId) || null;
    chartChip.replaceChildren();
    chartPick.textContent = t(chart ? 'tradeChartReplace' : 'tradeChartAdd');
    chartRemove.classList.toggle('hidden', !chart);
    chartEmpty.classList.toggle('hidden', Boolean(chart));
    delete chartChip.dataset.state;
    delete chartChip.dataset.chartId;
    if (!chart) return;
    const stateName = attachmentState(chart, statuses);
    chartChip.dataset.state = stateName;
    chartChip.dataset.chartId = chart.id;
    chartChip.append(
      h('span', { class: 'attachment-chip-kind' }, t('attachmentKindImage')),
      h('span', { class: 'attachment-chip-name' }, chart.name),
      h('span', { class: 'attachment-chip-size muted' }, state.localize(formatAttachmentSize(chart.sizeBytes)))
    );
    if (stateName === 'missing' || stateName === 'changed') {
      chartChip.append(h('span', { class: 'attachment-status' },
        t(stateName === 'missing' ? 'attachmentMissing' : 'attachmentChanged')));
    }
  }

  // The chip keeps its own status map: the shared section owns its list, and
  // both ask the host about the same stored ids.
  async function refreshStatuses() {
    const files = attachments.filter((item) => item.storedId);
    const result = files.length ? await state.attachmentStatuses(files) : { statuses: [] };
    statuses = attachmentStateMap(result?.statuses);
    renderChart();
  }

  const section = createAttachmentSection(state, {
    attachments,
    onChange: (next) => {
      attachments = next;
      if (chartId && !next.some((item) => item.id === chartId)) chartId = null;
      renderChart();
      refreshStatuses();
    }
  });

  async function pickChart() {
    if (state.tradeReadOnly) {
      setError(t('tradeReadOnly'));
      return;
    }
    const result = await state.pickAttachmentFile();
    if (!result || result.cancelled) return;
    if (!result.ok) {
      setError(t(attachmentErrorKey(result.error)));
      return;
    }
    const picked = attachmentFromStore(result.attachment);
    if (!picked) {
      setError(t('attachmentInvalid'));
      return;
    }
    // Replacing the chart swaps the reference only: the previous managed copy
    // stays in the store, exactly like removing any other attachment.
    const previous = chartId;
    chartId = picked.id;
    setError('');
    await section.setValue([
      ...attachments.filter((item) => item.id !== previous && item.id !== picked.id),
      picked
    ]);
  }

  function removeChart() {
    chartId = null;
    setError('');
    renderChart();
  }

  function save() {
    if (state.tradeReadOnly) {
      setError(t('tradeReadOnly'));
      return;
    }
    const rawValue = String(pnlValueInput.value ?? '').trim();
    let pnlValue = null;
    if (rawValue !== '') {
      const number = Number(rawValue);
      if (!Number.isFinite(number)) {
        setError(t('tradePnlInvalid'));
        pnlValueInput.focus();
        return;
      }
      pnlValue = number;
    }
    const ruleReview = ruleRows.map((row) => {
      const select = row.querySelector('.trade-rule-status');
      const reason = row.querySelector('.trade-rule-reason');
      if (!select?.value) return null;
      return {
        ruleId: row.dataset.ruleId,
        status: select.value,
        // A reason belongs to a violation or a rule that was not carried out;
        // a followed rule carries no reason instead of a stale one.
        reason: select.value === 'followed' ? '' : String(reason?.value ?? '')
      };
    }).filter(Boolean);
    const saved = state.saveTradeOutcome(entry.id, {
      outcome: outcomeSelect.value || null,
      pnl: { unit: pnlUnitSelect.value, value: pnlValue },
      exitReason: exitReasonInput.value,
      adherence: adherenceSelect.value || null,
      lessons: lessonsInput.value,
      ruleReview,
      chartAttachmentId: chartId,
      attachments
    });
    if (!saved) {
      setError(t('tradeOutcomeSaveFailed'));
      return;
    }
    modal.close();
  }

  const card = h('div', { class: 'trade-outcome-dialog' }, [
    h('h3', {}, t('tradeOutcomeTitle')),
    h('p', { class: 'muted trade-outcome-intro' }, t('tradeOutcomeIntro')),
    summary,
    ...(ruleSection ? [ruleSection] : []),
    h('div', { class: 'form-grid' }, [
      formRow(t('tradeOutcomeResult'), outcomeSelect),
      formRow(t('tradePnl'), h('div', { class: 'trade-risk-row' }, [pnlValueInput, pnlUnitSelect])),
      formRow(t('tradeAdherence'), adherenceSelect),
      formRow(t('tradeExitReason'), exitReasonInput, { full: true, hint: t('tradeExitReasonHint') }),
      formRow(t('tradeLessons'), lessonsInput, { full: true, hint: t('tradeLessonsHint') }),
      formRow(t('tradeChart'), h('div', { class: 'trade-chart' }, [
        chartChip,
        chartEmpty,
        h('div', { class: 'trade-chart-actions' }, [chartPick, chartRemove]),
        h('p', { class: 'attachment-hint muted' }, t('tradeChartStoredHint'))
      ]), { full: true }),
      formRow(t('attachmentsTitle'), section.element, { full: true })
    ]),
    errorEl,
    h('div', { class: 'modal-actions' }, [
      button(t('cancel'), 'subtle-btn trade-outcome-cancel', () => modal.close()),
      button(t('tradeOutcomeSave'), 'primary-btn trade-outcome-save', () => save())
    ])
  ]);

  const modal = openModal(card, { wide: true });
  renderChart();
  // Both the chip and the shared list ask the host about the stored copies, so
  // a missing or changed file is marked in each place the user can see it.
  section.refreshStatuses();
  refreshStatuses();
  return modal;
}
