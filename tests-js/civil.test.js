import test from 'node:test';
import assert from 'node:assert/strict';
import {
  gregorianToJDN, jdnToGregorian, weekdayFromJDN, isoToJDN, jdnToISO,
  addDaysToISO, isoWeekNumber, daysInGregorianMonth, isGregorianLeap
} from '../src/ShavinCalendar.App/Web/js/core/civil.js';

test('Gregorian JDN round-trip for a wide range', () => {
  for (let y = 1600; y <= 2400; y += 7) {
    for (let m = 1; m <= 12; m += 1) {
      const d = Math.min(28, daysInGregorianMonth(y, m));
      const jdn = gregorianToJDN(y, m, d);
      assert.deepEqual(jdnToGregorian(jdn), [y, m, d]);
    }
  }
});

test('known JDN anchors', () => {
  assert.equal(gregorianToJDN(2000, 1, 1), 2451545);
  assert.equal(gregorianToJDN(1970, 1, 1), 2440588);
  assert.equal(jdnToISO(2451545), '2000-01-01');
});

test('weekday mapping uses Sunday = 0', () => {
  assert.equal(weekdayFromJDN(isoToJDN('2024-03-21')), 4); // Thursday
  assert.equal(weekdayFromJDN(isoToJDN('2024-03-22')), 5); // Friday
  assert.equal(weekdayFromJDN(isoToJDN('2024-03-23')), 6); // Saturday
});

test('day arithmetic crosses month and leap boundaries', () => {
  assert.equal(addDaysToISO('2024-02-28', 1), '2024-02-29');
  assert.equal(addDaysToISO('2024-02-29', 1), '2024-03-01');
  assert.equal(addDaysToISO('2023-02-28', 1), '2023-03-01');
  assert.equal(addDaysToISO('2024-12-31', 1), '2025-01-01');
});

test('leap years and ISO week numbers', () => {
  assert.equal(isGregorianLeap(2000), true);
  assert.equal(isGregorianLeap(1900), false);
  assert.equal(isoWeekNumber('2024-01-01'), 1);
  assert.equal(isoWeekNumber('2021-01-01'), 53);
  assert.equal(isoWeekNumber('2024-12-30'), 1);
});

test('invalid dates are rejected', () => {
  assert.throws(() => gregorianToJDN(2023, 2, 29), RangeError);
  assert.throws(() => isoToJDN('2024-13-01'), RangeError);
  assert.throws(() => isoToJDN('not-a-date'), RangeError);
});
