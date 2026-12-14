// Gregorian / Julian Day Number utilities.
// The Julian Day Number (JDN) is the single integer representation used for
// all date-only arithmetic. Timed values keep their wall clock and IANA zone.

export const DAY_MS = 86400000;

export function isInteger(value) {
  return Number.isInteger(value);
}

export function assertInteger(value, name) {
  if (!Number.isInteger(value)) throw new TypeError(`${name} must be an integer`);
}

export function isGregorianLeap(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInGregorianMonth(year, month) {
  if (month < 1 || month > 12) throw new RangeError('Gregorian month must be between 1 and 12');
  return [31, isGregorianLeap(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}

export function gregorianToJDN(year, month, day) {
  assertInteger(year, 'year');
  assertInteger(month, 'month');
  assertInteger(day, 'day');
  if (month < 1 || month > 12) throw new RangeError('Invalid Gregorian month');
  if (day < 1 || day > daysInGregorianMonth(year, month)) throw new RangeError('Invalid Gregorian day');
  const a = Math.floor((14 - month) / 12);
  const y = year + 4800 - a;
  const m = month + 12 * a - 3;
  return day + Math.floor((153 * m + 2) / 5) + 365 * y
    + Math.floor(y / 4) - Math.floor(y / 100) + Math.floor(y / 400) - 32045;
}

export function jdnToGregorian(jdn) {
  assertInteger(jdn, 'jdn');
  const a = jdn + 32044;
  const b = Math.floor((4 * a + 3) / 146097);
  const c = a - Math.floor((146097 * b) / 4);
  const d = Math.floor((4 * c + 3) / 1461);
  const e = c - Math.floor((1461 * d) / 4);
  const m = Math.floor((5 * e + 2) / 153);
  const day = e - Math.floor((153 * m + 2) / 5) + 1;
  const month = m + 3 - 12 * Math.floor(m / 10);
  const year = 100 * b + d - 4800 + Math.floor(m / 10);
  return [year, month, day];
}

// 0 = Sunday ... 6 = Saturday.  JDN 0 was a Monday, hence the +1.
export function weekdayFromJDN(jdn) {
  return ((jdn + 1) % 7 + 7) % 7;
}

export function jdnToISO(jdn) {
  const [y, m, d] = jdnToGregorian(jdn);
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function isoToJDN(iso) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso));
  if (!match) throw new RangeError(`Invalid ISO date: ${iso}`);
  return gregorianToJDN(Number(match[1]), Number(match[2]), Number(match[3]));
}

export function isValidISO(iso) {
  try {
    isoToJDN(iso);
    return true;
  } catch {
    return false;
  }
}

export function addDaysToISO(iso, days) {
  return jdnToISO(isoToJDN(iso) + days);
}

export function compareISO(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function startOfGregorianMonthJDN(year, month) {
  return gregorianToJDN(year, month, 1);
}

// ISO-8601 week number (Monday-first, week 1 contains the first Thursday).
export function isoWeekNumber(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const jdn = gregorianToJDN(y, m, d);
  const weekday = weekdayFromJDN(jdn); // 0 Sunday
  const isoWeekday = weekday === 0 ? 7 : weekday;
  const thursday = jdn + (4 - isoWeekday);
  const [ty] = jdnToGregorian(thursday);
  const jan1 = gregorianToJDN(ty, 1, 1);
  return Math.floor((thursday - jan1) / 7) + 1;
}

export function daysBetweenISO(a, b) {
  return isoToJDN(b) - isoToJDN(a);
}

export function nowISO(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
