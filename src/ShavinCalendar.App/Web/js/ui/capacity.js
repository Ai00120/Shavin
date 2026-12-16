// Day capacity panel (P3-05 / CAL-09, BUF-01).  Read-only: it renders the pure
// metric from `core/day-capacity.js` and only writes the user's own base
// parameters as a preference.  It never moves an event or a task.
import { h, showToast } from './dom.js';
import {
  CAPACITY_BREAK_MAX_MINUTES, CAPACITY_BUFFER_MAX_MINUTES, isValidCapacityWindow
} from '../core/day-capacity.js';

function minutesText(state, minutes) {
  const abs = Math.abs(Math.round(Number(minutes) || 0));
  const days = Math.floor(abs / 1440);
  const hours = Math.floor((abs % 1440) / 60);
  const mins = abs % 60;
  const parts = [];
  if (days) parts.push(`${state.localize(days)} ${state.t('unitDay')}`);
  if (hours) parts.push(`${state.localize(hours)} ${state.t('unitHour')}`);
  if (mins) parts.push(`${state.localize(mins)} ${state.t('unitMinute')}`);
  if (!parts.length) parts.push(`${state.localize(0)} ${state.t('unitMinute')}`);
  return parts.reduce((text, piece) => (text ? state.t('durationJoin', { a: text, b: piece }) : piece), '');
}

function signedMinutesText(state, minutes) {
  const value = Math.round(Number(minutes) || 0);
  return `${value < 0 ? '−' : ''}${minutesText(state, value)}`;
}

function capacitySegment(state, kind, labelKey, minutes, total) {
  if (!(minutes > 0)) return null;
  const text = `${state.t(labelKey)} · ${minutesText(state, minutes)}`;
  return h('span', {
    class: `capacity-seg capacity-${kind}`,
    style: { inlineSize: `${Math.min(100, (minutes / total) * 100)}%` },
    title: text,
    'aria-hidden': 'true'
  });
}

function capacityBaseForm(state, model) {
  const t = state.t;
  const startInput = h('input', {
    type: 'time', id: 'capacityWindowStartInput', value: model.params.windowStart, required: true
  });
  const endInput = h('input', {
    type: 'time', id: 'capacityWindowEndInput', value: model.params.windowEnd, required: true
  });
  const breakInput = h('input', {
    type: 'number', id: 'capacityBreakInput', value: String(model.params.breakMinutes),
    min: '0', max: String(CAPACITY_BREAK_MAX_MINUTES), step: '5', required: true
  });
  const bufferInput = h('input', {
    type: 'number', id: 'capacityBufferInput', value: String(model.params.bufferMinutes),
    min: '0', max: String(CAPACITY_BUFFER_MAX_MINUTES), step: '5', required: true
  });

  const save = () => {
    if (!isValidCapacityWindow(startInput.value, endInput.value)) {
      showToast(t('capacityInvalidWindow'), 'error');
      return;
    }
    const breakMinutes = Number(breakInput.value);
    const bufferMinutes = Number(bufferInput.value);
    const validNumber = (value, max) => Number.isInteger(value) && value >= 0 && value <= max;
    if (breakInput.value === '' || bufferInput.value === ''
      || !validNumber(breakMinutes, CAPACITY_BREAK_MAX_MINUTES)
      || !validNumber(bufferMinutes, CAPACITY_BUFFER_MAX_MINUTES)) {
      showToast(t('capacityInvalidNumber'), 'error');
      return;
    }
    state.updatePrefs({
      capacityParams: {
        windowStart: startInput.value,
        windowEnd: endInput.value,
        breakMinutes,
        bufferMinutes
      }
    });
    state.refresh();
    showToast(t('saved'), 'success');
  };

  return h('details', { class: 'capacity-base' }, [
    h('summary', {}, t('capacityBaseTitle')),
    h('form', {
      class: 'capacity-form',
      onsubmit: (event) => {
        event.preventDefault();
        save();
      }
    }, [
      h('label', { class: 'capacity-field' }, [h('span', {}, t('capacityWindowStart')), startInput]),
      h('label', { class: 'capacity-field' }, [h('span', {}, t('capacityWindowEnd')), endInput]),
      h('label', { class: 'capacity-field' }, [h('span', {}, t('capacityBreakMinutes')), breakInput]),
      h('label', { class: 'capacity-field' }, [h('span', {}, t('capacityBufferMinutes')), bufferInput]),
      h('button', { type: 'submit', class: 'primary-btn capacity-save' }, t('save'))
    ])
  ]);
}

export function dayCapacityPanel(state, model) {
  const t = state.t;
  const overbooked = model.overbooked;
  const remaining = model.capacityMinutes;
  const valueText = overbooked
    ? t('capacityOver', { value: minutesText(state, -remaining) })
    : t('capacityFree', { value: minutesText(state, remaining) });
  const formula = t('capacityFormula', {
    available: minutesText(state, model.availableMinutes),
    events: minutesText(state, model.reservedMinutes),
    tasks: minutesText(state, model.taskMinutes),
    buffers: minutesText(state, model.bufferMinutes),
    capacity: signedMinutesText(state, remaining)
  });

  // The bar's whole width is the base window, so an overbooked day visibly
  // runs past its own frame instead of hiding the overflow.
  const total = Math.max(1, model.window.minutes, model.breakMinutes + model.usedMinutes);
  const segments = [
    capacitySegment(state, 'break', 'capacityBreak', model.breakMinutes, total),
    capacitySegment(state, 'events', 'capacityEvents', model.reservedMinutes, total),
    capacitySegment(state, 'tasks', 'capacityTasks', model.taskMinutes, total),
    capacitySegment(state, 'buffers', 'capacityBuffers', model.bufferMinutes, total),
    capacitySegment(state, 'free', 'capacityRemaining', Math.max(0, remaining), total)
  ].filter(Boolean);

  const notes = [];
  if (model.estimated) {
    notes.push(h('span', { class: 'capacity-note capacity-estimate-note' },
      t('capacityEstimateNote')));
    notes.push(h('span', { class: 'capacity-note capacity-unknown' },
      t('capacityUnknownTasks', { n: state.localize(model.unknownTaskCount) })));
  }
  if (model.windowEmpty) notes.push(h('span', { class: 'capacity-note capacity-empty' }, t('capacityEmptyWindow')));
  if (model.breakClamped) notes.push(h('span', { class: 'capacity-note capacity-clamped' }, t('capacityBreakClamped')));

  return h('section', {
    class: `capacity-panel${overbooked ? ' capacity-overbooked' : ''}`,
    'aria-label': t('dayCapacity'),
    dataset: {
      capacity: overbooked ? 'over' : 'free',
      capacityMinutes: String(remaining),
      estimated: String(model.estimated)
    }
  }, [
    h('div', { class: 'capacity-head' }, [
      h('span', { class: 'capacity-title' }, t('dayCapacity')),
      h('span', { class: 'capacity-value' }, valueText),
      model.estimated ? h('span', { class: 'capacity-badge' }, t('capacityEstimatedBadge')) : null
    ]),
    h('div', {
      class: 'capacity-meter',
      role: 'img',
      'aria-label': `${t('capacityMeterLabel')}: ${formula}`,
      title: formula
    }, segments),
    h('p', { class: 'capacity-formula' }, formula),
    notes.length ? h('div', { class: 'capacity-notes' }, notes) : null,
    capacityBaseForm(state, model)
  ]);
}
