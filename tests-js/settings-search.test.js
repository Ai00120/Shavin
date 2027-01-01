import test from 'node:test';
import assert from 'node:assert/strict';

import { SETTINGS_ROWS, SETTINGS_SECTIONS } from '../src/ShavinCalendar.App/Web/js/ui/settings.js';
import { STRINGS } from '../src/ShavinCalendar.App/Web/js/core/i18n.js';
import { buildSettingsIndex, searchSettings, SETTINGS_QUERY_MAX } from '../src/ShavinCalendar.App/Web/js/core/settings-search.js';

// The same translator the dialog uses, so the index is built from the strings
// the user actually reads.
const t = (key, vars = {}) => {
  const value = STRINGS.fa[key] ?? key;
  return String(value).replace(/\{(\w+)\}/g, (match, name) => (name in vars ? String(vars[name]) : match));
};
const index = buildSettingsIndex(SETTINGS_SECTIONS, SETTINGS_ROWS, t);
const rowIds = (result) => result.sections.flatMap((section) => section.rows.map((row) => row.rowId));
const sectionIds = (result) => result.sections.map((section) => section.id);

test('an empty query returns every section and every row', () => {
  const result = searchSettings(index, '');
  assert.equal(result.empty, false);
  assert.equal(result.query, '');
  assert.equal(result.sections.length, SETTINGS_SECTIONS.length, 'all sections are offered');
  assert.equal(result.total, Object.keys(SETTINGS_ROWS).length, 'all rows are offered');
  assert.ok(result.sections.every((section) => section.reason === 'all'));
});

test('«پشتیبان» reaches the backup section and its rows', () => {
  const result = searchSettings(index, 'پشتیبان');
  assert.ok(sectionIds(result).includes('backup'), 'the backup section matches');
  const ids = rowIds(result);
  assert.ok(ids.includes('backup.health'), 'the backup health row is a result');
  assert.ok(ids.includes('backup.restore'), 'the restore row is a result');
  assert.equal(result.empty, false);
});

test('«backup» matches the English label as well', () => {
  const enIndex = buildSettingsIndex(SETTINGS_SECTIONS, SETTINGS_ROWS, (key) => STRINGS.en[key] ?? key);
  const result = searchSettings(enIndex, 'backup');
  assert.ok(sectionIds(result).includes('backup'));
  assert.ok(rowIds(result).includes('backup.dataPath'));
  const dock = searchSettings(enIndex, 'Dock');
  assert.ok(sectionIds(dock).includes('dock'), 'a section name is searchable in English');
});

test('«Dock» matches the dock rows, not the whole dialog', () => {
  const result = searchSettings(index, 'Dock');
  const ids = rowIds(result);
  assert.ok(ids.includes('dock.snapDistance'));
  assert.ok(ids.includes('dock.size'));
  assert.ok(!ids.includes('reminders.repeatMax'), 'an unrelated row stays out');
  assert.ok(sectionIds(result).includes('dockIdle'), 'the idle dock rows match through their hint');
});

test('«۲۴» matches the 24-hour format through the keyword list', () => {
  const result = searchSettings(index, '۲۴');
  assert.equal(result.empty, false, 'Persian digits are folded before matching');
  const match = result.sections.flatMap((section) => section.rows).find((row) => row.rowId === 'general.timeFormat');
  assert.ok(match, 'the time format row is a result');
  assert.equal(match.reason, 'keyword', 'the reason names the keyword, not the title');
  assert.equal(searchSettings(index, '24').total, result.total, 'Latin and Persian digits agree');
});

test('a ZWNJ query matches the spaced form and the other way round', () => {
  const withZwnj = searchSettings(index, 'پشتیبان\u200cگیری');
  const withSpace = searchSettings(index, 'پشتیبان گیری');
  assert.ok(withZwnj.total > 0, 'the ZWNJ form matches');
  assert.deepEqual(rowIds(withZwnj), rowIds(withSpace), 'ZWNJ and space are the same query');
});

test('a nonsense query returns nothing instead of everything', () => {
  const result = searchSettings(index, 'zzz-no-such-setting');
  assert.equal(result.empty, true);
  assert.deepEqual(result.sections, []);
  assert.equal(result.total, 0);
});

test('matching is exact substring over normalised text and never throws on junk', () => {
  assert.equal(searchSettings(index, '   ').total, Object.keys(SETTINGS_ROWS).length, 'blank is empty');
  assert.equal(searchSettings(index, 'ساعت').total > 0, true);
  assert.throws(() => searchSettings(index, 'x'.repeat(SETTINGS_QUERY_MAX + 1)), RangeError);
  assert.throws(() => buildSettingsIndex(null, SETTINGS_ROWS, t), TypeError);
  assert.throws(() => searchSettings(null, 'x'), TypeError);
});

test('the index is built from the dialog table, so a row cannot be unsearchable', () => {
  assert.equal(index.rows.length, Object.keys(SETTINGS_ROWS).length);
  for (const row of index.rows) {
    assert.ok(row.title, `${row.id} has a translated title`);
    assert.equal(row.sectionId, SETTINGS_ROWS[row.id].section);
  }
  // A row declared for a section that does not exist is dropped, not invented.
  const orphan = buildSettingsIndex(
    [{ id: 'only', titleKey: 'appearance', icon: 'palette', rowIds: [] }],
    { 'orphan.row': { section: 'missing', titleKey: 'accent' } },
    t
  );
  assert.equal(orphan.rows.length, 0);
  assert.equal(orphan.sections.length, 1);
});
