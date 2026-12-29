import { ShavinApp } from './ui/app.js';
import { bridge } from './ui/bridge.js';
import {
  normalizeEvent, normalizeTask, transitionTask, filterTasks, taskStatus, isTaskOpen, TASK_STATUSES,
  isRecordDeleted, activeRecords, markRecordDeleted, restoreRecord, UNDO_WINDOW_MS
} from './core/model.js';
import {
  normalizeInboxItem, createInboxItem, confirmInboxKind, markInboxConverted, markInboxDeleted,
  inboxCounts, restoreInboxItem
} from './core/inbox.js';
import {
  buildInboxConversion, applyInboxConversion, buildInboxConversionRevert, applyInboxConversionRevert
} from './core/inbox-convert.js';
import { buildActivityMemory, activityRangeFor } from './core/activity.js';
import { buildPersonalReport } from './core/reports.js';
import {
  reminderKey, reminderFireState, reminderFireKey, reminderActionToken,
  applyReminderAction, normalizeReminderActionState
} from './core/reminders.js';
import { buildReminderPlan, serializeReminderPlan } from './core/reminder-plan.js';
import {
  startFocusSession, pauseFocusSession, resumeFocusSession, endFocusSession, touchFocusSession,
  focusElapsedMs, recoverFocusSession, appendFocusSession, focusDayProgress, focusHistory,
  normalizeFocusDocument, shouldMuteNotification, focusClockParts
} from './core/focus.js';
import {
  detachTaskDependencies, findTaskDependencyCycles, isRepeatedlyPostponed, taskPostponeStats,
  taskWorkState, validateTaskDependencyGraph, wouldCreateTaskDependencyCycle
} from './core/task-graph.js';
import { markTradeDeleted, restoreTradeEntry, tradeEntries } from './core/trade-journal.js';
import {
  buildTrashModel, planTrashRestore, planTrashPurge, planTrashRetention,
  trashRetentionCutoff, trashDeletedAt, TRASH_RETENTION_DAYS
} from './core/trash.js';

document.body.classList.add(bridge.isHost ? 'host' : 'web');
const app = new ShavinApp();
window.ShavinApp = app;
window.ShavinBridge = bridge;
window.ShavinCore = {
  normalizeEvent, normalizeTask,
  transitionTask, filterTasks, taskStatus, isTaskOpen, TASK_STATUSES,
  normalizeInboxItem, createInboxItem, confirmInboxKind, markInboxConverted, markInboxDeleted, inboxCounts,
  buildInboxConversion, applyInboxConversion, buildInboxConversionRevert, applyInboxConversionRevert,
  buildActivityMemory, activityRangeFor,
  buildPersonalReport,
  detachTaskDependencies, findTaskDependencyCycles, isRepeatedlyPostponed, taskPostponeStats,
  taskWorkState, validateTaskDependencyGraph, wouldCreateTaskDependencyCycle,
  isRecordDeleted, activeRecords, markRecordDeleted, restoreRecord, UNDO_WINDOW_MS,
  reminderKey, reminderFireState, reminderFireKey, reminderActionToken,
  applyReminderAction, normalizeReminderActionState,
  buildReminderPlan, serializeReminderPlan,
  startFocusSession, pauseFocusSession, resumeFocusSession, endFocusSession, touchFocusSession,
  focusElapsedMs, recoverFocusSession, appendFocusSession, focusDayProgress, focusHistory,
  normalizeFocusDocument, shouldMuteNotification, focusClockParts,
  markTradeDeleted, restoreTradeEntry, tradeEntries,
  buildTrashModel, planTrashRestore, planTrashPurge, planTrashRetention,
  trashRetentionCutoff, trashDeletedAt, restoreInboxItem, TRASH_RETENTION_DAYS
};

app.init().catch((error) => {
  console.error(error);
  const message = document.createElement('div');
  message.style.cssText = 'padding:24px;font-family:sans-serif;color:#fff;background:#101827;height:100vh;direction:rtl';
  message.textContent = `Shavin Calendar failed to start: ${error?.message || error}`;
  document.body.replaceChildren(message);
});
