// Shutdown flush contract: a single, idempotent flush must commit both the
// document debounce and the note debounce before the host reports the exit.
import test from 'node:test';
import assert from 'node:assert/strict';
import { debounce } from '../src/ShavinCalendar.App/Web/js/ui/dom.js';
import { ShavinApp } from '../src/ShavinCalendar.App/Web/js/ui/app.js';
import { bridge } from '../src/ShavinCalendar.App/Web/js/ui/bridge.js';
import { createDefaultData } from '../src/ShavinCalendar.App/Web/js/core/storage.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Minimal stand-in for the controller fields flushForShutdown touches. The
// debounce helpers and the flush method are the real implementations.
function harness({ save = async () => ({ ok: true }) } = {}) {
  const calls = [];
  const app = {
    _dirty: false,
    _flushPromise: null,
    _noteDebounced: debounce((iso, text) => {
      calls.push(['note', iso, text]);
      app._dirty = true;
    }, 500),
    _saveDebounced: debounce(() => calls.push(['debounced-save']), 350),
    async persist() {
      calls.push(['persist']);
      const result = await save();
      if (result?.ok) app._dirty = false;
      return result;
    },
    // The final flush writes the emergency journal when the primary save fails
    // (SHV-03); the journal itself is covered by storage-health.test.js.
    async attemptEmergencySave() {
      calls.push(['emergency']);
      return { ok: true };
    },
    flushForShutdown: ShavinApp.prototype.flushForShutdown
  };
  return { app, calls };
}

test('debounce.flush replays the pending arguments exactly once', async () => {
  let calls = 0;
  let received = null;
  const debounced = debounce((iso, text) => {
    calls += 1;
    received = [iso, text];
  }, 40);

  debounced('2026-12-15', 'یادداشت');
  debounced.flush();
  assert.deepEqual(received, ['2026-12-15', 'یادداشت']);
  assert.equal(calls, 1);

  await sleep(80);
  assert.equal(calls, 1, 'the cleared timer must not fire a second time');
});

test('debounce.flush is a no-op when nothing is pending', () => {
  let calls = 0;
  const debounced = debounce(() => { calls += 1; }, 40);

  assert.equal(debounced.flush(), undefined);
  assert.equal(calls, 0);
  assert.equal(debounced.pending(), false);
});

test('flushForShutdown commits a pending note edit before saving', async () => {
  const { app, calls } = harness();
  app._noteDebounced('2026-12-15', 'متن ذخیره‌نشده');

  const saved = await app.flushForShutdown();

  assert.equal(saved, true);
  assert.deepEqual(calls, [['note', '2026-12-15', 'متن ذخیره‌نشده'], ['persist']]);
});

test('flushForShutdown is idempotent across repeated calls', async () => {
  const { app, calls } = harness();
  app._dirty = true;

  assert.equal(await app.flushForShutdown(), true);
  assert.equal(await app.flushForShutdown(), true);

  assert.equal(calls.filter(([kind]) => kind === 'persist').length, 1);
});

test('concurrent shutdown requests share one save', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const { app, calls } = harness({
    save: async () => {
      await gate;
      return { ok: true };
    }
  });
  app._dirty = true;

  const first = app.flushForShutdown();
  const second = app.flushForShutdown();
  release();

  assert.deepEqual(await Promise.all([first, second]), [true, true]);
  assert.equal(calls.filter(([kind]) => kind === 'persist').length, 1);
});

test('flushForShutdown skips the save when nothing is dirty', async () => {
  const { app, calls } = harness();

  assert.equal(await app.flushForShutdown(), true);
  assert.deepEqual(calls, []);
});

test('a failed save keeps the document dirty and a retry can succeed', async () => {
  let attempts = 0;
  const { app, calls } = harness({
    save: async () => {
      attempts += 1;
      return attempts === 1 ? { ok: false, error: 'disk-full' } : { ok: true };
    }
  });
  app._dirty = true;

  assert.equal(await app.flushForShutdown(), false);
  assert.equal(app._dirty, true, 'a rejected save must not clear the dirty flag');
  assert.equal(app._flushPromise, null, 'a failed flush must release the shared promise');
  assert.deepEqual(calls.filter(([kind]) => kind === 'emergency'), [['emergency']],
    'the failed final flush must leave a bounded copy of the dirty document');

  assert.equal(await app.flushForShutdown(), true);
  assert.equal(app._dirty, false);
  assert.equal(attempts, 2);
});

test('Save then exit inside the debounce window persists the latest state', async () => {
  const { app, calls } = harness();
  app._dirty = true;
  app._saveDebounced(); // simulates the 350 ms document debounce still pending

  assert.equal(await app.flushForShutdown(), true);
  assert.deepEqual(calls, [['persist']]);

  await sleep(400);
  assert.deepEqual(calls, [['persist']], 'the cancelled debounce must not save again');
});

test('several saves in a row collapse into one flush save', async () => {
  const { app, calls } = harness();
  app._dirty = true;
  app._saveDebounced();
  app._saveDebounced();
  app._saveDebounced();

  assert.equal(await app.flushForShutdown(), true);
  await sleep(400);

  assert.equal(calls.filter(([kind]) => kind === 'persist').length, 1);
  assert.equal(calls.filter(([kind]) => kind === 'debounced-save').length, 0);
});

test('setNote marks the document dirty before the note debounce fires', () => {
  const app = {
    data: { notes: {} },
    _dirty: false,
    version: 0,
    _dayCache: new Map(),
    _visibleIndex: null,
    _visibleRange: null,
    _saveDebounced: debounce(() => {}, 350),
    noteKey: ShavinApp.prototype.noteKey,
    invalidate: ShavinApp.prototype.invalidate,
    renderDock() {},
    renderPopupSummaryOnly() {},
    setNote: ShavinApp.prototype.setNote
  };

  ShavinApp.prototype.setNote.call(app, '2026-12-15', 'یادداشت');
  assert.equal(app._dirty, true);
  assert.equal(Object.values(app.data.notes).includes('یادداشت'), true);
});

test('persist clears the dirty flag only after the host confirms the save', async () => {
  const originalSave = bridge.save;
  const app = {
    data: createDefaultData(),
    _fired: new Set(),
    _migrationPending: false,
    _dirty: true,
    _changeSeq: 0,
    persist: ShavinApp.prototype.persist,
    // The persistence contract under test is the dirty flag; the storage-safety
    // state machine is covered by tests-js/storage-health.test.js.
    onSaveSucceeded() {},
    onSaveFailed(failure) { this.failure = failure; }
  };

  try {
    bridge.save = () => Promise.resolve({ ok: true });
    const saved = await ShavinApp.prototype.persist.call(app);
    assert.equal(saved.ok, true);
    assert.equal(app._dirty, false);

    bridge.save = () => Promise.resolve({ ok: false, error: 'disk-full' });
    app._dirty = true;
    const failed = await ShavinApp.prototype.persist.call(app);
    assert.equal(failed.ok, false);
    assert.equal(app._dirty, true);
  } finally {
    bridge.save = originalSave;
  }
});

test('a save that finishes after a newer edit does not clear the dirty flag', async () => {
  const originalSave = bridge.save;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const app = {
    data: createDefaultData(),
    _fired: new Set(),
    _migrationPending: false,
    _dirty: true,
    _changeSeq: 0,
    persist: ShavinApp.prototype.persist,
    onSaveSucceeded() {},
    onSaveFailed(failure) { this.failure = failure; }
  };

  try {
    bridge.save = () => gate.then(() => ({ ok: true }));
    const saving = ShavinApp.prototype.persist.call(app);
    // A new edit lands while the previous save is still in flight.
    app._changeSeq += 1;
    app._dirty = true;
    release();

    assert.equal((await saving).ok, true);
    assert.equal(app._dirty, true, 'the newer edit still needs its own save');
  } finally {
    bridge.save = originalSave;
  }
});
