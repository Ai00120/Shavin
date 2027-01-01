// Unified exact search page (P4-07 / CAP-07).  The page is a view over the
// shared document: the query, the kind filters, the date range and the sort are
// session state, and a row is a reference that hands the stored record to the
// editor that already owns it.  Nothing here writes, nothing is sent anywhere
// and every piece of record text is assigned as text, never as markup.
import { h } from './dom.js';
import {
  SEARCH_KINDS, SEARCH_SORT_MODES, SEARCH_KIND_LABEL_KEYS, SEARCH_SORT_LABEL_KEYS,
  SEARCH_FIELD_LABEL_KEYS, SEARCH_LIMITATION_KEYS, SEARCH_QUERY_MAX
} from '../core/search.js';

const SEPARATOR = (state) => (state.locale === 'fa' ? '، ' : ', ');

export function searchSummaryText(state, model = state.searchModel()) {
  if (model.pending) return state.t('searchIndexing');
  const parts = [model.query.trim()
    ? state.t('searchCount', { n: state.localize(model.total), query: model.query.trim() })
    : state.t('searchTotal', { n: state.localize(model.total) })];
  if (model.truncated) parts.push(state.t('searchTruncated', { n: state.localize(model.limit) }));
  if (model.excludedUndated) parts.push(state.t('searchUndatedExcluded', { n: state.localize(model.excludedUndated) }));
  return parts.join(' · ');
}

function kindChip(state, kind, enabled) {
  return h('button', {
    type: 'button',
    class: `search-kind-chip${enabled ? ' active' : ''}`,
    dataset: { kind },
    'aria-pressed': String(enabled),
    onclick: () => state.toggleSearchKind(kind)
  }, state.t(SEARCH_KIND_LABEL_KEYS[kind]));
}

function resultRow(state, result) {
  const kindLabel = state.t(SEARCH_KIND_LABEL_KEYS[result.kind] || result.kind);
  const fields = result.matchedFields.map((name) => state.t(SEARCH_FIELD_LABEL_KEYS[name] || name));
  return h('li', {
    class: `search-row kind-${result.kind}`,
    dataset: { sourceKind: result.kind, sourceId: result.id }
  }, [
    h('button', {
      type: 'button',
      class: 'search-row-open',
      title: state.t('searchOpenSource'),
      onclick: () => state.openSearchResult(result)
    }, [
      h('span', { class: 'search-row-head' }, [
        h('span', { class: 'search-kind' }, kindLabel),
        h('strong', { class: 'search-row-title' }, result.title || state.t('searchUntitled')),
        h('span', { class: 'search-row-date' }, result.date
          ? state.formatDate(result.date)
          : state.t('searchNoDate'))
      ]),
      result.preview ? h('span', { class: 'search-row-preview' }, result.preview.text) : null,
      h('span', { class: 'search-row-meta' }, [
        h('span', { class: 'search-row-source' }, state.t('searchSourceLabel', { kind: kindLabel })),
        fields.length
          ? h('span', { class: 'search-row-fields' }, state.t('searchMatchedIn', { fields: fields.join(SEPARATOR(state)) }))
          : null
      ])
    ])
  ]);
}

export function renderSearchResults(state) {
  const model = state.searchModel();
  if (model.pending) {
    return h('div', { class: 'search-empty', id: 'searchIndexing', role: 'status', 'aria-live': 'polite' }, [
      h('strong', {}, state.t('searchIndexing')),
      h('progress', {
        class: 'work-progress-bar', max: '100',
        value: String(Number.isFinite(model.progress) ? Math.round(model.progress * 100) : 0),
        'aria-label': state.t('searchIndexing')
      })
    ]);
  }
  if (!model.results.length) {
    return h('div', { class: 'search-empty' }, [
      h('strong', {}, state.t(model.query.trim() ? 'searchNoMatch' : 'searchEmptyTitle')),
      h('p', { class: 'muted' }, state.t(model.query.trim() ? 'searchNoMatchBody' : 'searchEmptyBody'))
    ]);
  }
  return h('ul', {
    id: 'searchList',
    class: 'search-list',
    'aria-label': state.t('searchResultsLabel')
  }, model.results.map((result) => resultRow(state, result)));
}

export function renderSearch(state) {
  const model = state.searchModel();
  const input = h('input', {
    id: 'searchQuery',
    class: 'search-input',
    type: 'search',
    value: state.searchText,
    maxlength: String(SEARCH_QUERY_MAX),
    autocomplete: 'off',
    placeholder: state.t('searchQueryPlaceholder'),
    'aria-label': state.t('searchQueryLabel'),
    // Only the results and the count are re-rendered while typing, so the caret
    // never leaves this field.
    oninput: (event) => state.setSearchText(event.target.value)
  });

  const from = h('input', {
    id: 'searchFrom',
    class: 'search-date',
    type: 'date',
    value: state.searchFrom || '',
    title: state.searchFrom ? state.formatDate(state.searchFrom) : state.t('searchRangeFrom'),
    'aria-label': state.t('searchRangeFrom'),
    onchange: (event) => state.setSearchDate('from', event.target.value)
  });
  const to = h('input', {
    id: 'searchTo',
    class: 'search-date',
    type: 'date',
    value: state.searchTo || '',
    title: state.searchTo ? state.formatDate(state.searchTo) : state.t('searchRangeTo'),
    'aria-label': state.t('searchRangeTo'),
    onchange: (event) => state.setSearchDate('to', event.target.value)
  });
  const sort = h('select', {
    id: 'searchSort',
    class: 'search-select',
    'aria-label': state.t('searchSortLabel'),
    onchange: (event) => state.setSearchSort(event.target.value)
  }, SEARCH_SORT_MODES.map((mode) => h('option', {
    value: mode,
    selected: mode === state.searchSort
  }, state.t(SEARCH_SORT_LABEL_KEYS[mode]))));

  const enabled = new Set(model.kinds);
  const controls = h('div', { class: 'search-controls' }, [
    h('div', { class: 'search-query' }, [
      input,
      h('button', {
        type: 'button',
        class: 'text-btn',
        id: 'searchClearQuery',
        hidden: !model.query,
        onclick: () => state.clearSearchText()
      }, state.t('searchClear'))
    ]),
    h('div', { class: 'search-kinds', role: 'group', 'aria-label': state.t('searchKindsLabel') },
      SEARCH_KINDS.map((kind) => kindChip(state, kind, enabled.has(kind)))),
    h('div', { class: 'search-dates', role: 'group', 'aria-label': state.t('searchRangeLabel') }, [
      h('label', { class: 'search-date-field', for: 'searchFrom' }, [state.t('searchRangeFrom'), from]),
      h('label', { class: 'search-date-field', for: 'searchTo' }, [state.t('searchRangeTo'), to]),
      h('button', {
        type: 'button',
        class: 'text-btn',
        id: 'searchClearRange',
        hidden: !model.from && !model.to,
        onclick: () => state.clearSearchRange()
      }, state.t('searchRangeClear'))
    ]),
    h('label', { class: 'search-sort-field', for: 'searchSort' }, [state.t('searchSortLabel'), sort])
  ]);

  const limitations = [
    state.t(SEARCH_LIMITATION_KEYS['exact-only']),
    ...(model.from || model.to ? [state.t(SEARCH_LIMITATION_KEYS['undated-excluded'])] : [])
  ];

  // The stage is a polite live region, so the page opts out and keeps its own
  // small count region that announces the new total only.
  // Search is reached from wherever the reader was, so the page carries its own
  // way back instead of being a dead end (ADR-019).
  const back = h('button', {
    type: 'button',
    class: 'subtle-btn search-back',
    id: 'searchBack',
    onclick: () => state.closeSearchView()
  }, state.t('searchBack'));

  return h('div', { class: 'search-view', 'aria-live': 'off' }, [
    h('header', { class: 'search-head' }, [
      h('div', { class: 'search-head-row' }, [
        back,
        h('div', { class: 'search-head-text' }, [
          h('h2', { class: 'search-title-head' }, state.t('searchTitle')),
          h('p', { class: 'search-intro' }, state.t('searchIntro'))
        ])
      ])
    ]),
    controls,
    h('div', { class: 'search-summary' }, [
      h('span', { id: 'searchCount', class: 'search-count', role: 'status', 'aria-live': 'polite' }, searchSummaryText(state, model)),
      h('ul', { class: 'search-limits', 'aria-label': state.t('searchLimitsTitle') },
        limitations.map((line) => h('li', {}, line)))
    ]),
    h('div', { id: 'searchResults', class: 'search-results' }, renderSearchResults(state))
  ]);
}
