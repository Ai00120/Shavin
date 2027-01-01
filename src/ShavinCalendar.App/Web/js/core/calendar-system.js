// Calendar-system adapter.  Every view asks this layer for month geometry and
// date labels; no view performs its own date arithmetic.
import {
  gregorianToJDN, jdnToGregorian, jdnToISO, isoToJDN, weekdayFromJDN,
  daysInGregorianMonth, isGregorianLeap, isoWeekNumber
} from './civil.js';
import {
  jalaliToJDN, jdnToJalali, daysInJalaliMonth, isLeapJalaliYear,
  JALALI_MONTHS_FA, JALALI_MONTHS_EN, jalaliWeekday
} from './jalali.js';
import {
  toHijri, fromHijri, daysInHijriMonth, hijriMonthName, isHijriLeapYear,
  HIJRI_MONTHS_FA, HIJRI_MONTHS_EN, HIJRI_PROVIDERS, UMALQURA_AVAILABLE, normalizeOptions
} from './hijri.js';

export const WEEKDAY_NAMES = Object.freeze({
  fa: ['یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنجشنبه', 'جمعه', 'شنبه'],
  en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  faShort: ['ی', 'د', 'س', 'چ', 'پ', 'ج', 'ش'],
  enShort: ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']
});

export const WEEK_START_INDEX = Object.freeze({ sunday: 0, monday: 1, saturday: 6 });

export const GREGORIAN_MONTHS_FA = Object.freeze([
  'ژانویه', 'فوریه', 'مارس', 'آوریل', 'مه', 'ژوئن',
  'ژوئیه', 'اوت', 'سپتامبر', 'اکتبر', 'نوامبر', 'دسامبر'
]);

// Three-letter Gregorian abbreviations for the compact dock circle, whose
// second line reads e.g. `01 Jan`.  Kept beside the full names so the dock
// never needs its own month table.
export const GREGORIAN_MONTH_ABBR_EN = Object.freeze([
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
]);

const SYSTEMS = {
  jalali: {
    id: 'jalali',
    labelFa: 'هجری شمسی',
    labelEn: 'Persian (Jalali)',
    monthsFa: JALALI_MONTHS_FA,
    monthsEn: JALALI_MONTHS_EN,
    toJDN: (y, m, d) => jalaliToJDN(y, m, d),
    fromJDN: (jdn) => {
      const { jy, jm, jd } = jdnToJalali(jdn);
      return { year: jy, month: jm, day: jd };
    },
    daysInMonth: (y, m) => daysInJalaliMonth(y, m),
    isLeapYear: isLeapJalaliYear,
    weekday: (y, m, d) => jalaliWeekday(y, m, d)
  },
  gregorian: {
    id: 'gregorian',
    labelFa: 'میلادی',
    labelEn: 'Gregorian',
    monthsFa: GREGORIAN_MONTHS_FA,
    monthsEn: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
    toJDN: (y, m, d) => gregorianToJDN(y, m, d),
    fromJDN: (jdn) => {
      const [y, m, d] = jdnToGregorian(jdn);
      return { year: y, month: m, day: d };
    },
    daysInMonth: (y, m) => daysInGregorianMonth(y, m),
    isLeapYear: isGregorianLeap,
    weekday: (y, m, d) => weekdayFromJDN(gregorianToJDN(y, m, d))
  },
  hijri: {
    id: 'hijri',
    labelFa: 'هجری قمری',
    labelEn: 'Islamic (Hijri)',
    monthsFa: HIJRI_MONTHS_FA,
    monthsEn: HIJRI_MONTHS_EN,
    toJDN: (y, m, d, opts) => isoToJDN(fromHijri(y, m, d, opts)),
    fromJDN: (jdn, opts) => {
      const h = toHijri(jdnToISO(jdn), opts);
      return { year: h.hy, month: h.hm, day: h.hd };
    },
    daysInMonth: (y, m, opts) => daysInHijriMonth(y, m, opts),
    isLeapYear: (y, opts) => isHijriLeapYear(y, opts),
    weekday: (y, m, d, opts) => weekdayFromJDN(isoToJDN(fromHijri(y, m, d, opts)))
  }
};

export function getCalendarSystem(id, options = {}) {
  const base = SYSTEMS[id];
  if (!base) throw new RangeError(`Unknown calendar system: ${id}`);
  const hijriOptions = normalizeOptions(options);
  return Object.freeze({
    ...base,
    hijriOptions,
    toJDN: (y, m, d) => base.toJDN(y, m, d, hijriOptions),
    fromJDN: (jdn) => base.fromJDN(jdn, hijriOptions),
    daysInMonth: (y, m) => base.daysInMonth(y, m, hijriOptions),
    isLeapYear: (y) => base.isLeapYear(y, hijriOptions),
    weekday: (y, m, d) => base.weekday(y, m, d, hijriOptions),
    monthName: (m, locale = 'fa') => (locale === 'fa' ? base.monthsFa : base.monthsEn)[m - 1]
  });
}

export const CALENDAR_IDS = Object.freeze(['jalali', 'gregorian', 'hijri']);

export function weekdayName(index, locale = 'fa', short = false) {
  const key = locale === 'fa' ? (short ? 'faShort' : 'fa') : (short ? 'enShort' : 'en');
  return WEEKDAY_NAMES[key][index];
}

export function weekdayOrder(firstDayOfWeek) {
  const start = WEEK_START_INDEX[firstDayOfWeek] ?? 6;
  return Array.from({ length: 7 }, (_, i) => (start + i) % 7);
}

// Returns `weeks` rows of 7 cells.  `todayISO` is optional and only used to
// mark today; all geometry comes from JDN arithmetic.
export function monthGrid(system, year, month, options = {}) {
  const firstDayOfWeek = options.firstDayOfWeek || 'saturday';
  const weeks = options.weeks ?? 6;
  const firstJDN = system.toJDN(year, month, 1);
  const monthLength = system.daysInMonth(year, month);
  const order = weekdayOrder(firstDayOfWeek);
  const firstWeekday = weekdayFromJDN(firstJDN);
  const offset = order.indexOf(firstWeekday);
  const startJDN = firstJDN - offset;
  const cells = [];
  for (let i = 0; i < weeks * 7; i += 1) {
    const jdn = startJDN + i;
    const date = system.fromJDN(jdn);
    cells.push({
      jdn,
      iso: jdnToISO(jdn),
      year: date.year,
      month: date.month,
      day: date.day,
      weekday: weekdayFromJDN(jdn),
      inMonth: jdn >= firstJDN && jdn < firstJDN + monthLength,
      isToday: options.todayISO ? jdnToISO(jdn) === options.todayISO : false
    });
  }
  return {
    year,
    month,
    monthLength,
    weeks: cells,
    weekNumbers: Array.from({ length: weeks }, (_, w) => isoWeekNumber(cells[w * 7].iso))
  };
}

export function shiftMonth(system, year, month, delta) {
  const index = year * 12 + (month - 1) + delta;
  const y = Math.floor(index / 12);
  return { year: y, month: ((index % 12) + 12) % 12 + 1 };
}

export function formatDateParts(parts, locale = 'fa', digits = 'arabext', options = {}) {
  const system = options.system || getCalendarSystem('jalali');
  const monthName = system.monthName(parts.month, locale);
  const d = localizeDigits(parts.day, locale, digits);
  const y = localizeDigits(parts.year, locale, digits);
  return options.monthName === false ? `${y}/${localizeDigits(parts.month, locale, digits)}/${d}` : `${d} ${monthName} ${y}`;
}

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

export function localizeDigits(value, locale = 'fa', numbering = 'arabext') {
  const text = String(value);
  if (numbering === 'latn') return text;
  if (numbering === 'arab') return text.replace(/\d/g, (d) => ARABIC_DIGITS[Number(d)]);
  if (numbering === 'arabext') return text.replace(/\d/g, (d) => PERSIAN_DIGITS[Number(d)]);
  return locale === 'fa' ? text.replace(/\d/g, (d) => PERSIAN_DIGITS[Number(d)]) : text;
}

export function toWesternDigits(value) {
  return String(value)
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
}

export { HIJRI_PROVIDERS, UMALQURA_AVAILABLE, hijriMonthName };
