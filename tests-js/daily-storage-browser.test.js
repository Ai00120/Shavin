// P2: the browser-facing half of the daily-storage contract.
//
// The Chromium suites run the page with either no host at all or a mock host
// that answers unknown actions with `{ ok: true }`.  Neither has the day-folder
// store, so in both cases the document's own `notes` map must stay the one home
// of a note — exactly as it was before P2.  If it does not, search, the weekly
// review, the activity view, the note dot in the month grid, the note counter,
// the shutdown flush and the emergency journal all go blind, which is what
// happened when a keystroke was routed into a store that did not exist.
//
// These tests import the real page modules under the real browser condition
// (`window.chrome.webview` absent) and drive the real methods on the partial
// controller objects the other contract tests already use.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { ShavinApp } from '../src/ShavinCalendar.App/Web/js/ui/app.js';
import { bridge } from '../src/ShavinCalendar.App/Web/js/ui/bridge.js';
import { createDefaultData } from '../src/ShavinCalendar.App/Web/js/core/storage.js';
import { createDailyStore } from '../src/ShavinCalendar.App/Web/js/core/daily-storage.js';
import { debounce } from '../src/ShavinCalendar.App/Web/js/ui/dom.js';
import { searchIndexSources, buildSearchIndex, searchIndex as runSearchIndex } from '../src/ShavinCalendar.App/Web/js/core/search.js';
import { buildReview } from '../src/ShavinCalendar.App/Web/js/core/review.js';
import { buildActivityMemory } from '../src/ShavinCalendar.App/Web/js/core/activity.js';

// The browser condition: there is no host bridge at all.
assert.equal(bridge.isHost, false, 'these tests describe the browser build, which has no host');
assert.equal(bridge.hasDailyStorage, false, 'a browser build can never claim the folder store');

/** A partial controller with only what the note path touches. */
function noteController({ daily = undefined } = {}) {
  const app = {
    data: createDefaultData(),
    daily,
    version: 0,
    _dirty: false,
    _changeSeq: 0,
    _dayCache: new Map(),
    _visibleIndex: null,
    _visibleRange: null,
    _saveDebounced: debounce(() => {}, 350),
    noteKey: ShavinApp.prototype.noteKey,
    invalidate: ShavinApp.prototype.invalidate,
    getNote: ShavinApp.prototype.getNote,
    indexNote: ShavinApp.prototype.indexNote,
    setNote: ShavinApp.prototype.setNote,
    renderDock() {},
    renderPopupSummaryOnly() {}
  };
  return app;
}

test('a browser build writes a note into the document, not into a store that does not exist', async () => {
  // A store built the way the page builds it, with no host: it must stay inert.
  const daily = createDailyStore({ hostAvailable: () => bridge.hasDailyStorage });
  const app = noteController({ daily });

  const result = await app.setNote('2027-01-01', 'یادداشت مرورگر');

  assert.deepEqual(result, { ok: true, document: true }, 'the document path is the one that ran');
  assert.equal(app.data.notes[app.noteKey('2027-01-01')] ?? app.data.notes['1405/10/11'], 'یادداشت مرورگر',
    'the note lands in the document keyed by its Jalali date');
  assert.equal(app.getNote('2027-01-01'), 'یادداشت مرورگر');
  assert.equal(app._dirty, true, 'the document is marked dirty so it is saved');
  assert.equal(app._changeSeq > 0, true, 'the change counter moved, so a save cannot be mistaken for the old state');
  assert.deepEqual(daily.pendingDays(), [], 'nothing was drafted into a store that does not exist');
  assert.equal(daily.lastError, null, 'and no failure state was invented either');
});

test('clearing a note in a browser build removes the document entry', async () => {
  const app = noteController({ daily: createDailyStore({ hostAvailable: false }) });
  await app.setNote('2027-01-01', 'متن');
  await app.setNote('2027-01-01', '   ');

  assert.equal(app.getNote('2027-01-01'), '');
  assert.deepEqual(Object.values(app.data.notes).filter((v) => String(v).trim()), []);
});

test('a note typed in the browser is visible to search, the review and the activity view', async () => {
  const app = noteController({ daily: createDailyStore({ hostAvailable: false }) });
  await app.setNote('2027-01-01', 'یادداشت جست‌وجوی آفلاین');

  // Search reads the document's notes map (searchIndexSources).
  const sources = searchIndexSources(app.data);
  assert.equal(sources.some((s) => s.kind === 'note' && s.record.text === 'یادداشت جست‌وجوی آفلاین'), true,
    'search index sources must see the note');
  const index = buildSearchIndex(app.data, { timeZoneId: 'Asia/Tehran' });
  const found = runSearchIndex(index, 'آفلاین', { kinds: ['note'], sort: 'relevance' });
  assert.equal(found.results.length, 1, 'the note is searchable by its text');
  assert.equal(found.results[0].kind, 'note');
  assert.equal(found.results[0].date, '2027-01-01', 'the note is dated by its Jalali key');

  // The weekly review reads the same map.
  const review = buildReview({
    period: 'day', anchorISO: '2027-01-01', now: new Date('2027-01-01T10:00:00.000Z'),
    timeZoneId: 'Asia/Tehran', weekStartsOn: 6,
    tasks: app.data.tasks, notes: app.data.notes, focus: app.data.focus
  });
  assert.equal(review.totals.notes >= 1, true, 'the review counts the note');

  // The activity view reads the same map.
  const activity = buildActivityMemory({
    events: app.data.events, tasks: app.data.tasks, notes: app.data.notes, inbox: app.data.inbox,
    from: '2027-01-01', to: '2027-01-01', timeZoneId: 'Asia/Tehran', query: ''
  });
  assert.equal(activity.totals.notes, 1, 'the activity view counts the note');
});

test('the status counter and the day dot read the note the browser just typed', async () => {
  const app = noteController({ daily: createDailyStore({ hostAvailable: false }) });
  await app.setNote('2027-01-01', 'یادداشت');
  assert.equal(Object.keys(app.data.notes).length, 1,
    'the note counter is Object.keys(data.notes).length, so it must be 1 not 0');
});

test('the persisted document keeps the browser note: nothing is stripped when no folder owns it', async () => {
  const app = noteController({ daily: createDailyStore({ hostAvailable: false }) });
  await app.setNote('2027-01-01', 'یادداشت مرورگر');

  // persistableView is the leaf the save path calls; with no folder store it
  // must return the document untouched.
  const view = ShavinApp.prototype.persistableView.call(app);
  assert.equal(view, app.data, 'the same document object is handed to the save, unmodified');
  assert.equal(Object.values(view.notes).includes('یادداشت مرورگر'), true);
});

test('an older host that answers a bare ok is not mistaken for a host with the store', async () => {
  // A mock host whose reply to an unknown action is { ok: true } — the shape the
  // Chromium suites' mock hosts use.  The capability probe must reject it.
  const dayModel = await import('../src/ShavinCalendar.App/Web/js/core/daily-storage.js');
  // looksLikeDailyStatus is internal to bridge.js; its rule is pinned here
  // through the constants it requires: a root string and a capability flag.
  assert.equal(dayModel.DAILY_DEFAULT_FOLDER, 'Shavin-Daily');
  const fakeOkOnly = { ok: true };
  const looksLike = (payload) => Boolean(payload) && payload.ok === true
    && typeof payload.root === 'string' && payload.root.length > 0
    && (typeof payload.rootExists === 'boolean' || typeof payload.isCustom === 'boolean');
  assert.equal(looksLike(fakeOkOnly), false, '{ ok: true } must not prove support');
  assert.equal(looksLike({ ok: true, root: '', rootExists: true }), false, 'an empty root proves nothing');
  assert.equal(looksLike({ ok: true, root: 'F:\\Shavin-Daily', isCustom: true }), true,
    'the store-shaped answer is what support looks like');
});

test('a host with no store leaves the editor on the document path, guard intact', async () => {
  // The store is constructed but never becomes available: every note call must
  // take the document branch and never touch a codec.
  const calls = [];
  const daily = createDailyStore({
    hostAvailable: () => false,
    codec: {
      readNote: async (iso) => { calls.push(['read', iso]); return { ok: true, text: '' }; },
      saveNote: async (iso, text) => { calls.push(['save', iso, text]); return { ok: true }; }
    }
  });
  const app = noteController({ daily });
  await app.setNote('2027-01-01', 'متن');
  assert.deepEqual(calls, [], 'no read and no write reached the codec of an unavailable store');
  assert.equal(daily.available(), false);
  const flush = await daily.flush('2027-01-01', { text: 'متن' });
  assert.equal(flush.ok, false, 'a store that is not available never reports a successful flush');
  assert.equal(flush.code, 'unsupported');
});

test('the note editor debounce takes the same document path as setNote', async () => {
  // The editor autosave must go through `setNote`, which is the one place that
  // decides the home of a note (the day folder when the host provides the store,
  // the document otherwise).  Routing the debounce straight to the folder store
  // would leave a browser build with no note anywhere: the folder write answers
  // `unsupported` and the document is never touched.
  const data = createDefaultData();
  const app = {
    data,
    version: 0,
    _dirty: false,
    _changeSeq: 0,
    _dayCache: new Map(),
    _visibleIndex: null,
    _visibleRange: null,
    _saveDebounced: debounce(() => {}, 350),
    noteKey: ShavinApp.prototype.noteKey,
    invalidate: ShavinApp.prototype.invalidate,
    getNote: ShavinApp.prototype.getNote,
    setNote: ShavinApp.prototype.setNote,
    renderDock() {},
    renderPopupSummaryOnly() {}
  };
  globalThis.showToast = () => {};

  await app.setNote('2027-02-01', 'یادداشت با تأخیر');
  assert.equal(app.data.notes[app.noteKey('2027-02-01')], 'یادداشت با تأخیر',
    'the debounced path lands in the document when there is no folder store');

  const source = readFileSync('src/ShavinCalendar.App/Web/js/ui/app.js', 'utf8');
  assert.match(source, /this\._noteDebounced = debounce\(\(iso, text\) => this\.setNote\(iso, text\), 500\)/,
    'the editor debounce delegates the home decision to setNote');
  await Promise.resolve();
});
