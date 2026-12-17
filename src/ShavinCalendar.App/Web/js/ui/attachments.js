// Attachment editor (P4-06 / CAP-06).
//
// One reusable section is embedded in the event editor, the task editor and the
// inbox attachment dialog.  It renders metadata only: a stored file is opened
// through the host (a local copy), a link is displayed as text and is never
// fetched or launched, so the UI adds no network egress of its own (ADR-004).
import { h, button, field, formRow, openModal } from './dom.js';
import {
  ATTACHMENT_MAX_PER_RECORD, addAttachment, removeAttachment, replaceAttachment,
  attachmentFromStore, attachmentState, attachmentStateMap, attachmentsOf,
  createLinkAttachment, formatAttachmentSize, validateAttachmentLink
} from '../core/attachments.js';

const ERROR_KEYS = Object.freeze({
  'too-large': 'attachmentTooLarge',
  'unsafe-type': 'attachmentUnsafeType',
  'empty-file': 'attachmentEmpty',
  'missing-source': 'attachmentSourceMissing',
  'source-not-a-file': 'attachmentSourceMissing',
  'copy-failed': 'attachmentCopyFailed',
  'host-only': 'attachmentHostOnly',
  'attachment-limit': 'attachmentLimit',
  'attachment-invalid': 'attachmentInvalid',
  'attachment-duplicate': 'attachmentInvalid'
});

export function attachmentErrorKey(code) {
  return ERROR_KEYS[code] || 'attachmentCopyFailed';
}

function linkHost(url) {
  try { return new URL(url).hostname || ''; } catch { return ''; }
}

/**
 * @param {object} state app state (provides `t`, `localize`, bridge helpers)
 * @param {object} options
 * @param {Array} options.attachments initial entries
 * @param {(next: Array) => void} options.onChange called with the new list
 */
export function createAttachmentSection(state, { attachments = [], onChange = () => {} } = {}) {
  const t = state.t;
  let list = attachmentsOf({ attachments });
  let statuses = new Map();

  const countEl = h('span', { class: 'attachment-count' });
  const listEl = h('ul', { class: 'attachment-list', 'aria-label': t('attachmentsTitle') });
  const emptyEl = h('p', { class: 'attachment-empty muted' }, t('attachmentNone'));
  const errorEl = h('p', { class: 'attachment-error', role: 'status' });
  const linkName = field('text', { maxlength: '200', placeholder: t('attachmentLinkName'), 'aria-label': t('attachmentLinkName') });
  const linkUrl = field('url', { maxlength: '2048', placeholder: 'https://', 'aria-label': t('attachmentLinkUrl') });
  const linkForm = h('div', { class: 'attachment-link-form hidden' }, [
    formRow(t('attachmentLinkName'), linkName),
    formRow(t('attachmentLinkUrl'), linkUrl),
    h('div', { class: 'attachment-link-actions' }, [
      button(t('attachmentLinkCancel'), 'subtle-btn', () => closeLinkForm()),
      button(t('attachmentLinkAdd'), 'primary-btn', () => addLink())
    ])
  ]);
  const addFileBtn = button(t('attachmentAddFile'), 'text-btn attachment-add-file', () => addFile());
  const addLinkBtn = button(t('attachmentAddLink'), 'text-btn attachment-add-link', () => openLinkForm());

  const emit = () => {
    onChange(list);
  };

  const setError = (message) => {
    errorEl.textContent = message || '';
    errorEl.classList.toggle('hidden', !message);
  };

  function closeLinkForm() {
    linkForm.classList.add('hidden');
    linkName.value = '';
    linkUrl.value = '';
    setError('');
  }

  function openLinkForm() {
    linkForm.classList.remove('hidden');
    setError('');
    linkName.focus();
  }

  function addLink() {
    const validated = validateAttachmentLink({ name: linkName.value, url: linkUrl.value });
    if (!validated.ok) {
      setError(t('attachmentLinkInvalid'));
      linkUrl.focus();
      return;
    }
    try {
      list = addAttachment({ attachments: list }, createLinkAttachment({ name: linkName.value, url: linkUrl.value })).attachments;
    } catch (error) {
      setError(t(attachmentErrorKey(String(error?.message || error))));
      return;
    }
    closeLinkForm();
    emit();
    render();
  }

  async function addFile() {
    if (list.length >= ATTACHMENT_MAX_PER_RECORD) {
      setError(t('attachmentLimit', { n: state.localize(ATTACHMENT_MAX_PER_RECORD) }));
      return;
    }
    const result = await state.pickAttachmentFile();
    if (!result || result.cancelled) return;
    if (!result.ok) {
      setError(t(attachmentErrorKey(result.error)));
      return;
    }
    const entry = attachmentFromStore(result.attachment);
    if (!entry) {
      setError(t('attachmentInvalid'));
      return;
    }
    try {
      list = addAttachment({ attachments: list }, entry).attachments;
    } catch (error) {
      setError(t(attachmentErrorKey(String(error?.message || error))));
      return;
    }
    setError('');
    emit();
    render();
    await refreshStatuses();
  }

  async function reattach(entry) {
    const result = await state.pickAttachmentFile();
    if (!result || result.cancelled) return;
    if (!result.ok) {
      setError(t(attachmentErrorKey(result.error)));
      return;
    }
    const replacement = attachmentFromStore(result.attachment);
    if (!replacement) {
      setError(t('attachmentInvalid'));
      return;
    }
    list = replaceAttachment({ attachments: list }, entry.id, {
      type: replacement.type,
      name: entry.name || replacement.name,
      storedId: replacement.storedId,
      extension: replacement.extension,
      mime: replacement.mime,
      sizeBytes: replacement.sizeBytes,
      sha256: replacement.sha256
    }).attachments;
    setError('');
    emit();
    render();
    await refreshStatuses();
  }

  function remove(entry) {
    // Reference only: the managed copy and the user's original both stay.
    list = removeAttachment({ attachments: list }, entry.id).attachments;
    setError('');
    emit();
    render();
  }

  function row(entry) {
    const stateName = attachmentState(entry, statuses);
    const isLink = entry.type === 'link';
    const kindLabel = t(isLink ? 'attachmentKindLink' : entry.type === 'image' ? 'attachmentKindImage' : 'attachmentKindFile');
    const detail = isLink ? linkHost(entry.url) : formatAttachmentSize(entry.sizeBytes);
    const statusText = stateName === 'missing'
      ? t('attachmentMissing')
      : stateName === 'changed' ? t('attachmentChanged') : '';
    // Each action repeats the entry name, so a screen reader user hears which
    // attachment a button belongs to.
    const named = (label) => ({ 'aria-label': `${label}: ${entry.name}` });
    const actions = [];
    if (!isLink) {
      actions.push(button(t('attachmentOpen'), 'text-btn attachment-open',
        () => state.openStoredAttachment(entry), named(t('attachmentOpen'))));
    }
    if (!isLink && (stateName === 'missing' || stateName === 'changed')) {
      actions.push(button(t('attachmentReattach'), 'text-btn attachment-reattach',
        () => reattach(entry), named(t('attachmentReattach'))));
    }
    actions.push(button(t('attachmentRemove'), 'text-btn danger attachment-remove',
      () => remove(entry), named(t('attachmentRemove'))));
    return h('li', {
      class: `attachment-item kind-${entry.type} state-${stateName}`,
      dataset: { attachmentId: entry.id, state: stateName },
      'aria-label': [entry.name, kindLabel, detail, statusText].filter(Boolean).join(state.locale === 'fa' ? '، ' : ', ')
    }, [
      h('span', { class: 'attachment-body' }, [
        h('span', { class: 'attachment-name' }, entry.name),
        h('span', { class: 'attachment-meta muted' }, [kindLabel, detail].filter(Boolean).join(' · ')),
        isLink ? h('span', { class: 'attachment-url' }, entry.url) : null,
        statusText ? h('span', { class: 'attachment-status' }, statusText) : null
      ]),
      h('span', { class: 'attachment-actions' }, actions)
    ]);
  }

  function render() {
    countEl.textContent = t('attachmentCount', { n: state.localize(list.length) });
    listEl.replaceChildren(...list.map(row));
    emptyEl.classList.toggle('hidden', list.length > 0);
    addFileBtn.disabled = list.length >= ATTACHMENT_MAX_PER_RECORD;
    addLinkBtn.disabled = list.length >= ATTACHMENT_MAX_PER_RECORD;
  }

  async function refreshStatuses() {
    const files = list.filter((entry) => entry.storedId);
    if (!files.length) {
      statuses = new Map();
      render();
      return;
    }
    const result = await state.attachmentStatuses(files);
    statuses = attachmentStateMap(result?.statuses);
    render();
  }

  const element = h('div', { class: 'attachment-section' }, [
    h('div', { class: 'attachment-toolbar' }, [
      countEl,
      addFileBtn,
      addLinkBtn
    ]),
    h('p', { class: 'attachment-hint muted' }, t('attachmentStoredHint')),
    emptyEl,
    listEl,
    linkForm,
    errorEl
  ]);

  render();
  // Replacing the whole list is how a caller that keeps its own list (the
  // post-trade chart picker) hands a new file to the shared section.
  function setValue(next) {
    list = attachmentsOf({ attachments: next });
    emit();
    render();
    return refreshStatuses();
  }
  return { element, value: () => list, refreshStatuses, setValue };
}

/**
 * Inbox attachments are edited in their own dialog because an inbox row has no
 * editor of its own; every change is written through the state method that
 * normalises the item, so the store stays the only writer of files.
 */
export function openInboxAttachmentsDialog(state, item) {
  const t = state.t;
  const section = createAttachmentSection(state, {
    attachments: item.attachments || [],
    onChange: (next) => state.saveInboxAttachments(item.id, next)
  });
  const card = h('div', {}, [
    h('h3', {}, t('attachmentInboxTitle')),
    h('p', { class: 'muted attachment-source' }, String(item.rawText || '').slice(0, 120)),
    section.element,
    h('div', { class: 'modal-actions' }, [
      button(t('attachmentClose'), 'subtle-btn', () => modal.close())
    ])
  ]);
  const modal = openModal(card, { wide: true });
  section.refreshStatuses();
  return modal;
}
