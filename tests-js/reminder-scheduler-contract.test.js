// P5-04: the durable reminder scheduler contract between the UI and the host.
//
// The plan is computed in JavaScript and consumed in C#, so the two declarations
// are compared here instead of being trusted to stay in sync: a version, a cap or
// a property name that drifts on one side fails this test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { REMINDER_PLAN_MAX_ITEMS, REMINDER_PLAN_VERSION, serializeReminderPlan } from '../src/ShavinCalendar.App/Web/js/core/reminder-plan.js';
import { reminderPlanTextKeys } from './reminder-scheduler-fixtures.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => readFileSync(path.join(ROOT, relative), 'utf8');

const parser = read('src/ShavinCalendar.Core/ReminderPlanStore.cs');
const task = read('src/ShavinCalendar.Core/ReminderTaskDefinition.cs');
const appPaths = read('src/ShavinCalendar.Core/AppPaths.cs');
const validator = read('src/ShavinCalendar.Core/BridgeMessageValidator.cs');
const mainWindow = read('src/ShavinCalendar.App/MainWindow.xaml.cs');
const planRequest = read('src/ShavinCalendar.Core/ReminderPlanRequest.cs');
const app = read('src/ShavinCalendar.App/App.xaml.cs');
const bridge = read('src/ShavinCalendar.App/Web/js/ui/bridge.js');
const settings = read('src/ShavinCalendar.App/Web/js/ui/settings.js');
const i18n = read('src/ShavinCalendar.App/Web/js/core/i18n.js');

const constValue = (source, name) => {
  const match = source.match(new RegExp(`const\\s+(?:int|long|string)\\s+${name}\\s*=\\s*([^;]+);`));
  assert.ok(match, `${name} must stay a declared constant`);
  return match[1].trim();
};

test('the sidecar version and the item cap are declared once on each side', () => {
  assert.equal(constValue(parser, 'Version'), String(REMINDER_PLAN_VERSION));
  assert.equal(constValue(parser, 'MaxItems'), String(REMINDER_PLAN_MAX_ITEMS));
  assert.equal(constValue(parser, 'MaxKeyLength'), '240');
  assert.equal(constValue(parser, 'MaxTitleLength'), '120');
  assert.equal(constValue(parser, 'MaxRecordIdLength'), '120');
});

test('every field the UI writes is a field the host parser reads', () => {
  const payload = serializeReminderPlan(
    { entries: [{ key: 'evt_1|2026-12-16|10:00|15', fireAt: '2026-12-16T09:45:00.000Z', kind: 'event', recordId: 'evt_1', date: '2026-12-16', time: '10:00', title: 'x' }], nextFireAt: '2026-12-16T09:45:00.000Z' },
    { enabled: true, generatedAt: '2026-12-16T09:50:00.000Z' }
  );
  const names = new Set(['version', 'generatedAt', 'enabled', 'items']);
  for (const item of payload.items) for (const name of Object.keys(item)) names.add(name);
  for (const name of names) {
    assert.ok(parser.includes(`"${name}"`), `the host parser must read "${name}"`);
  }
});

test('the wake-up task points at the documented argument and the sidecar path', () => {
  assert.match(task, /DefaultArguments = "--remind-tick"/);
  assert.match(app, /arg\.Equals\("--remind-tick", StringComparison\.OrdinalIgnoreCase\)/);
  assert.match(appPaths, /ReminderPlanPath => Path\.Combine\(RootPath, "reminders\.plan\.json"\)/);
  assert.match(app, /new ReminderPlanStore\(\)\.Load\(\)/);
});

test('the plan is validated before it is stored and before it is read', () => {
  assert.match(mainWindow, /case "reminderPlan":\s*await HandleReminderPlanAsync\(message, requestId\);/);
  // The host reads the plan only from the root `data` envelope (SHV-02), and
  // the same parser the scheduled tick reads validates it.
  assert.match(mainWindow, /var request = ReminderPlanRequest\.Read\(message\);/);
  assert.match(planRequest, /message\.Data is not \{ ValueKind: JsonValueKind\.Object \} data/);
  assert.match(planRequest, /ReminderPlanParser\.Parse\(data\.GetRawText\(\)\)/);
  assert.match(mainWindow, /await _reminderPlans\.SaveAsync\(plan\)/);
  assert.match(mainWindow, /SyncReminderTask\(plan\.Enabled\);/);
  assert.match(parser, /public static ReminderPlanSnapshot\? Parse\(string json\)/);
});

test('the host never shows a reminder by itself: it only asks the UI to check', () => {
  assert.match(mainWindow, /public void RunReminderTick\(\)[\s\S]*?window\.ShavinHost\.reminderTick\(\)/);
  const tick = mainWindow.match(/public void RunReminderTick\(\)[\s\S]*?\n    \}/)[0];
  assert.ok(!tick.includes('ShowNotification'), 'the tick must not deliver a notification on its own');
  assert.match(bridge, /reminderTick\(\) \{\s*notifyListeners\('reminder-tick'\);/);
});

test('a resume, a clock change and a session unlock all re-check the plan', () => {
  assert.match(mainWindow, /SystemEvents\.TimeChanged \+= OnSystemTimeChanged;/);
  assert.match(mainWindow, /SystemEvents\.SessionSwitch \+= OnSessionSwitch;/);
  assert.match(mainWindow, /SystemEvents\.TimeChanged -= OnSystemTimeChanged;/);
  assert.match(mainWindow, /SystemEvents\.SessionSwitch -= OnSessionSwitch;/);
  assert.match(mainWindow, /SessionSwitchReason\.SessionUnlock or SessionSwitchReason\.SessionLogon/);
  assert.match(mainWindow, /if \(e\.Mode != PowerModes\.Resume\) return;[\s\S]*?RunReminderTick\(\);/);
});

test('one tick path only: a second instance hands the tick over instead of delivering', () => {
  assert.match(app, /if \(isReminderTick\)[\s\S]*?_reminderTickSignal\.Set\(\);[\s\S]*?Shutdown\(\);\s*return;/);
  assert.match(app, /if \(isReminderTick && !ShouldWakeForReminder\(\)\)\s*\{\s*Shutdown\(\);\s*return;\s*\}/);
  assert.match(app, /if \(isReminderTick\) window\.RunReminderTick\(\);/);
});

test('the bridge allows both new actions and the UI calls them', () => {
  assert.match(validator, /"reminderPlan", "reminderSchedulerState"/);
  // The plan rides under `data`, the envelope the validator extracts (SHV-02).
  assert.match(bridge, /request\('reminderPlan', \{ data: plan \}, 15000\)/);
  assert.doesNotMatch(bridge, /request\('reminderPlan', \{ plan \}/);
  assert.match(bridge, /request\('reminderSchedulerState', \{\}, 10000\)/);
  assert.match(mainWindow, /case "reminderSchedulerState":/);
});

test('the notification click carries the exact record and the UI opens it', () => {
  assert.match(mainWindow, /_lastNotificationRecordId = GetString\(message\.Root, "recordId"\);/);
  assert.match(mainWindow, /recordId = _lastNotificationRecordId,/);
  assert.match(bridge, /notificationClicked\(payload\)/);
  const appSource = read('src/ShavinCalendar.App/Web/js/ui/app.js');
  assert.match(appSource, /payload\?\.recordId \|\| payload\?\.eventId/);
  assert.match(appSource, /if \(task\) this\.openTask\(task\);/);
});

test('a disabled system notification state is reported and explained', () => {
  assert.match(mainWindow, /error = capability\.Available \? null : "system-disabled"/);
  assert.match(mainWindow, /notifications = new \{ available = capability\.Available, reason = capability\.Reason \}/);
  assert.match(read('src/ShavinCalendar.App/NotificationProbe.cs'), /ToastEnabled/);
  assert.match(read('src/ShavinCalendar.App/NotificationProbe.cs'), /NOC_GLOBAL_SETTING_TOASTS_ENABLED/);
  for (const key of reminderPlanTextKeys) {
    assert.ok(i18n.includes(`${key}:`), `${key} must exist in the message catalogue`);
  }
  assert.match(settings, /id: 'reminderSchedulerState'/);
  assert.match(settings, /void state\.refreshReminderSchedulerState\(\);/);
});
