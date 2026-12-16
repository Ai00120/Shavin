// Companion-zone and trading-session settings are additive preferences: no
// schema bump, every entry validated on its own, damaged entries never block
// startup, and a save/restart round-trip keeps the user's zones and sessions.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SCHEMA_VERSION, COMPANION_ZONES_MAX, TRADING_SESSIONS_MAX, defaultPreferences,
  normalizePreferences, describePreferenceIssues, createDefaultData, upgradeData,
  validateData, serializeData, resetPreferences
} from '../src/ShavinCalendar.App/Web/js/core/storage.js';

const zone = (id, extra = {}) => ({ id, label: '', enabled: true, ...extra });
const session = (extra = {}) => ({
  id: 's1', label: '', timeZoneId: 'UTC', weekdays: [1, 2, 3, 4, 5],
  start: '09:00', end: '17:00', enabled: true, ...extra
});

test('defaults ship two visible companion clocks and no invented session', () => {
  const defaults = defaultPreferences();
  assert.deepEqual(defaults.companionZones, [
    { id: 'Europe/Amsterdam', label: '', enabled: true },
    { id: 'America/New_York', label: '', enabled: true }
  ]);
  assert.deepEqual(defaults.tradingSessions, []);
});

test('companion zones are canonicalised, deduplicated, labelled and bounded', () => {
  const prefs = normalizePreferences({
    companionZones: [
      zone('Iran Standard Time', { label: '  Tehran  ', enabled: false }),
      zone('Europe/Amsterdam'),
      zone('Europe/Amsterdam', { label: 'duplicate' }),
      zone('Not/AZone'),
      'junk',
      null
    ]
  });
  assert.deepEqual(prefs.companionZones, [
    { id: 'Asia/Tehran', label: 'Tehran', enabled: false },
    { id: 'Europe/Amsterdam', label: '', enabled: true }
  ]);

  const many = normalizePreferences({
    companionZones: Array.from({ length: COMPANION_ZONES_MAX + 5 }, (_, index) => zone(`Europe/Zurich`, { label: `zone ${index}` }))
  });
  assert.equal(many.companionZones.length, 1, 'duplicate ids collapse before the cap applies');

  const distinct = normalizePreferences({
    companionZones: [
      zone('Europe/Amsterdam'), zone('Europe/Berlin'), zone('Europe/Paris'), zone('Europe/London'),
      zone('Europe/Madrid'), zone('Europe/Rome'), zone('Europe/Lisbon'), zone('Europe/Vienna'),
      zone('Europe/Prague'), zone('Europe/Warsaw')
    ]
  });
  assert.equal(distinct.companionZones.length, COMPANION_ZONES_MAX);
});

test('trading sessions validate zone, times, weekdays and ids', () => {
  const prefs = normalizePreferences({
    tradingSessions: [
      session({ id: 'nyse', label: 'NYSE', timeZoneId: 'Eastern Standard Time', weekdays: [5, 1, 3, 3, 2, 4] }),
      session({ id: 'overnight', timeZoneId: 'UTC', weekdays: [0], start: '22:00', end: '06:00', enabled: false }),
      session({ timeZoneId: 'UTC', weekdays: [], start: '10:00', end: '11:00' }),
      session({ timeZoneId: 'UTC', weekdays: [1], start: '10:00', end: '10:00' }),
      session({ timeZoneId: 'Mars/Olympus', weekdays: [1], start: '10:00', end: '11:00' }),
      session({ timeZoneId: 'UTC', weekdays: [1], start: '25:00', end: '26:00' }),
      session({ timeZoneId: 'UTC', weekdays: ['1'], start: '10:00', end: '11:00' })
    ]
  });
  assert.equal(prefs.tradingSessions.length, 2);
  assert.deepEqual(prefs.tradingSessions[0], {
    id: 'nyse', label: 'NYSE', timeZoneId: 'America/New_York',
    weekdays: [1, 2, 3, 4, 5], start: '09:00', end: '17:00', enabled: true
  });
  assert.equal(prefs.tradingSessions[1].id, 'overnight');
  assert.equal(prefs.tradingSessions[1].enabled, false, 'a disabled session is kept so it can be re-enabled');
  assert.deepEqual(prefs.tradingSessions[1].weekdays, [0]);

  const many = normalizePreferences({
    tradingSessions: Array.from({ length: TRADING_SESSIONS_MAX + 5 }, (_, index) => session({ id: `s${index}` }))
  });
  assert.equal(many.tradingSessions.length, TRADING_SESSIONS_MAX);
});

test('a missing id is generated once and stays stable across normalisation', () => {
  const first = normalizePreferences({ tradingSessions: [session({ id: undefined }), session({ id: undefined, start: '18:00', end: '22:00' })] });
  assert.deepEqual(first.tradingSessions.map((item) => item.id), ['session_1', 'session_2']);
  const second = normalizePreferences(first);
  assert.deepEqual(second.tradingSessions.map((item) => item.id), ['session_1', 'session_2']);
  assert.deepEqual(second.tradingSessions, first.tradingSessions);
});

test('empty lists are a valid user choice, unusable blocks fall back and are reported', () => {
  const cleared = normalizePreferences({ companionZones: [], tradingSessions: [] });
  assert.deepEqual(cleared.companionZones, []);
  assert.deepEqual(cleared.tradingSessions, []);

  const damaged = normalizePreferences({ companionZones: 'Europe/Amsterdam', tradingSessions: { id: 'x' } });
  assert.deepEqual(damaged.companionZones, defaultPreferences().companionZones);
  assert.deepEqual(damaged.tradingSessions, []);
  assert.deepEqual(describePreferenceIssues({ companionZones: 'x', tradingSessions: 7 }).invalid,
    ['companionZones', 'tradingSessions']);

  const allInvalid = normalizePreferences({
    companionZones: [{ id: 'Not/AZone' }],
    tradingSessions: [{ timeZoneId: 'Not/AZone', weekdays: [1], start: '09:00', end: '17:00' }]
  });
  assert.deepEqual(allInvalid.companionZones, defaultPreferences().companionZones);
  assert.deepEqual(allInvalid.tradingSessions, []);
  assert.deepEqual(describePreferenceIssues({
    companionZones: [{ id: 'Not/AZone' }],
    tradingSessions: [{ timeZoneId: 'Not/AZone', weekdays: [1], start: '09:00', end: '17:00' }]
  }).invalid, ['companionZones', 'tradingSessions']);
});

test('zones and sessions survive save, reload, import and reset', () => {
  const zones = [zone('Europe/Amsterdam', { label: 'Amsterdam' }), zone('Asia/Tehran', { enabled: false })];
  const sessions = [session({ id: 'nyse', timeZoneId: 'America/New_York', weekdays: [1, 2, 3, 4, 5], start: '09:30', end: '16:00' })];
  const data = createDefaultData({ preferences: { companionZones: zones, tradingSessions: sessions } });
  const saved = serializeData(data);
  const reloaded = upgradeData(JSON.parse(saved));
  assert.equal(reloaded.schemaVersion, SCHEMA_VERSION, 'no schema bump is needed');
  assert.deepEqual(reloaded.preferences.companionZones, zones);
  assert.deepEqual(reloaded.preferences.tradingSessions, sessions);
  assert.equal(validateData(reloaded).ok, true);
  assert.deepEqual(normalizePreferences(reloaded.preferences), reloaded.preferences, 'normalisation is idempotent');
  assert.equal(saved.includes('tradingSessions'), true);

  const reset = resetPreferences(reloaded.preferences);
  assert.deepEqual(reset.companionZones, defaultPreferences().companionZones);
  assert.deepEqual(reset.tradingSessions, []);
});

test('an older document gains the defaults without losing unknown keys', () => {
  const upgraded = upgradeData({
    schemaVersion: 3,
    preferences: { theme: 'light', futureToggle: true },
    events: [],
    tasks: [],
    notes: {}
  });
  assert.equal(upgraded.preferences.theme, 'light');
  assert.equal(upgraded.preferences.futureToggle, true);
  assert.deepEqual(upgraded.preferences.companionZones, defaultPreferences().companionZones);
  assert.deepEqual(upgraded.preferences.tradingSessions, []);
  assert.deepEqual(upgraded.meta.preferenceIssues, { invalid: [], unknown: ['futureToggle'] });
});

test('session non-trading dates survive save, reload and normalisation', () => {
  const sessions = [session({
    id: 'nyse', timeZoneId: 'America/New_York', weekdays: [1, 2, 3, 4, 5],
    start: '09:30', end: '16:00',
    exceptions: ['2024-12-25', '2024-07-04', '2024-12-25', 'not-a-date']
  })];
  const data = createDefaultData({ preferences: { tradingSessions: sessions } });
  const saved = serializeData(data);
  const reloaded = upgradeData(JSON.parse(saved));
  assert.equal(reloaded.schemaVersion, SCHEMA_VERSION, 'non-trading dates need no schema bump');
  assert.deepEqual(reloaded.preferences.tradingSessions[0].exceptions, ['2024-07-04', '2024-12-25']);
  assert.equal(validateData(reloaded).ok, true);
  assert.deepEqual(normalizePreferences(reloaded.preferences), reloaded.preferences, 'normalisation is idempotent');
  assert.match(saved, /"exceptions"/);

  const legacy = upgradeData({
    schemaVersion: 3,
    preferences: { tradingSessions: [{ ...session(), exceptions: undefined }] },
    events: [], tasks: [], notes: {}
  });
  assert.deepEqual(legacy.preferences.tradingSessions[0].exceptions, undefined,
    'a session written before the key existed keeps its exact shape');
});
