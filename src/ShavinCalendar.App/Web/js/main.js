import { ShavinApp } from './ui/app.js';
import { bridge } from './ui/bridge.js';
import {
  normalizeEvent, normalizeTask, transitionTask, filterTasks, taskStatus, isTaskOpen, TASK_STATUSES
} from './core/model.js';
import {
  normalizeInboxItem, createInboxItem, confirmInboxKind, markInboxConverted, markInboxDeleted, inboxCounts
} from './core/inbox.js';
import {
  buildInboxConversion, applyInboxConversion, buildInboxConversionRevert, applyInboxConversionRevert
} from './core/inbox-convert.js';
import { buildActivityMemory, activityRangeFor } from './core/activity.js';

document.body.classList.add(bridge.isHost ? 'host' : 'web');
const app = new ShavinApp();
window.ShavinApp = app;
window.ShavinBridge = bridge;
window.ShavinCore = {
  normalizeEvent, normalizeTask,
  transitionTask, filterTasks, taskStatus, isTaskOpen, TASK_STATUSES,
  normalizeInboxItem, createInboxItem, confirmInboxKind, markInboxConverted, markInboxDeleted, inboxCounts,
  buildInboxConversion, applyInboxConversion, buildInboxConversionRevert, applyInboxConversionRevert,
  buildActivityMemory, activityRangeFor
};

app.init().catch((error) => {
  console.error(error);
  const message = document.createElement('div');
  message.style.cssText = 'padding:24px;font-family:sans-serif;color:#fff;background:#101827;height:100vh;direction:rtl';
  message.textContent = `Shavin Calendar failed to start: ${error?.message || error}`;
  document.body.replaceChildren(message);
});
