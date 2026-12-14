// Islamic (Hijri) calendar with explicit, selectable conventions.
//   umalqura : Umm al-Qura calendar as shipped by ICU/CLDR (Saudi Arabia).
//   tabular  : arithmetic/tabular Islamic calendar (civil, Friday epoch).
// A local-observation adjustment (-2..+2 days) can be applied on top of either
// provider; the effective method is always reported to the UI.
import { gregorianToJDN, jdnToGregorian, jdnToISO, isoToJDN } from './civil.js';

export const HIJRI_MONTHS_FA = Object.freeze([
  'محرم', 'صفر', 'ربیع‌الاول', 'ربیع‌الثانی', 'جمادی‌الاول', 'جمادی‌الثانی',
  'رجب', 'شعبان', 'رمضان', 'شوال', 'ذی‌القعده', 'ذی‌الحجه'
]);
export const HIJRI_MONTHS_EN = Object.freeze([
  'Muharram', 'Safar', "Rabi' al-Awwal", "Rabi' al-Thani", 'Jumada al-Ula', 'Jumada al-Akhirah',
  'Rajab', "Sha'ban", 'Ramadan', 'Shawwal', "Dhu al-Qi'dah", 'Dhu al-Hijjah'
]);

export const HIJRI_PROVIDERS = Object.freeze({
  umalqura: {
    id: 'umalqura',
    labelFa: 'ام‌القری (محاسبه‌شده با داده‌های ICU)',
    labelEn: 'Umm al-Qura (computed from ICU data)',
    noteFa: 'تقویم ام‌القری می‌تواند با اعلام رسمی محلی تا یک روز اختلاف داشته باشد.',
    noteEn: 'Umm al-Qura dates can differ from local official announcements by one day.'
  },
  tabular: {
    id: 'tabular',
    labelFa: 'جدولی/تمدنی (محاسبه‌ی عددی)',
    labelEn: 'Tabular (arithmetic)',
    noteFa: 'تقویم جدولی یک قرارداد ریاضی است و مبنای اعلام رسمی هیچ کشوری نیست.',
    noteEn: 'The tabular calendar is a mathematical convention, not an official announcement.'
  }
});

const TABULAR_EPOCH = 1948440;

export function tabularToJDN(year, month, day) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    throw new TypeError('Hijri date parts must be integers');
  }
  if (month < 1 || month > 12) throw new RangeError('Hijri month must be between 1 and 12');
  if (day < 1 || day > 30) throw new RangeError('Hijri day must be between 1 and 30');
  return day + Math.ceil(29.5 * (month - 1)) + (year - 1) * 354
    + Math.floor((3 + 11 * year) / 30) + TABULAR_EPOCH - 1;
}

export function jdnToTabular(jdn) {
  let year = Math.floor((30 * (jdn - TABULAR_EPOCH) + 10646) / 10631);
  year = Math.max(1, year);
  while (tabularToJDN(year + 1, 1, 1) <= jdn) year += 1;
  while (tabularToJDN(year, 1, 1) > jdn) year -= 1;
  let month = 1;
  while (month < 12 && tabularToJDN(year, month + 1, 1) <= jdn) month += 1;
  const day = jdn - tabularToJDN(year, month, 1) + 1;
  return { hy: year, hm: month, hd: day };
}

export function daysInTabularHijriMonth(year, month) {
  const next = month === 12 ? tabularToJDN(year + 1, 1, 1) : tabularToJDN(year, month + 1, 1);
  return next - tabularToJDN(year, month, 1);
}

export function isTabularHijriLeapYear(year) {
  return ((11 * year + 14) % 30) < 11;
}

const umalquraFormatter = (() => {
  try {
    return new Intl.DateTimeFormat('en-u-ca-islamic-umalqura-nu-latn', {
      year: 'numeric', month: 'numeric', day: 'numeric', timeZone: 'UTC'
    });
  } catch {
    return null;
  }
})();

export const UMALQURA_AVAILABLE = umalquraFormatter !== null;

function umalquraAt(iso) {
  if (!umalquraFormatter) throw new Error('Umm al-Qura calendar data is not available in this runtime');
  const date = new Date(`${iso}T00:00:00Z`);
  const parts = Object.fromEntries(umalquraFormatter.formatToParts(date).map((p) => [p.type, p.value]));
  return { hy: Number(parts.year), hm: Number(parts.month), hd: Number(parts.day) };
}

export function normalizeOptions(options = {}) {
  const provider = options.provider === 'tabular' ? 'tabular' : 'umalqura';
  const adjust = Number.isInteger(options.adjust) ? options.adjust : 0;
  if (adjust < -2 || adjust > 2) throw new RangeError('Hijri observation adjustment must be between -2 and +2 days');
  return { provider, adjust };
}

export function toHijri(iso, options = {}) {
  const { provider, adjust } = normalizeOptions(options);
  let jdn = isoToJDN(iso) + adjust;
  const greg = jdnToISO(jdn);
  const base = provider === 'tabular' ? jdnToTabular(jdn) : umalquraAt(greg);
  return {
    ...base,
    provider,
    adjust,
    methodLabel: HIJRI_PROVIDERS[provider].labelEn,
    iso: greg
  };
}

export function fromHijri(hy, hm, hd, options = {}) {
  const { provider, adjust } = normalizeOptions(options);
  if (provider === 'tabular') {
    return jdnToISO(tabularToJDN(hy, hm, hd) - adjust);
  }
  if (!Number.isInteger(hy) || !Number.isInteger(hm) || !Number.isInteger(hd)) {
    throw new TypeError('Hijri date parts must be integers');
  }
  // Umm al-Qura is table based; locate the matching day near the tabular estimate.
  const estimate = tabularToJDN(hy, hm, hd);
  for (let delta = -5; delta <= 5; delta += 1) {
    const iso = jdnToISO(estimate + delta);
    const candidate = umalquraAt(iso);
    if (candidate.hy === hy && candidate.hm === hm && candidate.hd === hd) {
      return jdnToISO(isoToJDN(iso) - adjust);
    }
  }
  throw new RangeError('Umm al-Qura data for the requested Hijri date is outside the supported range');
}

export function hijriMonthName(hm, locale = 'fa') {
  return (locale === 'fa' ? HIJRI_MONTHS_FA : HIJRI_MONTHS_EN)[hm - 1];
}

export function daysInHijriMonth(hy, hm, options = {}) {
  const { provider, adjust } = normalizeOptions(options);
  if (provider === 'tabular') return daysInTabularHijriMonth(hy, hm);
  const first = isoToJDN(fromHijri(hy, hm, 1, { provider, adjust }));
  const nextMonth = hm === 12 ? [hy + 1, 1] : [hy, hm + 1];
  const next = isoToJDN(fromHijri(nextMonth[0], nextMonth[1], 1, { provider, adjust }));
  return next - first;
}

export function isHijriLeapYear(hy, options = {}) {
  const { provider } = normalizeOptions(options);
  if (provider === 'tabular') return isTabularHijriLeapYear(hy);
  return daysInHijriMonth(hy, 12, options) === 30;
}

export function hijriMonthLengths(hy, options = {}) {
  const lengths = [];
  for (let m = 1; m <= 12; m += 1) lengths.push(daysInHijriMonth(hy, m, options));
  return lengths;
}

export function gregorianToHijri(gy, gm, gd, options = {}) {
  return toHijri(jdnToISO(gregorianToJDN(gy, gm, gd)), options);
}

export function hijriToGregorian(hy, hm, hd, options = {}) {
  return jdnToGregorian(isoToJDN(fromHijri(hy, hm, hd, options)));
}
