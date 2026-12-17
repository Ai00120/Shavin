// Backup health view (P8-03 / AC-4). The host owns the state machine; this
// module only validates the snapshot and maps it to localized rows, so every
// case is a plain call with a stub translator and formatter.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BACKUP_HEALTH_STATES, BACKUP_STATE_KEYS, backupHealthView, normalizeBackupHealth
} from '../src/ShavinCalendar.App/Web/js/core/backup-health.js';
import { STRINGS } from '../src/ShavinCalendar.App/Web/js/core/i18n.js';

const t = (key) => key;
const formatDateTime = (iso) => `D:${iso}`;

const HEALTHY = {
  ok: true,
  state: 'ok',
  lastSuccessAt: '2026-12-17T08:00:00.000Z',
  lastAttemptAt: '2026-12-17T08:00:00.000Z',
  lastError: null,
  running: false,
  verified: true,
  latestName: 'ShavinCalendar.data.json.20261217-080000-000.scheduled.bak',
  nextDueAt: '2026-12-18T08:00:00.000Z',
  verifiedCount: 3,
  corruptCount: 0,
  totalCount: 3,
  totalBytes: 4096
};

const line = (view, id) => view.lines.find((item) => item.id === id);

test('an empty snapshot is unknown, never healthy', () => {
  const health = normalizeBackupHealth(null);

  assert.equal(health.available, true);
  assert.equal(health.state, 'unknown');
  assert.equal(health.verified, false);
  assert.equal(health.verifiedCount, 0);
  assert.equal(health.lastSuccessAt, null);
});

test('an unsupported surface says so instead of showing an empty healthy state', () => {
  const view = backupHealthView({ unsupported: true }, t, formatDateTime);

  assert.equal(view.available, false);
  assert.equal(view.stateKey, 'backupStateUnsupported');
  assert.equal(view.lines.length, 1);
  assert.equal(view.lines[0].value, 'backupStateUnsupported');
});

test('a healthy snapshot shows state, last success, verification, error and count', () => {
  const view = backupHealthView(HEALTHY, t, formatDateTime);

  assert.equal(view.stateKey, 'backupStateOk');
  assert.equal(line(view, 'state').value, 'backupStateOk');
  assert.equal(line(view, 'lastSuccess').value, 'D:2026-12-17T08:00:00.000Z');
  assert.equal(line(view, 'verification').value, 'backupVerified');
  assert.equal(line(view, 'error').value, 'backupNoError');
  assert.equal(line(view, 'verifiedCount').value, '3');
  assert.equal(view.lines.length, 5);
});

test('no backup yet is shown as never, not as a date', () => {
  const view = backupHealthView({ ...HEALTHY, state: 'no-backup', lastSuccessAt: null, verified: false, verifiedCount: 0 }, t, formatDateTime);

  assert.equal(view.stateKey, 'backupStateNoBackup');
  assert.equal(line(view, 'lastSuccess').value, 'backupNever');
  assert.equal(line(view, 'verification').value, 'backupNotVerified');
});

test('a failure keeps its error code and a running backup is visible', () => {
  const failed = backupHealthView({ ...HEALTHY, state: 'failed', lastError: 'hash-mismatch' }, t, formatDateTime);
  assert.equal(failed.stateKey, 'backupStateFailed');
  assert.equal(line(failed, 'error').value, 'hash-mismatch');

  const running = backupHealthView({ ...HEALTHY, state: 'running', running: true }, t, formatDateTime);
  assert.equal(running.stateKey, 'backupStateRunning');
  assert.equal(running.running, true);
});

test('every state has a label in both locales', () => {
  for (const state of BACKUP_HEALTH_STATES) {
    const key = BACKUP_STATE_KEYS[state];
    assert.ok(key, `state key for ${state}`);
    assert.equal(typeof STRINGS.fa[key], 'string', `fa.${key}`);
    assert.equal(typeof STRINGS.en[key], 'string', `en.${key}`);
  }
  for (const key of [
    'backupHealth', 'backupStateUnsupported', 'backupLastSuccess', 'backupNever',
    'backupVerification', 'backupVerified', 'backupNotVerified', 'backupLastError',
    'backupNoError', 'backupVerifiedCount'
  ]) {
    assert.equal(typeof STRINGS.fa[key], 'string', `fa.${key}`);
    assert.equal(typeof STRINGS.en[key], 'string', `en.${key}`);
  }
});

test('a hostile or malformed snapshot cannot inject markup or huge text', () => {
  const view = backupHealthView({
    state: '<img src=x onerror=alert(1)>',
    lastSuccessAt: 'not-a-date',
    lastError: `<script>${'x'.repeat(500)}</script>`,
    latestName: 'n'.repeat(5000),
    verifiedCount: -4,
    corruptCount: 'many',
    totalBytes: Number.NaN
  }, t, formatDateTime);

  assert.equal(view.state, 'unknown');
  assert.equal(view.stateKey, 'backupStateUnknown');
  assert.equal(view.lastSuccessAt, null);
  assert.equal(view.lastError.length, 64);
  assert.equal(view.latestName.length, 160);
  assert.equal(view.verifiedCount, 0);
  assert.equal(view.corruptCount, 0);
  assert.equal(view.totalBytes, 0);
  // The error text is a value, never markup.
  assert.ok(!line(view, 'error').value.startsWith('<script>alert'));
});

test('the verification flag is never inferred from a count', () => {
  const view = backupHealthView({ ...HEALTHY, verified: false, verifiedCount: 9 }, t, formatDateTime);

  assert.equal(view.verified, false);
  assert.equal(line(view, 'verification').value, 'backupNotVerified');
});
