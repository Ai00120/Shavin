// Floating panel drag, edge docking, undocking and multi-monitor clamping
// (DCK-05 / DCK-07) for the portable web build. The pure model is the one the
// browser fallback uses; the Windows host applies the same policy through
// DockSnap/DockGeometry, whose declarations are checked here for drift.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  createPanelDrag, snapPanelBox, clampPanelBox, findPanelWorkArea,
  normalizeWorkAreas, clampSnapDistance,
  PANEL_EDGE_MARGIN_PX, PANEL_EDGES
} from '../src/ShavinCalendar.App/Web/js/ui/panel-drag.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const appJs = read('src/ShavinCalendar.App/Web/js/ui/app.js');
const bridgeJs = read('src/ShavinCalendar.App/Web/js/ui/bridge.js');
const mainWindow = read('src/ShavinCalendar.App/MainWindow.xaml.cs');
const dockSnapCs = read('src/ShavinCalendar.Core/DockSnap.cs');

const PRIMARY = { left: 0, top: 0, right: 1920, bottom: 1080 };
const SECONDARY = { left: 1920, top: 0, right: 3840, bottom: 1080 };
const BOX = { left: 200, top: 200, width: 88, height: 88 };

function session({ box = BOX, workAreas = [PRIMARY], snapDistance = 24, thresholdPx = 5 } = {}) {
  const calls = { drag: 0, moves: 0, drops: [], cancels: [] };
  const bridge = { drag: () => { calls.drag += 1; } };
  const panel = createPanelDrag({
    box,
    workAreas,
    snapDistance,
    thresholdPx,
    onStart: () => bridge.drag(),
    onMove: () => { calls.moves += 1; },
    onDrop: (result) => calls.drops.push(result),
    onCancel: (result) => calls.cancels.push(result)
  });
  return { panel, calls, bridge };
}

function drag(panel, from, to, pointerId = 1) {
  assert.equal(panel.pointerDown({ x: from.x, y: from.y, pointerId }), true);
  assert.equal(panel.pointerMove({ x: to.x, y: to.y, pointerId, buttons: 1 }), true);
  return panel.pointerUp({ pointerId });
}

test('free move follows the pointer and never snaps away from every edge', () => {
  const { panel, calls } = session();
  const result = drag(panel, { x: 244, y: 244 }, { x: 500, y: 400 });
  assert.equal(result.drag, true);
  assert.equal(result.tap, false);
  assert.equal(result.snapped, false);
  assert.equal(result.edges, PANEL_EDGES.none);
  assert.deepEqual(panel.box, { left: 456, top: 356, width: 88, height: 88 });
  assert.equal(calls.drag, 1, 'one native drag request per gesture');
  assert.equal(calls.moves, 1);
  assert.equal(calls.drops.length, 1);
});

test('snap-left pulls a drop within the snap distance to the left edge', () => {
  const { panel } = session();
  const result = drag(panel, { x: 244, y: 244 }, { x: 10, y: 244 });
  assert.equal(result.box.left, PANEL_EDGE_MARGIN_PX);
  assert.ok((result.edges & PANEL_EDGES.left) === PANEL_EDGES.left);
  assert.ok((result.edges & PANEL_EDGES.right) === 0);
  assert.equal(result.snapped, true);
});

test('snap-right pulls a drop within the snap distance to the right edge', () => {
  const { panel } = session();
  const result = drag(panel, { x: 244, y: 244 }, { x: 1900, y: 244 });
  assert.equal(result.box.left, 1920 - 88 - PANEL_EDGE_MARGIN_PX);
  assert.ok((result.edges & PANEL_EDGES.right) === PANEL_EDGES.right);
  assert.ok((result.edges & PANEL_EDGES.left) === 0);
});

test('the snap boundary is inclusive and measured from the edge margin', () => {
  const atBoundary = snapPanelBox(
    { left: PANEL_EDGE_MARGIN_PX + 24, top: 400, width: 88, height: 88 },
    PRIMARY,
    { snapDistance: 24 }
  );
  assert.equal(atBoundary.box.left, PANEL_EDGE_MARGIN_PX);
  assert.ok(atBoundary.snapped);

  const outside = snapPanelBox(
    { left: PANEL_EDGE_MARGIN_PX + 25, top: 400, width: 88, height: 88 },
    PRIMARY,
    { snapDistance: 24 }
  );
  assert.equal(outside.box.left, PANEL_EDGE_MARGIN_PX + 25);
  assert.equal(outside.snapped, false);
});

test('a drag away from a docked edge undocks and stays floating', () => {
  const docked = { left: PANEL_EDGE_MARGIN_PX, top: 200, width: 88, height: 88 };
  const { panel } = session({ box: docked });
  const result = drag(panel, { x: 52, y: 244 }, { x: 200, y: 244 });
  assert.equal(result.drag, true);
  assert.equal(result.snapped, false, 'a drop beyond the snap distance must not stick');
  assert.equal(result.box.left, 156);
  assert.equal(result.box.top, 200);
});

test('a repeated dock/undock cycle keeps an exact resting box', () => {
  const { panel } = session();
  const boxes = [];
  for (let cycle = 0; cycle < 3; cycle += 1) {
    const docked = drag(panel, { x: 244, y: 244 }, { x: 10, y: 244 });
    assert.equal(docked.box.left, PANEL_EDGE_MARGIN_PX, `cycle ${cycle}: dock-left`);
    assert.equal(docked.snapped, true);

    const floating = drag(panel, { x: 52, y: 244 }, { x: 252, y: 244 });
    assert.equal(floating.snapped, false, `cycle ${cycle}: undock`);
    assert.equal(floating.box.left, PANEL_EDGE_MARGIN_PX + 200);
    assert.equal(floating.box.top, 200);
    boxes.push([docked.box.left, floating.box.left]);
  }
  assert.deepEqual(boxes, [
    [PANEL_EDGE_MARGIN_PX, PANEL_EDGE_MARGIN_PX + 200],
    [PANEL_EDGE_MARGIN_PX, PANEL_EDGE_MARGIN_PX + 200],
    [PANEL_EDGE_MARGIN_PX, PANEL_EDGE_MARGIN_PX + 200]
  ]);
});

test('a drop on the second monitor clamps into that monitor and snaps its edge', () => {
  const { panel } = session({ workAreas: [PRIMARY, SECONDARY] });

  const middle = drag(panel, { x: 244, y: 244 }, { x: 2004, y: 244 });
  assert.equal(middle.monitorIndex, 1, 'the second monitor owns the dropped box');
  assert.equal(middle.box.left, 1960);
  assert.equal(middle.snapped, false);

  const right = drag(panel, { x: 2004, y: 244 }, { x: 4004, y: 244 });
  assert.equal(right.monitorIndex, 1);
  assert.equal(right.box.left, 3840 - 88 - PANEL_EDGE_MARGIN_PX);
  assert.ok((right.edges & PANEL_EDGES.right) === PANEL_EDGES.right);
});

test('a drop on a monitor that is gone is clamped into the nearest remaining one', () => {
  const { panel } = session({ workAreas: [PRIMARY] });
  const result = drag(panel, { x: 244, y: 244 }, { x: 5244, y: 244 });
  assert.equal(result.monitorIndex, 0);
  assert.equal(result.box.left, 1920 - 88 - PANEL_EDGE_MARGIN_PX);
  assert.ok((result.edges & PANEL_EDGES.right) === PANEL_EDGES.right);
});

test('a gap between displays resolves to the monitor with the largest overlap', () => {
  const left = { left: 0, top: 0, right: 1920, bottom: 1080 };
  const right = { left: 2000, top: 0, right: 3920, bottom: 1080 };
  assert.equal(findPanelWorkArea([left, right], { left: 1950, top: 200, width: 88, height: 88 }), 1);
  assert.equal(findPanelWorkArea([left, right], { left: 1900, top: 200, width: 88, height: 88 }), 0);
  // No overlap at all: the nearest display owns the box.
  assert.equal(findPanelWorkArea([left, right], { left: 4000, top: 200, width: 88, height: 88 }), 1);
});

test('zero snap distance clamps but never sticks to an edge', () => {
  const { panel } = session({ snapDistance: 0 });
  const result = drag(panel, { x: 244, y: 244 }, { x: 4, y: 244 });
  assert.equal(result.box.left, PANEL_EDGE_MARGIN_PX);
  assert.equal(result.snapped, false);
  assert.equal(result.edges, PANEL_EDGES.none);
});

test('a press under the threshold is a tap and leaves the panel in place', () => {
  const { panel, calls } = session();
  panel.pointerDown({ x: 244, y: 244, pointerId: 1 });
  assert.equal(panel.pointerMove({ x: 246, y: 246, pointerId: 1, buttons: 1 }), false);
  const result = panel.pointerUp({ pointerId: 1 });
  assert.deepEqual({ drag: result.drag, tap: result.tap }, { drag: false, tap: true });
  assert.deepEqual(panel.box, BOX);
  assert.equal(calls.drag, 0);
});

test('cancel restores the box the drag started from', () => {
  const { panel, calls } = session();
  panel.pointerDown({ x: 244, y: 244, pointerId: 1 });
  panel.pointerMove({ x: 900, y: 600, pointerId: 1, buttons: 1 });
  assert.equal(panel.pointerCancel(), true);
  assert.deepEqual(panel.box, BOX);
  assert.equal(calls.cancels.length, 1);
  assert.equal(panel.tracking, false);
});

test('a move with no button pressed cannot start a drag', () => {
  const { panel, calls } = session();
  panel.pointerDown({ x: 244, y: 244, pointerId: 1 });
  assert.equal(panel.pointerMove({ x: 900, y: 600, pointerId: 1, buttons: 0 }), false);
  assert.equal(calls.drag, 0);
});

test('damaged work areas are dropped instead of producing NaN positions', () => {
  assert.deepEqual(normalizeWorkAreas([
    PRIMARY,
    { left: 0, top: 0, right: 0, bottom: 100 },
    { left: 'x', top: 0, right: 100, bottom: 100 },
    null
  ]), [PRIMARY]);
  assert.deepEqual(clampPanelBox(BOX, { left: 0, top: 0, right: 10, bottom: 10 }), {
    left: PANEL_EDGE_MARGIN_PX, top: PANEL_EDGE_MARGIN_PX, width: 88, height: 88
  });
  assert.equal(clampSnapDistance(999), 64);
  assert.equal(clampSnapDistance(-1), 0);
  assert.equal(clampSnapDistance('wide'), 24);
});

test('the panel edge policy mirrors the host declarations', () => {
  assert.equal(PANEL_EDGE_MARGIN_PX, 8);
  assert.match(dockSnapCs, /public const double EdgeMargin = 8;/);
  assert.equal(PANEL_EDGES.left, 1);
  assert.equal(PANEL_EDGES.top, 2);
  assert.equal(PANEL_EDGES.right, 4);
  assert.equal(PANEL_EDGES.bottom, 8);
  assert.match(dockSnapCs, /Left = 1/);
  assert.match(dockSnapCs, /Top = 2/);
  assert.match(dockSnapCs, /Right = 4/);
  assert.match(dockSnapCs, /Bottom = 8/);
});

test('the portable build uses the panel model and the host reports drag completion', () => {
  assert.match(appJs, /import \{ createPanelDrag, clampPanelBox \} from '\.\/panel-drag\.js';/);
  assert.match(appJs, /beginPreviewDockDrag\(/);
  assert.match(appJs, /this\._panelDrag\.pointerMove\(/);
  assert.match(appJs, /finishPreviewDockDrag\(/);
  assert.match(appJs, /window\.addEventListener\('resize', \(\) => this\.clampPreviewDock\(\)\)/);
  assert.match(bridgeJs, /dockDragEnded\(dragId, accepted = true\) \{/);
  assert.match(bridgeJs, /notifyListeners\('dock-drag-end', \{/);
  assert.match(bridgeJs, /dragId: Number\.isInteger\(dragId\) && dragId >= 0 \? dragId : null,/);
  assert.match(appJs, /type === 'dock-drag-end'/);
  assert.match(appJs, /this\.finishDockDrag\(payload\?\.dragId \?\? null, payload\?\.accepted !== false\)/);
  assert.match(appJs, /if \(dragId !== null && dragId !== this\._activeDockDragId\) return;/);
  assert.match(mainWindow, /window\.ShavinHost\.dockDragEnded/);
  assert.match(mainWindow, /GetInt\(message\.Root, "dragId"\) \?\? 0/);
});

test('a lost capture only cancels a drag, and a leave is a fresh approach boundary', () => {
  assert.match(appJs, /dockOrb\.addEventListener\('lostpointercapture', \(\) => \{[\s\S]*?if \(this\._dockDrag\.dragging\) cancelDockGesture\(\);/);
  assert.match(appJs, /dockOrb\.addEventListener\('pointerleave', \(event\) => \{[\s\S]*?endDockGesture\(event\);[\s\S]*?if \(event && \(event\.buttons & 1\) === 1\) return;[\s\S]*?this\._hoverReopenBlocked = false;/);
  assert.match(appJs, /window\.addEventListener\('pointermove', onWindowPointerMove, true\)/);
  assert.match(appJs, /window\.addEventListener\('pointerup', onWindowPointerEnd, true\)/);
  assert.match(appJs, /event\.preventDefault\(\);\s*\n\s*\/\/ A new press is a new gesture/);
});
