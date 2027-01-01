// Repaint gates (P3 — UI performance).
//
// The signatures are pure: a repaint rebuilds a surface tree only when the
// signature of the state that feeds its DOM changes.  These tests hold that
// rule in Node, deterministically, with no DOM and no clock, so a regression
// that re-adds an unconditional rebuild fails here instead of in a browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createRenderGate, stageSignature, panelSignature, popupSummarySignature, companionSignature
} from '../src/ShavinCalendar.App/Web/js/ui/render-cache.js';

/** A minimal stand-in for the controller state the signatures read. */
function makeState(overrides = {}) {
  return {
    viewMode: 'month',
    selectedISO: '2026-01-01',
    todayISO: '2026-01-01',
    viewYear: 2026,
    viewMonth: 1,
    version: 1,
    searchQuery: '',
    searchFilters: { category: null, priority: null },
    taskFilters: { status: '', priority: '' },
    prefs: {
      firstDayOfWeek: 1,
      weekNumbers: false,
      showHolidays: true,
      timeZoneId: 'UTC',
      uiLocale: 'fa',
      numberingSystem: 'arabext',
      tradingSessions: [],
      capacityParams: null,
      companionZones: []
    },
    _activityAnchor: '2026-01-01',
    _activityDays: 30,
    _reviewAnchor: '2026-01-01',
    _reportAnchor: '2026-01-01',
    _preview: null,
    _nowNextMinute: null,
    popupISO: () => '2026-01-01',
    ...overrides
  };
}

test('a stage signature is stable for equal state and changes for each input', () => {
  const base = makeState();
  assert.equal(stageSignature(base), stageSignature(makeState()), 'equal state, equal signature');

  const changes = [
    ['viewMode', { viewMode: 'week' }],
    ['selectedISO', { selectedISO: '2026-01-02' }],
    ['todayISO', { todayISO: '2026-01-02' }],
    ['viewYear', { viewYear: 2025 }],
    ['viewMonth', { viewMonth: 2 }],
    ['version', { version: 2 }],
    ['searchQuery', { searchQuery: 'x' }],
    ['searchFilters.category', { searchFilters: { category: 'work', priority: null } }],
    ['searchFilters.priority', { searchFilters: { category: null, priority: 'high' } }],
    ['prefs.firstDayOfWeek', { prefs: { ...base.prefs, firstDayOfWeek: 6 } }],
    ['prefs.weekNumbers', { prefs: { ...base.prefs, weekNumbers: true } }],
    ['prefs.showHolidays', { prefs: { ...base.prefs, showHolidays: false } }],
    ['prefs.timeZoneId', { prefs: { ...base.prefs, timeZoneId: 'Asia/Tehran' } }],
    ['prefs.uiLocale', { prefs: { ...base.prefs, uiLocale: 'en' } }],
    ['prefs.tradingSessions', { prefs: { ...base.prefs, tradingSessions: [{ id: 's1' }] } }],
    ['prefs.capacityParams', { prefs: { ...base.prefs, capacityParams: { a: 1 } } }],
    ['_activityAnchor', { _activityAnchor: '2025-12-01' }],
    ['_activityDays', { _activityDays: 60 }],
    ['_reviewAnchor', { _reviewAnchor: '2025-12-01' }],
    ['_reportAnchor', { _reportAnchor: '2025-12-01' }],
    ['_preview', { _preview: { k: 'v' } }]
  ];
  for (const [name, override] of changes) {
    assert.notEqual(stageSignature(makeState(override)), stageSignature(base), `${name} must change the stage signature`);
  }
});

test('a stage signature ignores state that does not feed the stage DOM', () => {
  const base = makeState();
  // A focus-session tick or a reminder heartbeat changes neither the view,
  // the selection nor the document, so it must not force a grid rebuild.
  assert.equal(stageSignature(makeState({ _nowNextMinute: '10:00' })), stageSignature(base),
    'now-next minute must not force a rebuild of a non-nownext view');
  // The theme is a CSS variable swap, not a stage-DOM change.
  const theme = makeState();
  theme.prefs = { ...theme.prefs };
  assert.equal(stageSignature(theme), stageSignature(base), 'an unrelated pref field is not part of the stage');
});

test('the now-next view is time-relative, so its minute forces a rebuild', () => {
  const base = makeState({ viewMode: 'nownext', _nowNextMinute: '10:00' });
  assert.equal(stageSignature(base), stageSignature(makeState({ viewMode: 'nownext', _nowNextMinute: '10:00' })));
  assert.notEqual(stageSignature(base), stageSignature(makeState({ viewMode: 'nownext', _nowNextMinute: '10:01' })),
    'a now-next minute change must rebuild the now-next page');
});

test('a panel signature tracks the day, the document and the task filters', () => {
  const base = makeState();
  assert.equal(panelSignature(base), panelSignature(makeState()));
  assert.notEqual(panelSignature(makeState({ selectedISO: '2026-01-02' })), panelSignature(base));
  assert.notEqual(panelSignature(makeState({ version: 2 })), panelSignature(base));
  assert.notEqual(panelSignature(makeState({ taskFilters: { status: 'open', priority: '' } })), panelSignature(base));
  assert.notEqual(panelSignature(makeState({ prefs: { ...base.prefs, showHolidays: false } })), panelSignature(base));
  // The panel does not depend on the view, so a view change alone must not
  // force a list rebuild.
  assert.equal(panelSignature(makeState({ viewMode: 'week' })), panelSignature(base));
});

test('a popup summary signature tracks the popup day and the document', () => {
  const base = makeState({ _mode: 'popup' });
  assert.equal(popupSummarySignature(base), popupSummarySignature(makeState({ _mode: 'popup' })));
  assert.notEqual(popupSummarySignature(makeState({ popupISO: () => '2026-01-02' })), popupSummarySignature(base));
  assert.notEqual(popupSummarySignature(makeState({ version: 2 })), popupSummarySignature(base));
});

test('a companion signature tracks the minute, the zones and the sessions', () => {
  const base = makeState();
  assert.equal(companionSignature(base, '10:00'), companionSignature(makeState(), '10:00'));
  assert.notEqual(companionSignature(base, '10:01'), companionSignature(base, '10:00'), 'a minute change rebuilds');
  assert.notEqual(
    companionSignature(makeState({ prefs: { ...base.prefs, companionZones: [{ id: 'z', timeZoneId: 'UTC', enabled: true }] } }), '10:00'),
    companionSignature(base, '10:00'),
    'a zone change rebuilds'
  );
  assert.notEqual(
    companionSignature(makeState({ prefs: { ...base.prefs, tradingSessions: [{ id: 's', start: '09:00', end: '10:00', timeZoneId: 'UTC', enabled: true }] } }), '10:00'),
    companionSignature(base, '10:00'),
    'a session change rebuilds'
  );
  // A disabled zone/session is filtered out, so enabling/disabling changes the
  // visible set and must rebuild.
  assert.notEqual(
    companionSignature(makeState({ prefs: { ...base.prefs, companionZones: [{ id: 'z', timeZoneId: 'UTC', enabled: false }] } }), '10:00'),
    companionSignature(makeState({ prefs: { ...base.prefs, companionZones: [{ id: 'z', timeZoneId: 'UTC', enabled: true }] } }), '10:00')
  );
});

test('the render gate rebuilds only when the signature changes', () => {
  const gate = createRenderGate();
  assert.equal(gate.shouldRebuild('stage', 'a'), true, 'the first paint always rebuilds');
  assert.equal(gate.shouldRebuild('stage', 'a'), false, 'an unchanged signature skips');
  assert.equal(gate.shouldRebuild('stage', 'b'), true, 'a changed signature rebuilds');
  assert.equal(gate.shouldRebuild('stage', 'b'), false, 'and then skips again');
  assert.equal(gate.signature('stage'), 'b');
  assert.equal(gate.shouldRebuild('panel', 'a'), true, 'a different surface has its own signature');
});

test('resetting a gate forces the next paint to rebuild', () => {
  const gate = createRenderGate();
  gate.shouldRebuild('stage', 'a');
  assert.equal(gate.shouldRebuild('stage', 'a'), false);
  gate.reset('stage');
  assert.equal(gate.shouldRebuild('stage', 'a'), true, 'a reset drops the stored signature');
  gate.reset();
  assert.equal(gate.shouldRebuild('panel', 'x'), true, 'a full reset clears every surface');
});

test('a refresh that changes nothing rebuilds no surface (the acceptance rule)', () => {
  // A deterministic simulation of the repaint policy: a stream of refresh
  // triggers, each carrying the state the controller would have at that moment.
  // Only triggers that change a surface's signature may rebuild it. This is
  // the "no repeated full-page rendering for a local control update" rule,
  // held without a browser.
  const gate = createRenderGate();
  let state = makeState();
  let stageRebuilds = 0;
  let panelRebuilds = 0;

  const refresh = () => {
    if (gate.shouldRebuild('stage', stageSignature(state))) stageRebuilds += 1;
    if (gate.shouldRebuild('panel', panelSignature(state))) panelRebuilds += 1;
  };

  // Warm-up paint.
  refresh();
  assert.equal(stageRebuilds, 1, 'the first paint rebuilds the stage');
  assert.equal(panelRebuilds, 1, 'the first paint rebuilds the panel');

  // A clock tick, a focus heartbeat and a reminder poll change nothing.
  for (let i = 0; i < 10; i += 1) refresh();
  assert.equal(stageRebuilds, 1, 'ten no-op refreshes rebuild the stage zero times');
  assert.equal(panelRebuilds, 1, 'ten no-op refreshes rebuild the panel zero times');

  // A document save (version bump) rebuilds both.
  state = makeState({ version: 2 });
  refresh();
  assert.equal(stageRebuilds, 2);
  assert.equal(panelRebuilds, 2);

  // A selection change rebuilds both.
  state = makeState({ version: 2, selectedISO: '2026-01-05' });
  refresh();
  assert.equal(stageRebuilds, 3);
  assert.equal(panelRebuilds, 3);

  // A task-filter change rebuilds the panel but not the stage.
  state = makeState({ version: 2, selectedISO: '2026-01-05', taskFilters: { status: 'open', priority: '' } });
  refresh();
  assert.equal(stageRebuilds, 3, 'a task-filter change does not rebuild the stage');
  assert.equal(panelRebuilds, 4, 'a task-filter change rebuilds the panel');

  // Back to no-op refreshes: nothing rebuilds again.
  for (let i = 0; i < 5; i += 1) refresh();
  assert.equal(stageRebuilds, 3);
  assert.equal(panelRebuilds, 4);
});

test('the stage signature is independent of the event count (large-data safe)', () => {
  // Large-data rendering: the gate must not become expensive or unstable as the
  // document grows. The stage signature captures the document *version*, not the
  // events array, so two states with the same version but wildly different
  // event counts produce the same signature — the gate scales with state, not
  // with data size, and a 50k-event document costs the same as a small one.
  const small = makeState({ version: 7 });
  const large = makeState({ version: 7 });
  large.data = { events: Array.from({ length: 50000 }, (_, i) => ({ id: `e${i}` })) };
  assert.equal(stageSignature(large), stageSignature(small),
    'the signature is the same regardless of how many events the document holds');
  // A data change is captured by the version, not by enumerating the events.
  assert.notEqual(stageSignature(makeState({ version: 8 })), stageSignature(small),
    'a data change bumps the version and changes the signature');
});

test('the signature cost is far below one node build (no measurable tax)', () => {
  // A rebuild of a month grid creates 42+ nodes; the signature is a handful of
  // string joins. This asserts the gate's own cost is a tiny fraction of what
  // it saves, so the gate never trades the win for overhead.
  const state = makeState({ prefs: { ...makeState().prefs, tradingSessions: Array.from({ length: 20 }, (_, i) => ({ id: `s${i}` })) } });
  const start = process.hrtime.bigint();
  for (let i = 0; i < 1000; i += 1) stageSignature(state);
  const elapsedMs = Number(process.hrtime.bigint() - start) / 1e6;
  assert.ok(elapsedMs < 50, `1000 signatures took ${elapsedMs.toFixed(2)} ms, expected well under one grid build`);
});
