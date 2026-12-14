import test from 'node:test';
import assert from 'node:assert/strict';
import {
  toHijri, fromHijri, tabularToJDN, jdnToTabular, daysInHijriMonth,
  isTabularHijriLeapYear, isHijriLeapYear, HIJRI_PROVIDERS, UMALQURA_AVAILABLE, normalizeOptions
} from '../src/ShavinCalendar.App/Web/js/core/hijri.js';
import { jdnToGregorian } from '../src/ShavinCalendar.App/Web/js/core/civil.js';

test('tabular Islamic epoch and known anchors', () => {
  assert.equal(tabularToJDN(1, 1, 1), 1948440);
  assert.deepEqual(jdnToGregorian(1948440), [622, 7, 19]);
  assert.deepEqual(jdnToTabular(1948440), { hy: 1, hm: 1, hd: 1 });
  assert.equal(isTabularHijriLeapYear(2), true);
  assert.equal(isTabularHijriLeapYear(1), false);
});

test('tabular calendar round-trips over 200 years', () => {
  for (let y = 1300; y <= 1500; y += 1) {
    for (let m = 1; m <= 12; m += 1) {
      const jdn = tabularToJDN(y, m, 1);
      assert.deepEqual(jdnToTabular(jdn), { hy: y, hm: m, hd: 1 });
      assert.ok(daysInHijriMonth(y, m, { provider: 'tabular' }) === 29 || daysInHijriMonth(y, m, { provider: 'tabular' }) === 30);
    }
  }
});

test('Umm al-Qura provider matches published Ramadan and Eid dates', { skip: !UMALQURA_AVAILABLE }, () => {
  const fixtures = [
    ['2024-03-11', 1445, 9, 1],
    ['2024-04-10', 1445, 10, 1],
    ['2024-06-16', 1445, 12, 10],
    ['2025-03-01', 1446, 9, 1],
    ['2025-03-30', 1446, 10, 1],
    ['2025-06-05', 1446, 12, 9]
  ];
  for (const [iso, y, m, d] of fixtures) {
    const h = toHijri(iso, { provider: 'umalqura' });
    assert.deepEqual([h.hy, h.hm, h.hd], [y, m, d], iso);
    assert.equal(fromHijri(y, m, d, { provider: 'umalqura' }), iso);
  }
});

test('local observation adjustment shifts the result by the requested days', () => {
  const base = toHijri('2024-03-11', { provider: 'umalqura', adjust: 0 });
  const plus = toHijri('2024-03-11', { provider: 'umalqura', adjust: 1 });
  const minus = toHijri('2024-03-11', { provider: 'umalqura', adjust: -1 });
  assert.equal(base.hd, 1);
  assert.equal(plus.hd, 2);
  assert.equal(minus.hd, 29);
  assert.equal(plus.provider, 'umalqura');
  assert.equal(plus.adjust, 1);
});

test('provider metadata is explicit and invalid adjustments are rejected', () => {
  assert.match(HIJRI_PROVIDERS.umalqura.labelEn, /Umm al-Qura/);
  assert.match(HIJRI_PROVIDERS.tabular.labelEn, /Tabular/);
  assert.throws(() => normalizeOptions({ adjust: 5 }), RangeError);
});

test('hijri leap-year reporting follows the selected provider', () => {
  assert.equal(isHijriLeapYear(1445, { provider: 'tabular' }), isTabularHijriLeapYear(1445));
  assert.equal(typeof isHijriLeapYear(1445, { provider: 'umalqura' }), 'boolean');
});
