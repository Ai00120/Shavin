// Encrypted backup dialogs (BACKUP-UI-01).
//
// Two actions reuse the existing host lifecycle: create seals the newest
// verified plaintext backup and copies the container to a file the user picks,
// restore authenticates and validates a container file and only then returns
// the document.  The passphrase lives in a local variable and in the password
// fields while the dialog is open; it is cleared before the bridge call and is
// never written to preferences, storage or a log.  Nothing here writes the live
// document: a restore still goes through the shared confirmation and the single
// `replaceData` path a plaintext restore uses.
import { h, openModal, button, field, formRow, showToast } from './dom.js';
import { openConfirm } from './dialogs.js';
import { bridge } from './bridge.js';
import {
  PASSPHRASE_MAX_LENGTH,
  PASSPHRASE_MIN_LENGTH,
  confirmationProblem,
  errorMessageKey,
  passphraseProblem
} from '../core/backup-encryption.js';

const passwordField = (id, autocomplete) => field('password', {
  id,
  autocomplete,
  spellcheck: 'false',
  autocapitalize: 'off',
  minlength: String(PASSPHRASE_MIN_LENGTH),
  maxlength: String(PASSPHRASE_MAX_LENGTH)
});

function formatSize(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return '';
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${Math.round(value / 1024)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

// The consequences the user must read before a container is created.  They are
// the same five codes the host returns from EnableWarnings; the text is local.
const warningLines = (t) => [
  t('encryptedBackupWarnOnlyKey'),
  t('encryptedBackupWarnNoRecovery'),
  t('encryptedBackupWarnPlaintextPath')
];

export function openEncryptedBackupCreate(state, { reopen } = {}) {
  const t = state.t;
  const password = passwordField('encryptedBackupPassword', 'new-password');
  const confirmation = passwordField('encryptedBackupConfirm', 'new-password');
  const acknowledge = h('input', { type: 'checkbox', id: 'encryptedBackupAcknowledge' });
  const status = h('p', { class: 'hint', id: 'encryptedBackupStatus', role: 'status', 'aria-live': 'polite' }, '');
  const submitButton = button(t('encryptedBackupCreateAction'), 'primary-btn', () => { void submit(); }, {
    id: 'encryptedBackupCreateSubmit'
  });

  const card = h('div', {}, [
    h('h3', {}, t('encryptedBackupCreateTitle')),
    h('p', {}, t('encryptedBackupIntro')),
    h('ul', { class: 'warning-box encrypted-backup-facts' }, [
      h('li', {}, t('encryptedBackupEncryptedScope')),
      h('li', {}, t('encryptedBackupExcludedScope')),
      ...warningLines(t).map((line) => h('li', {}, line))
    ]),
    h('div', { class: 'form-grid' }, [
      formRow(t('encryptedBackupPassword'), password, { full: true, hint: t('encryptedBackupPasswordHint') }),
      formRow(t('encryptedBackupConfirm'), confirmation, { full: true }),
      h('div', { class: 'form-row span-full' }, [
        h('label', { class: 'check-row' }, [
          acknowledge,
          h('span', {}, t('encryptedBackupAcknowledge'))
        ])
      ])
    ]),
    status,
    h('div', { class: 'modal-actions' }, [
      button(t('cancel'), 'subtle-btn', () => modal.close()),
      submitButton
    ])
  ]);

  // Closing the dialog in any way clears the fields and returns the user to the
  // settings surface this dialog replaced.
  const modal = openModal(card, {
    wide: true,
    onClose: () => {
      password.value = '';
      confirmation.value = '';
      if (typeof reopen === 'function') reopen();
    }
  });
  password.focus();

  async function submit() {
    const problem = passphraseProblem(password.value);
    if (problem) {
      showToast(t(errorMessageKey(problem)), 'error');
      password.focus();
      return;
    }
    const mismatch = confirmationProblem(password.value, confirmation.value);
    if (mismatch) {
      showToast(t(errorMessageKey(mismatch)), 'error');
      confirmation.focus();
      return;
    }
    if (!acknowledge.checked) {
      showToast(t('encryptedBackupAcknowledgeRequired'), 'error');
      acknowledge.focus();
      return;
    }

    // Captured once and cleared before the native save dialog opens, so the
    // secret is not left in a live field while the user is picking a file.
    const acknowledged = acknowledge.checked;
    const passphrase = password.value;
    password.value = '';
    confirmation.value = '';
    submitButton.disabled = true;
    status.textContent = t('encryptedBackupWorking');

    const result = await bridge.createEncryptedBackup(passphrase, acknowledged);
    submitButton.disabled = false;
    status.textContent = '';

    if (result?.ok) {
      modal.close();
      const size = formatSize(result.sizeBytes);
      showToast(size ? t('encryptedBackupCreatedSize', { size }) : t('encryptedBackupCreated'), 'success');
      void state.refreshBackupHealth();
      return;
    }
    if (result?.cancelled) {
      status.textContent = t('encryptedBackupExportCancelled');
      password.focus();
      return;
    }
    showToast(t(errorMessageKey(result?.error)), 'error');
    password.focus();
  }
}

export function openEncryptedBackupRestore(state, { reopen } = {}) {
  const t = state.t;
  const password = passwordField('encryptedBackupRestorePassword', 'current-password');
  const status = h('p', { class: 'hint', id: 'encryptedBackupRestoreStatus', role: 'status', 'aria-live': 'polite' }, '');
  const submitButton = button(t('encryptedBackupRestoreAction'), 'primary-btn', () => { void submit(); }, {
    id: 'encryptedBackupRestoreSubmit'
  });

  const card = h('div', {}, [
    h('h3', {}, t('encryptedBackupRestoreTitle')),
    h('p', {}, t('encryptedBackupRestoreIntro')),
    h('ul', { class: 'warning-box encrypted-backup-facts' }, [
      h('li', {}, t('encryptedBackupRestoreSafety')),
      h('li', {}, t('encryptedBackupExcludedScope')),
      h('li', {}, t('encryptedBackupRestoreNoAttachments'))
    ]),
    h('div', { class: 'form-grid' }, [
      formRow(t('encryptedBackupPassword'), password, { full: true, hint: t('encryptedBackupRestorePasswordHint') })
    ]),
    status,
    h('div', { class: 'modal-actions' }, [
      button(t('cancel'), 'subtle-btn', () => modal.close()),
      submitButton
    ])
  ]);

  const modal = openModal(card, {
    wide: true,
    onClose: () => {
      password.value = '';
      if (typeof reopen === 'function') reopen();
    }
  });
  password.focus();

  async function submit() {
    if (!password.value) {
      showToast(t('encryptedErrorPassphrase'), 'error');
      password.focus();
      return;
    }
    const passphrase = password.value;
    password.value = '';
    submitButton.disabled = true;
    status.textContent = t('encryptedBackupWorking');

    // The host asks for the file, authenticates it and creates the verified
    // pre-restore backup; no live data changes yet.
    const result = await bridge.restoreEncryptedBackup(passphrase);
    submitButton.disabled = false;
    status.textContent = '';

    if (!result?.ok) {
      if (result?.cancelled) {
        status.textContent = t('encryptedBackupRestoreFileCancelled');
        password.focus();
        return;
      }
      showToast(t(errorMessageKey(result?.error)), 'error');
      password.focus();
      return;
    }

    modal.close();
    const confirmed = await openConfirm(state, t('encryptedBackupRestoreConfirm'), {
      title: t('encryptedBackupRestoreTitle'),
      okLabel: t('restore'),
      danger: true
    });
    if (!confirmed) {
      showToast(t('encryptedBackupRestoreKept'), 'success');
      if (typeof reopen === 'function') reopen();
      return;
    }
    state.replaceData(result.data);
    showToast(t('encryptedBackupRestored'), 'success');
    void state.refreshBackupHealth();
    if (typeof reopen === 'function') reopen();
  }
}
