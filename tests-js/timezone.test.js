import test from 'node:test';
import assert from 'node:assert/strict';
import {
  wallTimeToInstant, wallParts, zoneOffsetMinutes, formatOffset,
  isValidTimeZone, systemTimeZone
} from '../src/ShavinCalendar.App/Web/js/core/timezone.js';

test('summer and winter offsets in representative zones', () => {
  assert.equal(zoneOffsetMinutes('Europe/Amsterdam', new Date('2024-07-01T12:00:00Z')), 120);
  assert.equal(zoneOffsetMinutes('Europe/Amsterdam', new Date('2024-01-15T12:00:00Z')), 60);
  assert.equal(zoneOffsetMinutes('America/New_York', new Date('2024-07-01T12:00:00Z')), -240);
  assert.equal(zoneOffsetMinutes('Asia/Tehran', new Date('2024-07-01T12:00:00Z')), 210);
  assert.equal(formatOffset(210), 'UTC+03:30');
  assert.equal(formatOffset(-240), 'UTC-04:00');
});

test('normal wall times convert to the expected instant', () => {
  const result = wallTimeToInstant('2024-07-01', '09:00', 'Europe/Amsterdam');
  assert.equal(result.status, 'ok');
  assert.equal(result.instant.toISOString(), '2024-07-01T07:00:00.000Z');
  assert.equal(result.offsetMinutes, 120);
});

test('spring-forward gap is reported, not silently guessed', () => {
  const result = wallTimeToInstant('2024-03-31', '02:30', 'Europe/Amsterdam');
  assert.equal(result.status, 'nonexistent');
  assert.equal(result.instant.toISOString(), '2024-03-31T01:30:00.000Z');
  assert.equal(wallParts(result.instant, 'Europe/Amsterdam').time, '03:30');
});

test('autumn overlap is reported with both candidates', () => {
  const result = wallTimeToInstant('2024-10-27', '02:30', 'Europe/Amsterdam');
  assert.equal(result.status, 'ambiguous');
  assert.equal(result.candidates.length, 2);
  assert.equal(result.instant.toISOString(), '2024-10-27T00:30:00.000Z');
  assert.equal(result.candidates[1].toISOString(), '2024-10-27T01:30:00.000Z');
});

test('half-hour DST zones are handled (Lord Howe)', () => {
  const gap = wallTimeToInstant('2024-10-06', '02:15', 'Australia/Lord_Howe');
  assert.equal(gap.status, 'nonexistent');
  const overlap = wallTimeToInstant('2025-04-06', '01:45', 'Australia/Lord_Howe');
  assert.equal(overlap.status, 'ambiguous');
  assert.equal(overlap.candidates.length, 2);
});

test('wall clock stays stable across a DST change', () => {
  const before = wallTimeToInstant('2024-03-25', '09:00', 'Europe/Amsterdam');
  const after = wallTimeToInstant('2024-04-01', '09:00', 'Europe/Amsterdam');
  assert.equal(wallParts(before.instant, 'Europe/Amsterdam').time, '09:00');
  assert.equal(wallParts(after.instant, 'Europe/Amsterdam').time, '09:00');
  assert.equal(after.offsetMinutes - before.offsetMinutes, 60);
});

test('invalid zones and times are rejected', () => {
  assert.equal(isValidTimeZone('Not/AZone'), false);
  assert.equal(isValidTimeZone(systemTimeZone()), true);
  assert.throws(() => wallTimeToInstant('2024-01-01', '25:00', 'UTC'), RangeError);
  assert.throws(() => wallTimeToInstant('2024-01-01', '10:00', 'Not/AZone'), RangeError);
});
