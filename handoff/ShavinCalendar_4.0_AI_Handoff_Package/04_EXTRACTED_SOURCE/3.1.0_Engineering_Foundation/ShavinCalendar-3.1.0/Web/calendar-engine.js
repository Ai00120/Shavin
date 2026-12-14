(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.ShavinCalendarEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DAY_MS = 86400000;

  function assertInteger(value, name) {
    if (!Number.isInteger(value)) throw new TypeError(`${name} must be an integer`);
  }

  function gregorianToJalali(gy, gm, gd) {
    assertInteger(gy, 'gy'); assertInteger(gm, 'gm'); assertInteger(gd, 'gd');
    const gregorianLeap = (gy % 4 === 0 && gy % 100 !== 0) || gy % 400 === 0;
    const gregorianMonthLengths = [31, gregorianLeap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if (gm < 1 || gm > 12 || gd < 1 || gd > gregorianMonthLengths[gm - 1]) {
      throw new RangeError('Invalid Gregorian date');
    }
    const cumulative = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
    const gy2 = gm > 2 ? gy + 1 : gy;
    let days = 355666 + 365 * gy
      + Math.floor((gy2 + 3) / 4)
      - Math.floor((gy2 + 99) / 100)
      + Math.floor((gy2 + 399) / 400)
      + gd + cumulative[gm - 1];
    let jy = -1595 + 33 * Math.floor(days / 12053);
    days %= 12053;
    jy += 4 * Math.floor(days / 1461);
    days %= 1461;
    if (days > 365) {
      jy += Math.floor((days - 1) / 365);
      days = (days - 1) % 365;
    }
    if (days < 186) return [jy, 1 + Math.floor(days / 31), 1 + (days % 31)];
    return [jy, 7 + Math.floor((days - 186) / 30), 1 + ((days - 186) % 30)];
  }

  function jalaliToGregorian(jy, jm, jd) {
    assertInteger(jy, 'jy'); assertInteger(jm, 'jm'); assertInteger(jd, 'jd');
    if (jm < 1 || jm > 12 || jd < 1 || jd > 31) throw new RangeError('Invalid Jalali date');
    if (jd > daysInJalaliMonth(jy, jm)) throw new RangeError('Invalid Jalali day for month');

    let jy2 = jy + 1595;
    let days = -355668 + 365 * jy2
      + Math.floor(jy2 / 33) * 8
      + Math.floor(((jy2 % 33) + 3) / 4)
      + jd
      + (jm < 7 ? (jm - 1) * 31 : (jm - 7) * 30 + 186);

    let gy = 400 * Math.floor(days / 146097);
    days %= 146097;
    if (days > 36524) {
      days--;
      gy += 100 * Math.floor(days / 36524);
      days %= 36524;
      if (days >= 365) days++;
    }
    gy += 4 * Math.floor(days / 1461);
    days %= 1461;
    if (days > 365) {
      gy += Math.floor((days - 1) / 365);
      days = (days - 1) % 365;
    }
    let gd = days + 1;
    const leap = (gy % 4 === 0 && gy % 100 !== 0) || gy % 400 === 0;
    const monthDays = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    let gm = 1;
    for (const length of monthDays) {
      if (gd <= length) break;
      gd -= length;
      gm++;
    }
    return [gy, gm, gd];
  }

  function isLeapJalaliYear(year) {
    assertInteger(year, 'year');
    const start = jalaliToGregorian(year, 1, 1);
    const next = jalaliToGregorian(year + 1, 1, 1);
    return (Date.UTC(...[next[0], next[1] - 1, next[2]]) -
      Date.UTC(start[0], start[1] - 1, start[2])) / DAY_MS === 366;
  }

  function daysInJalaliMonth(year, month) {
    assertInteger(year, 'year'); assertInteger(month, 'month');
    if (month < 1 || month > 12) throw new RangeError('Jalali month must be between 1 and 12');
    if (month <= 6) return 31;
    if (month <= 11) return 30;
    return isLeapJalaliYear(year) ? 30 : 29;
  }

  function jalaliWeekday(year, month, day) {
    const [gy, gm, gd] = jalaliToGregorian(year, month, day);
    return (new Date(Date.UTC(gy, gm - 1, gd)).getUTCDay() + 1) % 7;
  }

  function jalaliDateKey(year, month, day) {
    return `${String(year).padStart(4, '0')}/${String(month).padStart(2, '0')}/${String(day).padStart(2, '0')}`;
  }

  function shiftJalaliMonth(year, month, delta) {
    assertInteger(delta, 'delta');
    const index = year * 12 + month - 1 + delta;
    return [Math.floor(index / 12), ((index % 12) + 12) % 12 + 1];
  }

  function shiftJalaliDay(year, month, day, delta) {
    assertInteger(delta, 'delta');
    const [gy, gm, gd] = jalaliToGregorian(year, month, day);
    const date = new Date(Date.UTC(gy, gm - 1, gd + delta));
    return gregorianToJalali(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
  }

  function gregorianISO(year, month, day) {
    return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  function jalaliToISO(year, month, day) {
    const [gy, gm, gd] = jalaliToGregorian(year, month, day);
    return gregorianISO(gy, gm, gd);
  }

  return Object.freeze({
    gregorianToJalali, jalaliToGregorian, isLeapJalaliYear,
    daysInJalaliMonth, jalaliWeekday, jalaliDateKey,
    shiftJalaliMonth, shiftJalaliDay, gregorianISO, jalaliToISO
  });
});
