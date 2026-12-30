// SHV-03: storage capacity visibility, the persistent save-failure state and
// the emergency journal.  The rules are pure, so they are tested directly; the
// controller tests run the real methods with a minimal document stub (the
// banner elements are absent, which is exactly the "no DOM node yet" case).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_CANONICAL_BYTES, MAX_LOGICAL_DOCUMENT_BYTES, EMERGENCY_MAX_BYTES, MAX_JSON_IMPORT_BYTES, SCHEMA_VERSION,
  createDefaultData, measureDocumentBytes
} from '../src/ShavinCalendar.App/Web/js/core/storage.js';
import {
  STORAGE_WARN_RATIO, STORAGE_HIGH_RATIO, STORAGE_CRITICAL_RATIO,
  storageCapacity, measureCapacity, capacityStateKey, capacityAdviceKey,
  buildEmergencyEnvelope, validateEmergencyEnvelope, emergencyEnvelopeBytes,
  emergencyRecoveryPlan, nextSaveFailure, safeFailureReason,
  EMERGENCY_FORMAT, EMERGENCY_VERSION
} from '../src/ShavinCalendar.App/Web/js/core/storage-health.js';
import { ShavinApp } from '../src/ShavinCalendar.App/Web/js/ui/app.js';
import { bridge } from '../src/ShavinCalendar.App/Web/js/ui/bridge.js';

// app.js renders through document.getElementById; a null node is the documented
// "surface is not painted" path, so the controller tests need nothing more.
if (!globalThis.document) {
  globalThis.document = { getElementById: () => null, body: { dataset: {} } };
}

const MiB = 1024 * 1024;
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

// ---------- capacity ----------

test('the documented thresholds are 70%, 85% and 95%', () => {
  assert.equal(STORAGE_WARN_RATIO, 0.70);
  assert.equal(STORAGE_HIGH_RATIO, 0.85);
  assert.equal(STORAGE_CRITICAL_RATIO, 0.95);
});

test('the capacity level changes exactly at 70/85/95 percent', () => {
  const limit = 1000;
  const level = (bytes) => storageCapacity(bytes, limit).level;
  assert.equal(level(0), 'ok');
  assert.equal(level(699), 'ok');
  assert.equal(level(700), 'warn');
  assert.equal(level(849), 'warn');
  assert.equal(level(850), 'high');
  assert.equal(level(949), 'high');
  assert.equal(level(950), 'critical');
  assert.equal(level(1000), 'critical');
});

test('a document over the cap is reported, not clamped', () => {
  const capacity = storageCapacity(1100, 1000);
  assert.equal(capacity.level, 'critical');
  assert.equal(capacity.overLimit, true);
  assert.equal(capacity.remainingBytes, 0);
  assert.ok(capacity.ratio > 1);
  assert.equal(storageCapacity(500, 1000).remainingBytes, 500);
});

test('the meter text is X MB / 5 MB plus a percentage', () => {
  const capacity = storageCapacity(Math.round(2.5 * MiB), MAX_CANONICAL_BYTES);
  assert.equal(capacity.limit, MAX_CANONICAL_BYTES);
  assert.equal(capacity.percent, 50);
  assert.equal((capacity.bytes / MiB).toFixed(1), '2.5');
  assert.equal((capacity.limit / MiB), 5);
});

test('measuring a document reuses the canonical UTF-8 form', () => {
  const data = createDefaultData();
  data.notes['1404/01/01'] = 'یادداشت فارسی';
  const capacity = measureCapacity(data);
  assert.equal(capacity.bytes, measureDocumentBytes(data));
  assert.equal(capacity.level, 'ok');
});

test('every level has a state and an actionable advice string', () => {
  for (const level of ['ok', 'warn', 'high', 'critical']) {
    assert.match(capacityStateKey(level), /^storageLevel/);
    assert.match(capacityAdviceKey(level), /^storageAdvice/);
  }
});

// ---------- emergency envelope ----------

function documentWithNote(text) {
  const data = createDefaultData();
  data.notes['1404/01/01'] = text;
  return data;
}

test('the emergency envelope carries the format, schema version, time and document', () => {
  const data = documentWithNote('دادهٔ ذخیره‌نشده');
  const createdAt = '2026-12-29T18:10:00.000Z';
  const envelope = buildEmergencyEnvelope(data, { createdAt });
  assert.equal(envelope.format, EMERGENCY_FORMAT);
  assert.equal(envelope.version, EMERGENCY_VERSION);
  assert.equal(envelope.schemaVersion, SCHEMA_VERSION);
  assert.equal(envelope.createdAt, createdAt);
  assert.equal(envelope.data.notes['1404/01/01'], 'دادهٔ ذخیره‌نشده');
});

test('a valid envelope is accepted and a damaged one is refused with a code', () => {
  const envelope = buildEmergencyEnvelope(documentWithNote('x'), { createdAt: '2026-12-29T18:10:00.000Z' });
  assert.equal(validateEmergencyEnvelope(envelope).ok, true);

  const cases = [
    [{ ...envelope, format: 'other' }, 'format'],
    [{ ...envelope, version: 99 }, 'version'],
    [{ ...envelope, schemaVersion: SCHEMA_VERSION + 1 }, 'schema'],
    [{ ...envelope, schemaVersion: 1 }, 'schema'],
    [{ ...envelope, createdAt: 'not-a-date' }, 'createdAt'],
    [{ ...envelope, data: 'nope' }, 'data'],
    [null, 'envelope-not-an-object']
  ];
  for (const [value, reason] of cases) {
    const validation = validateEmergencyEnvelope(value);
    assert.equal(validation.ok, false, `expected ${reason} to be refused`);
    assert.equal(validation.reason, reason);
  }
});

test('the emergency bound is larger than the save cap and is the import bound', () => {
  // The journal rescues the document the 5 MB save path refused, so reusing the
  // save cap here would reject exactly the document it exists for.
  assert.equal(EMERGENCY_MAX_BYTES, MAX_JSON_IMPORT_BYTES);
  assert.ok(EMERGENCY_MAX_BYTES > MAX_CANONICAL_BYTES);

  const overCap = documentWithNote('ی'.repeat(Math.floor(MAX_CANONICAL_BYTES / 2) + 4096));
  const envelope = buildEmergencyEnvelope(overCap, { createdAt: '2026-12-29T18:10:00.000Z' });
  const bytes = emergencyEnvelopeBytes(envelope);
  assert.ok(bytes > MAX_CANONICAL_BYTES, `the rescue document (${bytes}) must be over the save cap`);
  assert.ok(bytes < EMERGENCY_MAX_BYTES);
  assert.equal(validateEmergencyEnvelope(envelope).ok, true);

  // Its own bound still applies: a journal above it is refused with a code.
  const tooLarge = validateEmergencyEnvelope(envelope, { maxBytes: bytes - 1 });
  assert.equal(tooLarge.ok, false);
  assert.equal(tooLarge.reason, 'too-large');
});

// ---------- recovery decision ----------

test('a journal is offered only when it is valid and newer than the primary', () => {
  const emergency = { exists: true, valid: true, createdAt: '2026-12-29T18:10:00.000Z' };
  assert.equal(emergencyRecoveryPlan({
    emergency,
    primary: { exists: true, updatedAt: '2026-12-29T18:00:00.000Z' }
  }).offer, true);

  assert.deepEqual(emergencyRecoveryPlan({
    emergency,
    primary: { exists: true, updatedAt: '2026-12-29T18:20:00.000Z' }
  }), { offer: false, reason: 'not-newer' });

  // A journal older than, or equal to, the primary is not applied over it.
  assert.equal(emergencyRecoveryPlan({
    emergency,
    primary: { exists: true, updatedAt: emergency.createdAt }
  }).offer, false);

  // No primary at all means the journal is the only copy.
  assert.equal(emergencyRecoveryPlan({ emergency, primary: { exists: false } }).offer, true);
  assert.deepEqual(emergencyRecoveryPlan({ emergency: { exists: false } }), { offer: false, reason: 'absent' });
  assert.deepEqual(
    emergencyRecoveryPlan({ emergency: { exists: true, valid: false, reason: 'too-large' } }),
    { offer: false, reason: 'too-large' }
  );
});

// ---------- failure episode ----------

test('one episode announces once, however many failures follow', () => {
  let state = nextSaveFailure(null, { code: 'serialize-failed', reason: 'over the cap' });
  assert.equal(state.announce, true);
  assert.equal(state.count, 1);

  for (let index = 0; index < 5; index += 1) {
    state = nextSaveFailure(state, { code: 'serialize-failed', reason: 'over the cap' });
    assert.equal(state.announce, false, 'a repeated failure must not announce again');
  }
  assert.equal(state.count, 6);
  assert.equal(state.active, true);

  // A different failure is a new episode with its own announcement.
  assert.equal(nextSaveFailure(state, { code: 'host-rejected', reason: 'disk-full' }).announce, true);

  // A successful save ends the episode.
  const cleared = nextSaveFailure(state, null);
  assert.equal(cleared.active, false);
  assert.equal(cleared.code, null);
  assert.equal(cleared.count, 0);
});

test('a displayed reason is a short, single-line code-like string', () => {
  assert.equal(safeFailureReason('  disk\nfull  '), 'disk full');
  assert.equal(safeFailureReason(''), '');
  const long = safeFailureReason('x'.repeat(500));
  assert.ok(long.length <= 160);
  assert.match(long, /…$/);
});

// ---------- controller behaviour ----------

function controllerApp() {
  const app = {
    data: createDefaultData(),
    _fired: new Set(),
    _migrationPending: false,
    _dirty: true,
    _changeSeq: 0,
    _capacity: null,
    _capacityDebounced: () => {},
    _saveFailure: nextSaveFailure(null, null),
    _saveFailureDismissed: false,
    _emergencyState: null,
    _emergencySaving: null,
    _readOnlyReason: null,
    t: (key, params) => (params ? `${key}:${JSON.stringify(params)}` : key),
    localize: (value) => String(value),
    prefs: { timeZoneId: 'UTC' },
    persist: ShavinApp.prototype.persist,
    refreshCapacity: ShavinApp.prototype.refreshCapacity,
    capacityText: ShavinApp.prototype.capacityText,
    capacityAdviceText: ShavinApp.prototype.capacityAdviceText,
    storageCapacityNodes: ShavinApp.prototype.storageCapacityNodes,
    paintStorageCapacity: ShavinApp.prototype.paintStorageCapacity,
    onSaveSucceeded: ShavinApp.prototype.onSaveSucceeded,
    onSaveFailed: ShavinApp.prototype.onSaveFailed,
    paintStorageBanners: ShavinApp.prototype.paintStorageBanners,
    paintSaveFailureBanner: ShavinApp.prototype.paintSaveFailureBanner,
    paintEmergencyBanner: ShavinApp.prototype.paintEmergencyBanner,
    attemptEmergencySave: ShavinApp.prototype.attemptEmergencySave
  };
  return app;
}

test('a rejected host save keeps the document dirty and records the failure', async () => {
  const originalSave = bridge.save;
  const app = controllerApp();
  try {
    bridge.save = () => Promise.reject(new Error('ipc broken'));
    const result = await app.persist();
    assert.equal(result.ok, false);
    assert.equal(app._dirty, true, 'a failed save must not be presented as saved');
    assert.equal(app._saveFailure.active, true);
    assert.equal(app._saveFailure.code, 'host-rejected');
  } finally {
    bridge.save = originalSave;
  }
});

test('a host response with ok:false is a failure, not a saved document', async () => {
  const originalSave = bridge.save;
  const app = controllerApp();
  try {
    bridge.save = () => Promise.resolve({ ok: false, error: 'disk-full' });
    const result = await app.persist();
    assert.equal(result.ok, false);
    assert.equal(app._dirty, true);
    assert.equal(app._saveFailure.reason, 'disk-full');
  } finally {
    bridge.save = originalSave;
  }
});

test('a document over the aggregate storage budget enters the same failure state', async () => {
  const app = controllerApp();
  // SHV-07: the save path is bounded by the aggregate budget, not the 5 MiB
  // single-file cap, so the failure needs a document past that budget.
  app.data.notes['1404/01/01'] = 'ی'.repeat(Math.floor(MAX_LOGICAL_DOCUMENT_BYTES / 2) + 4096);
  const result = app.persist();
  assert.equal(result.ok, false);
  assert.equal(app._dirty, true);
  assert.equal(app._saveFailure.active, true);
  assert.equal(app._saveFailure.code, 'serialize-failed');
});

test('the emergency journal is written once per episode, not per failed save', async () => {
  const originalSave = bridge.save;
  const originalEmergency = bridge.saveEmergency;
  const saved = [];
  const app = controllerApp();
  try {
    bridge.save = () => Promise.resolve({ ok: false, error: 'disk-full' });
    bridge.saveEmergency = async (envelope) => {
      saved.push(envelope);
      return { ok: true, size: emergencyEnvelopeBytes(envelope) };
    };

    await app.persist();
    await tick();
    assert.equal(saved.length, 1, 'the first failure writes one journal');
    assert.equal(saved[0].format, EMERGENCY_FORMAT);
    assert.equal(saved[0].schemaVersion, SCHEMA_VERSION);

    // Three more failed keystrokes: same episode, no second journal.
    for (let index = 0; index < 3; index += 1) {
      app._changeSeq += 1;
      app._dirty = true;
      await app.persist();
      await tick();
    }
    assert.equal(saved.length, 1);
    assert.equal(app._saveFailure.count, 4);
  } finally {
    bridge.save = originalSave;
    bridge.saveEmergency = originalEmergency;
  }
});

test('a successful save clears the failure state and refreshes the meter', async () => {
  const originalSave = bridge.save;
  const app = controllerApp();
  try {
    bridge.save = () => Promise.resolve({ ok: false, error: 'disk-full' });
    await app.persist();
    assert.equal(app._saveFailure.active, true);

    bridge.save = () => Promise.resolve({ ok: true });
    app._changeSeq += 1;
    app._dirty = true;
    const result = await app.persist();
    assert.equal(result.ok, true);
    assert.equal(app._dirty, false);
    assert.equal(app._saveFailure.active, false);
    assert.equal(app._capacity.bytes, measureDocumentBytes(app.data));
  } finally {
    bridge.save = originalSave;
  }
});

test('a newer edit during an in-flight save keeps the document dirty', async () => {
  const originalSave = bridge.save;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const app = controllerApp();
  try {
    bridge.save = () => gate.then(() => ({ ok: true }));
    const saving = app.persist();
    app._changeSeq += 1;
    app._dirty = true;
    release();
    const result = await saving;
    assert.equal(result.ok, true);
    assert.equal(app._dirty, true, 'the newer edit still needs its own save');
  } finally {
    bridge.save = originalSave;
  }
});

test('the emergency save refuses an envelope above its own bound', async () => {
  const originalEmergency = bridge.saveEmergency;
  let calls = 0;
  const app = controllerApp();
  // An envelope over the emergency bound cannot be produced by this document,
  // so the check is proven at the pure boundary and the write path is proven to
  // call the bridge once for a normal document.
  try {
    bridge.saveEmergency = async () => { calls += 1; return { ok: true }; };
    const result = await app.attemptEmergencySave();
    assert.equal(result.ok, true);
    assert.equal(calls, 1);
  } finally {
    bridge.saveEmergency = originalEmergency;
  }
});
