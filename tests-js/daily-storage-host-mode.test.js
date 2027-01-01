// P2: the host-backed half of the daily-storage contract — the case that would
// have shipped broken.
//
// When the host really provides the day-folder store, the folder is the one home
// of a note's text and the migration removes the note from the document's stored
// `notes`.  Every derived view still reads the document's `notes` map:
// search, the weekly review, the activity view, the note dot in the month grid
// and the note counter.  So the page keeps an in-memory **index** of every note,
// refilled from the folder store, and strips the folder-backed keys again on the
// way to disk so a note is never stored twice.
//
// These tests run the real page modules with a simulated WebView2 host: a fake
// `window.chrome.webview` that answers the nine P2 actions from a fake folder
// store in memory.  That is the closest a Node test can get to the Windows path
// the Chromium suites cannot reach (their mock hosts have no folder store).
import test from 'node:test';
import assert from 'node:assert/strict';

// The page reads `window.chrome.webview` once, at import time, to decide whether
// it runs inside the host.  Install the simulated host before importing the
// bridge, so the real bridge code runs its host branch.
const HOST_MESSAGES = [];
const FOLDERS = new Map();          // iso -> note text
const DELETED = [];
let hostReady = false;

globalThis.window = {
  ShavinHost: null,
  chrome: {
    webview: {
      postMessage(message) {
        HOST_MESSAGES.push(message);
        setTimeout(() => window.ShavinHost && answer(message), 0);
      }
    }
  }
};
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
// The migration announces its result with a toast; the toast is a DOM leaf that
// this harness does not exercise, so it resolves to nothing (a missing element).
globalThis.document = { getElementById: () => null, querySelector: () => null };

function answer(message) {
  const host = window.ShavinHost;
  const reply = (payload) => host.hostEvent({ requestId: message.requestId, ...payload });
  switch (message.action) {
    case 'dailyStatus':
      // The store's own shape: a root plus the capability flags.
      reply({ ok: true, root: 'F:\\Shavin-Daily', isCustom: true, volumeAvailable: true, rootExists: true, writable: true, problem: null, state: 'ok' });
      break;
    case 'dailyReadNote':
      reply({ ok: true, date: message.date, text: FOLDERS.get(message.date) ?? '', bytes: 0 });
      break;
    case 'dailySaveNote':
      if (String(message.text ?? '').trim()) FOLDERS.set(message.date, message.text);
      else { FOLDERS.delete(message.date); DELETED.push(message.date); }
      reply({ ok: true, date: message.date, createdFolder: true, deleted: !String(message.text ?? '').trim() });
      break;
    case 'dailyListDays':
      reply({
        ok: true,
        days: [...FOLDERS.entries()].map(([date, text]) => ({
          date, hasNote: true, noteBytes: text.length, attachments: [], text
        }))
      });
      break;
    case 'dailyMigrateNotes': {
      const migrated = [];
      const conflicts = [];
      for (const [key, text] of Object.entries(message.notes || {})) {
        // 1405/10/11 -> 2027-01-01; 1405/10/12 -> 2027-01-02 (pinned elsewhere).
        const iso = key === '1405/10/11' ? '2027-01-01' : key === '1405/10/12' ? '2027-01-02' : null;
        if (!iso) continue;
        if (FOLDERS.has(iso) && FOLDERS.get(iso) !== text) conflicts.push(key);
        else { FOLDERS.set(iso, text); migrated.push(key); }
      }
      reply({ ok: true, migrated, alreadyPresent: [], conflicts, failed: [] });
      break;
    }
    case 'save':
      reply({ ok: true });
      break;
    default:
      reply({ ok: false, error: 'unsupported-action' });
  }
}

// Imported after the fake host exists: the bridge reads `window.chrome.webview`
// once, when it is first evaluated, and the UI modules import the bridge.
const { createDefaultData } = await import('../src/ShavinCalendar.App/Web/js/core/storage.js');
const { debounce } = await import('../src/ShavinCalendar.App/Web/js/ui/dom.js');
const { bridge } = await import('../src/ShavinCalendar.App/Web/js/ui/bridge.js');
const { ShavinApp } = await import('../src/ShavinCalendar.App/Web/js/ui/app.js');
const { createDailyStore } = await import('../src/ShavinCalendar.App/Web/js/core/daily-storage.js');
const { buildSearchIndex, searchIndex: runSearchIndex } = await import('../src/ShavinCalendar.App/Web/js/core/search.js');
const { buildReview } = await import('../src/ShavinCalendar.App/Web/js/core/review.js');
const { buildActivityMemory } = await import('../src/ShavinCalendar.App/Web/js/core/activity.js');

// The bridge installs ShavinHost on window; hand it the host object the bridge
// expects, then complete the handshake so the page believes it is hosted.
assert.equal(bridge.isHost, true, 'the simulated host put the page into its host branch');
window.ShavinHost.receiveData(createDefaultData(), undefined);
await new Promise((resolve) => setTimeout(resolve, 10));

test('the capability probe accepts a host that answers the store shape', async () => {
  assert.equal(bridge.hasDailyStorage, false, 'nothing is assumed before the probe');
  const supported = await bridge.probeDailyStorage();
  assert.equal(supported, true);
  assert.equal(bridge.hasDailyStorage, true);
  // The probe is a status question: it writes nothing.
  const actions = HOST_MESSAGES.map((m) => m.action);
  assert.equal(actions.includes('dailySaveNote'), false, 'the probe never writes a note');
  assert.equal(FOLDERS.size, 0, 'and never creates a folder');
});

test('a migrated note leaves the stored document but stays visible to every view', async () => {
  // 1. A v5 document with two legacy notes.
  FOLDERS.clear();
  const data = createDefaultData();
  data.notes['1405/10/11'] = 'یادداشت قدیمی یک';
  data.notes['1405/10/12'] = 'یادداشت قدیمی دو';

  const daily = createDailyStore({
    hostAvailable: () => bridge.hasDailyStorage,
    codec: {
      readNote: (iso) => bridge.dailyReadNote(iso),
      saveNote: (iso, text) => bridge.dailySaveNote(iso, text)
    }
  });
  const app = {
    data,
    daily,
    version: 0,
    _dirty: false,
    _changeSeq: 0,
    _dailyMigrated: false,
    _readOnlyReason: null,
    _dayCache: new Map(),
    _visibleIndex: null,
    _visibleRange: null,
    _saveDebounced: debounce(() => {}, 350),
    noteKey: ShavinApp.prototype.noteKey,
    invalidate: ShavinApp.prototype.invalidate,
    getNote: ShavinApp.prototype.getNote,
    indexNote: ShavinApp.prototype.indexNote,
    setNote: ShavinApp.prototype.setNote,
    dailyIsoForKey: ShavinApp.prototype.dailyIsoForKey,
    syncDailyNoteIndex: ShavinApp.prototype.syncDailyNoteIndex,
    migrateDailyNotes: ShavinApp.prototype.migrateDailyNotes,
    persistableView: ShavinApp.prototype.persistableView,
    renderDock() {},
    renderPopupSummaryOnly() {},
    renderDailyStoreState() {},
    localize: (n) => String(n),
    t: (key) => key
  };
  globalThis.showToast = () => {};
  globalThis.localize = (n) => String(n);

  await ShavinApp.prototype.migrateDailyNotes.call(app);
  await ShavinApp.prototype.syncDailyNoteIndex.call(app);

  // 2. The folder store holds the text: that is the one home.
  assert.equal(FOLDERS.get('2027-01-01'), 'یادداشت قدیمی یک');
  assert.equal(FOLDERS.get('2027-10-12') ?? FOLDERS.get('2027-01-02'), 'یادداشت قدیمی دو');

  // 3. The derived views still see both notes (this is the regression the
  //    Chromium suites could not catch).
  assert.equal(app.getNote('2027-01-01'), 'یادداشت قدیمی یک');
  assert.equal(Object.keys(app.data.notes).length, 2, 'the index holds both notes');

  const index = buildSearchIndex(app.data, { timeZoneId: 'Asia/Tehran' });
  const found = runSearchIndex(index, 'قدیمی', { kinds: ['note'], sort: 'relevance' });
  assert.equal(found.results.length, 2, 'search finds both migrated notes');

  const review = buildReview({
    period: 'day', anchorISO: '2027-01-01', now: new Date('2027-01-01T10:00:00.000Z'),
    timeZoneId: 'Asia/Tehran', weekStartsOn: 6,
    tasks: app.data.tasks, notes: app.data.notes, focus: app.data.focus
  });
  assert.equal(review.totals.notes >= 1, true, 'the review counts the note');

  const activity = buildActivityMemory({
    events: app.data.events, tasks: app.data.tasks, notes: app.data.notes, inbox: app.data.inbox,
    from: '2027-01-01', to: '2027-01-02', timeZoneId: 'Asia/Tehran', query: ''
  });
  assert.equal(activity.totals.notes, 2, 'the activity view sees both notes');

  // 4. The document written to disk must NOT carry a second copy of a
  //    folder-backed note.
  const view = ShavinApp.prototype.persistableView.call(app);
  assert.deepEqual(view.notes, {}, 'a folder-backed note is stripped from the stored document');
  assert.equal(Object.keys(app.data.notes).length, 2, 'but the in-memory index is untouched');
});

test('a note typed with the store available goes to its folder and the index', async () => {
  FOLDERS.clear();
  const data = createDefaultData();
  const daily = createDailyStore({
    hostAvailable: () => bridge.hasDailyStorage,
    codec: {
      readNote: (iso) => bridge.dailyReadNote(iso),
      saveNote: (iso, text) => bridge.dailySaveNote(iso, text)
    }
  });
  const app = {
    data, daily, version: 0, _dirty: false, _changeSeq: 0,
    _dayCache: new Map(), _visibleIndex: null, _visibleRange: null,
    _saveDebounced: debounce(() => {}, 350),
    noteKey: ShavinApp.prototype.noteKey,
    invalidate: ShavinApp.prototype.invalidate,
    getNote: ShavinApp.prototype.getNote,
    indexNote: ShavinApp.prototype.indexNote,
    setNote: ShavinApp.prototype.setNote,
    saveDailyNote: ShavinApp.prototype.saveDailyNote,
    paintDailyNoteState() {},
    renderDailyStoreState() {},
    t: (key) => key,
    renderDock() {},
    renderPopupSummaryOnly() {}
  };
  globalThis.showToast = () => {};

  const result = await app.setNote('2027-03-05', 'یادداشت تازه');
  assert.equal(result.ok, true);
  assert.equal(FOLDERS.get('2027-03-05'), 'یادداشت تازه', 'the folder is the home');
  assert.equal(app.data.notes[app.noteKey('2027-03-05')], 'یادداشت تازه', 'the index sees it too');
  assert.equal(app.getNote('2027-03-05'), 'یادداشت تازه');

  // The stored document never keeps a second copy.
  const view = ShavinApp.prototype.persistableView.call(app);
  assert.deepEqual(view.notes, {});
});
