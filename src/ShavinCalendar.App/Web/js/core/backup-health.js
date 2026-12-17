// Backup health view (P8-03).  Pure: the host owns the state machine and this
// module only validates the snapshot and turns it into localized rows, so the
// settings line is testable without a browser or a timer.
export const BACKUP_HEALTH_STATES = Object.freeze([
  'ok', 'stale', 'failed', 'running', 'unverified', 'no-backup', 'unknown'
]);

export const BACKUP_STATE_KEYS = Object.freeze({
  ok: 'backupStateOk',
  stale: 'backupStateStale',
  failed: 'backupStateFailed',
  running: 'backupStateRunning',
  unverified: 'backupStateUnverified',
  'no-backup': 'backupStateNoBackup',
  unknown: 'backupStateUnknown'
});

const MAX_ERROR_LENGTH = 64;
const MAX_NAME_LENGTH = 160;

function isoOrNull(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 40) return null;
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

function count(value) {
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
}

/**
 * Defensive read of the host snapshot.  A missing field never becomes "0
 * backups" or "verified"; it stays unknown, and an unsupported surface is
 * marked so the UI can say so instead of showing a healthy empty state.
 */
export function normalizeBackupHealth(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  return {
    available: source.unsupported !== true && source.ok !== false && source.available !== false,
    state: BACKUP_HEALTH_STATES.includes(source.state) ? source.state : 'unknown',
    lastSuccessAt: isoOrNull(source.lastSuccessAt),
    lastAttemptAt: isoOrNull(source.lastAttemptAt),
    nextDueAt: isoOrNull(source.nextDueAt),
    lastError: typeof source.lastError === 'string' && source.lastError.length > 0
      ? source.lastError.slice(0, MAX_ERROR_LENGTH)
      : null,
    running: source.running === true,
    verified: source.verified === true,
    latestName: typeof source.latestName === 'string' && source.latestName.length > 0
      ? source.latestName.slice(0, MAX_NAME_LENGTH)
      : null,
    verifiedCount: count(source.verifiedCount),
    corruptCount: count(source.corruptCount),
    totalCount: count(source.totalCount),
    totalBytes: count(source.totalBytes)
  };
}

/**
 * Rows for the settings surface.  Every value is already localized text and the
 * caller renders it with `textContent`, so a backup name or an error code can
 * never become markup.
 */
export function backupHealthView(raw, t, formatDateTime = (iso) => iso) {
  const health = normalizeBackupHealth(raw);
  if (!health.available) {
    return {
      ...health,
      stateKey: 'backupStateUnsupported',
      stateText: t('backupStateUnsupported'),
      lines: [{ id: 'state', label: t('backupHealth'), value: t('backupStateUnsupported') }]
    };
  }

  const stateKey = BACKUP_STATE_KEYS[health.state];
  const lines = [
    { id: 'state', label: t('backupHealth'), value: t(stateKey) },
    {
      id: 'lastSuccess',
      label: t('backupLastSuccess'),
      value: health.lastSuccessAt ? formatDateTime(health.lastSuccessAt) : t('backupNever')
    },
    {
      id: 'verification',
      label: t('backupVerification'),
      value: t(health.verified ? 'backupVerified' : 'backupNotVerified')
    },
    {
      id: 'error',
      label: t('backupLastError'),
      value: health.lastError ? health.lastError : t('backupNoError')
    },
    { id: 'verifiedCount', label: t('backupVerifiedCount'), value: String(health.verifiedCount) }
  ];

  return { ...health, stateKey, stateText: t(stateKey), lines };
}
