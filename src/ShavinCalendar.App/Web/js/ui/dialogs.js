// Modal forms: event editor, task editor, settings, search, import preview.
import { h, openModal, button, iconButton, formRow, field, select, showToast } from './dom.js';
import { COMMON_TIME_ZONES } from '../core/timezone.js';
import { PRIORITIES, STATUSES, TASK_LINK_KINDS, TASK_NEXT_ACTION_MAX, TASK_ESTIMATE_MAX_MINUTES,
  TASK_WAITING_REASON_MAX,
  allowedTaskTransitions, normalizeEvent, normalizeTask, eventEditInitial, buildEventEditPayload,
  validateEvent, isRecordDeleted } from '../core/model.js';
import { taskDueHistoryAfterChange, taskPostponeStats, wouldCreateTaskDependencyCycle } from '../core/task-graph.js';
import { TASK_STATUS_LABEL_KEYS } from '../core/i18n.js';
import { WEEKDAY_TOKENS } from '../core/recurrence.js';
import { createAttachmentSection } from './attachments.js';
import { createReminderListEditor, REMINDER_OPTIONS } from './reminder-editor.js';

export { REMINDER_OPTIONS };

const FREQ_OPTIONS = (t) => [
  { value: '', label: t('noRecurrence') },
  { value: 'DAILY', label: t('daily') },
  { value: 'WEEKLY', label: t('weekly') },
  { value: 'MONTHLY', label: t('monthly') },
  { value: 'YEARLY', label: t('yearly') }
];

export function openEventEditor(state, { event = null, occurrence = null, date, time = '09:00', initialReminders = null } = {}) {
  const t = state.t;
  const isEdit = Boolean(event);
  const template = event || normalizeEvent({
    title: '',
    allDay: false,
    start: { date: date || state.selectedISO, time, tz: state.prefs.timeZoneId },
    durationMinutes: 60,
    calendarId: state.data.calendars?.[0]?.id || 'personal'
  });
  const editingOccurrence = Boolean(event?.recurrence && occurrence);
  const initial = editingOccurrence ? eventEditInitial(event, occurrence) : template;

  const titleInput = field('text', { value: initial.title, maxlength: '200', required: true, placeholder: t('title') });
  const allDayInput = h('input', { type: 'checkbox', checked: initial.allDay });
  const dateInput = field('date', { value: initial.start.date });
  const timeInput = field('time', { value: initial.start.time || '09:00', step: '60' });
  // Hours stay editable, but an untouched field keeps the stored minute value
  // instead of being recomputed from a rounded hour figure.
  const durationInput = field('number', { value: initial.durationMinutes / 60, min: '0', max: '720', step: '0.25' });
  let durationEdited = false;
  durationInput.addEventListener('input', () => { durationEdited = true; });
  const tzSelect = select([...new Set([state.prefs.timeZoneId, ...COMMON_TIME_ZONES, initial.start.tz].filter(Boolean))].map((zone) => ({ value: zone, label: zone })), initial.start.tz || state.prefs.timeZoneId);
  const locationInput = field('text', { value: initial.location || '', maxlength: '500' });
  const urlInput = field('url', { value: initial.url || '', maxlength: '2000' });
  const descriptionInput = h('textarea', { maxlength: '20000' }, initial.description || '');
  const categorySelect = select([{ value: '', label: t('none') }, ...state.data.categories.map((c) => ({ value: c.id, label: state.locale === 'fa' ? c.nameFa : c.nameEn }))], initial.category || '');
  const prioritySelect = select(PRIORITIES.map((p) => ({ value: p, label: t(p) })), initial.priority);
  const statusSelect = select(STATUSES.map((s) => ({ value: s, label: t(s) })), initial.status);
  // Every reminder is editable: the list editor adds, edits and removes rows,
  // so the form can no longer drop the entries it does not show (R-07).
  // A caller may seed the reminder list (the day panel's reminder quick
  // action); an explicit seed wins over the record's own reminders.
  const reminderEditor = createReminderListEditor(state, {
    reminders: initialReminders || initial.reminders || []
  });

  const recurrence = initial.recurrence || null;
  const freqSelect = select(FREQ_OPTIONS(t), recurrence?.freq || '');
  const intervalInput = field('number', { value: recurrence?.interval || 1, min: '1', max: '99' });
  const countInput = field('number', { value: recurrence?.count ?? '', min: '1', max: '999', placeholder: t('count') });
  const untilInput = field('date', { value: recurrence?.until?.date || '' });
  const weekdayPicker = h('div', { class: 'weekday-picker' });
  const selectedDays = new Set((recurrence?.byDay || []).map((d) => d.day));
  for (const token of WEEKDAY_TOKENS) {
    const btn = h('button', { type: 'button', class: selectedDays.has(token) ? 'on' : '' }, token);
    btn.addEventListener('click', () => {
      if (selectedDays.has(token)) selectedDays.delete(token); else selectedDays.add(token);
      btn.classList.toggle('on', selectedDays.has(token));
    });
    weekdayPicker.append(btn);
  }
  const recurrenceBox = h('div', { class: 'form-grid span-full' }, [
    formRow(t('interval'), intervalInput),
    formRow(t('count'), countInput),
    formRow(t('until'), untilInput),
    formRow(t('weekdays'), weekdayPicker, { full: true })
  ]);
  const updateRecurrenceVisibility = () => {
    recurrenceBox.classList.toggle('hidden', !freqSelect.value);
    weekdayPicker.classList.toggle('hidden', freqSelect.value !== 'WEEKLY');
  };
  freqSelect.addEventListener('change', updateRecurrenceVisibility);
  updateRecurrenceVisibility();

  const scopeRow = editingOccurrence
    ? formRow(t('series'), select([
      { value: 'occurrence', label: t('thisOccurrence') },
      { value: 'series', label: t('allSeries') }
    ], 'occurrence'))
    : null;

  const unsupportedParts = [...(initial.unsupportedProperties || []), ...(initial.recurrence?.unsupported || [])];
  const unsupportedNotice = unsupportedParts.length
    ? h('div', { class: 'form-row span-full' }, [
      h('div', { class: 'warning-box' }, t('unsupportedPreserved', { list: unsupportedParts.join(', ') }))
    ])
    : null;

  // Attachments are metadata on the record; the section edits an in-memory copy
  // and the payload carries the final list.
  let attachments = initial.attachments || [];
  const attachmentSection = createAttachmentSection(state, {
    attachments,
    onChange: (next) => { attachments = next; }
  });

  const syncAllDay = () => {
    timeInput.disabled = allDayInput.checked;
    durationInput.disabled = allDayInput.checked;
  };
  allDayInput.addEventListener('change', syncAllDay);
  syncAllDay();

  const card = h('div', {}, [
    h('h3', {}, isEdit ? t('edit') : t('addEvent')),
    h('p', { class: 'muted' }, `${state.formatDate(dateInput.value)} · ${state.formatSecondary(dateInput.value)}`),
    h('div', { class: 'form-grid' }, [
      formRow(t('title'), titleInput, { full: true }),
      formRow(t('allDay'), h('label', { class: 'check-row' }, [allDayInput, h('span', {}, t('allDay'))])),
      formRow(t('start'), dateInput),
      formRow(t('timeFormat'), timeInput),
      formRow(t('timeZone'), tzSelect),
      formRow(t('end'), durationInput, { hint: state.locale === 'fa' ? 'مدت به ساعت' : 'duration in hours' }),
      formRow(t('recurrence'), freqSelect),
      recurrenceBox,
      scopeRow,
      unsupportedNotice,
      formRow(t('reminders'), reminderEditor.element, { full: true }),
      formRow(t('category'), categorySelect),
      formRow(t('priority'), prioritySelect),
      formRow(t('status'), statusSelect),
      formRow(t('location'), locationInput, { full: true }),
      formRow(t('url'), urlInput, { full: true }),
      formRow(t('attachmentsTitle'), attachmentSection.element, { full: true }),
      formRow(t('description'), descriptionInput, { full: true })
    ]),
    h('div', { class: 'modal-actions' }, [
      isEdit ? button(t('delete'), 'danger-btn left', () => {
        modal.close();
        state.confirmDeleteEvent(event, occurrence, editingOccurrence);
      }) : null,
      button(t('cancel'), 'subtle-btn', () => modal.close()),
      button(t('save'), 'primary-btn', save)
    ])
  ]);
  const modal = openModal(card, { wide: true });
  attachmentSection.refreshStatuses();

  function save() {
    try {
      if (!titleInput.value.trim()) {
        titleInput.focus();
        showToast(t('required'), 'error');
        return;
      }
      const scope = scopeRow ? scopeRow.querySelector('select').value : 'series';
      const requestedDuration = durationEdited
        ? Math.round((Number(durationInput.value) || 1) * 60)
        : initial.durationMinutes;
      // An event whose end is not after its start is refused here instead of
      // being stored as a silent zero-minute value.
      if (!allDayInput.checked && !(requestedDuration > 0)) {
        durationInput.focus();
        showToast(t('eventEndBeforeStart'), 'error');
        return;
      }
      const values = {
        title: titleInput.value,
        allDay: allDayInput.checked,
        startDate: dateInput.value,
        startTime: allDayInput.checked ? null : timeInput.value,
        tz: tzSelect.value,
        durationMinutes: requestedDuration,
        recurrence: freqSelect.value ? {
          freq: freqSelect.value,
          interval: Math.max(1, Number(intervalInput.value) || 1),
          count: countInput.value ? Number(countInput.value) : null,
          untilDate: untilInput.value || '',
          byDay: selectedDays.size ? [...selectedDays].map((day) => ({ day, ordinal: null })) : []
        } : null,
        reminder: { value: '', edited: false },
        reminders: reminderEditor.value(),
        category: categorySelect.value || null,
        priority: prioritySelect.value,
        status: statusSelect.value,
        description: descriptionInput.value,
        location: locationInput.value,
        url: urlInput.value,
        attachments
      };
      const payload = buildEventEditPayload({
        source: isEdit ? event : null,
        occurrence: editingOccurrence ? occurrence : null,
        scope,
        values
      });
      if (validateEvent(payload).errors.includes('event-end-before-start')) {
        showToast(t('eventEndBeforeStart'), 'error');
        return;
      }
      modal.close();
      state.saveEvent(payload, { scope, original: event, occurrence, editingOccurrence });
    } catch (error) {
      showToast(String(error?.message || error), 'error');
    }
  }
}

// A task is linked to at most one event and one note through the editor; the
// model keeps a list so a later import can carry more without a rewrite.
const TASK_LINK_OPTION_LIMIT = 200;

export function openTaskEditor(state, { task = null, date } = {}) {
  const t = state.t;
  const isEdit = Boolean(task);
  const source = task || normalizeTask({ title: '', dueDate: date || state.selectedISO, priority: 'normal' });
  const titleInput = field('text', { value: source.title, maxlength: '200', required: true });
  const dateInput = field('date', { value: source.dueDate || '' });
  const timeInput = field('time', { value: source.dueTime || '' });
  // Only the current status and the moves the transition table allows are
  // offered, so an illegal transition cannot even be selected.
  const allowedStatuses = allowedTaskTransitions(source.status);
  const statusSelect = select(
    allowedStatuses.map((status) => ({ value: status, label: t(TASK_STATUS_LABEL_KEYS[status]) })),
    source.status,
    { id: 'taskStatusInput' }
  );
  const prioritySelect = select(PRIORITIES.map((p) => ({ value: p, label: t(p) })), source.priority);
  const categorySelect = select([{ value: '', label: t('none') }, ...state.data.categories.map((c) => ({ value: c.id, label: state.locale === 'fa' ? c.nameFa : c.nameEn }))], source.category || '');
  const estimateInput = field('number', {
    id: 'taskEstimateInput',
    value: source.estimateMinutes == null ? '' : source.estimateMinutes,
    min: '0', max: String(TASK_ESTIMATE_MAX_MINUTES), step: '5', placeholder: t('none')
  });
  const nextActionInput = field('text', {
    id: 'taskNextActionInput',
    value: source.nextAction || '', maxlength: String(TASK_NEXT_ACTION_MAX), placeholder: t('taskNextActionHint')
  });
  const notesInput = h('textarea', { maxlength: '5000' }, source.notes || '');
  // A task carries the same reminder list as an event (REM-01); the scalar
  // `reminderMinutes` is derived from its first entry on save.
  const reminderEditor = createReminderListEditor(state, { reminders: source.reminders || [], id: 'taskReminderList' });
  const links = Array.isArray(source.links) ? source.links : [];
  const eventLinkSelect = select([
    { value: '', label: t('taskLinkNone') },
    ...state.data.events
      .filter((event) => !isRecordDeleted(event) || links.some((link) => link.kind === 'event' && link.id === event.id))
      .slice()
      .sort((a, b) => String(b.start?.date || '').localeCompare(String(a.start?.date || '')))
      .slice(0, TASK_LINK_OPTION_LIMIT)
      .map((event) => ({ value: event.id, label: `${state.formatDate(event.start.date)} · ${event.title}` }))
  ], links.find((link) => link.kind === 'event')?.id || '', { id: 'taskEventLink' });
  const noteKeys = Object.keys(state.data.notes || {})
    .filter((key) => String(state.data.notes[key] || '').trim())
    .sort()
    .reverse()
    .slice(0, TASK_LINK_OPTION_LIMIT);
  const noteLinkSelect = select([
    { value: '', label: t('taskLinkNone') },
    ...noteKeys.map((key) => ({ value: key, label: `${key} · ${String(state.data.notes[key]).trim().slice(0, 40)}` }))
  ], links.find((link) => link.kind === 'note')?.id || '', { id: 'taskNoteLink' });
  // Links of a kind the form does not edit are kept, never dropped on save.
  const keptLinks = links.filter((link) => !TASK_LINK_KINDS.includes(link.kind));
  // Dependencies are picked from the tasks that already exist.  A stored edge
  // whose task is gone stays listed (marked missing) so saving cannot drop it
  // without the user seeing it.
  const dependencies = Array.isArray(source.dependsOn) ? source.dependsOn : [];
  const dependencyCandidates = state.data.tasks
    // A trashed task is hidden as a new choice but kept while it is already a
    // dependency, so saving never drops an edge the user did not touch.
    .filter((candidate) => candidate.id !== source.id
      && (!isRecordDeleted(candidate) || dependencies.includes(candidate.id)))
    .slice()
    .sort((a, b) => String(a.dueDate || '9999-12-31').localeCompare(String(b.dueDate || '9999-12-31'))
      || String(a.title).localeCompare(String(b.title)))
    .slice(0, TASK_LINK_OPTION_LIMIT);
  for (const id of dependencies) {
    if (!dependencyCandidates.some((candidate) => candidate.id === id)) {
      dependencyCandidates.push({ id, title: id, missing: true });
    }
  }
  const dependsSelect = h('select', {
    id: 'taskDependsInput',
    multiple: true,
    size: String(Math.min(6, Math.max(3, dependencyCandidates.length || 3)))
  }, dependencyCandidates.map((candidate) => h('option', {
    value: candidate.id,
    selected: dependencies.includes(candidate.id) ? true : null
  }, candidate.missing
    ? `${t('taskDependencyMissing')} · ${candidate.id}`
    : `${candidate.title}${isRecordDeleted(candidate) ? ` · ${t('taskDependencyTrashed')}` : ''}${candidate.dueDate ? ` · ${state.formatDate(candidate.dueDate)}` : ''}`)));
  const waitingInput = field('text', {
    id: 'taskWaitingReasonInput',
    value: source.waitingReason || '',
    maxlength: String(TASK_WAITING_REASON_MAX),
    placeholder: t('taskWaitingReasonHint')
  });
  // The count is read from the stored due history, so the form shows the same
  // number the list does and cannot drift from it.
  const postponeStats = taskPostponeStats(source);
  const postponeNote = h('p', { class: 'task-postpone-note', id: 'taskPostponeNote' },
    postponeStats.count
      ? t('taskPostponeNote', { n: state.localize(postponeStats.count) })
      : t('taskPostponeNone'));
  let attachments = source.attachments || [];
  const attachmentSection = createAttachmentSection(state, {
    attachments,
    onChange: (next) => { attachments = next; }
  });

  const card = h('div', {}, [
    h('h3', {}, isEdit ? t('edit') : t('addTask')),
    h('div', { class: 'form-grid' }, [
      formRow(t('title'), titleInput, { full: true }),
      formRow(t('status'), statusSelect),
      formRow(t('priority'), prioritySelect),
      formRow(t('start'), dateInput),
      formRow(t('timeFormat'), timeInput),
      formRow(t('taskEstimate'), estimateInput),
      formRow(t('category'), categorySelect),
      formRow(t('reminders'), reminderEditor.element, { full: true }),
      formRow(t('taskNextAction'), nextActionInput, { full: true }),
      formRow(t('taskDependencies'), dependsSelect, { full: true, hint: t('taskDependencyHint') }),
      formRow(t('taskWaitingReason'), waitingInput, { full: true }),
      formRow(t('taskLinkEvent'), eventLinkSelect),
      formRow(t('taskLinkNote'), noteLinkSelect),
      formRow(t('attachmentsTitle'), attachmentSection.element, { full: true }),
      formRow(t('notes'), notesInput, { full: true })
    ]),
    postponeNote,
    h('div', { class: 'modal-actions' }, [
      isEdit ? button(t('delete'), 'danger-btn left', () => { modal.close(); state.deleteTask(task); }) : null,
      button(t('cancel'), 'subtle-btn', () => modal.close()),
      button(t('save'), 'primary-btn', () => {
        if (!titleInput.value.trim()) { showToast(t('required'), 'error'); return; }
        const nextStatus = statusSelect.value;
        if (!allowedStatuses.includes(nextStatus)) {
          showToast(t('taskStatusBlocked', {
            from: t(TASK_STATUS_LABEL_KEYS[source.status]),
            to: t(TASK_STATUS_LABEL_KEYS[nextStatus] || nextStatus)
          }), 'error');
          return;
        }
        const nextDueDate = dateInput.value || null;
        const dependsOn = [...dependsSelect.selectedOptions].map((option) => option.value);
        // The graph is checked before the write, so a cycle is refused instead of
        // being stored and shown later.
        if (wouldCreateTaskDependencyCycle(state.data.tasks, source.id, dependsOn)) {
          showToast(t('taskDependencyCycle'), 'error');
          return;
        }
        const reminders = reminderEditor.value();
        const payload = normalizeTask({
          ...(isEdit ? source : {}),
          title: titleInput.value,
          dueDate: nextDueDate,
          // Only a real edit of an existing due date is a recorded move; a new
          // task has no history to rewrite.
          dueHistory: isEdit ? taskDueHistoryAfterChange(source, nextDueDate) : [],
          dependsOn,
          waitingReason: waitingInput.value,
          dueTime: timeInput.value || null,
          status: nextStatus,
          completedAt: nextStatus === 'done' ? source.completedAt : null,
          priority: prioritySelect.value,
          category: categorySelect.value || null,
          estimateMinutes: estimateInput.value === '' ? null : Number(estimateInput.value),
          nextAction: nextActionInput.value,
          links: [
            ...keptLinks,
            ...(eventLinkSelect.value ? [{ kind: 'event', id: eventLinkSelect.value }] : []),
            ...(noteLinkSelect.value ? [{ kind: 'note', id: noteLinkSelect.value }] : [])
          ],
          reminderMinutes: reminders[0]?.minutesBefore ?? null,
          reminders,
          attachments,
          notes: notesInput.value
        });
        modal.close();
        state.saveTask(payload);
      })
    ])
  ]);
  const modal = openModal(card);
  attachmentSection.refreshStatuses();
}

export function openConfirm(state, message, { okLabel, danger = false, title } = {}) {
  return new Promise((resolve) => {
    // `openModal` calls `onClose` from `close()`, so closing the modal from a
    // button would settle the promise with `false` before the button's own
    // answer.  The first settlement wins and later ones are ignored.
    let settled = false;
    const settle = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const modal = openModal(h('div', {}, [
      h('h3', {}, title || state.t('delete')),
      h('p', {}, message),
      h('div', { class: 'modal-actions' }, [
        button(state.t('cancel'), 'subtle-btn', () => { settle(false); modal.close(); }),
        button(okLabel || state.t('ok'), danger ? 'danger-btn' : 'primary-btn', () => { settle(true); modal.close(); })
      ])
    ]), { onClose: () => settle(false) });
  });
}

export function openSearch(state) {
  const t = state.t;
  const query = field('search', { value: state.searchQuery, placeholder: t('searchPlaceholder') });
  const category = select([{ value: '', label: t('allCategories') }, ...state.data.categories.map((c) => ({ value: c.id, label: state.locale === 'fa' ? c.nameFa : c.nameEn }))], state.searchFilters.category || '');
  const priority = select([{ value: '', label: t('none') }, ...PRIORITIES.map((p) => ({ value: p, label: t(p) }))], state.searchFilters.priority || '');
  const results = h('div', { class: 'event-list', style: { maxHeight: '300px' } });
  const render = () => {
    state.searchQuery = query.value;
    state.searchFilters.category = category.value || null;
    state.searchFilters.priority = priority.value || null;
    const items = state.data.events
      .filter((event) => !isRecordDeleted(event))
      .filter((event) => state.eventMatches(event, state.searchQuery))
      .filter((event) => !state.searchFilters.category || event.category === state.searchFilters.category)
      .filter((event) => !state.searchFilters.priority || event.priority === state.searchFilters.priority)
      .sort((a, b) => a.start.date.localeCompare(b.start.date))
      .slice(0, 200);
    results.replaceChildren();
    if (!items.length) results.append(h('div', { class: 'empty-state' }, t('noResults')));
    for (const event of items) {
      results.append(h('button', {
        type: 'button', class: 'event-item', style: { width: '100%' },
        onclick: () => { modal.close(); state.select(event.start.date); state.openEvent(event, null); }
      }, [
        h('span', { class: 'event-main' }, [h('i', { class: 'swatch', style: { background: event.color || state.categoryColor(event.category) } }), h('span', { class: 'label' }, event.title)]),
        h('span', { class: 'muted' }, state.formatDate(event.start.date))
      ]));
    }
  };
  query.addEventListener('input', render);
  category.addEventListener('change', render);
  priority.addEventListener('change', render);
  const card = h('div', {}, [
    h('h3', {}, t('search')),
    h('div', { class: 'form-grid' }, [
      formRow(t('search'), query, { full: true }),
      formRow(t('category'), category),
      formRow(t('priority'), priority)
    ]),
    h('div', { class: 'panel-section-title', style: { marginTop: '12px' } }, t('results')),
    results
  ]);
  const modal = openModal(card, { wide: true });
  render();
  query.focus();
}

export function openImportPreview(state, parsed, fileName, onConfirm) {
  const t = state.t;
  const strategy = select([
    { value: 'skip', label: `${t('skipped')} (UID)` },
    { value: 'replace', label: t('replaced') },
    { value: 'duplicate', label: t('duplicate') }
  ], 'skip');
  const destination = select(
    (state.data.calendars || []).map((calendar) => ({
      value: calendar.id,
      label: state.locale === 'fa' ? calendar.nameFa : calendar.nameEn
    })),
    state.data.calendars?.[0]?.id || 'personal'
  );
  const card = h('div', {}, [
    h('h3', {}, t('importPreview')),
    h('p', { class: 'muted' }, fileName || ''),
    h('div', { class: 'report-box' }, [
      `${t('events')}: ${parsed.events.length}\n`,
      parsed.duplicates?.length ? `${t('duplicateUid')}: ${parsed.duplicates.join(', ')}\n` : '',
      parsed.unsupported?.length ? `${t('unsupportedProps')}: ${parsed.unsupported.join(', ')}\n` : '',
      parsed.unsupportedComponents?.length ? `${t('unsupportedComponents')}: ${parsed.unsupportedComponents.join(', ')}\n` : '',
      parsed.errors?.length ? `${t('error')}: ${parsed.errors.join('; ')}\n` : '',
      parsed.warnings?.length ? `${t('warning')}: ${parsed.warnings.slice(0, 10).join('; ')}` : ''
    ].join('')),
    parsed.errors?.length ? h('div', { class: 'warning-box' }, `${t('error')}: ${parsed.errors.slice(0, 3).join('; ')}`) : null,
    h('div', { class: 'form-grid' }, [
      formRow(t('filters'), strategy),
      formRow(t('calendar'), destination)
    ]),
    h('div', { class: 'modal-actions' }, [
      button(t('cancel'), 'subtle-btn', () => modal.close()),
      button(t('confirmImport'), 'primary-btn', () => {
        modal.close();
        onConfirm(strategy.value, destination.value);
      }, { disabled: !parsed.events.length })
    ])
  ]);
  const modal = openModal(card, { wide: true });
}

/**
 * A progress dialog for a sliced job (ADR-018): one bar, one percentage and one
 * cancel button.  Closing it — by the button, Escape or an outside press —
 * aborts the run through the returned signal, so a cancelled import has written
 * nothing and the caller can say so.
 */
export function openWorkProgress(state, { titleKey, bodyKey }) {
  const controller = new AbortController();
  const bar = h('progress', {
    class: 'work-progress-bar', max: '100', value: '0', 'aria-label': state.t(titleKey)
  });
  const value = h('span', { class: 'work-progress-value' }, state.t('workProgress', { percent: state.localize(0) }));
  const card = h('div', { class: 'work-progress' }, [
    h('h3', {}, state.t(titleKey)),
    h('p', { class: 'muted' }, state.t(bodyKey)),
    bar,
    value,
    h('div', { class: 'modal-actions' }, [
      button(state.t('cancel'), 'subtle-btn', () => modal.close())
    ])
  ]);
  const modal = openModal(card, { onClose: () => controller.abort() });
  return {
    signal: controller.signal,
    update(ratio) {
      const percent = Number.isFinite(ratio) ? Math.max(0, Math.min(100, Math.round(ratio * 100))) : 0;
      bar.value = percent;
      value.textContent = state.t('workProgress', { percent: state.localize(percent) });
    },
    close() { modal.close(); }
  };
}

export function openDatePicker(state, currentISO, onPick) {
  const input = field('date', { value: currentISO });
  const card = h('div', {}, [
    h('h3', {}, state.t('selectedDay')),
    formRow(state.t('from'), input),
    h('div', { class: 'modal-actions' }, [
      button(state.t('cancel'), 'subtle-btn', () => modal.close()),
      button(state.t('ok'), 'primary-btn', () => { modal.close(); onPick(input.value); })
    ])
  ]);
  const modal = openModal(card);
}
