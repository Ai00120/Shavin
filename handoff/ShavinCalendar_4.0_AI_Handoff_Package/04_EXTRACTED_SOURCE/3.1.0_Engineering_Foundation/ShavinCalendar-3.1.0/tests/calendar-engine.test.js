const test = require('node:test');
const assert = require('node:assert/strict');
const {
  gregorianToJalali, jalaliToGregorian, isLeapJalaliYear,
  daysInJalaliMonth, jalaliWeekday, jalaliDateKey, shiftJalaliMonth,
  shiftJalaliDay, jalaliToISO
} = require('../Web/calendar-engine.js');

test('Gregorian to Jalali round-trip for every date from 1900 through 2100', () => {
  const start = Date.UTC(1900, 0, 1);
  const end = Date.UTC(2101, 0, 1);
  for (let stamp = start; stamp < end; stamp += 86400000) {
    const date = new Date(stamp);
    const jalali = gregorianToJalali(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
    const gregorian = jalaliToGregorian(...jalali);
    assert.deepEqual(gregorian, [date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate()]);
  }
});

test('Jalali conversion agrees with ICU Persian calendar for every day from 1900 through 2100', () => {
  const format = new Intl.DateTimeFormat('en-u-ca-persian', {
    year: 'numeric', month: 'numeric', day: 'numeric', timeZone: 'UTC'
  });
  const start = Date.UTC(1900, 0, 1);
  const end = Date.UTC(2101, 0, 1);
  for (let stamp = start; stamp < end; stamp += 86400000) {
    const date = new Date(stamp);
    const parts = Object.fromEntries(format.formatToParts(date).map(part => [part.type, part.value]));
    const expected = [Number(parts.year), Number(parts.month), Number(parts.day)];
    const actual = gregorianToJalali(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
    assert.deepEqual(actual, expected,
      `ICU Persian-calendar mismatch at ${date.toISOString().slice(0, 10)}`);
  }
});

test('Jalali year lengths and Esfand are internally consistent', () => {
  for (let year = 1200; year <= 1600; year++) {
    const days = Array.from({length: 12}, (_, i) => daysInJalaliMonth(year, i + 1))
      .reduce((sum, value) => sum + value, 0);
    assert.equal(days, isLeapJalaliYear(year) ? 366 : 365);
    assert.equal(daysInJalaliMonth(year, 12), isLeapJalaliYear(year) ? 30 : 29);
  }
});

test('Jalali month and day navigation crosses year boundaries correctly', () => {
  assert.deepEqual(shiftJalaliMonth(1404, 1, -1), [1403, 12]);
  assert.deepEqual(shiftJalaliMonth(1404, 12, 1), [1405, 1]);
  assert.deepEqual(shiftJalaliDay(1404, 1, 1, -1), [1403, 12, daysInJalaliMonth(1403, 12)]);
  assert.deepEqual(shiftJalaliDay(1403, 12, daysInJalaliMonth(1403, 12), 1), [1404, 1, 1]);
});

test('date keys are zero-padded and weekdays use Saturday-first indexing', () => {
  assert.equal(jalaliDateKey(1404, 1, 2), '1404/01/02');
  assert.equal(jalaliWeekday(1404, 1, 1), 6);
  assert.match(jalaliToISO(1404, 1, 1), /^\d{4}-\d{2}-\d{2}$/);
});

test('invalid Gregorian and Jalali dates are rejected rather than silently normalized', () => {
  assert.throws(() => gregorianToJalali(1900, 2, 29), RangeError);
  assert.deepEqual(gregorianToJalali(2000, 2, 29), [1378, 12, 10]);
  assert.throws(() => jalaliToGregorian(1404, 13, 1), RangeError);
  assert.throws(() => jalaliToGregorian(1404, 12, 30), RangeError);
});
