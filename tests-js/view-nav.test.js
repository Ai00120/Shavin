// The view navigation model (ADR-019) is the one table the tab strip, the twin
// button, the grouped menu and the digit shortcuts read, so these tests prove no
// page was lost, no page has two homes and no shortcut moved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ALL_VIEWS, PRIMARY_VIEWS, SECONDARY_GROUPS, SECONDARY_VIEWS, SEARCH_VIEW,
  VIEW_SHORTCUTS, GROUP_LABEL_KEYS, VIEW_LABEL_KEYS, VIEW_MENU_MARGIN_PX,
  isPrimary, isSearchView, secondaryGroup, viewGroup, secondaryLabel,
  viewLabelKey, primaryIndex, shortcutFor, viewForShortcut, viewMenuRows,
  placeViewMenu
} from '../src/ShavinCalendar.App/Web/js/core/view-nav.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (...parts) => readFileSync(path.join(ROOT, ...parts), 'utf8');

// The thirteen pages the build has always had, in their historical order.
const HISTORICAL_VIEWS = [
  'month', 'week', 'day', 'year', 'agenda', 'nownext', 'inbox',
  'history', 'focus', 'review', 'reports', 'trades', 'search'
];

test('the model keeps every view the build already had', () => {
  assert.deepEqual([...ALL_VIEWS].sort(), [...HISTORICAL_VIEWS].sort(), 'thirteen views, none added, none lost');
  assert.equal(ALL_VIEWS.length, 13);
  assert.equal(new Set(ALL_VIEWS).size, ALL_VIEWS.length, 'no view is listed twice');
  assert.deepEqual([...PRIMARY_VIEWS], ['month', 'week', 'day', 'year', 'agenda']);
  assert.equal(SECONDARY_VIEWS.length, 7);
  assert.equal(SEARCH_VIEW, 'search');
});

test('every view has exactly one home: a tab, one menu group, or the search entry', () => {
  const homes = new Map();
  const record = (view, home) => {
    assert.equal(homes.has(view), false, `${view} is reachable from ${home} and ${homes.get(view)}`);
    homes.set(view, home);
  };
  for (const view of PRIMARY_VIEWS) record(view, 'primary');
  for (const group of SECONDARY_GROUPS) {
    for (const view of group.views) record(view, group.id);
  }
  record(SEARCH_VIEW, 'search');

  assert.equal(homes.size, ALL_VIEWS.length, 'every view is placed');
  for (const view of HISTORICAL_VIEWS) assert.ok(homes.has(view), `${view} is placed`);
  for (const [view, home] of homes) assert.equal(viewGroup(view), home, `${view} reports ${home}`);
  assert.equal(viewGroup('nope'), null);
});

test('the two secondary groups stay the documented ones', () => {
  assert.deepEqual(SECONDARY_GROUPS.map((group) => group.id), ['today', 'analysis']);
  assert.deepEqual([...SECONDARY_GROUPS[0].views], ['nownext', 'inbox', 'focus']);
  assert.deepEqual([...SECONDARY_GROUPS[1].views], ['history', 'review', 'reports', 'trades']);
  for (const group of SECONDARY_GROUPS) {
    assert.ok(GROUP_LABEL_KEYS[group.id], `${group.id} has a group label key`);
    for (const view of group.views) {
      assert.equal(secondaryGroup(view)?.id, group.id);
      assert.equal(isPrimary(view), false);
    }
  }
});

test('isPrimary, secondaryLabel and the label keys describe the same table', () => {
  for (const view of PRIMARY_VIEWS) {
    assert.equal(isPrimary(view), true);
    assert.equal(secondaryLabel(view), null, 'a tab view is not labelled by the twin button');
    assert.ok(viewLabelKey(view));
  }
  assert.equal(isSearchView(SEARCH_VIEW), true);
  assert.equal(secondaryLabel(SEARCH_VIEW), null, 'search is not a menu row');
  for (const view of SECONDARY_VIEWS) {
    assert.equal(isPrimary(view), false);
    assert.equal(secondaryLabel(view), VIEW_LABEL_KEYS[view]);
    assert.equal(typeof secondaryLabel(view), 'string');
  }
  assert.equal(secondaryLabel('nope'), null);
  assert.equal(viewLabelKey('nope'), null);
  assert.equal(viewLabelKey('nownext'), 'nowNext', 'the one spelling that differs from the id');
  assert.equal(primaryIndex('month'), 0);
  assert.equal(primaryIndex('agenda'), 4);
  assert.equal(primaryIndex('trades'), -1);
});

test('the digit shortcuts are untouched: 1..9 in their historical order and 0 for search', () => {
  assert.deepEqual(Object.keys(VIEW_SHORTCUTS).map(Number).sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const legacy = ['month', 'week', 'day', 'year', 'agenda', 'nownext', 'inbox', 'history', 'focus'];
  for (const [index, view] of legacy.entries()) {
    assert.equal(viewForShortcut(String(index + 1)), view, `${index + 1} still opens ${view}`);
    assert.equal(shortcutFor(view), String(index + 1));
  }
  assert.equal(viewForShortcut('0'), 'search');
  assert.equal(shortcutFor('search'), '0');
  assert.equal(shortcutFor('review'), null, 'a view without a digit advertises none');
  assert.equal(shortcutFor('reports'), null);
  assert.equal(shortcutFor('trades'), null);
  assert.equal(viewForShortcut('a'), null);
  assert.equal(viewForShortcut('10'), null);
});

test('the grouped menu lists the seven supporting pages with their digits', () => {
  const rows = viewMenuRows();
  assert.equal(rows.length, 7);
  assert.deepEqual(rows.map((row) => row.view), ['nownext', 'inbox', 'focus', 'history', 'review', 'reports', 'trades']);
  assert.deepEqual(rows.map((row) => row.group), ['today', 'today', 'today', 'analysis', 'analysis', 'analysis', 'analysis']);
  for (const row of rows) {
    assert.equal(row.labelKey, VIEW_LABEL_KEYS[row.view]);
    assert.equal(row.groupLabelKey, GROUP_LABEL_KEYS[row.group]);
    assert.equal(row.shortcut, shortcutFor(row.view));
  }
  assert.deepEqual(rows.slice(0, 3).map((row) => row.shortcut), ['6', '7', '9']);
  assert.deepEqual(rows.slice(3).map((row) => row.shortcut), ['8', null, null, null]);
});

test('the menu opens below the twin button, flips above and stays inside the viewport', () => {
  const anchor = { left: 120, right: 260, top: 100, bottom: 136 };
  const below = placeViewMenu({ anchor, width: 220, height: 300, viewportWidth: 1100, viewportHeight: 700 });
  assert.equal(below.placement, 'below');
  assert.equal(below.top, 140);
  assert.equal(below.left, 120);

  const above = placeViewMenu({ anchor: { ...anchor, top: 420, bottom: 456 }, width: 220, height: 300, viewportWidth: 1100, viewportHeight: 700 });
  assert.equal(above.placement, 'above');
  assert.equal(above.top, 116);

  const rtl = placeViewMenu({ anchor: { left: 900, right: 1040, top: 100, bottom: 136 }, width: 220, height: 200, viewportWidth: 1100, viewportHeight: 700, rtl: true });
  assert.equal(rtl.left, 820, 'the box grows away from the right edge');
  assert.equal(rtl.top, 140);

  const clamped = placeViewMenu({ anchor: { left: 0, right: 40, top: 2, bottom: 30 }, width: 400, height: 900, viewportWidth: 400, viewportHeight: 300 });
  assert.equal(clamped.left, VIEW_MENU_MARGIN_PX);
  assert.equal(clamped.top, VIEW_MENU_MARGIN_PX);
  assert.ok(clamped.left + 400 >= 0, 'a too-wide menu pins to the margin instead of going negative');

  const tiny = placeViewMenu({ anchor: { left: 380, right: 399, top: 200, bottom: 240 }, width: 200, height: 120, viewportWidth: 400, viewportHeight: 260, rtl: true });
  assert.ok(tiny.left >= 0 && tiny.left + 200 <= 400, 'the box stays inside a 400px viewport');
  assert.ok(tiny.top >= 0 && tiny.top + 120 <= 260);
});

test('the model is pure and the app reads it instead of keeping its own list', () => {
  const nav = read('src', 'ShavinCalendar.App', 'Web', 'js', 'core', 'view-nav.js');
  assert.ok(!/document\.|window\.|localStorage|fetch\(/.test(nav), 'the model touches no DOM, storage or network');
  const app = read('src', 'ShavinCalendar.App', 'Web', 'js', 'ui', 'app.js');
  assert.match(app, /from '\.\.\/core\/view-nav\.js'/, 'the app imports the model');
  assert.ok(!/\['month', 'week', 'day', 'year', 'agenda'/.test(app), 'the app no longer repeats the view order by hand');
  assert.ok(!/\['month', 'week', 'day', 'year', 'agenda', 'nownext'/.test(app), 'the digit table lives in the model');
});
