import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { SETTINGS_ROWS, SETTINGS_SECTIONS } from '../src/ShavinCalendar.App/Web/js/ui/settings.js';
import { ICON_NAMES } from '../src/ShavinCalendar.App/Web/js/ui/icons.js';
import { STRINGS } from '../src/ShavinCalendar.App/Web/js/core/i18n.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const settingsSource = readFileSync(path.join(ROOT, 'src/ShavinCalendar.App/Web/js/ui/settings.js'), 'utf8');

// The dialog renders one row per setting, and every row has exactly one
// section.  The count is the pre-redesign row total (51) plus the daily storage
// root row P2 added to the storage section (52): the settings dialog was
// reorganised, not reduced.
const EXPECTED_ROWS = 52;
const EXPECTED_SECTIONS = 13;

const sectionOfRow = new Map();
for (const section of SETTINGS_SECTIONS) {
  for (const rowId of section.rowIds) {
    assert.ok(!sectionOfRow.has(rowId), `${rowId} is listed by two sections`);
    sectionOfRow.set(rowId, section.id);
  }
}

test('every section is unique and carries an existing icon and title', () => {
  const ids = SETTINGS_SECTIONS.map((section) => section.id);
  assert.equal(new Set(ids).size, ids.length, 'no section id is declared twice');
  assert.equal(ids.length, EXPECTED_SECTIONS, 'the section count is the documented one');
  for (const section of SETTINGS_SECTIONS) {
    assert.ok(ICON_NAMES.includes(section.icon), `${section.id} uses the shared icon set`);
    assert.ok(STRINGS.fa[section.titleKey], `${section.titleKey} exists in fa`);
    assert.ok(STRINGS.en[section.titleKey], `${section.titleKey} exists in en`);
    assert.ok(section.rowIds.length > 0 || ['profiles', 'clocks', 'about'].includes(section.id),
      `${section.id} is a list section or holds rows`);
  }
});

test('the row table covers every row exactly once', () => {
  const declared = Object.keys(SETTINGS_ROWS).sort();
  const listed = [...sectionOfRow.keys()].sort();
  assert.deepEqual(listed, declared, 'the section map and the row table describe the same rows');
  assert.equal(listed.length, EXPECTED_ROWS, 'every setting row is mapped');

  for (const [rowId, row] of Object.entries(SETTINGS_ROWS)) {
    assert.equal(sectionOfRow.get(rowId), row.section, `${rowId} lives in its declared section`);
    assert.ok(STRINGS.fa[row.titleKey], `${rowId}: ${row.titleKey} exists in fa`);
    assert.ok(STRINGS.en[row.titleKey], `${rowId}: ${row.titleKey} exists in en`);
    for (const key of [row.hintKey, ...(row.keywordKeys || [])].filter(Boolean)) {
      assert.ok(STRINGS.fa[key], `${rowId}: ${key} exists in fa`);
      assert.ok(STRINGS.en[key], `${rowId}: ${key} exists in en`);
    }
  }
});

test('every rendered row is registered with a mapped id', () => {
  const calls = [...settingsSource.matchAll(/\brow\('([a-z][\w.]+)',/g)].map(([, id]) => id);
  assert.equal(calls.length, EXPECTED_ROWS, 'one row() call per setting');
  assert.equal(new Set(calls).size, calls.length, 'no row is created twice');
  assert.deepEqual([...new Set(calls)].sort(), Object.keys(SETTINGS_ROWS).sort(),
    'the painted rows and the searchable table are the same list');
});

test('each section paints its rows and nothing else', () => {
  // The panel content names its rows by id; a row that is not named would be
  // built and never shown.
  for (const section of SETTINGS_SECTIONS) {
    if (!section.rowIds.length) continue;
    const start = settingsSource.indexOf(`    ${section.id}: [`);
    assert.ok(start > 0, `${section.id} has a panel body`);
    const body = settingsSource.slice(start, settingsSource.indexOf('],', start) + 2);
    for (const rowId of section.rowIds) {
      assert.ok(body.includes(`'${rowId}'`), `${section.id} paints ${rowId}`);
    }
  }
});

test('the dialog exposes one search field and one tab per section', () => {
  assert.match(settingsSource, /id: 'settingsSearch'/, 'the search field is addressable');
  assert.match(settingsSource, /role: 'tablist'/, 'the navigation is a tablist');
  assert.match(settingsSource, /role: 'tab'/, 'each section is a tab');
  assert.match(settingsSource, /role: 'tabpanel'/, 'each section is a tab panel');
  assert.match(settingsSource, /aria-selected/, 'the selected tab is announced');
  assert.match(settingsSource, /settingsNavSelect/, 'the narrow surface gets a select');
  assert.match(settingsSource, /export function openSettings\(state, sectionId = ''\)/,
    'openSettings accepts a destination section');
});

test('a settings reset still clears exactly the documented appearance keys', async () => {
  const { APPEARANCE_RESET_KEYS } = await import('../src/ShavinCalendar.App/Web/js/core/appearance.js');
  assert.deepEqual([...APPEARANCE_RESET_KEYS].sort(), [
    'accent', 'density', 'dockIdleDelayMs', 'dockIdleDimEnabled', 'dockIdleOpacity',
    'dockSize', 'fontFamily', 'popupSize', 'textSize', 'windowOpacity'
  ].sort(), 'the scoped reset is unchanged by the panel split');
  // The split moves rows between panels; every row that carried its own reset
  // control still carries it, and no reset targets a key outside the group.
  // (`dockIdleDimEnabled` is a switch and had no per-row reset before either.)
  const resetRows = [...settingsSource.matchAll(/resetButton\('([\w]+)',/g)].map(([, key]) => key);
  assert.deepEqual([...new Set(resetRows)].sort(), [
    'accent', 'density', 'dockIdleDelayMs', 'dockIdleOpacity',
    'dockSize', 'fontFamily', 'popupSize', 'textSize', 'windowOpacity'
  ].sort(), 'every row reset control survived the panel split');
  for (const key of resetRows) assert.ok(APPEARANCE_RESET_KEYS.includes(key), `${key} is in the reset group`);
});
