import test from 'node:test';
import assert from 'node:assert/strict';
import {
  gregorianToJalali, jalaliToGregorian, jalaliToJDN, jdnToJalali,
  isLeapJalaliYear, daysInJalaliMonth, jalaliWeekday, shiftJalaliMonth,
  shiftJalaliDay, jalaliToISO, isoToJalali, jalaliDateKey
} from '../src/ShavinCalendar.App/Web/js/core/jalali.js';
import { gregorianToJDN } from '../src/ShavinCalendar.App/Web/js/core/civil.js';
import golden from './fixtures/jalali-golden.json' with { type: 'json' };

test('golden Nowruz fixtures from the published Iranian calendar', () => {
  for (const item of golden.nowruz) {
    const [gy, gm, gd] = item.gregorian.split('-').map(Number);
    const j = gregorianToJalali(gy, gm, gd);
    assert.deepEqual([j.jy, j.jm, j.jd], [item.jalali.year, item.jalali.month, item.jalali.day], item.gregorian);
  }
});

test('golden historical fixtures', () => {
  for (const item of golden.historical) {
    const [gy, gm, gd] = item.gregorian.split('-').map(Number);
    const j = gregorianToJalali(gy, gm, gd);
    assert.deepEqual([j.jy, j.jm, j.jd], [item.jalali.year, item.jalali.month, item.jalali.day], item.gregorian);
  }
});

test('round-trip every day from 1900 through 2100', () => {
  const start = Date.UTC(1900, 0, 1);
  const end = Date.UTC(2101, 0, 1);
  for (let stamp = start; stamp < end; stamp += 86400000) {
    const date = new Date(stamp);
    const j = gregorianToJalali(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
    const g = jalaliToGregorian(j.jy, j.jm, j.jd);
    assert.deepEqual(g, [date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate()]);
  }
});

test('agrees with ICU Persian calendar for every day from 1900 through 2100', () => {
  const format = new Intl.DateTimeFormat('en-u-ca-persian-nu-latn', {
    year: 'numeric', month: 'numeric', day: 'numeric', timeZone: 'UTC'
  });
  const start = Date.UTC(1900, 0, 1);
  const end = Date.UTC(2101, 0, 1);
  for (let stamp = start; stamp < end; stamp += 86400000) {
    const date = new Date(stamp);
    const parts = Object.fromEntries(format.formatToParts(date).map((p) => [p.type, p.value]));
    const actual = gregorianToJalali(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
    assert.deepEqual([actual.jy, actual.jm, actual.jd], [Number(parts.year), Number(parts.month), Number(parts.day)], date.toISOString());
  }
});

test('leap years, Esfand and month lengths are consistent', () => {
  for (let year = 1200; year <= 1700; year += 1) {
    let total = 0;
    for (let m = 1; m <= 12; m += 1) total += daysInJalaliMonth(year, m);
    assert.equal(total, isLeapJalaliYear(year) ? 366 : 365);
    assert.equal(daysInJalaliMonth(year, 12), isLeapJalaliYear(year) ? 30 : 29);
  }
  assert.equal(isLeapJalaliYear(1403), true);
  assert.equal(isLeapJalaliYear(1404), false);
});

test('weekday, keys and navigation', () => {
  assert.equal(jalaliWeekday(1404, 1, 1), 6); // Friday 2025-03-21
  assert.equal(jalaliDateKey(1404, 1, 2), '1404/01/02');
  assert.deepEqual(shiftJalaliMonth(1404, 1, -1), [1403, 12]);
  assert.deepEqual(shiftJalaliMonth(1404, 12, 1), [1405, 1]);
  assert.deepEqual(shiftJalaliDay(1404, 1, 1, -1), [1403, 12, 30]);
  assert.deepEqual(shiftJalaliDay(1403, 12, 30, 1), [1404, 1, 1]);
  assert.equal(jalaliToISO(1404, 1, 1), '2025-03-21');
  assert.deepEqual(isoToJalali('2025-03-21'), { jy: 1404, jm: 1, jd: 1 });
});

test('invalid Jalali dates are rejected', () => {
  assert.throws(() => jalaliToGregorian(1404, 13, 1), RangeError);
  assert.throws(() => jalaliToGregorian(1404, 12, 30), RangeError);
  assert.throws(() => jalaliToJDN(-100, 1, 1), RangeError);
  assert.throws(() => jalaliToGregorian(1404, 7, 31), RangeError);
});
