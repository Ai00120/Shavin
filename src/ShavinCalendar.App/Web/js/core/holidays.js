// Holiday/observance service.  Datasets carry their own jurisdiction, source,
// licence, version and effective years; nothing is generated for a country
// without a bundled authoritative dataset.
import { isoToJalali } from './jalali.js';
import { toHijri } from './hijri.js';

export const HOLIDAY_CATEGORIES = Object.freeze(['official', 'observance', 'religious']);

export function validateDataset(dataset) {
  const errors = [];
  for (const field of ['id', 'country', 'version', 'provider', 'sourceUrl', 'license', 'retrievedAt']) {
    if (!dataset?.[field]) errors.push(field);
  }
  if (!Array.isArray(dataset?.effectiveYears) || dataset.effectiveYears.length !== 2) errors.push('effectiveYears');
  return { ok: errors.length === 0, errors };
}

function inRange(year, dataset) {
  const [from, to] = dataset.effectiveYears || [0, 9999];
  return year >= from && year <= to;
}

export function createHolidayService(datasets = []) {
  const valid = datasets.filter((d) => validateDataset(d).ok);
  const cache = new Map();

  function entriesForISO(iso, options = {}) {
    const locale = options.locale === 'en' ? 'en' : 'fa';
    const prefs = options.preferences || {};
    const enabled = prefs.holidayCategories || { official: true, observance: true, religious: true };
    const hijriOptions = {
      provider: prefs.hijriProvider || 'umalqura',
      adjust: Number.isInteger(prefs.hijriAdjust) ? prefs.hijriAdjust : 0
    };
    const overrideKey = JSON.stringify(options.holidays?.userOverrides?.[iso] || null);
    const key = `${iso}|${locale}|${JSON.stringify(enabled)}|${hijriOptions.provider}|${hijriOptions.adjust}|${prefs.holidayCountry || 'IR'}|${overrideKey}`;
    if (cache.has(key)) return cache.get(key).map((entry) => ({ ...entry }));

    const jalali = isoToJalali(iso);
    const hijri = toHijri(iso, hijriOptions);
    const [gy, gm, gd] = iso.split('-').map(Number);
    const entries = [];

    for (const dataset of valid) {
      if (dataset.country !== '*' && dataset.country !== (prefs.holidayCountry || 'IR')) continue;
      const checkYear = dataset.country === 'IR' ? jalali.jy : gy;
      if (!inRange(checkYear, dataset)) continue;
      const groups = [
        ['official', dataset.official, 'official'],
        ['religious', dataset.religious, 'religious'],
        ['observances', dataset.observances, 'observance']
      ];
      for (const [listName, list, category] of groups) {
        if (!Array.isArray(list) || enabled[category] === false) continue;
        list.forEach((item, index) => {
          let matches = false;
          if (item.kind === 'jalali') matches = jalali.jm === item.month && jalali.jd === item.day;
          else if (item.kind === 'hijri') matches = hijri.hm === item.month && hijri.hd === item.day;
          else if (item.kind === 'gregorian') matches = gm === item.month && gd === item.day;
          if (!matches) return;
          entries.push({
            id: `${dataset.id}:${listName}:${index}`,
            titleFa: item.titleFa,
            titleEn: item.titleEn || item.titleFa,
            title: locale === 'en' ? (item.titleEn || item.titleFa) : item.titleFa,
            category,
            datasetId: dataset.id,
            country: dataset.country,
            provider: dataset.provider,
            sourceUrl: dataset.sourceUrl,
            version: dataset.version,
            method: item.kind === 'hijri' ? `${hijriOptions.provider}${hijriOptions.adjust ? ` (${hijriOptions.adjust > 0 ? '+' : ''}${hijriOptions.adjust}d)` : ''}` : item.kind,
            official: category === 'official'
          });
        });
      }
    }

    const overrides = options.holidays?.userOverrides?.[iso];
    if (overrides) {
      for (const id of overrides.remove || []) {
        const index = entries.findIndex((entry) => entry.id === id);
        if (index >= 0) entries.splice(index, 1);
      }
      for (const item of overrides.add || []) {
        entries.push({
          id: `user:${item.titleFa || item.titleEn}`,
          titleFa: item.titleFa,
          titleEn: item.titleEn || item.titleFa,
          title: locale === 'en' ? (item.titleEn || item.titleFa) : item.titleFa,
          category: 'observance',
          datasetId: 'user',
          provider: 'User',
          sourceUrl: '',
          version: '',
          method: 'user',
          official: false
        });
      }
    }

    const seen = new Set();
    const unique = entries.filter((entry) => {
      const key = `${entry.titleFa}|${entry.category}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    cache.set(key, unique);
    return unique.map((entry) => ({ ...entry }));
  }

  function isHoliday(iso, options) {
    return entriesForISO(iso, options).some((entry) => entry.category === 'official' || entry.category === 'religious');
  }

  function metadata() {
    return valid.map((dataset) => ({
      id: dataset.id,
      country: dataset.country,
      version: dataset.version,
      provider: dataset.provider,
      sourceUrl: dataset.sourceUrl,
      license: dataset.license,
      retrievedAt: dataset.retrievedAt,
      effectiveYears: dataset.effectiveYears,
      status: dataset.coverage || 'bundled'
    }));
  }

  function coverage(country) {
    const matches = valid.filter((dataset) => dataset.country === country || dataset.country === '*');
    return matches.length
      ? { country, status: matches.some((d) => d.country === country) ? 'partial' : 'observances-only', datasets: matches.map((d) => d.id) }
      : { country, status: 'unavailable', datasets: [] };
  }

  return { entriesForISO, isHoliday, metadata, coverage, datasets: valid };
}
