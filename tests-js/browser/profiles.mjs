// Chromium validation for profiles and presets (P7-02): the ready presets and
// the user's saved looks are applied from the real settings surface, the
// records are compared before and after every switch, a shared file is
// imported through the host picker with its unknown keys reported, and a
// damaged profile list falls back instead of breaking startup.
import { chromium } from 'playwright';
import { selectSettingsSection } from '../support/settings-nav.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createDefaultData, SCHEMA_VERSION } from '../../src/ShavinCalendar.App/Web/js/core/storage.js';
import { createTradeEntry } from '../../src/ShavinCalendar.App/Web/js/core/trade-journal.js';
import {
  PROFILE_FORMAT, PROFILE_FORMAT_VERSION, BUILTIN_PROFILES
} from '../../src/ShavinCalendar.App/Web/js/core/profiles.js';

const BASE = process.env.SHAVIN_BASE || 'http://127.0.0.1:8099/index.html';
const OUT = path.resolve('evidence/screenshots');
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
const failures = [];

function documentWithRecords() {
  const data = createDefaultData();
  data.events = [{
    id: 'evt-profiles-1',
    uid: 'evt-profiles-1@test',
    title: 'رویداد نمونه',
    allDay: false,
    start: { date: '2026-12-17', time: '10:00', tz: 'UTC' },
    durationMinutes: 60,
    category: 'personal'
  }];
  data.tasks = [{
    id: 'task-profiles-1',
    title: 'کار نمونه',
    dueDate: '2026-12-18',
    status: 'todo',
    priority: 'high'
  }];
  data.notes = { '1405/09/26': 'یادداشت روز' };
  data.inbox = [{
    id: 'inbox-profiles-1',
    rawText: 'ثبت خام',
    suggestedKind: 'idea',
    kind: null,
    state: 'draft',
    createdAt: '2026-12-17T08:00:00.000Z',
    updatedAt: '2026-12-17T08:00:00.000Z'
  }];
  // A fixed id keeps the before/after comparison meaningful across documents.
  data.trades = [{
    ...createTradeEntry({ date: '2026-12-17', setup: 'الگوی نمونه', rationale: 'دلیل نمونه' }),
    id: 'trade-profiles-1'
  }];
  return data;
}

async function openPage(document) {
  const context = await browser.newContext({ viewport: { width: 1100, height: 900 }, locale: 'fa-IR' });
  await context.addInitScript((initial) => {
    window.__hostMessages = [];
    window.__pickFileResponse = { ok: false, cancelled: true };
    window.chrome = window.chrome || {};
    window.chrome.webview = {
      postMessage(message) {
        window.__hostMessages.push(JSON.parse(JSON.stringify(message)));
        setTimeout(() => {
          const host = window.ShavinHost;
          if (!host) return;
          switch (message.action) {
            case 'ready':
              host.receiveData(initial, message.handshakeId);
              host.hostModeChanged('dock');
              break;
            case 'save':
              host.saveConfirmed(true, 'mock-saved');
              host.hostEvent({ requestId: message.requestId, ok: true });
              break;
            case 'startupState':
              host.hostEvent({ requestId: message.requestId, ok: true, enabled: false });
              break;
            case 'listBackups':
              host.hostEvent({ requestId: message.requestId, ok: true, backups: [] });
              break;
            case 'dataPath':
              host.hostEvent({ requestId: message.requestId, ok: true, path: 'C:\\mock' });
              break;
            case 'pickFile':
              host.hostEvent({ requestId: message.requestId, ...(window.__pickFileResponse || {}) });
              break;
            case 'saveFile':
              host.hostEvent({ requestId: message.requestId, ok: true });
              break;
            default:
              break;
          }
        }, 5);
      }
    };
  }, document);
  const page = await context.newPage();
  const errors = [];
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.ShavinApp && window.ShavinBridge?.isReady);
  await page.waitForTimeout(500);
  return { context, page, errors };
}

const snapshot = (page) => page.evaluate(() => {
  const bodyStyle = getComputedStyle(document.body);
  const rootStyle = getComputedStyle(document.documentElement);
  const app = window.ShavinApp;
  return {
    prefs: JSON.parse(JSON.stringify(app.prefs)),
    active: app.activeProfile().profile?.id ?? null,
    fellBack: app.activeProfile().fellBack,
    records: JSON.stringify({
      events: app.data.events,
      tasks: app.data.tasks,
      notes: app.data.notes,
      inbox: app.data.inbox,
      trades: app.data.trades
    }),
    // A reload rewrites `updatedAt` on every record (documented in AGENTS.md),
    // so a comparison across a restart uses the content the user sees.
    content: JSON.stringify({
      events: app.data.events.map((event) => [event.id, event.title, event.start, event.durationMinutes]),
      tasks: app.data.tasks.map((task) => [task.id, task.title, task.dueDate, task.status]),
      notes: app.data.notes,
      inbox: app.data.inbox.map((item) => [item.id, item.rawText, item.state]),
      trades: app.data.trades.map((trade) => [trade.id, trade.setup, trade.rationale, trade.state])
    }),
    schemaVersion: app.data.schemaVersion,
    themeDataset: document.body.dataset.theme,
    accentDataset: document.body.dataset.accent,
    accentVar: bodyStyle.getPropertyValue('--accent').trim(),
    fontDataset: document.body.dataset.font,
    textSizeDataset: document.documentElement.dataset.textSize,
    densityDataset: document.documentElement.dataset.density,
    densityVar: rootStyle.getPropertyValue('--density').trim(),
    messages: window.__hostMessages.slice(),
    toast: document.getElementById('toast')?.textContent || '',
    profileState: document.getElementById('profileState')?.textContent || ''
  };
});

const lastSave = (messages) => messages.filter((message) => message.action === 'save').at(-1)?.data;
const lastAction = (messages, action) => messages.filter((message) => message.action === action).at(-1);

async function openSettingsFromPopup(page) {
  await page.evaluate(async () => {
  document.getElementById('popupFull')?.click();
  await new Promise((resolve) => setTimeout(resolve, 300));
  document.getElementById('fullSettings')?.click();
});
  await page.waitForSelector('#settingsPanels');
  await selectSettingsSection(page, 'profiles');
  await page.waitForTimeout(150);
}

async function applyProfile(page, id) {
  await page.locator(`[data-profile-apply="${id}"]`).click();
  await page.waitForSelector('#settingsPanels');
  await selectSettingsSection(page, 'profiles');
  // The save is debounced (350 ms), so the persisted document needs a moment.
  await page.waitForTimeout(700);
}

try {
  // ---------- the ready presets, applied from the real surface ----------
  const { context, page, errors } = await openPage(documentWithRecords());
  const start = await snapshot(page);
  assert.equal(start.active, 'preset-personal', 'a fresh document is on the personal preset');
  assert.equal(start.fellBack, false);
  assert.deepEqual(errors, []);

  await openSettingsFromPopup(page);
  const opened = await snapshot(page);
  const presetRows = await page.locator('#profilePresetList .profile-row').count();
  assert.equal(presetRows, 3, 'three ready presets are offered');
  assert.equal(await page.locator('#profilePresetList .profile-row.active').count(), 1,
    'exactly one preset is marked as active');
  assert.match(opened.profileState, /شخصی/, 'the active profile is named');
  await page.locator('#profilesSection').scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(OUT, 'profiles-01-settings.png') });

  // Work: a light, denser desk look, applied live.
  await applyProfile(page, 'preset-work');
  let state = await snapshot(page);
  assert.equal(state.prefs.theme, 'light');
  assert.equal(state.prefs.accent, '#1f4fa8');
  assert.equal(state.prefs.density, 'compact');
  assert.equal(state.prefs.popupSize, 'large');
  assert.equal(state.prefs.fontFamily, 'vazirmatn');
  assert.equal(state.prefs.activeProfileId, 'preset-work');
  assert.equal(state.active, 'preset-work');
  assert.equal(state.themeDataset, 'light', 'the theme is painted live');
  assert.equal(state.accentDataset, 'custom', 'the preset accent is painted');
  assert.equal(state.accentVar, '#1f4fa8');
  assert.equal(state.densityDataset, 'compact');
  assert.equal(Number(state.densityVar), 0.85, 'density reaches the CSS token');
  assert.equal(lastAction(state.messages, 'popupSize')?.size, 'large', 'the host resizes the popup');
  assert.equal(state.records, start.records, 'switching to work changed no record');
  assert.match(state.toast, /کار/, 'the switch is confirmed on screen');
  let saved = lastSave(state.messages);
  assert.equal(saved.preferences.activeProfileId, 'preset-work');
  assert.equal(saved.schemaVersion, SCHEMA_VERSION, 'the document stays on the current schema');
  assert.deepEqual(saved.events.map((event) => event.title), ['رویداد نمونه']);
  assert.deepEqual(saved.tasks.map((task) => task.title), ['کار نمونه']);
  assert.deepEqual(saved.trades.map((trade) => trade.setup), ['الگوی نمونه']);

  // Trading: compact and slightly transparent.
  await applyProfile(page, 'preset-trading');
  state = await snapshot(page);
  assert.equal(state.prefs.theme, 'dark');
  assert.equal(state.prefs.accent, '#ffb74d');
  assert.equal(state.prefs.windowOpacity, 90);
  assert.equal(state.prefs.dockSize, 'small');
  assert.equal(lastAction(state.messages, 'opacity')?.value, 90, 'the host receives the transparency');
  assert.equal(state.records, start.records, 'switching to trading changed no record');

  // Back to personal: the shipped look returns exactly.
  await applyProfile(page, 'preset-personal');
  state = await snapshot(page);
  assert.equal(state.prefs.theme, 'dark');
  assert.equal(state.prefs.accent, '');
  assert.equal(state.prefs.density, 'comfortable');
  assert.equal(state.prefs.popupSize, 'medium');
  assert.equal(state.prefs.fontFamily, 'auto');
  assert.equal(state.prefs.windowOpacity, 100);
  assert.equal(state.accentDataset, 'theme');
  assert.equal(state.records, start.records, 'the round-trip changed no record');
  assert.deepEqual(errors, []);

  // ---------- save the current look, restart, apply it ----------
  await applyProfile(page, 'preset-work');
  await selectSettingsSection(page, 'appearance');
  await page.locator('#appearanceSection [data-appearance-control="textSize"] button[data-value="large"]').click();
  await page.waitForTimeout(250);
  await selectSettingsSection(page, 'profiles');
  await page.locator('#profileNameInput').fill('میز کار من');
  await page.locator('#profileKindSelect').selectOption('work');
  await page.locator('#profileSaveBtn').click();
  await page.waitForSelector('#settingsPanels');
  await selectSettingsSection(page, 'profiles');
  await page.waitForTimeout(700);
  const savedLook = await snapshot(page);
  assert.equal(savedLook.prefs.profiles.length, 1, 'the look is stored as one profile');
  const stored = savedLook.prefs.profiles[0];
  assert.equal(stored.name, 'میز کار من');
  assert.equal(stored.kind, 'work');
  assert.equal(stored.preferences.accent, '#1f4fa8');
  assert.equal(stored.preferences.textSize, 'large');
  assert.equal(savedLook.prefs.activeProfileId, stored.id);
  assert.equal(await page.locator(`#profileSavedList [data-profile="${stored.id}"]`).count(), 1,
    'the saved profile is listed');
  assert.equal(await page.locator(`#profileSavedList [data-profile="${stored.id}"] .profile-badge.on`).count(), 1,
    'the saved profile is marked active');
  const afterSave = lastSave(savedLook.messages);
  assert.equal(afterSave.preferences.profiles.length, 1, 'the profile is persisted');
  assert.equal(afterSave.preferences.profiles[0].name, 'میز کار من');
  assert.deepEqual(afterSave.events.map((event) => event.title), ['رویداد نمونه']);
  assert.deepEqual(errors, []);
  await page.locator('#profilesSection').scrollIntoViewIfNeeded();
  await page.waitForTimeout(150);
  await page.screenshot({ path: path.join(OUT, 'profiles-02-saved.png') });
  await context.close();

  const restarted = await openPage(afterSave);
  const afterRestart = await snapshot(restarted.page);
  assert.equal(afterRestart.prefs.profiles.length, 1, 'the saved profile survives a restart');
  assert.equal(afterRestart.active, stored.id, 'the applied profile is remembered');
  assert.equal(afterRestart.prefs.textSize, 'large');
  assert.equal(afterRestart.content, start.content, 'the restart changed no record');

  await openSettingsFromPopup(restarted.page);
  assert.equal(await restarted.page.locator(`#profileSavedList [data-profile="${stored.id}"]`).count(), 1);
  await applyProfile(restarted.page, 'preset-personal');
  let restored = await snapshot(restarted.page);
  assert.equal(restored.prefs.textSize, 'medium', 'the personal preset restores the text size');
  assert.equal(restored.content, start.content);
  await applyProfile(restarted.page, stored.id);
  restored = await snapshot(restarted.page);
  assert.equal(restored.prefs.textSize, 'large', 'the saved look applies again');
  assert.equal(restored.prefs.accent, '#1f4fa8');
  assert.equal(restored.active, stored.id);
  assert.equal(restored.content, start.content, 'applying a saved look changed no record');

  // ---------- export and import through the host file dialogs ----------
  await restarted.page.locator('[data-profile-export="preset-work"]').click();
  await restarted.page.waitForTimeout(300);
  const exported = await restarted.page.evaluate(() => {
    const message = window.__hostMessages.filter((item) => item.action === 'saveFile').at(-1);
    return { name: message?.name, content: message?.content };
  });
  assert.equal(exported.name, 'کار.profile.json', 'the export has a safe file name');
  const envelope = JSON.parse(exported.content);
  assert.equal(envelope.format, PROFILE_FORMAT);
  assert.equal(envelope.version, PROFILE_FORMAT_VERSION);
  assert.deepEqual(envelope.profile.preferences, BUILTIN_PROFILES[1].preferences,
    'a preset exports exactly its allow-listed snapshot');
  assert.equal('id' in envelope.profile, false, 'the export carries no local id');

  // A shared file with one unknown key: the key is refused and reported.
  const shared = {
    format: PROFILE_FORMAT,
    version: PROFILE_FORMAT_VERSION,
    profile: {
      name: 'اشتراکی',
      kind: 'trading',
      preferences: { theme: 'light', accent: '#1f4fa8', events: [{ id: 'evt' }], textSize: 'huge' }
    }
  };
  await restarted.page.evaluate((content) => {
    window.__pickFileResponse = { ok: true, name: 'shared.profile.json', content };
  }, JSON.stringify(shared));
  await restarted.page.locator('#profileImportBtn').click();
  await restarted.page.waitForSelector('#profilesSection');
  await restarted.page.waitForTimeout(700);
  const imported = await snapshot(restarted.page);
  const importedProfile = imported.prefs.profiles.find((profile) => profile.name === 'اشتراکی');
  assert.ok(importedProfile, 'the imported profile is added');
  assert.deepEqual(importedProfile.preferences, { theme: 'light', accent: '#1f4fa8' },
    'only allow-listed keys are stored');
  assert.equal(importedProfile.kind, 'trading');
  assert.notEqual(importedProfile.id, stored.id, 'an import never reuses a local id');
  assert.match(imported.toast, /۲ کلید ناشناخته/, 'the refused keys are reported, not hidden');
  assert.equal(imported.content, start.content, 'an import changed no record');
  assert.equal(await restarted.page.locator('#profileSavedList .profile-row').count(), 2);

  // A file that is not a Shavin profile is refused whole.
  await restarted.page.evaluate(() => {
    window.__pickFileResponse = { ok: true, name: 'x.json', content: '{"format":"shavin-calendar","version":1}' };
  });
  await restarted.page.locator('#profileImportBtn').click();
  await restarted.page.waitForTimeout(700);
  const refused = await snapshot(restarted.page);
  assert.equal(refused.prefs.profiles.length, 2, 'a refused file adds nothing');
  assert.match(refused.toast, /پروفایل شاوین نیست/, 'the refusal is visible');
  assert.equal(refused.content, start.content);

  // ---------- delete a saved profile ----------
  await restarted.page.locator(`[data-profile-delete="${importedProfile.id}"]`).click();
  await restarted.page.waitForSelector('#modalRoot .danger-btn');
  await restarted.page.locator('#modalRoot .danger-btn').click();
  await restarted.page.waitForSelector('#profilesSection');
  await restarted.page.waitForTimeout(700);
  const deleted = await snapshot(restarted.page);
  assert.equal(deleted.prefs.profiles.length, 1, 'the profile is deleted');
  assert.equal(deleted.prefs.profiles[0].id, stored.id);
  assert.equal(deleted.content, start.content, 'deleting a profile changed no record');
  assert.deepEqual(restarted.errors, []);
  await restarted.context.close();

  // ---------- a damaged profile list falls back and still starts ----------
  const damaged = documentWithRecords();
  damaged.preferences.profiles = [
    { id: 'usr_bad' },
    'nope',
    { id: 'preset-work', name: 'جعل', preferences: { theme: 'light' } },
    { id: 'usr_ok', name: 'سالم', kind: 'work', preferences: { accent: '#00aa88' } }
  ];
  damaged.preferences.activeProfileId = 'usr_ghost';
  const broken = await openPage(damaged);
  const repaired = await snapshot(broken.page);
  assert.equal(repaired.fellBack, true, 'the missing active profile is reported');
  assert.equal(repaired.active, 'preset-personal', 'the default preset is used');
  assert.deepEqual(repaired.prefs.profiles.map((profile) => profile.id), ['usr_ok'],
    'only the healthy saved profile is kept');
  assert.equal(repaired.prefs.activeProfileId, 'usr_ghost', 'the stored choice is kept, not rewritten');
  assert.equal(repaired.content, start.content, 'a damaged profile list never drops data');
  await openSettingsFromPopup(broken.page);
  const fallbackState = await snapshot(broken.page);
  assert.match(fallbackState.profileState, /پروفایل پیش‌فرض/, 'the fallback is shown in the settings');
  assert.deepEqual(broken.errors, []);
  await broken.context.close();

  console.log('profiles browser validation OK');
} catch (error) {
  failures.push(error);
  console.log(`FAIL ${error.message}`);
}

for (const failure of failures) console.error(failure);
await browser.close();
if (failures.length) process.exit(1);
