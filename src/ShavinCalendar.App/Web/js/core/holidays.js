// Holiday/observance service.  A dataset is a versioned, licensed file: it
// declares its jurisdiction (country + region), occasion categories, source,
// licence and effective years, and carries a digest of its own payload.  A
// dataset that fails validation is reported as unavailable, and a dataset whose
// licence is not cleared for redistribution is reported as partial and its
// entries are marked unofficial, so no entry is ever presented as an official
// claim without a reference behind it.
//
// `effectiveYears` is a range of rule coverage; `verifiedYears` is the subset
// whose dates were actually checked against the cited source.  They are
// separate on purpose: a recurring rule produces a date for every year in the
// range, which is not the same as an official announcement for that year.
import { isoToJalali } from './jalali.js';
import { daysInHijriMonth, toHijri } from './hijri.js';
import { canonicalJson, sha256Hex } from './digest.js';

export const HOLIDAY_CATEGORIES = Object.freeze(['official', 'observance', 'religious']);
export const HOLIDAY_LICENSE_STATUSES = Object.freeze(['verified', 'public-domain', 'unconfirmed', 'unknown']);
export const AUTHORITATIVE_LICENSE_STATUSES = Object.freeze(['verified', 'public-domain']);
export const HOLIDAY_INTEGRITY_ALGORITHM = 'sha256';
export const ENTRY_DAY_RULES = Object.freeze(['last']);

const METADATA_FIELDS = ['id', 'country', 'version', 'provider', 'sourceUrl', 'license', 'licenseStatus', 'retrievedAt'];
const ENTRY_KINDS = ['jalali', 'hijri', 'gregorian'];
const COUNTRY_PATTERN = /^([A-Z]{2}|\*)$/;
const REGION_PATTERN = /^(\*|[A-Z]{2}(-[A-Z0-9]{1,3})?)$/;
const SHA256_PATTERN = /^[a-f0-9]{64}$/;
const MAX_DAY = { jalali: 31, hijri: 30, gregorian: 31 };
const LISTS = [
  ['official', 'official'],
  ['religious', 'religious'],
  ['observances', 'observance']
];

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isText = (value) => typeof value === 'string' && value.trim().length > 0;

export function normalizeRegion(value) {
  const region = typeof value === 'string' ? value.trim().toUpperCase() : '';
  return REGION_PATTERN.test(region) ? region : '*';
}

export function datasetDigest(dataset) {
  const { integrity, ...payload } = dataset || {};
  return sha256Hex(canonicalJson(payload));
}

export function integrityState(dataset) {
  const integrity = dataset?.integrity;
  if (!isPlainObject(integrity)) return 'missing';
  if (integrity.algorithm !== HOLIDAY_INTEGRITY_ALGORITHM) return 'unsupported';
  if (typeof integrity.value !== 'string' || !SHA256_PATTERN.test(integrity.value)) return 'malformed';
  return integrity.value === datasetDigest(dataset) ? 'verified' : 'mismatch';
}

function validateEntry(entry) {
  if (!isPlainObject(entry)) return ['entry'];
  const errors = [];
  if (!ENTRY_KINDS.includes(entry.kind)) errors.push('kind');
  if (!Number.isInteger(entry.month) || entry.month < 1 || entry.month > 12) errors.push('month');
  if (entry.dayRule !== undefined) {
    // A month-length rule replaces `day`: a lunar occasion that falls on the
    // last day of a month is 29 or 30, so a hardcoded 30 drops it entirely in
    // a 29-day year instead of moving it.
    if (entry.kind !== 'hijri' || !ENTRY_DAY_RULES.includes(entry.dayRule)) errors.push('dayRule');
    else if (entry.day !== undefined) errors.push('day');
  } else {
    const maxDay = MAX_DAY[entry.kind] || 31;
    if (!Number.isInteger(entry.day) || entry.day < 1 || entry.day > maxDay) errors.push('day');
  }
  if (!isText(entry.titleFa) && !isText(entry.titleEn)) errors.push('title');
  return errors;
}

export function validateDataset(dataset) {
  if (!isPlainObject(dataset)) return { ok: false, errors: ['dataset'] };
  const errors = [];
  for (const field of METADATA_FIELDS) {
    if (!isText(dataset[field])) errors.push(field);
  }
  if (!COUNTRY_PATTERN.test(dataset.country || '')) errors.push('country');
  if (dataset.region !== undefined && !REGION_PATTERN.test(dataset.region || '')) errors.push('region');
  if (isText(dataset.sourceUrl) && !dataset.sourceUrl.startsWith('https://')) errors.push('source-url');
  if (isText(dataset.licenseStatus) && !HOLIDAY_LICENSE_STATUSES.includes(dataset.licenseStatus)) errors.push('license-status');
  const years = dataset.effectiveYears;
  if (!Array.isArray(years) || years.length !== 2 ||
      !years.every((year) => Number.isInteger(year)) || years[0] > years[1]) {
    errors.push('effectiveYears');
  }
  if (dataset.verifiedYears !== undefined) {
    // `verifiedYears` is the years whose dates were checked against the cited
    // source.  It can never widen the declared range, and an empty list is the
    // honest answer for a rules-only dataset, so it is a valid value.
    const verified = dataset.verifiedYears;
    const inRange = Array.isArray(years) && years.length === 2 && years.every((year) => Number.isInteger(year));
    if (!Array.isArray(verified) ||
        !verified.every((year) => Number.isInteger(year)) ||
        new Set(verified).size !== verified.length ||
        (inRange && verified.some((year) => year < years[0] || year > years[1]))) {
      errors.push('verifiedYears');
    }
  }
  const integrity = integrityState(dataset);
  if (integrity === 'missing' || integrity === 'malformed') errors.push('integrity');
  else if (integrity === 'unsupported') errors.push('integrity-algorithm');
  else if (integrity === 'mismatch') errors.push('integrity-mismatch');
  for (const [listName] of LISTS) {
    const list = dataset[listName];
    if (list === undefined) continue;
    if (!Array.isArray(list)) {
      errors.push(listName);
      continue;
    }
    list.forEach((entry, index) => {
      for (const error of validateEntry(entry)) errors.push(`${listName}[${index}].${error}`);
    });
  }
  return { ok: errors.length === 0, errors };
}

// Structural validity is independent of licence authority: a well-formed
// dataset with an unconfirmed licence is usable but not authoritative.
export function evaluateDataset(dataset) {
  const { ok, errors } = validateDataset(dataset);
  const licenseStatus = dataset?.licenseStatus;
  if (!ok) {
    return { id: dataset?.id || '', status: 'rejected', reasons: errors, licenseStatus, integrity: integrityState(dataset), authoritative: false };
  }
  const authoritative = AUTHORITATIVE_LICENSE_STATUSES.includes(licenseStatus);
  return {
    id: dataset.id,
    status: authoritative ? 'ok' : 'partial',
    reasons: authoritative ? [] : [`license-${licenseStatus}`],
    licenseStatus,
    integrity: 'verified',
    authoritative
  };
}

function inRange(year, dataset) {
  const [from, to] = dataset.effectiveYears || [0, 9999];
  return year >= from && year <= to;
}

function regionMatches(datasetRegion, wanted) {
  const region = normalizeRegion(wanted);
  return region === '*' || datasetRegion === '*' || datasetRegion === region;
}

function entryMatches(entry, jalali, hijri, [gy, gm, gd], hijriOptions) {
  if (entry.kind === 'jalali') return jalali.jm === entry.month && jalali.jd === entry.day;
  if (entry.kind === 'hijri') {
    if (hijri.hm !== entry.month) return false;
    if (entry.dayRule === 'last') {
      // Only a day in the last three can close a lunar month, so the month
      // length is computed for those days only.
      if (hijri.hd < 28) return false;
      return hijri.hd === daysInHijriMonth(hijri.hy, hijri.hm, hijriOptions);
    }
    return hijri.hd === entry.day;
  }
  return gm === entry.month && gd === entry.day;
}

export function compareDatasetVersions(left, right) {
  const parse = (value) => String(value || '').split('.').map((part) => Number.parseInt(part, 10));
  const a = parse(left);
  const b = parse(right);
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const x = Number.isFinite(a[i]) ? a[i] : 0;
    const y = Number.isFinite(b[i]) ? b[i] : 0;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

// Offline update: the caller supplies the parsed bytes of a local file.  The
// plan is all-or-nothing, keeps the previous dataset for rollback, and never
// accepts an older or byte-identical version.
export function planDatasetUpdate(datasets, incoming) {
  const base = Array.isArray(datasets) ? datasets.slice() : [];
  const evaluation = evaluateDataset(incoming);
  if (evaluation.status === 'rejected') {
    return { ok: false, reason: 'invalid-dataset', errors: evaluation.reasons, datasets: base, change: null };
  }
  const index = base.findIndex((dataset) => dataset?.id === incoming.id);
  const previous = index >= 0 ? base[index] : null;
  if (previous) {
    const order = compareDatasetVersions(incoming.version, previous.version);
    if (order < 0) return { ok: false, reason: 'older-version', datasets: base, change: null };
    if (order === 0 && datasetDigest(previous) === datasetDigest(incoming)) {
      return { ok: false, reason: 'unchanged', datasets: base, change: null };
    }
  }
  const next = base.slice();
  if (index >= 0) next[index] = incoming;
  else next.push(incoming);
  return { ok: true, reason: 'applied', datasets: next, change: { id: incoming.id, previous } };
}

export function rollbackDatasetUpdate(datasets, change) {
  const base = Array.isArray(datasets) ? datasets.slice() : [];
  const id = change?.id;
  if (!isText(id)) return { ok: false, reason: 'invalid-change', datasets: base };
  const next = base.filter((dataset) => dataset?.id !== id);
  if (isPlainObject(change.previous)) next.push(change.previous);
  return { ok: true, datasets: next };
}

export function createHolidayService(datasets = []) {
  const evaluated = (Array.isArray(datasets) ? datasets : [])
    .filter(isPlainObject)
    .map((dataset) => ({ dataset, ...evaluateDataset(dataset) }));
  const usable = evaluated.filter((item) => item.status !== 'rejected');
  const rejected = evaluated.filter((item) => item.status === 'rejected');
  const cache = new Map();

  function entriesForISO(iso, options = {}) {
    const locale = options.locale === 'en' ? 'en' : 'fa';
    const prefs = options.preferences || {};
    const enabled = prefs.holidayCategories || { official: true, observance: true, religious: true };
    const country = prefs.holidayCountry || 'IR';
    const region = normalizeRegion(prefs.holidayRegion);
    const hijriOptions = {
      provider: prefs.hijriProvider || 'umalqura',
      adjust: Number.isInteger(prefs.hijriAdjust) ? prefs.hijriAdjust : 0
    };
    const overrideKey = JSON.stringify(options.holidays?.userOverrides?.[iso] || null);
    const key = `${iso}|${locale}|${JSON.stringify(enabled)}|${hijriOptions.provider}|${hijriOptions.adjust}|${country}|${region}|${overrideKey}`;
    if (cache.has(key)) return cache.get(key).map((entry) => ({ ...entry }));

    const jalali = isoToJalali(iso);
    const hijri = toHijri(iso, hijriOptions);
    const gregorian = iso.split('-').map(Number);
    const entries = [];

    for (const { dataset, authoritative } of usable) {
      if (dataset.country !== '*' && dataset.country !== country) continue;
      if (!regionMatches(normalizeRegion(dataset.region), region)) continue;
      const checkYear = dataset.country === 'IR' ? jalali.jy : gregorian[0];
      if (!inRange(checkYear, dataset)) continue;
      for (const [listName, category] of LISTS) {
        const list = dataset[listName];
        if (!Array.isArray(list) || enabled[category] === false) continue;
        list.forEach((item, index) => {
          if (!entryMatches(item, jalali, hijri, gregorian, hijriOptions)) return;
          entries.push({
            id: `${dataset.id}:${listName}:${index}`,
            titleFa: item.titleFa,
            titleEn: item.titleEn || item.titleFa,
            title: locale === 'en' ? (item.titleEn || item.titleFa) : item.titleFa,
            category,
            datasetId: dataset.id,
            country: dataset.country,
            region: normalizeRegion(dataset.region),
            provider: dataset.provider,
            sourceUrl: dataset.sourceUrl,
            license: dataset.license,
            licenseStatus: dataset.licenseStatus,
            retrievedAt: dataset.retrievedAt,
            provenance: authoritative ? 'authoritative' : 'unofficial',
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
          country,
          region,
          provider: 'User',
          sourceUrl: '',
          license: '',
          licenseStatus: 'user',
          retrievedAt: '',
          provenance: 'user',
          version: '',
          method: 'user',
          official: false
        });
      }
    }

    const seen = new Set();
    const unique = entries.filter((entry) => {
      const dedupeKey = `${entry.titleFa}|${entry.category}`;
      if (seen.has(dedupeKey)) return false;
      seen.add(dedupeKey);
      return true;
    });
    cache.set(key, unique);
    return unique.map((entry) => ({ ...entry }));
  }

  function isHoliday(iso, options) {
    return entriesForISO(iso, options).some((entry) => entry.category === 'official' || entry.category === 'religious');
  }

  function metadata() {
    return usable.map(({ dataset, status, reasons, licenseStatus, integrity, authoritative }) => ({
      id: dataset.id,
      nameFa: dataset.nameFa || dataset.id,
      nameEn: dataset.nameEn || dataset.id,
      country: dataset.country,
      region: normalizeRegion(dataset.region),
      version: dataset.version,
      provider: dataset.provider,
      sourceUrl: dataset.sourceUrl,
      license: dataset.license,
      licenseStatus,
      retrievedAt: dataset.retrievedAt,
      effectiveYears: [...dataset.effectiveYears],
      verifiedYears: Array.isArray(dataset.verifiedYears)
        ? [...dataset.verifiedYears].sort((left, right) => left - right)
        : [],
      integrity,
      authoritative,
      status,
      reasons,
      counts: {
        official: dataset.official?.length || 0,
        religious: dataset.religious?.length || 0,
        observances: dataset.observances?.length || 0
      }
    }));
  }

  function report() {
    return {
      datasets: metadata(),
      rejected: rejected.map(({ dataset, reasons, licenseStatus, integrity }) => ({
        id: dataset.id || '',
        country: dataset.country || '',
        version: dataset.version || '',
        licenseStatus: licenseStatus || '',
        integrity,
        reasons
      }))
    };
  }

  function coverage(country, options = {}) {
    const region = normalizeRegion(options.region);
    const scoped = usable.filter(({ dataset }) =>
      (dataset.country === '*' || dataset.country === country) &&
      regionMatches(normalizeRegion(dataset.region), region));
    const own = scoped.filter(({ dataset }) => dataset.country === country);
    // Year coverage is reported in the calendar the country-specific dataset
    // uses, so a global observance file does not stretch Iran's 1403–1405.
    const yearScope = own.length ? own : scoped;
    const rejectedHere = rejected.filter(({ dataset }) =>
      dataset.country === country || dataset.country === '*');
    const years = yearScope.length
      ? [Math.min(...yearScope.map(({ dataset }) => dataset.effectiveYears[0])),
        Math.max(...yearScope.map(({ dataset }) => dataset.effectiveYears[1]))]
      : null;
    // A declared range is rule coverage, not proof: only a year the dataset
    // lists in `verifiedYears` was checked against the cited source, so an
    // empty list keeps `yearsVerified` false however wide the range is.
    const verifiedYears = years
      ? [...new Set(yearScope.flatMap(({ dataset }) =>
        Array.isArray(dataset.verifiedYears) ? dataset.verifiedYears : []))]
        .filter((year) => year >= years[0] && year <= years[1])
        .sort((left, right) => left - right)
      : [];
    let yearsVerified = false;
    if (years) {
      yearsVerified = true;
      for (let year = years[0]; year <= years[1]; year += 1) {
        if (!verifiedYears.includes(year)) {
          yearsVerified = false;
          break;
        }
      }
    }
    let status = 'unavailable';
    if (scoped.length && !own.length) status = 'observances-only';
    else if (own.length) status = own.every((item) => item.authoritative) ? 'complete' : 'partial';
    return {
      country,
      region,
      status,
      years,
      verifiedYears,
      yearsVerified,
      authoritative: scoped.length > 0 && scoped.every((item) => item.authoritative),
      datasets: scoped.map(({ dataset }) => dataset.id),
      regions: [...new Set(yearScope.map(({ dataset }) => normalizeRegion(dataset.region)))].sort(),
      rejected: rejectedHere.map(({ dataset, reasons }) => ({ id: dataset.id || '', reasons }))
    };
  }

  return {
    entriesForISO,
    isHoliday,
    metadata,
    report,
    coverage,
    datasets: usable.map(({ dataset }) => dataset),
    rejected: rejected.map(({ dataset, reasons }) => ({ dataset, reasons }))
  };
}
