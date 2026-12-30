// Dock hint contract (SHV-08): the native `title` balloon is gone, the pure
// placement keeps the bubble inside the visible viewport, and the lifecycle
// never lets a stale timer reopen it after a mode change, a resize or a leave.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  TOOLTIP_GAP_PX, TOOLTIP_MARGIN_PX, TOOLTIP_SHOW_DELAY_MS, TOOLTIP_DELAY_MIN_MS,
  TOOLTIP_DELAY_MAX_MS, TOOLTIP_POINTER_TYPES, tooltipPointerAllowed, clampTooltipDelay,
  placeDockTooltip, dockTooltipGate, createDockTooltipLifecycle
} from '../src/ShavinCalendar.App/Web/js/core/dock-tooltip.js';
import { hoverPointerAllowed } from '../src/ShavinCalendar.App/Web/js/ui/dock-hover.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const appJs = read('src/ShavinCalendar.App/Web/js/ui/app.js');
const indexHtml = read('src/ShavinCalendar.App/Web/index.html');
const styleCss = read('src/ShavinCalendar.App/Web/style.css');

function fakeTimers() {
  let seq = 0;
  const jobs = new Map();
  return {
    schedule(callback, ms) {
      const id = ++seq;
      jobs.set(id, { callback, ms });
      return id;
    },
    cancel(id) { jobs.delete(id); },
    delays() { return [...jobs.values()].map((job) => job.ms); },
    pending() { return jobs.size; },
    runAll() {
      const queued = [...jobs.values()];
      jobs.clear();
      for (const job of queued) job.callback();
    }
  };
}

function machineWith({ delayMs = TOOLTIP_SHOW_DELAY_MS } = {}) {
  const timers = fakeTimers();
  const changes = [];
  const machine = createDockTooltipLifecycle({
    delayMs,
    schedule: timers.schedule,
    cancelSchedule: timers.cancel,
    onChange: (change) => changes.push(change)
  });
  return { machine, timers, changes };
}

const anchor = { left: 100, top: 500, width: 140, height: 64 };

test('the two pointer-type lists agree, so a hint and a hover-open arm alike', () => {
  assert.deepEqual([...TOOLTIP_POINTER_TYPES], ['mouse', 'pen']);
  for (const type of ['mouse', 'pen', 'Mouse', 'PEN', 'touch', '', undefined, null]) {
    assert.equal(tooltipPointerAllowed(type), hoverPointerAllowed(type), `pointer type ${type}`);
  }
});

test('the show delay is clamped to the documented bounds', () => {
  assert.equal(clampTooltipDelay(undefined), TOOLTIP_SHOW_DELAY_MS);
  assert.equal(clampTooltipDelay('nonsense'), TOOLTIP_SHOW_DELAY_MS);
  assert.equal(clampTooltipDelay(0), TOOLTIP_DELAY_MIN_MS);
  assert.equal(clampTooltipDelay(-40), TOOLTIP_DELAY_MIN_MS);
  assert.equal(clampTooltipDelay(999999), TOOLTIP_DELAY_MAX_MS);
  assert.equal(clampTooltipDelay(450.4), 450);
});

test('a bubble with room below sits under the anchor, centred on it', () => {
  const plan = placeDockTooltip({
    anchor,
    tooltip: { width: 80, height: 24 },
    viewport: { width: 1200, height: 800 }
  });
  assert.equal(plan.placement, 'below');
  assert.equal(plan.overlapsAnchor, false);
  assert.equal(plan.top, anchor.top + anchor.height + TOOLTIP_GAP_PX);
  assert.equal(plan.left, anchor.left + (anchor.width - 80) / 2);
});

test('a bubble that would clip at the bottom flips above the anchor', () => {
  const plan = placeDockTooltip({
    anchor: { left: 100, top: 740, width: 140, height: 54 },
    tooltip: { width: 80, height: 24 },
    viewport: { width: 1200, height: 800 }
  });
  assert.equal(plan.placement, 'above');
  assert.ok(plan.top >= TOOLTIP_MARGIN_PX);
  assert.ok(plan.top + plan.height <= 800 - TOOLTIP_MARGIN_PX);
  assert.equal(plan.top, 740 - TOOLTIP_GAP_PX - 24);
});

test('a bubble near either side edge is clamped inside the viewport', () => {
  const left = placeDockTooltip({
    anchor: { left: 0, top: 10, width: 20, height: 64 },
    tooltip: { width: 120, height: 24 },
    viewport: { width: 300, height: 400 }
  });
  assert.equal(left.left, TOOLTIP_MARGIN_PX);
  assert.ok(left.left + left.width <= 300 - TOOLTIP_MARGIN_PX);

  const right = placeDockTooltip({
    anchor: { left: 260, top: 10, width: 40, height: 64 },
    tooltip: { width: 120, height: 24 },
    viewport: { width: 300, height: 400 }
  });
  assert.equal(right.left, 300 - TOOLTIP_MARGIN_PX - 120);
  assert.ok(right.left >= 0);
});

test('a viewport narrower than the bubble shrinks it instead of overflowing', () => {
  const plan = placeDockTooltip({
    anchor: { left: 10, top: 10, width: 60, height: 30 },
    tooltip: { width: 400, height: 20 },
    viewport: { width: 150, height: 200 }
  });
  assert.equal(plan.width, 150 - TOOLTIP_MARGIN_PX * 2);
  assert.equal(plan.maxWidth, 150 - TOOLTIP_MARGIN_PX * 2);
  assert.ok(plan.left >= 0 && plan.left + plan.width <= 150);
});

test('the native capsule has no room outside the anchor, so the bubble clamps inside it', () => {
  // The dock window is the painted capsule; this is the real host geometry
  // (148x72 medium) expressed as the page viewport.
  const plan = placeDockTooltip({
    anchor: { left: 4, top: 4, width: 140, height: 64 },
    tooltip: { width: 96, height: 22 },
    viewport: { width: 148, height: 72 }
  });
  assert.equal(plan.placement, 'inside');
  assert.equal(plan.overlapsAnchor, true);
  assert.ok(plan.top >= TOOLTIP_MARGIN_PX);
  assert.ok(plan.top + plan.height <= 72 - TOOLTIP_MARGIN_PX);
  assert.ok(plan.left >= TOOLTIP_MARGIN_PX);
  assert.ok(plan.left + plan.width <= 148 - TOOLTIP_MARGIN_PX);
});

test('degenerate input never produces a negative or NaN box', () => {
  const plan = placeDockTooltip({ anchor: {}, tooltip: {}, viewport: {} });
  for (const key of ['left', 'top', 'width', 'height', 'maxWidth']) {
    assert.ok(Number.isFinite(plan[key]), `${key} is finite`);
    assert.ok(plan[key] >= 0, `${key} is not negative`);
  }
  assert.ok(['below', 'above', 'inside'].includes(plan.placement));
});

test('the gate keeps the hint on the dock and out of the way of hover-open', () => {
  assert.deepEqual(dockTooltipGate({}), { allowed: false, reason: 'hover-open' });
  assert.deepEqual(dockTooltipGate({ hoverOpenEnabled: false }), { allowed: true, reason: 'idle' });
  assert.deepEqual(dockTooltipGate({ hoverOpenEnabled: false, source: 'focus' }), { allowed: true, reason: 'focus' });
  assert.equal(dockTooltipGate({ mode: 'popup', hoverOpenEnabled: false }).reason, 'mode');
  assert.equal(dockTooltipGate({ modalOpen: true, hoverOpenEnabled: false }).reason, 'modal');
  assert.equal(dockTooltipGate({ surfaceSwitching: true, hoverOpenEnabled: false }).reason, 'switching');
  assert.equal(dockTooltipGate({ dragging: true, hoverOpenEnabled: false }).reason, 'dragging');
  assert.equal(dockTooltipGate({ hoverOpening: true, hoverOpenEnabled: false }).reason, 'opening');
  // Keyboard focus is the user standing on the control, never a hover race.
  assert.equal(dockTooltipGate({ source: 'focus', hoverOpenEnabled: true }).allowed, true);
});

test('a hover arms one delayed hint and a leave before the delay cancels it', () => {
  const { machine, timers, changes } = machineWith({ delayMs: 600 });
  assert.equal(machine.state, 'hidden');
  machine.pointerEnter({ pointerType: 'mouse' });
  assert.equal(machine.state, 'pending');
  assert.deepEqual(timers.delays(), [600]);
  machine.pointerLeave();
  assert.equal(machine.state, 'hidden');
  assert.equal(timers.pending(), 0);
  timers.runAll();
  assert.equal(machine.visible, false);
  assert.deepEqual(changes.map((change) => change.state), ['pending', 'hidden']);
});

test('the show transition happens once and a second enter does not restart it', () => {
  const { machine, timers, changes } = machineWith({ delayMs: 300 });
  machine.pointerEnter({ pointerType: 'pen' });
  machine.pointerEnter({ pointerType: 'pen' });
  assert.equal(timers.pending(), 1, 'a repeated enter keeps the one deadline');
  timers.runAll();
  assert.equal(machine.state, 'visible');
  machine.pointerEnter({ pointerType: 'pen' });
  assert.equal(timers.pending(), 0, 'a visible hint never arms a second timer');
  assert.deepEqual(changes.map((change) => change.state), ['pending', 'visible']);
});

test('touch never arms the hint', () => {
  const { machine, timers } = machineWith({ delayMs: 300 });
  machine.pointerEnter({ pointerType: 'touch' });
  assert.equal(machine.state, 'hidden');
  assert.equal(timers.pending(), 0);
});

test('keyboard focus shows the hint immediately and blur or Escape hides it', () => {
  for (const dismiss of ['blur', 'escape']) {
    const { machine, timers } = machineWith({ delayMs: 600 });
    machine.focus();
    assert.equal(machine.state, 'visible', 'focus does not wait for the delay');
    assert.equal(timers.pending(), 0);
    machine[dismiss]();
    assert.equal(machine.state, 'hidden', `${dismiss} hides the hint`);
  }
});

test('a mode change invalidates a pending deadline, so the hint cannot reopen', () => {
  const { machine, timers } = machineWith({ delayMs: 600 });
  machine.pointerEnter({ pointerType: 'mouse' });
  machine.mode('popup');
  assert.equal(machine.state, 'hidden');
  timers.runAll();
  assert.equal(machine.state, 'hidden', 'the stale deadline is ignored');
  // A visible hint is dropped by the same transition.
  machine.mode('dock');
  machine.focus();
  assert.equal(machine.visible, true);
  machine.mode('full');
  assert.equal(machine.visible, false);
});

test('a resize invalidation also drops the pending deadline', () => {
  const { machine, timers } = machineWith({ delayMs: 600 });
  machine.pointerEnter({ pointerType: 'mouse' });
  machine.invalidate();
  timers.runAll();
  assert.equal(machine.state, 'hidden');
  assert.equal(timers.pending(), 0);
});

test('the source has no native title on the dock control and paints a clamped bubble', () => {
  const dockTag = indexHtml.match(/<button id="dockBtn"[^>]*>/)?.[0] || '';
  assert.ok(dockTag, 'the dock control is in the markup');
  assert.doesNotMatch(dockTag, /\stitle=/, 'the dock control carries no native title balloon');
  assert.match(dockTag, /aria-label="[^"]+"/, 'the accessible name stays');
  assert.match(dockTag, /aria-haspopup="dialog"/);
  assert.match(indexHtml, /<div id="dockTooltip" class="dock-tooltip hidden" aria-hidden="true"><\/div>/);

  assert.doesNotMatch(appJs, /dockButton\.title\s*=/, 'the repaint must not re-add a native title');
  assert.match(appJs, /placeDockTooltip\(\{/);
  assert.match(appJs, /this\._dockTooltip\.invalidate\(\)/);

  const rule = styleCss.match(/\.dock-tooltip\{[^}]*\}/)?.[0] || '';
  assert.ok(rule, 'the tooltip has its own style block');
  assert.match(rule, /pointer-events:none/, 'the hint never captures a click');
  assert.match(rule, /position:fixed/);
  assert.doesNotMatch(rule, /#[0-9a-fA-F]{3,8}\b/, 'the hint paints from theme tokens');
});
