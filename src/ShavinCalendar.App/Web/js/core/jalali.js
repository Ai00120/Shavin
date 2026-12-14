// Jalali (Solar Hijri) calendar.
// Conversion algorithm derived from the well-known jalaali-js implementation
// (MIT, Behrang Noruzi Niya / Kheyrollah).  The algorithm is validated against
// independent fixtures and the ICU Persian calendar in the test suite.
import { gregorianToJDN, jdnToGregorian, weekdayFromJDN, jdnToISO, isoToJDN } from './civil.js';

export const JALALI_MONTHS_FA = Object.freeze([
  'فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور',
  'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند'
]);
export const JALALI_MONTHS_EN = Object.freeze([
  'Farvardin', 'Ordibehesht', 'Khordad', 'Tir', 'Mordad', 'Shahrivar',
  'Mehr', 'Aban', 'Azar', 'Dey', 'Bahman', 'Esfand'
]);

const BREAKS = Object.freeze([
  -61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181,
  1210, 1635, 2060, 2097, 2192, 2262, 2324, 2394, 2456, 3178
]);
export const MIN_JALALI_YEAR = BREAKS[0];
export const MAX_JALALI_YEAR = BREAKS[BREAKS.length - 1] - 1;

const div = (a, b) => Math.trunc(a / b);
const mod = (a, b) => a - Math.trunc(a / b) * b;

function jalCal(jy, withoutLeap = false) {
  if (!Number.isInteger(jy)) throw new TypeError('Jalali year must be an integer');
  if (jy < MIN_JALALI_YEAR || jy > MAX_JALALI_YEAR) {
    throw new RangeError(`Jalali year ${jy} is outside the supported range ${MIN_JALALI_YEAR}..${MAX_JALALI_YEAR}`);
  }
  const bl = BREAKS.length;
  const gy = jy + 621;
  let leapJ = -14;
  let jp = BREAKS[0];
  let jump = 0;
  for (let i = 1; i < bl; i += 1) {
    const jm = BREAKS[i];
    jump = jm - jp;
    if (jy < jm) break;
    leapJ += div(jump, 33) * 8 + div(mod(jump, 33), 4);
    jp = jm;
  }
  let n = jy - jp;
  leapJ += div(n, 33) * 8 + div(mod(n, 33) + 3, 4);
  if (mod(jump, 33) === 4 && jump - n === 4) leapJ += 1;
  const leapG = div(gy, 4) - div((div(gy, 100) + 1) * 3, 4) - 150;
  const march = 20 + leapJ - leapG;
  let leap = 0;
  if (!withoutLeap) {
    if (jump - n < 6) n = n - jump + div(jump + 4, 33) * 33;
    leap = mod(mod(n + 1, 33) - 1, 4);
    if (leap === -1) leap = 4;
  }
  return { leap, gy, march };
}

export function isLeapJalaliYear(jy) {
  return jalCal(jy).leap === 0;
}

export function daysInJalaliMonth(jy, jm) {
  if (!Number.isInteger(jm) || jm < 1 || jm > 12) throw new RangeError('Jalali month must be between 1 and 12');
  if (jm <= 6) return 31;
  if (jm <= 11) return 30;
  return isLeapJalaliYear(jy) ? 30 : 29;
}

export function jalaliToJDN(jy, jm, jd) {
  if (!Number.isInteger(jy) || !Number.isInteger(jm) || !Number.isInteger(jd)) {
    throw new TypeError('Jalali date parts must be integers');
  }
  if (jm < 1 || jm > 12) throw new RangeError('Invalid Jalali month');
  if (jd < 1 || jd > daysInJalaliMonth(jy, jm)) throw new RangeError('Invalid Jalali day for month');
  const r = jalCal(jy, true);
  return gregorianToJDN(r.gy, 3, r.march) + (jm - 1) * 31 - div(jm, 7) * (jm - 7) + jd - 1;
}

export function jdnToJalali(jdn) {
  if (!Number.isInteger(jdn)) throw new TypeError('jdn must be an integer');
  const gy = jdnToGregorian(jdn)[0];
  let jy = gy - 621;
  const r = jalCal(jy);
  const jdn1f = gregorianToJDN(gy, 3, r.march);
  let k = jdn - jdn1f;
  let jm;
  let jd;
  if (k >= 0) {
    if (k <= 185) {
      jm = 1 + div(k, 31);
      jd = mod(k, 31) + 1;
      return { jy, jm, jd };
    }
    k -= 186;
  } else {
    jy -= 1;
    k += 179;
    if (r.leap === 1) k += 1;
  }
  jm = 7 + div(k, 30);
  jd = mod(k, 30) + 1;
  return { jy, jm, jd };
}

export function jalaliToGregorian(jy, jm, jd) {
  return jdnToGregorian(jalaliToJDN(jy, jm, jd));
}

export function gregorianToJalali(gy, gm, gd) {
  return jdnToJalali(gregorianToJDN(gy, gm, gd));
}

// 0 = Saturday ... 6 = Friday (Persian week ordering).
export function jalaliWeekday(jy, jm, jd) {
  return (weekdayFromJDN(jalaliToJDN(jy, jm, jd)) + 1) % 7;
}

export function jalaliDateKey(jy, jm, jd) {
  return `${String(jy).padStart(4, '0')}/${String(jm).padStart(2, '0')}/${String(jd).padStart(2, '0')}`;
}

export function parseJalaliDateKey(key) {
  const m = /^(\d{4})\/(\d{2})\/(\d{2})$/.exec(String(key));
  if (!m) throw new RangeError(`Invalid Jalali date key: ${key}`);
  return { jy: Number(m[1]), jm: Number(m[2]), jd: Number(m[3]) };
}

export function shiftJalaliMonth(jy, jm, delta) {
  if (!Number.isInteger(delta)) throw new TypeError('delta must be an integer');
  const index = jy * 12 + (jm - 1) + delta;
  const year = Math.floor(index / 12);
  return [year, ((index % 12) + 12) % 12 + 1];
}

export function shiftJalaliDay(jy, jm, jd, delta) {
  const { jy: y, jm: m, jd: d } = jdnToJalali(jalaliToJDN(jy, jm, jd) + delta);
  return [y, m, d];
}

export function jalaliToISO(jy, jm, jd) {
  return jdnToISO(jalaliToJDN(jy, jm, jd));
}

export function isoToJalali(iso) {
  return jdnToJalali(isoToJDN(iso));
}

export function jalaliMonthName(jm, locale = 'fa') {
  return (locale === 'fa' ? JALALI_MONTHS_FA : JALALI_MONTHS_EN)[jm - 1];
}
