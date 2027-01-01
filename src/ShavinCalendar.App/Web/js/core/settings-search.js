// Search over the settings index.  Pure: no DOM, storage or network, and the
// caller supplies the translation function, so the same index serves the
// Persian and the English dialog and a Node test needs no browser.
//
// One normaliser is shared with the document search (`normalizeSearchText`), so
// Arabic letter variants, harakat, ZWNJ and Persian digits behave the same in
// both places.
import { normalizeSearchText } from './search.js';

export const SETTINGS_QUERY_MAX = 120;

const text = (value) => (typeof value === 'string' ? value : '');

// `sections` is [{ id, titleKey, icon, rowIds }] and `rows` is the dialog's own
// row table { id: { section, titleKey, hintKey } }.  Building the index from
// both keeps a row that belongs to no section out of the search instead of
// inventing a destination for it.
export function buildSettingsIndex(sections, rows, t) {
  if (!Array.isArray(sections)) throw new TypeError('sections must be an array');
  if (!rows || typeof rows !== 'object') throw new TypeError('rows must be a row table');
  const translate = typeof t === 'function' ? t : (key) => key;
  const bySection = new Map();
  const entries = [];
  for (const section of sections) {
    const title = text(translate(section.titleKey));
    bySection.set(section.id, {
      id: section.id,
      titleKey: section.titleKey,
      icon: section.icon,
      title,
      normalizedTitle: normalizeSearchText(title),
      rows: []
    });
  }
  for (const [rowId, row] of Object.entries(rows)) {
    const section = bySection.get(row.section);
    if (!section) continue;
    const title = text(translate(row.titleKey));
    const hint = row.hintKey ? text(translate(row.hintKey)) : '';
    const keywords = (row.keywordKeys || []).map((key) => text(translate(key))).join(' ');
    const entry = {
      id: rowId,
      sectionId: section.id,
      titleKey: row.titleKey,
      hintKey: row.hintKey || '',
      title,
      hint,
      keywords,
      normalizedTitle: normalizeSearchText(title),
      normalizedHint: normalizeSearchText(hint),
      normalizedKeywords: normalizeSearchText(keywords)
    };
    entries.push(entry);
    section.rows.push(entry);
  }
  return { sections: [...bySection.values()], rows: entries };
}

function matchRow(row, tokens) {
  const haystack = `${row.normalizedTitle} ${row.normalizedHint} ${row.normalizedKeywords}`.trim();
  for (const token of tokens) {
    if (!haystack.includes(token)) return null;
  }
  // The reason names where the match came from, so the UI can say "title",
  // "hint" or "keyword" instead of guessing.
  if (tokens.every((token) => row.normalizedTitle.includes(token))) {
    return { rowId: row.id, sectionId: row.sectionId, reason: 'title' };
  }
  if (tokens.every((token) => row.normalizedHint.includes(token))) {
    return { rowId: row.id, sectionId: row.sectionId, reason: 'hint' };
  }
  return { rowId: row.id, sectionId: row.sectionId, reason: 'keyword' };
}

// An empty query returns every section with every row, so the caller can render
// the unfiltered navigation from the same shape.  A query that matches nothing
// returns empty lists rather than everything.
export function searchSettings(index, query) {
  if (!index || !Array.isArray(index.sections)) throw new TypeError('index is required');
  const source = text(query).trim();
  if (source.length > SETTINGS_QUERY_MAX) throw new RangeError(`Settings query exceeds ${SETTINGS_QUERY_MAX} characters`);
  const tokens = normalizeSearchText(source).split(' ').filter(Boolean);
  const sections = [];
  for (const section of index.sections) {
    if (!tokens.length) {
      sections.push({
        id: section.id,
        title: section.title,
        icon: section.icon,
        rows: section.rows.map((row) => ({ rowId: row.id, sectionId: section.id, reason: 'all' })),
        reason: 'all'
      });
      continue;
    }
    const sectionTitle = tokens.every((token) => section.normalizedTitle.includes(token));
    const matched = [];
    for (const row of section.rows) {
      const hit = matchRow(row, tokens);
      if (hit) matched.push(hit);
    }
    if (sectionTitle) {
      // A section-name match offers the section itself and all of its rows, so
      // "backup" reaches the section even when no row is called that.
      sections.push({
        id: section.id,
        title: section.title,
        icon: section.icon,
        rows: section.rows.map((row) => ({ rowId: row.id, sectionId: section.id, reason: 'section' })),
        reason: 'section'
      });
      continue;
    }
    if (matched.length) {
      sections.push({
        id: section.id,
        title: section.title,
        icon: section.icon,
        rows: matched,
        reason: 'row'
      });
    }
  }
  const total = sections.reduce((sum, section) => sum + section.rows.length, 0);
  return { query: source, tokens, sections, total, empty: sections.length === 0 };
}
