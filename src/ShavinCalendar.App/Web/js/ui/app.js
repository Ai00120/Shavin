// Application controller: state, persistence, navigation, reminders and the
// orchestration of the three surfaces (dock, popup, full).
import { bridge } from './bridge.js';
import { h, byId, replace, showToast, flushPendingToasts, debounce, openModal, fitTextarea } from './dom.js';
import { createHoverOpenMachine, hoverOpenAllowed, hoverPointerAllowed } from './dock-hover.js';
import {
  createDockTooltipLifecycle, dockTooltipGate, placeDockTooltip,
  TOOLTIP_GAP_PX, TOOLTIP_MARGIN_PX
} from '../core/dock-tooltip.js';
import { createDockDragTracker, DOCK_DRAG_THRESHOLD_DEFAULT_PX, DOCK_CLICK_SUPPRESS_MS } from './dock-drag.js';
import { createPanelDrag, clampPanelBox } from './panel-drag.js';
import { canStartWindowDrag } from './window-drag.js';
import { normalizeWindowState, windowPresentation } from './window-state.js';
import { buildWindowChrome } from './window-chrome.js';
import { createResizeCoalescer } from './resize-coalescer.js';
import { renderPlan } from './render-plan.js';
import {
  createRenderGate, stageSignature, panelSignature, popupSummarySignature, companionSignature
} from './render-cache.js';
import { createIcon, setIcon, VIEW_ICONS } from './icons.js';
import { canHostOverlay } from './overlay-fit.js';
import { createPopupDismissMachine, dismissSuppressed, nextPinState } from './popup-dismiss.js';
import { quickMenuItems, menuIndexFor, clampMenuBox } from './quick-menu.js';
import {
  ALL_VIEWS, PRIMARY_VIEWS, SECONDARY_GROUPS, GROUP_LABEL_KEYS,
  isPrimary, isSearchView, secondaryLabel, viewLabelKey, viewGroup,
  viewForShortcut, shortcutFor, viewMenuRows, placeViewMenu
} from '../core/view-nav.js';
import {
  renderMonth, renderWeek, renderDay, renderYear, renderAgenda, renderNowNext, renderInbox,
  renderActivity, renderActivityResults, activitySummaryText, renderFocus, focusClockText,
  renderReview, renderReports, renderTrades
} from './views.js';
import { openEventEditor, openTaskEditor, openConfirm, openSearch, openImportPreview, openDatePicker, openWorkProgress } from './dialogs.js';
import { renderSearch, renderSearchResults, searchSummaryText } from './search.js';
import { CHUNK_MIN_TEXT_BYTES, CHUNK_MIN_WORK_ITEMS } from './chunked.js';
import {
  buildPersonalReportChunked, buildReviewChunked, buildSearchIndexChunked, parseICSChunked
} from './chunked-work.js';
import { openInboxAttachmentsDialog } from './attachments.js';
import { openTradeOutcomeDialog } from './trade-outcome.js';
import { openCaptureReview } from './capture-review.js';
import { openSettings } from './settings.js';
import { timelineScrollTop } from '../core/day-timeline.js';
import {
  getCalendarSystem, CALENDAR_IDS, weekdayName, localizeDigits, toWesternDigits,
  GREGORIAN_MONTH_ABBR_EN
} from '../core/calendar-system.js';
import { createI18n, TASK_STATUS_LABEL_KEYS } from '../core/i18n.js';
import { backupHealthView } from '../core/backup-health.js';
import {
  createDefaultData, defaultPreferences, normalizePreferences, resetPreferences, upgradeData,
  serializeData, assertSavableDocument, exportDocument, importDocument, mergeEvents, parseDataJson, APP_VERSION,
  hasPendingMigrationBackup, confirmMigrationBackup,
  MAX_JSON_IMPORT_BYTES, MAX_ICS_IMPORT_BYTES, EMERGENCY_MAX_BYTES, SCHEMA_VERSION,
  measureDocumentBytes
} from '../core/storage.js';
import {
  storageCapacity, capacityStateKey, capacityAdviceKey, nextSaveFailure, safeFailureReason,
  buildEmergencyEnvelope, validateEmergencyEnvelope, emergencyRecoveryPlan
} from '../core/storage-health.js';
import {
  resolveAccent, appearanceCssVariables, ACCENT_VARIABLES, APPEARANCE_RESET_KEYS, isLightTheme
} from '../core/appearance.js';
import {
  createPreview, previewPatch, previewChanges, previewDraft
} from '../core/preview.js';
import {
  BUILTIN_PROFILES, PROFILE_MAX_COUNT, PROFILE_MAX_BYTES, DEFAULT_PROFILE_ID,
  activeProfile as resolveActiveProfile, switchProfile, createProfile, cleanProfileName,
  profileFileName, serializeProfile, parseProfileExport, profileErrorKey
} from '../core/profiles.js';
import {
  PRIORITIES, TASK_STATUSES, normalizeEvent, normalizeTask, duplicateEvent, searchEvents, eventInstants,
  filterTasks, transitionTask, taskStatus, isTaskOpen, generateId,
  isRecordDeleted, activeRecords, markRecordDeleted, UNDO_WINDOW_MS
} from '../core/model.js';
import {
  isRepeatedlyPostponed, taskPostponeStats, taskWorkState
} from '../core/task-graph.js';
import {
  createInboxItem, markInboxDeleted, normalizeInboxItem, inboxCounts, inboxConversionLabelKey,
  restoreInboxItem, INBOX_KINDS, INBOX_DEFAULT_KIND, INBOX_MAX_ITEMS, INBOX_RAW_TEXT_MAX
} from '../core/inbox.js';
import {
  buildTrashModel, planTrashRestore, planTrashPurge, planTrashRetention,
  trashRetentionCutoff, trashTitle, TRASH_RETENTION_DAYS, TRASH_KIND_LABEL_KEYS
} from '../core/trash.js';
import { formatAttachmentSize } from '../core/attachments.js';
import {
  applyInboxConversion as applyInboxConversionToDocument,
  applyInboxConversionRevert as applyInboxConversionRevertToDocument,
  buildInboxConversionRevert, inboxConversionErrorKey
} from '../core/inbox-convert.js';
import { expandOccurrences, maxOccurrenceSpanDays } from '../core/recurrence.js';
import { selectNowNext, NOW_NEXT_HORIZON_DAYS } from '../core/now-next.js';
import { buildActivityMemory, activityRangeFor, ACTIVITY_DEFAULT_DAYS, ACTIVITY_MAX_DAYS } from '../core/activity.js';
import { buildReview, planTaskMove, REVIEW_PERIODS } from '../core/review.js';
import {
  buildSearchIndexFromSources, searchIndexSources, searchIndex as runSearchIndex,
  SEARCH_KINDS, SEARCH_SORT_MODES, SEARCH_QUERY_MAX, SEARCH_MAX_RESULTS
} from '../core/search.js';
import {
  TRADE_REPORT_PERIODS, TRADE_REPORT_DEFAULT_PERIOD, buildTradeReport
} from '../core/trade-report.js';
import {
  buildPersonalReport, reportRange, REPORT_PERIODS, REPORT_DEFAULT_PERIOD
} from '../core/reports.js';
import {
  createTradeEntry, updateTradeEntry, applyTradeTemplate, approveTradePlan as approveTradePlanEntry,
  skipTradePlan as skipTradePlanEntry, tradePlanStatus, sortedTradeEntries, normalizeTradeTemplate,
  defaultTradeTemplate, tradeFieldLabelKey, TRADE_FIELDS, TRADE_RISK_MODES, TRADE_RISK_MAX,
  TRADE_SETUP_MAX, TRADE_TEXT_MAX, TRADE_CHECKLIST_MAX_ITEMS, TRADE_CHECKLIST_LABEL_MAX,
  TRADE_ENTRIES_MAX, TRADE_RULES_MAX, TRADE_RULE_TEXT_MAX, TRADE_LINKS_MAX,
  recordTradeOutcome as recordTradeOutcomeEntry, updateTradeLinks, markTradeDeleted, restoreTradeEntry
} from '../core/trade-journal.js';
import {
  serializeTradeJournal, serializeTradeJournalCsv, parseTradeJournal, mergeTradeJournal,
  tradeJournalErrorKey, TRADE_JOURNAL_MAX_BYTES, TRADE_JOURNAL_FILE_NAME
} from '../core/trade-interchange.js';
import { HOTKEY_DEFAULT_GESTURE, hotkeyStatusMessageKey, hotkeyStatusOk } from '../core/hotkey.js';
import { isoToJalali, jalaliDateKey, parseJalaliDateKey, jalaliToISO } from '../core/jalali.js';
import { addDaysToISO, compareISO, isValidISO, isoToJDN, jdnToISO, weekdayFromJDN, daysBetweenISO } from '../core/civil.js';
import { createHolidayService } from '../core/holidays.js';
import { wallTimeToInstant, wallParts, systemTimeZone, companionClocks, sessionStateAt, nextSessionTransition } from '../core/timezone.js';
import { isSessionException, sessionLabel } from '../core/trading-sessions.js';
import { parseICS, serializeICS, unsupportedExportProperties } from '../core/ics.js';
import { parsePersianText } from '../core/natural-time.js';
import {
  captureReviewEventInput, captureReviewTaskInput
} from '../core/capture-review.js';
import {
  reminderKey, reminderFireState, reminderFireKey, reminderActionToken,
  applyReminderAction, normalizeReminderActionState
} from '../core/reminders.js';
import { buildReminderPlan, serializeReminderPlan } from '../core/reminder-plan.js';
import {
  startFocusSession, pauseFocusSession, resumeFocusSession, endFocusSession, touchFocusSession,
  recoverFocusSession, appendFocusSession, focusElapsedMs, focusDayProgress, focusHistory,
  shouldMuteNotification, normalizeTargetMinutes,
  FOCUS_TARGET_MINUTES_DEFAULT, FOCUS_TARGET_MINUTES_MIN, FOCUS_TARGET_MINUTES_MAX,
  FOCUS_HEARTBEAT_MS
} from '../core/focus.js';
import { createReminderTray } from './reminder-actions.js';
import {
  createDailyStore, dayFolderName, dailyMigrationLedgerEntry, dailyMigrationEntryOf,
  dailySaveErrorKey, dailyRootErrorKey, isPlausibleRoot, DAILY_MIGRATION_KEY
} from '../core/daily-storage.js';

// A theme swap runs one short colour transition (duration mirrored in
// style.css); the class is cleared a little later so the final value is never
// cut off mid-interpolation.
const THEME_SWITCH_MS = 180;
const THEME_SWITCH_CLEAR_MS = THEME_SWITCH_MS + 60;
// View changes inside the full surface share one short entrance animation
// (mirrored in style.css). It is skippable state, never a data change.
const VIEW_TRANSITION_MS = 140;
// A surface request resizes the one native window. The page stays unpainted
// until the host confirms the new box; this bounds the wait if that message is
// lost, so a missing message can never leave the app blank for good.
const SURFACE_SWITCH_TIMEOUT_MS = 400;

// One shape for the storage banners (SHV-03): a labelled action that carries no
// markup, so a banner can never render document content as HTML.
function bannerAction(label, className, dataset, handler) {
  return h('button', { type: 'button', class: className, dataset, onclick: handler }, label);
}

export class ShavinApp {
  constructor(data) {
    this.appVersion = APP_VERSION;
    this.data = upgradeData(data || createDefaultData());
    this.i18n = createI18n(this.data.preferences.uiLocale);
    this.locale = this.i18n.locale;
    this.todayISO = this.localTodayISO();
    this.selectedISO = this.todayISO;
    this.viewMode = 'month';
    // The page search was opened from, so closing it returns there (ADR-019).
    this._viewBeforeSearch = null;
    // The grouped-view popover is transient UI state, never a preference.
    this._viewMenuOpen = false;
    this._viewMenuIndex = -1;
    this.searchQuery = '';
    this.searchFilters = { category: null, priority: null };
    // The task filters are a session view over the day list, not a stored
    // preference: nothing about them reaches the document.
    this.taskFilters = { status: '', priority: '' };
    this._taskFilterLocale = null;
    this.version = 0;
    this.holidayDatasets = [];
    this.holidayLoadIssues = [];
    this.holidays = createHolidayService([]);
    this._dayCache = new Map();
    this._visibleIndex = null;
    this._visibleRange = null;
    // Repaint gates (P3): a tree is rebuilt only when the signature of the
    // state that feeds its DOM changes, so a clock tick, a save or a reminder
    // poll never rebuilds a calendar grid that is already correct.
    this._renderGate = createRenderGate();
    // The dock's fitted font sizes, cached by (text, box width, base size) so a
    // repaint that repeats the same two lines does not re-measure them (P3).
    this._dockLineCache = null;
    this._fired = new Set(this.data.meta?.firedReminders || []);
    // Reminder action state (P5-03): done/later/snooze/reschedule/cancel per
    // reminder instance, kept in `meta` so an action never rewrites the record.
    this._reminderState = normalizeReminderActionState(this.data.meta?.reminderActions);
    this._reminderTray = createReminderTray({
      t: (key, params) => this.t(key, params),
      onAction: (payload) => this.applyReminderAction(payload)
    });
    this._migrationPending = hasPendingMigrationBackup(this.data);
    this._saveDebounced = debounce(() => this.persist(), 350);
    // The daily note editor autosave: one debounced write per day, routed
    // through `setNote`, so it takes exactly the same home decision every other
    // note write takes (the day folder when the host provides the store, the
    // document otherwise) and the note index the derived views read is written
    // in the same step.  A keystroke never becomes one file write (P2).
    this._noteDebounced = debounce((iso, text) => this.setNote(iso, text), 500);
    // The one authoritative home of daily notes and day attachments (P2).  Both
    // surfaces read and write this store, so the visible note and the visible
    // save state agree by construction.
    this.daily = createDailyStore({
      // Support is probed from the host (P2); until it answers with the store's
      // own shape the document's `notes` map stays the home of the text, so a
      // browser build or an older host keeps working exactly as before.
      hostAvailable: () => bridge.hasDailyStorage,
      root: '',
      codec: {
        readNote: (iso) => bridge.dailyReadNote(iso),
        saveNote: (iso, text) => bridge.dailySaveNote(iso, text)
      }
    });
    this._dailyLoaded = new Set();
    this._dailyMigrated = false;
    this._dailyDraftDay = null;
    this._onSaveResult = null;
    this._dirty = false;
    this._changeSeq = 0;
    this._flushPromise = null;
    this._readOnlyReason = this.data.meta?.readOnlyReason || null;
    // Storage safety (SHV-03).  The displayed size is measured on a bounded
    // debounce and after a successful save, never on every keystroke.  A
    // save-failure episode stays visible until the document is persisted again
    // or the user acts on it, and the emergency journal is written once per
    // episode instead of once per failed keystroke.
    this._capacity = null;
    this._capacityDebounced = debounce(() => this.refreshCapacity(), 900);
    // Trash (SHV-05): the view model is a derived query, so it is cached by
    // document version instead of being rebuilt on every paint.
    this._trashCache = null;
    this._trashBusy = false;
    this._saveFailure = nextSaveFailure(null, null);
    this._saveFailureDismissed = false;
    this._emergencyState = null;
    this._emergencySaving = null;
    this._emergencyWrittenSeq = -1;
    this._emergencyWrittenOk = false;
    this._emergencyChecked = null;
    // Settings preview (P7-03): null means the stored preferences are the only
    // value in play.  A preview session holds its own snapshot and draft.
    this._preview = null;
    this._startupNoticeShown = false;
    this._hoverOpen = createHoverOpenMachine({
      delayMs: this.prefs.hoverOpenDelayMs,
      onOpen: (sessionId) => this.openPopupFromHover(sessionId)
    });
    // The opening guard for one hover session: set when the single Popup
    // request is sent, cleared only on host confirmation (or a valid
    // cancellation / genuine failure). It never relies on the optimistic
    // body mode alone, so a delayed host acknowledgement cannot admit a
    // second request for the same session.
    this._hoverOpening = false;
    this._hoverOpeningSession = null;
    this._mode = document.body.dataset.mode || 'dock';
    // Host-owned desktop window state. Fullscreen is a presentation of the full
    // surface, not a fourth mode; maximized is the standard Windows maximize.
    this._fullscreen = false;
    this._maximized = false;
    this._minimized = false;
    this._presentation = 'normal';
    // Whether the host currently holds a caption report for the full window.
    // The report is cleared once on leaving the surface instead of on every
    // resize of the dock or the popup.
    this._chromeReported = false;
    this._lastOpenSource = 'user';
    this._hoverReopenBlocked = false;
    // The host numbers every cursor sample while a hover-opened popup is open
    // (UX-DOCK-01), so a region queued before the popup closed is ignored by
    // the next session instead of arming its dismissal.
    this._hoverRegionSeq = 0;
    this._contextMenuOpen = false;
    this._modalClosing = false;
    this._modalClosedAt = 0;
    // A pointer press on the dock orb only becomes a native window drag after
    // the threshold is crossed; a short press stays a click.
    this._dockDrag = createDockDragTracker({
      thresholdPx: DOCK_DRAG_THRESHOLD_DEFAULT_PX,
      onDragStart: (detail) => this.beginDockDrag(detail)
    });
    // The browser build has no native host to move the window, so it owns the
    // panel box itself through the same snap/undock policy (panel-drag.js).
    this._panelDrag = null;
    this._previewDockBox = null;
    // The host's completion message carries this id, so a late reply cannot
    // reset a gesture that started after it.
    this._dockDragSeq = 0;
    this._activeDockDragId = null;
    this._suppressDockClickUntil = 0;
    this._dismiss = createPopupDismissMachine({
      closeDelayMs: this.prefs.hoverCloseDelayMs,
      onClose: () => this.closePopupFromHover()
    });
    // The inbox composer keeps a half-typed capture in memory and in the
    // `inboxDraftText` preference, so a reload or a window close cannot lose it.
    this._inboxDraft = { text: this.prefs.inboxDraftText || '', kind: INBOX_DEFAULT_KIND };
    // The pre-trade form binds to the newest draft when nothing else is open, so
    // a reload restores a half-written plan without storing a second copy of it.
    this._tradeDraftId = null;
    this._tradeNewDraft = false;
    // The trade report period is view state: it is not a preference and it is
    // never written to the document.
    this._tradeReportPeriod = TRADE_REPORT_DEFAULT_PERIOD;
    // The personal report (P7-05) is a query over the document: its period,
    // anchor and expanded drill panels are session view state, never stored.
    this._reportPeriod = REPORT_DEFAULT_PERIOD;
    this._reportAnchor = this.todayISO;
    this._reportDrill = new Set();
    this._inboxShowDeleted = false;
    // Activity memory (P3-04): the page is derived from the document, so its
    // controls live in memory only — no preference key, no document field and
    // no second history store. The range always ends on the anchor day.
    this._activityDays = ACTIVITY_DEFAULT_DAYS;
    this._activityAnchor = this.todayISO;
    this._activityQuery = '';
    this._activityIncludeDeleted = false;
    this._activityCache = null;
    // Daily review and weekly planning (P5-06): the period and anchor are view
    // state, never a preference; the page is derived from the document.
    this._reviewPeriod = 'day';
    this._reviewAnchor = this.todayISO;
    // Unified exact search (P4-07): the query, the kind filters, the date range
    // and the sort are session view state, never a preference.  The index is
    // derived from the document and dropped on every change, so it can never
    // disagree with what the user just edited.
    this._searchText = '';
    this._searchKinds = [...SEARCH_KINDS];
    this._searchFrom = '';
    this._searchTo = '';
    this._searchSort = 'relevance';
    this._searchIndexCache = null;
    // ADR-018: a derived model whose work is above the synchronous budget is
    // built between slices and cached per document version, so the first paint
    // can show its progress instead of freezing the window.  Nothing here is
    // stored in the document, and the synchronous path below the budget is not
    // cached at all (it stays exactly what it was).
    this._derivedModels = new Map();
    this._derivedRuns = new Map();
    this.chunkedRuns = 0;
    this._quickMenuOpen = false;
    this._quickMenuIndex = -1;
    this._quickMenuIso = this.selectedISO;
    this._quickMenuMode = 'popup';
    this._quickMenuReturnFocus = null;
    // Quick capture (P4-02): the panel is a transient view inside the popup and
    // writes only to the inbox through the same validated path as the composer.
    this._captureOpen = false;
    this._hotkeyState = null;
    // Durable reminder scheduling (P5-04): the host owns the wake-up task and
    // the OS notification state, the UI owns the plan and every delivery.
    this._reminderTimer = null;
    this._reminderSchedulerState = null;
    this._notificationCapability = null;
    this._notificationBlockedShown = false;
    this._lastReminderPlanKey = null;
    // Focus session (P5-05): `focusNow()` is the one clock seam, so a test can
    // drive a whole session without waiting in real time. The deferred counter
    // is per session and never stored.
    this._focusTicker = null;
    this._focusIdeas = 0;
    this._focusMutedKeys = new Set();
    this._focusStaleNotice = false;
    // Backup health (P8-03): the host owns the snapshot; this controller only
    // keeps the last one and repaints the settings line from it.
    this._backupHealth = null;
    // Theme motion: the swap class runs only after the first paint and only
    // when the theme value actually changes.
    this._appliedTheme = null;
    this._themeMotionReady = false;
    this._themeSwitchTimer = null;
    // The mode the page asked the host for, while the native box is still the
    // previous one. Only a host confirmation clears it.
    this._surfaceSwitchTarget = null;
    this._surfaceSwitchTimer = null;
    this._viewMotionTimer = null;
    // The dock hint is painted by the page (SHV-08): a native `title` balloon
    // does not follow the capsule when the host moves or resizes the one
    // window. The machine owns the delay and the invalidation, this class
    // paints the clamped bubble.
    this._dockPointerActive = false;
    this._dockTooltip = createDockTooltipLifecycle({ onChange: () => this.syncDockTooltip() });
  }

  async init() {
    await this.loadHolidayDatasets();
    this.rebuildSystems();
    this.applyDocumentPreferences();
    this.bindEvents();
    bridge.on((type, payload) => this.onBridgeEvent(type, payload));
    // The OS reduced-motion preference can change while the app runs; the
    // native fade has to follow it, not only the stored preference.
    const motionQuery = typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;
    if (motionQuery?.addEventListener) motionQuery.addEventListener('change', () => this.syncMotionToHost());
    let initial;
    try {
      initial = await bridge.initialData;
    } catch (error) {
      // Never continue with the in-memory defaults: the page shows this error
      // instead of silently running (and later saving) an empty document.
      throw new Error(`Initial data was not delivered by the host: ${error?.message || error}`);
    }
    this.data = upgradeData(initial);
    this.i18n = createI18n(this.data.preferences.uiLocale);
    this.locale = this.i18n.locale;
    this.applyDocumentPreferences();
    this._fired = new Set(this.data.meta?.firedReminders || []);
    this._reminderState = normalizeReminderActionState(this.data.meta?.reminderActions);
    this._migrationPending = hasPendingMigrationBackup(this.data);
    this._readOnlyReason = this.data.meta?.readOnlyReason || null;
    this.syncInboxDraftFromDocument();
    this.rebuildSystems();
    this.todayISO = this.localTodayISO();
    this.selectedISO = this.todayISO;
    this.syncViewToSelection();
    this.syncHoverSettings();
    this.applyPin(this.prefs.popupPinSticky ? 'sticky' : 'none');
    this.applyFocusRecovery();
    // The meter is measured once before the first paint, so no surface starts
    // with an empty storage line.
    this.refreshCapacity();
    this.refresh();
    // Trash retention (SHV-05) is the one maintenance point: it runs after the
    // first paint, is idempotent, and writes through the same validated save
    // path as every other change.
    this.runTrashRetention();
    // The note fields are measured in the app font. A webfont that arrives
    // after the first paint would otherwise keep the pre-font height and clip
    // the last line of a wrapped note.
    if (document.fonts?.ready) void document.fonts.ready.then(() => this.fitNoteFields());
    // The first paint is done; a later theme change may animate.
    this._themeMotionReady = true;
    this.startClock();
    this.startFocusTicker();
    this.startReminders();
    const startup = await bridge.startupState();
    if (startup.ok) this.data.preferences.startupEnabled = Boolean(startup.enabled);
    // Reported to the host without blocking the startup save: a host that is
    // still busy must not delay the first write of the document.
    void this.syncHotkeyToHost();
    // The scheduler state is asked for immediately so the settings line is
    // populated before the first reminder poll publishes a plan.
    void this.refreshReminderSchedulerState();
    void this.refreshBackupHealth();
    // The daily store is the home of the notes: its location and availability
    // are read before the first note is written, and the document's own notes
    // are migrated once into their day folders (P2).  Neither step creates a
    // folder: reading the state only reports it, and the migration writes only
    // for days that actually hold a note.
    if (bridge.isHost) {
      // The capability comes first: support decides whether the day folder or
      // the document owns the note text.  Nothing is written by the probe, and
      // a host without the store leaves the document as the one home.
      void bridge.probeDailyStorage().then(async (supported) => {
        if (!supported) return;
        await this.refreshDailyStore();
        await this.migrateDailyNotes();
        // The day folder is the one home of a migrated note, but search, the
        // review, the activity view, the note dot and the counter all read the
        // document's `notes` map: refill that index from the folder store so a
        // note never disappears from the views that show it.
        await this.syncDailyNoteIndex();
        this.refresh();
      });
    }
    this.announceRecoveredState();
    // A journal from a previous run is offered as soon as the host answers.
    // The check never holds up the first write: a slow or silent host would
    // otherwise delay the startup save, and `attemptEmergencySave` waits for
    // this same check before it writes, so a rescue copy is never overwritten.
    this._emergencyChecked = this.checkEmergencyJournal();
    if (!this._emergencyState?.plan?.offer) this.persist({ silent: true });
    if (bridge.isHost) {
      bridge.overlay(false);
      this.syncPinToHost();
    }
  }

  // Recovery must be visible: settings that were reset and a document that was
  // opened read-only both change what the user sees.
  announceRecoveredState() {
    if (this._startupNoticeShown) return;
    this._startupNoticeShown = true;
    if (this._readOnlyReason === 'future-schema') {
      showToast(this.t('futureSchemaReadOnly'), 'error');
      return;
    }
    const issues = this.data.meta?.preferenceIssues;
    if (issues && (issues.invalid?.length || issues.unknown?.length)) {
      showToast(this.t('preferencesRecovered'), 'warning');
    }
  }

  async loadHolidayDatasets() {
    const files = ['data/holidays/ir.json', 'data/holidays/un-observances.json'];
    const loaded = [];
    const issues = [];
    for (const file of files) {
      try {
        const response = await fetch(file, { cache: 'no-store' });
        if (!response.ok) {
          issues.push({ file, reason: `HTTP ${response.status}` });
          continue;
        }
        loaded.push(await response.json());
      } catch {
        // Bundled data may be unavailable in a partial deployment; the app
        // continues with an explicitly empty dataset instead of inventing dates.
        // The failure is kept for the settings surface so the gap stays visible.
        issues.push({ file, reason: 'unreadable' });
      }
    }
    this.holidayDatasets = loaded;
    this.holidayLoadIssues = issues;
    this.holidays = createHolidayService(loaded);
  }

  // The reference zone owns the clock and the "today" boundary, exactly like
  // events, sessions and reminder planning. Using the machine zone here showed
  // two different "today" dates after a time-zone change.
  referenceWallTime(now = new Date()) {
    return wallParts(now, this.prefs.timeZoneId);
  }

  localTodayISO() {
    return this.referenceWallTime().date;
  }

  // While a preview is open the UI reads the draft; the stored document is
  // still untouched until Apply.
  get prefs() { return this._preview ? this._preview.draft : this.data.preferences; }
  get previewActive() { return Boolean(this._preview); }
  // The last measured canonical capacity (SHV-03); the settings surface reads it
  // and repaints from the same value the popup and full surface show.
  get capacity() { return this._capacity; }
  get t() { return this.i18n.t.bind(this.i18n); }
  get system() { return this._system; }
  get secondarySystem() { return this._secondarySystem; }

  // Stored preferences are normalised on load and on every update, so this
  // guard only protects against a document mutated in memory.
  get secondaryCalendarIds() {
    return Array.isArray(this.prefs.secondaryCalendars) ? this.prefs.secondaryCalendars : [];
  }

  rebuildSystems() {
    const options = { provider: this.prefs.hijriProvider, adjust: this.prefs.hijriAdjust };
    this._system = getCalendarSystem(this.prefs.primaryCalendar, options);
    const secondaryId = this.secondaryCalendarIds.find((id) => id !== this.prefs.primaryCalendar) || 'gregorian';
    this._secondarySystem = getCalendarSystem(secondaryId, options);
  }

  systemLabel(id) {
    const system = getCalendarSystem(id, { provider: this.prefs.hijriProvider, adjust: this.prefs.hijriAdjust });
    return this.locale === 'fa' ? system.labelFa : system.labelEn;
  }

  applyDocumentPreferences() {
    document.documentElement.lang = this.locale;
    document.documentElement.dir = this.locale === 'fa' ? 'rtl' : 'ltr';
    document.body.dir = this.locale === 'fa' ? 'rtl' : 'ltr';
    const theme = this.prefs.theme || 'dark';
    // Only a real theme change animates, and only after the first paint: the
    // document the host delivers may differ from the pre-handshake default, so
    // the startup swap must stay instant.
    if (this._themeMotionReady && this._appliedTheme && this._appliedTheme !== theme) {
      this.beginThemeSwitch(this._appliedTheme, theme);
    }
    this._appliedTheme = theme;
    document.body.dataset.theme = theme;
    // Keep the root colour scheme in step with the page theme so native
    // surfaces WebView2 draws outside the CSS (overlay scrollbars, select
    // popups) pick the light palette in the light theme.
    document.documentElement.style.colorScheme = isLightTheme(theme) ? 'light' : 'dark';
    bridge.theme(theme);
    const dockSize = this.prefs.dockSize || 'medium';
    document.body.dataset.dockSize = dockSize;
    // The host owns the native window size, so the persisted scale must be
    // sent on every load and every settings change.
    bridge.dockSize(dockSize);
    // The host also owns edge snapping, so the persisted distance is sent on
    // load and on every settings change.
    bridge.dockSnap(this.prefs.dockSnapDistance);
    this.applyAppearance(theme);
    document.body.classList.toggle('show-week-numbers', Boolean(this.prefs.weekNumbers));
    document.body.classList.toggle('reduced-motion', Boolean(this.prefs.reducedMotion));
    // Turning reduced motion on mid-swap must also drop the running class.
    if (this.prefs.reducedMotion) this.cancelThemeSwitch();
  }

  // Theme switching is the one place a colour transition runs.  The class is
  // added for the swap and removed afterwards, so a normal click, hover or
  // scroll never pays for it.  Reduced motion (stored preference or the OS
  // query) and high contrast keep the instant swap they ask for.
  themeSwitchAnimated(previousTheme, nextTheme) {
    if (previousTheme === 'high-contrast' || nextTheme === 'high-contrast') return false;
    if (this.prefs.reducedMotion) return false;
    if (typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
    return true;
  }

  beginThemeSwitch(previousTheme, nextTheme) {
    if (!this.themeSwitchAnimated(previousTheme, nextTheme)) {
      this.cancelThemeSwitch();
      return false;
    }
    const root = document.documentElement;
    root.classList.add('theme-switching');
    // Force one style recalculation with the class applied, so the browser has
    // a "before" colour to interpolate from when the theme attribute changes
    // in the caller's next statement.
    void getComputedStyle(document.body).color;
    if (this._themeSwitchTimer) clearTimeout(this._themeSwitchTimer);
    this._themeSwitchTimer = setTimeout(() => {
      this._themeSwitchTimer = null;
      root.classList.remove('theme-switching');
    }, THEME_SWITCH_CLEAR_MS);
    return true;
  }

  cancelThemeSwitch() {
    if (this._themeSwitchTimer) {
      clearTimeout(this._themeSwitchTimer);
      this._themeSwitchTimer = null;
    }
    document.documentElement.classList.remove('theme-switching');
  }

  // ---------- surface transitions ----------
  // The dock, the popup and the full surface are three trees of one native
  // window. A mode change moves and resizes that window, so the page must not
  // paint the previous surface in the new box: for the hop it takes the host to
  // resize, a full-height popup in the 88 DIP dock box is an opaque rectangle
  // on the desktop (the reported residue). The app stays transparent until the
  // host confirms the new mode; the browser fallback has no native box, so it
  // switches immediately. A same-mode request is not a resize and is not hidden.
  beginSurfaceSwitch(target) {
    if (!bridge.isHost || this._mode === target) return false;
    this._surfaceSwitchTarget = target;
    document.body.classList.add('surface-switching');
    if (this._surfaceSwitchTimer) clearTimeout(this._surfaceSwitchTimer);
    this._surfaceSwitchTimer = setTimeout(() => {
      this._surfaceSwitchTimer = null;
      this.endSurfaceSwitch(target, { timedOut: true });
    }, SURFACE_SWITCH_TIMEOUT_MS);
    return true;
  }

  endSurfaceSwitch(mode, { timedOut = false } = {}) {
    if (this._surfaceSwitchTarget === null) return false;
    if (mode && mode !== this._surfaceSwitchTarget) return false;
    // The host never confirmed the requested box inside the bound, so the
    // transition genuinely failed. This is a failure detector, not a normal
    // transition: the opening guard is released so a later genuine approach
    // is not locked out forever.
    if (timedOut && this._surfaceSwitchTarget === 'popup' && this._hoverOpening) {
      this.releaseHoverOpening({ confirmed: false });
    }
    this._surfaceSwitchTarget = null;
    if (this._surfaceSwitchTimer) {
      clearTimeout(this._surfaceSwitchTimer);
      this._surfaceSwitchTimer = null;
    }
    document.body.classList.remove('surface-switching');
    // The surface finished its entrance animation while it was hidden; replay
    // it now so the reveal is the short fade the user expects.
    const el = mode === 'popup' ? byId('popupView') : mode === 'full' ? byId('fullView') : null;
    if (el && !el.classList.contains('hidden')) this.restartSurfaceMotion(el);
    return true;
  }

  restartSurfaceMotion(el) {
    if (this.prefs.reducedMotion) return;
    el.style.animation = 'none';
    void el.offsetWidth;
    el.style.animation = '';
  }

  // ---------- view transitions ----------
  // Switching a view inside the full surface is the only place the panel and
  // the calendar stage are rebuilt wholesale. One short opacity/translate
  // entrance marks it without a layout animation; reduced motion and high
  // contrast keep the swap instant.
  viewMotionAnimated() {
    if (this.prefs.reducedMotion) return false;
    if ((document.body.dataset.theme || '') === 'high-contrast') return false;
    return !(typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  beginViewTransition() {
    if (!this.viewMotionAnimated()) return false;
    const surfaces = [byId('calendarStage'), byId('dayPanel')].filter(Boolean);
    for (const el of surfaces) el.classList.remove('view-enter');
    void surfaces[0]?.offsetWidth;
    for (const el of surfaces) el.classList.add('view-enter');
    if (this._viewMotionTimer) clearTimeout(this._viewMotionTimer);
    this._viewMotionTimer = setTimeout(() => {
      this._viewMotionTimer = null;
      for (const el of surfaces) el.classList.remove('view-enter');
    }, VIEW_TRANSITION_MS + 40);
    return true;
  }

  // Appearance (P7-01).  The accent keeps its contrast floor, the font, text
  // size and density are attribute switches on the CSS token layer, and the
  // popup size plus window opacity are host-owned native effects.  High
  // contrast owns its accent and needs an opaque window, so the transparency
  // choice is suspended there instead of undercutting the contrast floor.
  applyAppearance(theme = this.prefs.theme || 'dark') {
    const resolved = resolveAccent(this.prefs.accent, theme);
    const variables = appearanceCssVariables(resolved);
    for (const name of ACCENT_VARIABLES) document.body.style.removeProperty(name);
    document.body.dataset.accent = variables ? 'custom' : 'theme';
    if (variables) {
      for (const [name, value] of Object.entries(variables)) document.body.style.setProperty(name, value);
    }
    document.body.dataset.font = this.prefs.fontFamily || 'auto';
    document.documentElement.dataset.textSize = this.prefs.textSize || 'medium';
    document.documentElement.dataset.density = this.prefs.density || 'comfortable';
    bridge.popupSize(this.prefs.popupSize || 'medium');
    bridge.opacity(theme === 'high-contrast' ? 100 : this.prefs.windowOpacity);
    // Dock idle dimming (SHV-11) is a second, independent control: the host
    // applies it only to the dock surface, and the stored window opacity stays
    // exactly what the user chose. High contrast is decided host-side too, so a
    // themed palette and a forced-colours desktop both keep the dock opaque.
    bridge.dockIdle({
      enabled: this.prefs.dockIdleDimEnabled === true,
      delayMs: this.prefs.dockIdleDelayMs,
      opacity: this.prefs.dockIdleOpacity
    });
    this.syncMotionToHost(theme);
  }

  // The native entrance fade obeys the same rule as the page's transitions.
  // Windows' own reduced-motion setting is read host-side; the stored
  // preference, the OS query and high contrast are decided here.
  syncMotionToHost(theme = this.prefs.theme || 'dark') {
    const osReduced = typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    bridge.motion(Boolean(this.prefs.reducedMotion) || osReduced || theme === 'high-contrast');
  }

  localize(value) {
    return localizeDigits(value, this.locale, this.prefs.numberingSystem);
  }

  dateParts(iso) {
    return this.system.fromJDN(isoToJDN(iso));
  }

  secondaryParts(iso) {
    return this.secondarySystem.fromJDN(isoToJDN(iso));
  }

  secondaryDay(iso) {
    try { return this.secondaryParts(iso).day; } catch { return ''; }
  }

  formatDate(iso) {
    const parts = this.dateParts(iso);
    return `${this.localize(parts.day)} ${this.system.monthName(parts.month, this.locale)} ${this.localize(parts.year)}`;
  }

  formatSecondary(iso) {
    const parts = this.secondaryParts(iso);
    const label = this.locale === 'fa' ? this.secondarySystem.labelFa : this.secondarySystem.labelEn;
    return `${this.localize(parts.year)}/${this.localize(parts.month)}/${this.localize(parts.day)} ${label}`;
  }

  formatSecondaryAll(iso) {
    const options = { provider: this.prefs.hijriProvider, adjust: this.prefs.hijriAdjust };
    return this.secondaryCalendarIds
      .filter((id) => id !== this.prefs.primaryCalendar)
      .map((id) => {
        try {
          const system = getCalendarSystem(id, options);
          const parts = system.fromJDN(isoToJDN(iso));
          const label = this.locale === 'fa' ? system.labelFa : system.labelEn;
          return `${this.localize(parts.year)}/${this.localize(parts.month)}/${this.localize(parts.day)} ${label}`;
        } catch { return ''; }
      })
      .filter(Boolean)
      .join(' · ');
  }

  // The dock circle's two lines (P1): the primary calendar first, in the
  // `11 دی` shape, then the Gregorian reading in the `01 Jan` shape with a
  // zero-padded day.  When the primary calendar already is Gregorian the
  // second line falls back to Jalali, so the circle never repeats itself.
  // The circle has room for a day number and a short month reading only.
  // Persian month names are single short words and paint in full; Latin
  // transliterations (Ordibehesht, September, Muharram) abbreviate to their
  // first three letters, exactly like the Gregorian line's `Sep`.  The full
  // date stays in the accessible name (syncDockChrome), so nothing is lost.
  dockMonthName(system, month) {
    const name = system.monthName(month, this.locale);
    return /^[A-Za-z]/.test(name) ? name.split(' ')[0].slice(0, 3) : name;
  }

  formatDockPrimary(iso) {
    const parts = this.dateParts(iso);
    return `${this.localize(parts.day)} ${this.dockMonthName(this.system, parts.month)}`;
  }

  formatDockGregorian(iso) {
    if (this.prefs.primaryCalendar === 'gregorian') {
      const jalali = getCalendarSystem('jalali');
      const parts = jalali.fromJDN(isoToJDN(iso));
      return `${this.localize(parts.day)} ${this.dockMonthName(jalali, parts.month)}`;
    }
    const gregorian = getCalendarSystem('gregorian');
    const parts = gregorian.fromJDN(isoToJDN(iso));
    return `${this.localize(String(parts.day).padStart(2, '0'))} ${GREGORIAN_MONTH_ABBR_EN[parts.month - 1]}`;
  }

  // The quick panel is today-only (P1): its date lines and its note editor
  // always address the current day, whatever day the full surface selected.
  popupISO() {
    this.todayISO = this.localTodayISO();
    return this.todayISO;
  }

  formatDateTime(iso) {
    if (!iso) return '';
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    return `${this.formatDate(day)} ${this.formatTime(`${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`)}`;
  }

  formatTime(isoTime) {
    if (!isoTime) return '';
    const [h, m] = isoTime.split(':').map(Number);
    if (this.prefs.hourCycle === 'h12') {
      const suffix = this.locale === 'fa' ? (h < 12 ? 'ق.ظ' : 'ب.ظ') : (h < 12 ? 'AM' : 'PM');
      const hour = h % 12 === 0 ? 12 : h % 12;
      return `${this.localize(hour)}:${this.localize(String(m).padStart(2, '0'))} ${suffix}`;
    }
    return `${this.localize(String(h).padStart(2, '0'))}:${this.localize(String(m).padStart(2, '0'))}`;
  }

  weekdayIndex(iso) {
    return weekdayFromJDN(isoToJDN(iso));
  }

  isWeekendWeekday(index) {
    const days = this.prefs.weekendDays?.length ? this.prefs.weekendDays : [5];
    return days.includes(index);
  }

  isWeekend(iso) {
    return this.isWeekendWeekday(this.weekdayIndex(iso));
  }

  weekStartISO(iso) {
    const start = { saturday: 6, sunday: 0, monday: 1 }[this.prefs.firstDayOfWeek] ?? 6;
    const delta = (this.weekdayIndex(iso) - start + 7) % 7;
    return addDaysToISO(iso, -delta);
  }

  noteKey(iso) {
    const { jy, jm, jd } = isoToJalali(iso);
    return jalaliDateKey(jy, jm, jd);
  }

  // ---------- daily notes (P2) ----------
  // The daily storage service is the one source of truth: the ISO day is the
  // note's identity, the text in memory is authoritative until the host
  // confirms a write, and a legacy document note (Jalali key) is only the
  // starting seed until the one controlled migration moves it to its folder.
  getNote(iso) {
    if (this.daily?.available?.() && dayFolderName(iso)) {
      const stored = this.daily.note(iso);
      if (stored) return stored;
    }
    return this.data.notes[this.noteKey(iso)] || '';
  }

  /** The Gregorian ISO day a Jalali note key stands for, or null. */
  dailyIsoForKey(key) {
    try {
      const { jy, jm, jd } = parseJalaliDateKey(key);
      const iso = jalaliToISO(jy, jm, jd);
      return isValidISO(iso) ? iso : null;
    } catch {
      return null;
    }
  }

  /**
   * Remembers a note's text in the document's `notes` map so the derived views
   * (search, review, activity, the day dot, the status counter) can see it.
   *
   * The map is the index, not a second home: when the folder store is the home,
   * the entry exists so the read paths keep working and the text is never
   * edited from here.  When there is no folder store, the same map *is* the
   * home.  One writer, one rule, both cases.
   */
  indexNote(iso, text) {
    const key = this.noteKey(iso);
    const value = String(text ?? '');
    const had = Object.hasOwn(this.data.notes, key);
    if (value.trim()) this.data.notes[key] = value;
    else delete this.data.notes[key];
    const has = Object.hasOwn(this.data.notes, key);
    if (had !== has || (has && this.data.notes[key] !== value)) {
      this._changeSeq += 1;
      this._dirty = true;
      this.invalidate();
    }
    return has;
  }

  /**
   * Refills the in-memory note index from the folder store.
   *
   * The day folder is the one home of a migrated note's text, so the document
   * must not carry a second copy of it — but search, the weekly review, the
   * activity view, the note dot and the note counter all read the document's
   * `notes` map.  This puts every folder-backed note back into that map *in
   * memory only*; `persist()` strips those keys again on the way out, so the
   * file on disk never holds two copies and the views never go blind.
   *
   * Called after the startup probe, after a migration and after a location
   * change.  It writes nothing and creates no folder.
   */
  async syncDailyNoteIndex() {
    if (!this.daily?.available?.()) return 0;
    const result = await bridge.dailyListDays();
    if (!result?.ok || !Array.isArray(result.days)) return 0;
    let indexed = 0;
    for (const day of result.days) {
      const iso = dayFolderName(day?.date);
      if (!iso) continue;
      const text = typeof day?.text === 'string' ? day.text : '';
      if (!text.trim()) continue;
      this.daily.setConfirmed(iso, text);
      // The index entry the derived views read.  `persistableView()` strips it
      // again on the way to disk, so the folder stays the only copy stored.
      this.indexNote(iso, text);
      indexed += 1;
    }
    if (indexed) this.invalidate();
    return indexed;
  }

  /**
   * The document as it may be written to disk: identical to `this.data` except
   * that the notes the folder store owns are left out of the copy, so a note is
   * never stored twice.  The in-memory `this.data` keeps its index entry, so
   * nothing the user sees changes.
   */
  persistableView() {
    // Self-contained on purpose: the persistence contract tests call it on a
    // partial object that stubs only the methods it needs, and this is a leaf.
    if (!this.daily?.available?.()) return this.data;
    const owned = new Set();
    for (const entry of this.daily.noteEntries()) {
      const iso = dayFolderName(entry.iso);
      if (iso) owned.add(this.noteKey(iso));
    }
    if (!owned.size) return this.data;
    const notes = {};
    for (const [key, value] of Object.entries(this.data.notes || {})) {
      if (!owned.has(key)) notes[key] = value;
    }
    return { ...this.data, notes };
  }

  categoryColor(categoryId) {
    return this.data.categories.find((c) => c.id === categoryId)?.color || 'var(--accent)';
  }

  invalidate() {
    this.version += 1;
    this._dayCache.clear();
    this._visibleIndex = null;
    this._searchIndexCache = null;
    // A sliced build describes the document it started on, so a change cancels
    // it instead of letting a stale model land in the cache (ADR-018).
    this.cancelChunkedRuns?.();
    this._derivedModels?.clear();
  }

  /**
   * A derived model, built between slices when the work is above the budget.
   *
   * Returns `{ model, pending, progress }`.  `work` is the number of source
   * records the build walks: below `CHUNK_MIN_WORK_ITEMS` the synchronous
   * builder runs and is not cached, so the existing path is untouched.  Above
   * it the build runs between slices — the first call returns `pending()` as the
   * model with `pending: true`, the finished model is cached for this document
   * version and the surface repaints.  `buildChunked` resolves to
   * `{ aborted, model }`.
   */
  derivedModel(kind, key, { work, build, buildChunked, pending }) {
    const cacheKey = `${kind}:${key}`;
    const cached = this._derivedModels.get(cacheKey);
    if (cached) return { model: cached, pending: false, progress: 1 };
    if (!(work >= CHUNK_MIN_WORK_ITEMS)) return { model: build(), pending: false, progress: 1 };

    let run = this._derivedRuns.get(cacheKey);
    if (!run) {
      this.cancelChunkedRuns(kind);
      const controller = new AbortController();
      run = { kind, controller, progress: 0 };
      this._derivedRuns.set(cacheKey, run);
      this.chunkedRuns += 1;
      buildChunked({
        signal: controller.signal,
        onProgress: (update) => { run.progress = Number.isFinite(update?.ratio) ? update.ratio : run.progress; }
      })
        .then((result) => {
          if (result.aborted || !result.model) return;
          this._rememberDerivedModel(cacheKey, result.model);
          this.paintActiveSurface();
        })
        .catch(() => {
          // A sliced build must never take the page down: the synchronous
          // builder is still available, so it answers this key from now on.
          this._rememberDerivedModel(cacheKey, build());
          this.paintActiveSurface();
        })
        .finally(() => {
          // Only this run's own entry is removed: a newer run for the same key
          // may already have replaced it.
          if (this._derivedRuns.get(cacheKey) === run) this._derivedRuns.delete(cacheKey);
        });
    }
    return { model: pending(), pending: true, progress: run.progress };
  }

  /** Keeps the derived-model cache bounded: one entry per view and version is
   *  the normal case, a minute of live metrics is the worst one. */
  _rememberDerivedModel(key, model) {
    this._derivedModels.set(key, model);
    while (this._derivedModels.size > 8) {
      const oldest = this._derivedModels.keys().next().value;
      this._derivedModels.delete(oldest);
    }
  }

  /** Aborts running sliced builds: one kind, or every kind when none is named. */
  cancelChunkedRuns(kind = null) {
    for (const [key, run] of this._derivedRuns ?? []) {
      if (kind && run.kind !== kind) continue;
      run.controller.abort();
      this._derivedRuns.delete(key);
    }
  }

  /** The fraction of a running sliced build, or 0 when none is running. */
  derivedProgress(kind) {
    for (const run of this._derivedRuns.values()) {
      if (run.kind === kind) return run.progress;
    }
    return 0;
  }

  syncViewToSelection() {
    const parts = this.dateParts(this.selectedISO);
    this.viewYear = parts.year;
    this.viewMonth = parts.month;
  }

  select(iso) {
    this.selectedISO = iso;
    this.syncViewToSelection();
    this.refresh();
  }

  setView(mode) {
    if (!ALL_VIEWS.includes(mode)) return;
    const changed = this.viewMode !== mode;
    // The search page is opened from wherever the reader was, so leaving it can
    // return there instead of dropping them at the month grid.
    if (isSearchView(mode) && !isSearchView(this.viewMode)) this._viewBeforeSearch = this.viewMode;
    this.viewMode = mode;
    if (mode === 'week' || mode === 'day') this.syncViewToSelection();
    // A real view change gets the short entrance; re-rendering the same view
    // (a selection, a save) must not replay it.
    if (changed) this.beginViewTransition();
    document.body.dataset.view = mode;
    this.refresh();
    // Only a view change opens the timeline at the clock; a refresh, a resize or
    // a save never moves the scroll the user set (P2-1).
    if (changed) this.scrollTimelineToNow();
  }

  // Search is a page without a tab and without a menu row (ADR-019): the header
  // control, `0` and Ctrl+F open it, Escape and its own back control return to
  // the page it was opened from.
  openSearchView() {
    if (!isSearchView(this.viewMode)) this._viewBeforeSearch = this.viewMode;
    this.closeViewMenu({ restoreFocus: false });
    this.setView('search');
    // The page is painted synchronously, so the field exists here; the frame
    // hand-off is only the fallback for a sliced repaint.
    const field = byId('searchQuery');
    if (field) field.focus();
    else requestAnimationFrame(() => byId('searchQuery')?.focus());
    return true;
  }

  closeSearchView() {
    if (!isSearchView(this.viewMode)) return false;
    const previous = this._viewBeforeSearch && this._viewBeforeSearch !== 'search'
      ? this._viewBeforeSearch
      : PRIMARY_VIEWS[0];
    this._viewBeforeSearch = null;
    this.setView(previous);
    return true;
  }

  // A day or week timeline opens on the current hour when it shows today. The
  // offset comes from the same PX_PER_HOUR the day column draws with, and the
  // browser clamps it to the real scroll range, so a late hour still shows the
  // clock instead of scrolling past the end of the day.
  scrollTimelineToNow() {
    if (this.viewMode !== 'day' && this.viewMode !== 'week') return false;
    if (this.selectedISO !== this.todayISO) return false;
    const grid = document.querySelector('#calendarStage .time-grid');
    // A hidden surface has no scroll box, so the dock and popup are skipped.
    if (!grid || !grid.getClientRects().length) return false;
    const [hour, minute] = String(this.referenceWallTime().time || '').split(':').map(Number);
    if (!Number.isFinite(hour) || !Number.isFinite(minute)) return false;
    grid.scrollTop = timelineScrollTop(hour * 60 + minute);
    return true;
  }

  today() {
    this.todayISO = this.localTodayISO();
    this.selectedISO = this.todayISO;
    this._reviewAnchor = this.todayISO;
    this._reportAnchor = this.todayISO;
    this.syncViewToSelection();
    this.refresh();
  }

  navigate(delta) {
    // The quick panel is a today-only writing surface: paging keys and wheel
    // gestures there must not drift its date away from today.  Navigation
    // lives on the full surface.
    if (this._mode === 'popup') return;
    // "Now & Next" is always relative to the current instant, the inbox is a
    // flat list and the focus page is a session, so none of them has a period
    // to page through.
    if (this.viewMode === 'nownext' || this.viewMode === 'inbox' || this.viewMode === 'focus' || this.viewMode === 'trades') return;
    // The search page has no period: its result list is the answer, so paging
    // never moves the calendar behind it.
    if (this.viewMode === 'search') return;
    if (this.viewMode === 'review') {
      this.navigateReview(delta);
      return;
    }
    if (this.viewMode === 'reports') {
      this.navigateReport(delta);
      return;
    }
    if (this.viewMode === 'history') {
      // One step is one whole range, and the range never runs past today: the
      // future is not history.
      const today = this.localTodayISO();
      const next = addDaysToISO(this._activityAnchor, delta * this._activityDays);
      this._activityAnchor = compareISO(next, today) > 0 ? today : next;
      this.refresh();
      return;
    }
    if (this.viewMode === 'month' || this.viewMode === 'year') {
      this.navigateMonth(delta * (this.viewMode === 'year' ? 12 : 1));
      return;
    }
    if (this.viewMode === 'week') {
      this.selectedISO = addDaysToISO(this.selectedISO, delta * 7);
      this.syncViewToSelection();
    } else if (this.viewMode === 'day') {
      this.selectedISO = addDaysToISO(this.selectedISO, delta);
      this.syncViewToSelection();
    } else {
      this.selectedISO = addDaysToISO(this.selectedISO, delta * 7);
      this.syncViewToSelection();
    }
    this.refresh();
  }

  dayInfo(iso) {
    const key = `${iso}|${this.version}`;
    if (this._dayCache.has(key)) return this._dayCache.get(key);
    const events = this.eventsForDate(iso);
    const tasks = this.data.tasks.filter((task) => !isRecordDeleted(task) && task.dueDate === iso);
    const holidays = this.prefs.showHolidays
      ? this.holidays.entriesForISO(iso, { preferences: this.prefs, holidays: this.data.holidays, locale: this.locale })
      : [];
    const info = {
      iso,
      events,
      tasks,
      holidays,
      isHoliday: holidays.some((entry) => entry.category === 'official' || entry.category === 'religious'),
      hasNote: Boolean(this.getNote(iso).trim()),
      hasEvent: events.length > 0,
      hasTask: tasks.length > 0
    };
    this._dayCache.set(key, info);
    return info;
  }

  eventsForDate(iso) {
    if (this._visibleIndex) return this._visibleIndex.get(iso) || [];
    // Only an occurrence that starts within its own span before `iso` can still
    // cover it, so a one-day question does not need the full 370-day history.
    const from = addDaysToISO(iso, -maxOccurrenceSpanDays(this.data.events));
    const index = this.buildOccurrenceIndex(from, addDaysToISO(iso, 2));
    return index.get(iso) || [];
  }

  buildOccurrenceIndex(fromISO, toISO) {
    const index = new Map();
    const occurrences = this.occurrencesInRange(fromISO, toISO, { max: 8000 });
    for (const item of occurrences) {
      let cursor = item.occurrence.date;
      const end = item.occurrence.endDate || item.occurrence.date;
      let guard = 0;
      while (compareISO(cursor, end) <= 0 && guard < 400) {
        if (compareISO(cursor, fromISO) >= 0 && compareISO(cursor, toISO) <= 0) {
          if (!index.has(cursor)) index.set(cursor, []);
          index.get(cursor).push(item);
        }
        cursor = addDaysToISO(cursor, 1);
        guard += 1;
      }
    }
    for (const list of index.values()) {
      list.sort((a, b) => Number(b.occurrence.allDay) - Number(a.occurrence.allDay) || String(a.occurrence.time || '').localeCompare(String(b.occurrence.time || '')));
    }
    return index;
  }

  // Read-only input for the "Now & Next" page: the same occurrence expansion
  // every other view uses, plus the task list. Nothing here writes.
  nowNextModel(now = new Date()) {
    const timeZoneId = this.prefs.timeZoneId;
    const today = wallParts(now, timeZoneId).date;
    const occurrences = this.occurrencesInRange(
      addDaysToISO(today, -2),
      addDaysToISO(today, NOW_NEXT_HORIZON_DAYS),
      { max: 4000 }
    );
    return selectNowNext({
      occurrences,
      tasks: this.data.tasks,
      now,
      timeZoneId,
      horizonDays: NOW_NEXT_HORIZON_DAYS
    });
  }

  // The lookback only has to reach the longest occurrence that can still
  // overlap the requested window, capped at the historical 370-day bound. A
  // one-day question (the dock badge, a reminder poll) therefore stops
  // expanding a year of recurrence history it would filter out anyway.
  occurrencesInRange(fromISO, toISO, options = {}) {
    const max = options.max || 5000;
    const lookback = maxOccurrenceSpanDays(this.data.events);
    const out = [];
    for (const event of this.data.events) {
      if (event.status === 'cancelled' || isRecordDeleted(event)) continue;
      if (options.filters?.calendarId && event.calendarId !== options.filters.calendarId) continue;
      if (options.filters?.category && event.category !== options.filters.category) continue;
      if (options.filters?.priority && event.priority !== options.filters.priority) continue;
      if (options.filters?.status && event.status !== options.filters.status) continue;
      if (options.query && !this.eventMatches(event, options.query)) continue;
      const occurrences = expandOccurrences(event, addDaysToISO(fromISO, -lookback), toISO, { maxOccurrences: max });
      for (const occurrence of occurrences) {
        if (compareISO(occurrence.endDate || occurrence.date, fromISO) < 0) continue;
        if (compareISO(occurrence.date, toISO) > 0) continue;
        out.push({ event, occurrence });
      }
      if (out.length > max * 2) break;
    }
    return out
      .sort((a, b) => compareISO(a.occurrence.date, b.occurrence.date) || String(a.occurrence.time || '').localeCompare(String(b.occurrence.time || '')))
      .slice(0, max);
  }

  eventMatches(event, query) {
    const q = String(query || '').toLocaleLowerCase();
    if (!q) return true;
    return [event.title, event.description, event.location, event.url, event.category]
      .filter(Boolean).some((value) => String(value).toLocaleLowerCase().includes(q));
  }

  // The real length of one occurrence, in minutes.  Nothing is rounded up: a
  // 15-minute event is 15 minutes, and the drawing floors only its *height*
  // (MIN_EVENT_HEIGHT_PX), never the duration (P2-3).
  occurrenceDuration(occurrence) {
    if (occurrence.allDay) return 1440;
    const [sh, sm] = (occurrence.time || '00:00').split(':').map(Number);
    const [eh, em] = (occurrence.endTime || occurrence.time || '00:00').split(':').map(Number);
    const diff = (eh * 60 + em) - (sh * 60 + sm);
    if (occurrence.endDate && compareISO(occurrence.endDate, occurrence.date) > 0) {
      return Math.max(0, diff + daysBetweenISO(occurrence.date, occurrence.endDate) * 1440);
    }
    return Math.max(0, diff);
  }

  // ---------- persistence ----------
  persist({ silent = false } = {}) {
    if (!bridge.isReady) {
      // Saving before the host delivered a validated document would overwrite
      // the user's file with the in-memory defaults.
      return { ok: false, error: 'handshake-not-ready' };
    }
    if (this._readOnlyReason) {
      // The file on disk was written by a newer build.  Writing this v3 copy
      // would drop fields this build does not know about, so the document stays
      // read-only and the failure is reported instead of silently downgrading.
      if (!silent) showToast(this.t('futureSchemaReadOnly'), 'error');
      return { ok: false, error: this._readOnlyReason };
    }
    this.data.meta = { ...(this.data.meta || {}), updatedAt: new Date().toISOString(), firedReminders: [...this._fired].slice(-500) };
    // The action map only exists once the user acted on a reminder; a document
    // whose reminders were never touched keeps the key out of its meta block.
    if (this._reminderState && Object.keys(this._reminderState).length) this.data.meta.reminderActions = this._reminderState;
    this._dirty = true;
    // A save only clears the dirty flag when no edit happened while it was in
    // flight; otherwise the newer change would be reported as persisted.
    const seq = this._changeSeq;
    const settle = (result) => {
      if (result?.ok === true) {
        if (this._changeSeq === seq) this._dirty = false;
        this.onSaveSucceeded();
      } else {
        // A rejected or failed save is never presented as saved: the dirty flag
        // stays set and the persistent failure state takes over from the toast.
        this.onSaveFailed({
          code: result?.error === 'timeout' ? 'save-timeout' : 'host-rejected',
          reason: safeFailureReason(result?.error || result?.info || 'save-failed')
        });
      }
      return result;
    };
    try {
      // The local validation/budget check is the one failure the emergency
      // journal exists for: a document over the aggregate storage budget can
      // never be saved normally.
      assertSavableDocument(this.data);
    } catch (error) {
      const failure = this.onSaveFailed({
        code: 'serialize-failed',
        reason: safeFailureReason(error?.message || error)
      });
      return { ok: false, error: failure.reason || 'serialize-failed' };
    }
    const reason = this._migrationPending ? 'migration' : (silent ? 'startup' : 'change');
    let result;
    try {
      // A folder-backed note lives in its day folder; the document carries only
      // an in-memory index entry for the derived views, so it is stripped here.
      // With no folder store the map is the home and is sent unchanged.
      result = bridge.save(this.persistableView ? this.persistableView() : this.data, reason);
    } catch (error) {
      return settle({ ok: false, error: safeFailureReason(error?.message || error) });
    }
    if (result && typeof result.then === 'function') {
      // A rejected save promise is a failed save, not an unhandled rejection.
      return result.then(settle, (error) => settle({ ok: false, error: safeFailureReason(error?.message || error) }));
    }
    return settle(result);
  }

  // ---------- storage safety (SHV-03) ----------
  // The meter reuses the canonical UTF-8 measurement; the caller decides when
  // it runs, so a keystroke never serialises the whole document.
  refreshCapacity() {
    let capacity;
    try {
      capacity = storageCapacity(measureDocumentBytes(this.data));
    } catch {
      // A document that cannot be measured keeps the last known reading instead
      // of showing a zero that would read as "plenty of room".
      return this._capacity;
    }
    this._capacity = capacity;
    this.paintStorageCapacity();
    return capacity;
  }

  capacityText(capacity = this._capacity) {
    if (!capacity) return '';
    const used = (capacity.bytes / (1024 * 1024)).toFixed(1);
    const limit = String(Math.round(capacity.limit / (1024 * 1024)));
    return this.t('storageMeterText', {
      used: this.localize(used),
      limit: this.localize(limit),
      percent: this.localize(String(Math.round(capacity.ratio * 100)))
    });
  }

  capacityAdviceText(capacity = this._capacity) {
    if (!capacity) return '';
    return this.t(capacityAdviceKey(capacity.level));
  }

  paintStorageCapacity() {
    const capacity = this._capacity;
    const text = this.capacityText(capacity);
    const level = capacity?.level || 'ok';
    const state = capacity ? this.t(capacityStateKey(level)) : '';
    const advice = this.capacityAdviceText(capacity);
    for (const id of ['popupStorageState', 'fullStorageState']) {
      const el = byId(id);
      if (!el) continue;
      el.textContent = text;
      el.dataset.level = level;
      el.classList.toggle('is-warning', level === 'warn');
      el.classList.toggle('is-critical', level === 'high' || level === 'critical');
      // The compact line keeps the numbers; the full explanation is the title
      // and the accessible name, so 85%/95% always carry their action.
      const explanation = [state, advice].filter(Boolean).join(' — ');
      el.title = explanation;
      el.setAttribute('aria-label', `${this.t('storageCapacity')}: ${text}${explanation ? ` — ${explanation}` : ''}`);
    }
    const settings = byId('storageCapacity');
    if (settings) replace(settings, this.storageCapacityNodes(capacity));
  }

  storageCapacityNodes(capacity) {
    if (!capacity) return [h('div', { class: 'hint' }, this.t('storageMeterPending'))];
    const level = capacity.level;
    const width = Math.min(100, Math.max(0, capacity.percent));
    return [
      h('div', { class: 'storage-meter-bar', 'aria-hidden': 'true' }, [
        h('span', { class: `storage-meter-fill level-${level}`, style: { width: `${width}%` } })
      ]),
      h('div', { class: 'storage-meter-line' }, [
        h('span', { class: 'storage-meter-text' }, this.capacityText(capacity)),
        h('span', { class: `storage-meter-state level-${level}` }, this.t(capacityStateKey(level)))
      ]),
      h('div', { class: 'hint storage-meter-advice' }, this.capacityAdviceText(capacity)),
      // The Trash estimate sits beside the document meter (SHV-05) so the cost
      // of keeping deleted records visible before the 30-day cleanup.
      h('div', { class: 'hint storage-meter-trash', id: 'storageTrashLine' }, this.trashSummaryText())
    ];
  }

  // ---------- Trash (SHV-05) ----------
  // The Trash is a derived view over the same document: nothing is copied and
  // nothing is stored twice.  Every action below assigns only the arrays a pure
  // planner returned and lets the one validated save path write them.
  openSettingsSection(sectionId = '') {
    openSettings(this, sectionId);
  }

  get trashRetentionEnabled() {
    return this.prefs.trashRetentionEnabled !== false;
  }

  trashModel() {
    const key = [this.version, this.prefs.timeZoneId].join('|');
    if (this._trashCache?.key === key) return this._trashCache.model;
    const model = buildTrashModel({
      events: this.data.events,
      tasks: this.data.tasks,
      trades: this.data.trades,
      inbox: this.data.inbox,
      timeZoneId: this.prefs.timeZoneId,
      now: new Date().toISOString()
    });
    this._trashCache = { key, model };
    return model;
  }

  trashKindLabel(kind) {
    return this.t(TRASH_KIND_LABEL_KEYS[kind] || 'trash');
  }

  trashSizeText(bytes) {
    return this.localize(formatAttachmentSize(bytes));
  }

  trashSummaryText(model = this.trashModel()) {
    return this.t('trashStorageText', {
      n: this.localize(model.counts.total),
      size: this.trashSizeText(model.bytes.total)
    });
  }

  // The Trash lives inside the History page: the surface that already answers
  // "what happened and what was removed", so no second navigation entry.
  openTrash() {
    if (this._mode !== 'full') this.openFull();
    this.setView('history');
    const focusWhenReady = (attempt = 0) => {
      if (byId('trashTitle')) {
        this.focusTrashSection();
        return;
      }
      if (attempt < 20) setTimeout(() => focusWhenReady(attempt + 1), 50);
    };
    focusWhenReady();
  }

  focusTrashSection() {
    const heading = byId('trashTitle');
    if (!heading) return;
    heading.setAttribute('tabindex', '-1');
    heading.focus();
  }

  // A row action can remove its own row, so focus moves to the next row's
  // Restore button and only then to the section heading; keyboard navigation
  // never falls back to the top of the document.
  focusTrashRow(kind, id) {
    const rows = [...document.querySelectorAll('#trashList .trash-row')];
    if (!rows.length) {
      this.focusTrashSection();
      return;
    }
    const index = rows.findIndex((row) => row.dataset.trashKind === kind && row.dataset.trashId === id);
    const target = index >= 0 ? rows[index] : rows[0];
    const button = target?.querySelector('[data-trash-restore]');
    if (button) button.focus();
    else target?.focus();
  }

  setTrashRetention(enabled) {
    this.updatePrefs({ trashRetentionEnabled: Boolean(enabled) });
    this.refresh();
  }

  restoreTrashItem(kind, id) {
    if (this._readOnlyReason) {
      showToast(this.t('futureSchemaReadOnly'), 'error');
      return false;
    }
    const plan = planTrashRestore(this.data, { kind, id }, { now: new Date().toISOString() });
    if (!plan.ok) {
      showToast(this.t(plan.reason === 'missing' ? 'trashRestoreMissing' : 'trashRestoreFailed'), 'error');
      this.refresh();
      return false;
    }
    this.data[plan.section] = plan.records;
    this.scheduleSave();
    this.refresh();
    showToast(this.t('trashRestored', { title: trashTitle(kind, plan.record) }), 'success');
    this.focusTrashRow(kind, id);
    return true;
  }

  async permanentlyDeleteTrashItem(kind, id) {
    if (this._readOnlyReason) {
      showToast(this.t('futureSchemaReadOnly'), 'error');
      return false;
    }
    const item = this.trashModel().items.find((entry) => entry.kind === kind && entry.id === id);
    if (!item) {
      showToast(this.t('trashRestoreMissing'), 'error');
      this.refresh();
      return false;
    }
    const ok = await openConfirm(this, this.t('trashDeleteForeverConfirm', { title: item.title }), {
      title: this.t('trashDeleteForever'),
      okLabel: this.t('trashDeleteForeverOk'),
      danger: true
    });
    if (!ok) return false;
    return this.applyTrashPurge([{ kind, id }], { toastKey: 'trashDeleted', focus: { kind, id } }) > 0;
  }

  async emptyTrash() {
    if (this._readOnlyReason) {
      showToast(this.t('futureSchemaReadOnly'), 'error');
      return false;
    }
    const model = this.trashModel();
    if (!model.counts.total) {
      showToast(this.t('trashEmptyTitle'), 'success');
      return false;
    }
    const n = this.localize(model.counts.total);
    const first = await openConfirm(this, this.t('trashEmptyConfirm', { n }), {
      title: this.t('trashEmptyAction'),
      okLabel: this.t('trashEmptyContinue'),
      danger: true
    });
    if (!first) return false;
    // Emptying the Trash is irreversible and can remove many records at once,
    // so the scope is confirmed a second time with its own wording.
    const second = await openConfirm(this, this.t('trashEmptyConfirmFinal', { n }), {
      title: this.t('trashEmptyAction'),
      okLabel: this.t('trashEmptyFinal'),
      danger: true
    });
    if (!second) return false;
    return this.applyTrashPurge(model.items.map(({ kind, id }) => ({ kind, id })), { toastKey: 'trashEmptied' }) > 0;
  }

  /**
   * The single permanent-removal path.  The document is written first, and a
   * stored attachment file is only offered to the host after that write
   * succeeded; the host then re-checks the persisted document before it deletes
   * anything, so a file a record still references can never be removed here.
   */
  applyTrashPurge(targets, { toastKey = 'trashDeleted', focus = null, silent = false } = {}) {
    const plan = planTrashPurge(this.data, targets);
    if (!plan.ok) {
      if (!silent) showToast(this.t('trashRestoreMissing'), 'error');
      return 0;
    }
    for (const [section, records] of Object.entries(plan.sections)) this.data[section] = records;
    this.invalidate();
    const saved = this.persist();
    const finish = (result) => {
      if (result?.ok && plan.freedStoredIds.length) void this.purgeAttachmentFiles(plan.freedStoredIds);
      if (!silent && plan.orphanCandidates.length) {
        showToast(this.t('trashOrphanCandidates', { n: this.localize(plan.orphanCandidates.length) }), 'warning');
      }
    };
    if (saved && typeof saved.then === 'function') saved.then(finish, () => {});
    else finish(saved);
    this.refresh();
    if (!silent) showToast(this.t(toastKey, { n: this.localize(plan.removed.total) }), 'success');
    if (focus) this.focusTrashRow(focus.kind, focus.id);
    return plan.removed.total;
  }

  async purgeAttachmentFiles(storedIds) {
    if (!bridge.isHost || !storedIds.length) return { ok: false, unsupported: true };
    const result = await bridge.purgeAttachments(storedIds);
    // A retained file is reported, never retried blindly: the host keeps it
    // because the persisted document still references it.
    if (result?.retained?.length) {
      showToast(this.t('trashAttachmentsRetained', { n: this.localize(result.retained.length) }), 'warning');
    }
    return result;
  }

  /**
   * The one maintenance point for the 30-day policy.  It runs at startup, after
   * the first paint, and is idempotent: a second run finds nothing due.  Only
   * counts reach the toast; no title, note or file name is logged.
   */
  runTrashRetention({ announce = false } = {}) {
    if (this._readOnlyReason || !this.trashRetentionEnabled) return 0;
    const plan = planTrashRetention(this.data, {
      now: new Date().toISOString(),
      retentionDays: TRASH_RETENTION_DAYS,
      enabled: true
    });
    if (!plan.due.length) return 0;
    return this.applyTrashPurge(plan.due, { toastKey: 'trashAutoCleaned', silent: !announce });
  }

  onSaveSucceeded() {
    // A successful write is the recovery point: the episode ends, the banner
    // leaves and the displayed size is refreshed from the persisted document.
    if (this._saveFailure.active) {
      this._saveFailure = nextSaveFailure(null, null);
      this._saveFailureDismissed = false;
      this.paintStorageBanners();
    }
    this.refreshCapacity();
  }

  onSaveFailed(failure) {
    const previous = this._saveFailure;
    this._saveFailure = nextSaveFailure(previous, failure);
    this._dirty = true;
    if (this._saveFailure.announce) {
      // One toast and one banner per episode: the next keystrokes only update
      // the reason text, they never announce the same failure again.
      this._saveFailureDismissed = false;
      showToast(this.t('saveFailedBannerTitle'), 'error');
      void this.attemptEmergencySave();
    }
    this.paintStorageBanners();
    return this._saveFailure;
  }

  // The failure banner is body-level, so the same element serves the popup and
  // the full surface.  It is not painted in dock mode (76-100 DIP): the state
  // stays active and the banner appears on the next roomy surface.
  paintStorageBanners() {
    this.paintSaveFailureBanner();
    this.paintEmergencyBanner();
  }

  paintSaveFailureBanner() {
    const banner = byId('storageFailureBanner');
    if (!banner) return;
    const failure = this._saveFailure;
    const roomy = canHostOverlay({ width: window.innerWidth, height: window.innerHeight });
    const visible = Boolean(failure?.active) && !this._saveFailureDismissed && roomy;
    banner.classList.toggle('hidden', !visible);
    if (!visible) return;
    replace(banner, [
      h('div', { class: 'storage-banner-body' }, [
        h('strong', {}, this.t('saveFailedBannerTitle')),
        h('p', {}, this.t('saveFailedBannerBody', { reason: failure.reason || this.t('saveFailedUnknownReason') }))
      ]),
      h('div', { class: 'storage-banner-actions' }, [
        bannerAction(this.t('saveFailedExportMemory'), 'subtle-btn', { storageAction: 'export-unsaved' }, () => { void this.exportUnsavedDocument(); }),
        bannerAction(this.t('saveFailedBackupDisk'), 'subtle-btn', { storageAction: 'backup-saved' }, () => { void this.backupSavedDocument(); }),
        bannerAction(this.t('saveFailedOpenStorage'), 'subtle-btn', { storageAction: 'open-storage' }, () => openSettings(this, 'storage')),
        bannerAction(this.t('saveFailedDismiss'), 'text-btn', { storageAction: 'dismiss' }, () => { void this.dismissSaveFailure(); })
      ])
    ]);
  }

  async dismissSaveFailure() {
    // Dismissal is an explicit user action and never claims the data is saved.
    const ok = await openConfirm(this, this.t('saveFailedDismissConfirm'), {
      title: this.t('saveFailedBannerTitle'), okLabel: this.t('saveFailedDismiss'), danger: true
    });
    if (!ok) return;
    this._saveFailureDismissed = true;
    this.paintSaveFailureBanner();
  }

  // An export of the in-memory document is the copy that contains the unsaved
  // changes, so it is bounded by the emergency cap and labelled as unsaved.
  async exportUnsavedDocument() {
    let content;
    try {
      content = JSON.stringify({
        format: 'shavin-calendar-unsaved',
        exportedAt: new Date().toISOString(),
        note: 'This file contains changes that were not saved to the calendar document.',
        data: this.data
      }, null, 2);
    } catch {
      showToast(this.t('saveFailedExportFailed'), 'error');
      return;
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const result = await bridge.saveFile(`ShavinCalendar-unsaved-${stamp}.json`, content, {
      mime: 'application/json;charset=utf-8',
      unsaved: true
    });
    if (result.ok) showToast(this.t('saveFailedExportDone'), 'success');
    else if (!result.cancelled) showToast(this.transferError(result), 'error');
  }

  // A managed backup covers the last known-good file on disk; it never claims
  // to contain the unsaved changes.
  async backupSavedDocument() {
    const result = await bridge.backupNow();
    if (result.ok) {
      showToast(this.t('saveFailedBackupDone'), 'success');
      void this.refreshBackupHealth();
    } else if (result.error === 'no-data') {
      showToast(this.t('saveFailedBackupUnavailable'), 'warning');
    } else {
      showToast(result.error || this.t('error'), 'error');
    }
  }

  // One journal write per failure episode and at the final shutdown flush.  The
  // envelope carries the whole dirty document, validated for structure and its
  // own bound; nothing here logs or shows record content.
  async attemptEmergencySave() {
    if (this._emergencySaving) return this._emergencySaving;
    if (this._emergencyChecked) {
      try {
        await this._emergencyChecked;
      } catch {
        // A failed startup check must not block the rescue write.
      }
    }
    // A newer journal waiting for the user's decision is the more valuable
    // copy; this session must not overwrite it.
    if (this._emergencyState?.plan?.offer) return { ok: false, error: 'emergency-pending-recovery' };
    // The same change sequence is already journalled: the shutdown flush runs
    // right after the failure that wrote it and must not write it twice.
    if (this._emergencyWrittenOk && this._emergencyWrittenSeq === this._changeSeq) {
      return { ok: true, skipped: true };
    }
    const seq = this._changeSeq;
    this._emergencySaving = (async () => {
      let envelope;
      try {
        // A rescue copy must hold every note the user has, including the ones
        // whose home is a day folder: the journal is written to the app's own
        // data folder and is the last copy before the process ends, so it is
        // the one place a second copy is deliberate.  `this.data` carries the
        // index, which holds every note text.
        envelope = buildEmergencyEnvelope(this.data, { createdAt: new Date().toISOString(), schemaVersion: SCHEMA_VERSION });
      } catch {
        showToast(this.t('emergencySaveFailed'), 'error');
        return { ok: false, error: 'emergency-invalid' };
      }
      const validation = validateEmergencyEnvelope(envelope, { maxBytes: EMERGENCY_MAX_BYTES });
      if (!validation.ok) {
        showToast(this.t('emergencySaveFailed'), 'error');
        return { ok: false, error: validation.reason };
      }
      let result;
      try {
        result = await bridge.saveEmergency(envelope);
      } catch {
        result = { ok: false, error: 'emergency-failed' };
      }
      if (result?.ok) {
        this._emergencyWrittenSeq = seq;
        this._emergencyWrittenOk = true;
        showToast(this.t('emergencySaved'), 'success');
      } else {
        this._emergencyWrittenOk = false;
        showToast(this.t('emergencySaveFailed'), 'error');
      }
      return result;
    })();
    try {
      return await this._emergencySaving;
    } finally {
      this._emergencySaving = null;
    }
  }

  // Startup offer: a valid journal newer than the primary document is the only
  // case that offers recovery.  A corrupt, unsupported or over-bound file is
  // preserved and reported; nothing is applied automatically.
  async checkEmergencyJournal() {
    let status;
    try {
      status = await bridge.emergencyState();
    } catch {
      return null;
    }
    if (!status?.ok || !status.exists) {
      this._emergencyState = null;
      this.paintEmergencyBanner();
      return null;
    }
    const plan = emergencyRecoveryPlan({
      emergency: { exists: true, valid: status.valid, createdAt: status.createdAt, reason: status.reason },
      primary: { exists: Boolean(status.primaryExists), updatedAt: status.primaryUpdatedAt }
    });
    this._emergencyState = { ...status, plan };
    this.paintEmergencyBanner();
    return this._emergencyState;
  }

  emergencyReasonKey(reason) {
    const code = String(reason || '');
    if (code.includes('too-large')) return 'emergencyTooLarge';
    if (code.includes('schema') || code.includes('version')) return 'emergencyUnsupported';
    return 'emergencyCorrupt';
  }

  paintEmergencyBanner() {
    const banner = byId('emergencyRecoveryBanner');
    if (!banner) return;
    const state = this._emergencyState;
    const roomy = canHostOverlay({ width: window.innerWidth, height: window.innerHeight });
    const visible = Boolean(state?.exists) && roomy;
    banner.classList.toggle('hidden', !visible);
    if (!visible) return;
    if (state.plan?.offer) {
      replace(banner, [
        h('div', { class: 'storage-banner-body' }, [
          h('strong', {}, this.t('emergencyRecoveryTitle')),
          h('p', {}, this.t('emergencyRecoveryBody', { time: this.formatEmergencyTime(state.createdAt) }))
        ]),
        h('div', { class: 'storage-banner-actions' }, [
          bannerAction(this.t('emergencyRecover'), 'primary-btn', { emergencyAction: 'recover' }, () => { void this.recoverEmergencyJournal(); }),
          bannerAction(this.t('emergencyDiscard'), 'subtle-btn', { emergencyAction: 'discard' }, () => { void this.discardEmergencyJournal(); })
        ])
      ]);
      return;
    }
    replace(banner, [
      h('div', { class: 'storage-banner-body' }, [
        h('strong', {}, this.t('emergencyPreservedTitle')),
        h('p', {}, `${this.t(this.emergencyReasonKey(state.reason))} ${this.t('emergencyPreserved')}`)
      ]),
      h('div', { class: 'storage-banner-actions' }, [
        bannerAction(this.t('emergencyOpenFolder'), 'subtle-btn', { emergencyAction: 'open-folder' }, () => { void bridge.openDataFolder(); }),
        bannerAction(this.t('emergencyDiscard'), 'subtle-btn', { emergencyAction: 'discard' }, () => { void this.discardEmergencyJournal(); })
      ])
    ]);
  }

  formatEmergencyTime(iso) {
    const parsed = Date.parse(iso || '');
    if (!Number.isFinite(parsed)) return '—';
    const wall = wallParts(new Date(parsed), this.prefs.timeZoneId);
    return `${this.localize(wall.date)} ${this.localize(wall.time)}`;
  }

  async recoverEmergencyJournal() {
    const result = await bridge.recoverEmergency();
    if (!result?.ok || !result.data) {
      showToast(this.t('emergencyRecoverFailed'), 'error');
      return false;
    }
    // The host already created and verified the `pre-recovery` safety backup.
    // The recovered document replaces the live one and is saved through the one
    // normal save path; only that successful save may delete the journal.
    this._emergencyState = null;
    const saved = await this.replaceData(result.data);
    if (saved?.ok === true) {
      await bridge.discardEmergency();
      showToast(this.t('emergencyRecovered'), 'success');
      this.paintEmergencyBanner();
      return true;
    }
    showToast(this.t('emergencyRecoverFailed'), 'error');
    await this.checkEmergencyJournal();
    return false;
  }

  async discardEmergencyJournal() {
    const ok = await openConfirm(this, this.t('emergencyDiscardConfirm'), {
      title: this.t('emergencyDiscard'), okLabel: this.t('emergencyDiscard'), danger: true
    });
    if (!ok) return false;
    const result = await bridge.discardEmergency();
    if (!result?.ok) {
      showToast(this.t('error'), 'error');
      return false;
    }
    this._emergencyState = null;
    this.paintEmergencyBanner();
    showToast(this.t('emergencyDiscarded'), 'success');
    return true;
  }

  async flushForShutdown() {
    // One shared flush: concurrent shutdown requests must not race a second save.
    if (this._flushPromise) return this._flushPromise;
    this._flushPromise = (async () => {
      try {
        // Commit a pending note edit first, through `setNote`, so the same home
        // decision and the same index write happen here as anywhere else.  The
        // call returns a promise (a folder write); it is awaited below through
        // the store's pending days, so the document save is never taken before a
        // folder-backed note has settled.
        this._noteDebounced.flush();
        this._saveDebounced.cancel();
        // A daily note that is still unwritten (a failed write, or a keystroke
        // that had not been flushed yet) is given one last chance here; a
        // failure keeps it in memory and the document save below still reports
        // the honest result.
        for (const day of this.daily?.pendingDays?.() || []) {
          await this.daily.flush(day, { text: this.daily.pendingText(day) ?? '' });
        }
        // A running session writes one last heartbeat at the shutdown instant,
        // so the recovery policy never loses the last heartbeat interval.
        const focusSession = this.focusActive;
        if (focusSession?.state === 'running') {
          this.data.focus.active = touchFocusSession(focusSession, this.focusNow());
          this._dirty = true;
        }
        if (!this._dirty) return true;
        const result = await this.persist();
        if (result?.ok === true) return true;
        // The final flush failed, so the process is about to end with unsaved
        // data: the emergency journal is the last bounded copy of it.  The
        // return value stays false because the primary file was not written.
        await this.attemptEmergencySave();
        return false;
      } finally {
        this._flushPromise = null;
      }
    })();
    return this._flushPromise;
  }

  scheduleSave() {
    this._changeSeq += 1;
    this._dirty = true;
    this.invalidate();
    this._saveDebounced();
    // The meter is a bounded, debounced measurement, never a serialisation per
    // keystroke (SHV-03).
    this._capacityDebounced();
  }

  onBridgeEvent(type, payload) {
    if (type === 'prepare-shutdown') {
      this.flushForShutdown()
        .then((saved) => bridge.shutdownComplete(saved))
        .catch(() => bridge.shutdownComplete(false));
    } else if (type === 'save') {
      const state = payload?.ok ? this.t('saved') : this.t('saveFailed');
      for (const id of ['popupSaveState', 'fullSaveState']) {
        const el = byId(id);
        if (el) el.textContent = state;
      }
      if (payload?.ok) {
        this.onSaveSucceeded();
      } else {
        // The persistent banner owns the failure state; a toast per save would
        // recreate the storm this replaces (SHV-03).
        this.onSaveFailed({ code: 'host-rejected', reason: safeFailureReason(payload?.info || 'save-failed') });
      }
      if (payload?.ok && this._migrationPending) {
        this._migrationPending = false;
        // The host confirmed the verified `pre-migration` backup, so the ledger
        // entry can leave its pending state.  Idempotent by construction.
        this.data = confirmMigrationBackup(this.data);
        this._changeSeq += 1;
        this._dirty = true;
        this._saveDebounced();
      }
    } else if (type === 'warning') {
      // A host warning may carry an i18n key instead of a fixed sentence, so a
      // host-side condition is still localized by the page.
      showToast(payload?.key ? this.t(payload.key) : (payload?.message || this.t('warning')), 'error');
    } else if (type === 'notification-click') {
      if (payload?.date) this.select(payload.date);
      // The payload names the exact record, so a click opens that event or task
      // instead of only the day it belongs to (P5-04 / AC-3).
      const kind = payload?.kind === 'task' ? 'task' : 'event';
      const recordId = payload?.recordId || payload?.eventId || null;
      if (recordId) {
        if (kind === 'task') {
          const task = this.data.tasks.find((item) => item.id === recordId);
          if (task) this.openTask(task);
        } else {
          const event = this.data.events.find((item) => item.id === recordId);
          if (event) this.openEvent(event, null);
        }
      }
      this.openPopup();
    } else if (type === 'reminder-tick') {
      // A scheduled tick, a resume, a clock change or a session unlock asked for
      // an immediate re-check; delivery and dedupe stay in this one place.
      void this.runReminderCheck();
    } else if (type === 'open-settings') {
      openSettings(this);
    } else if (type === 'quick-capture') {
      this.openQuickCapture();
    } else if (type === 'hotkey-state') {
      this.applyHotkeyState(payload);
    } else if (type === 'backup-health') {
      this.applyBackupHealth(payload);
    } else if (type === 'mode') {
      this._hoverOpen.cancel();
      this.render(payload);
    } else if (type === 'host-mode') {
      // The native box is now the one this mode belongs to. Paint it and drop
      // the transparent guard, so the previous surface was never visible at
      // the new size.
      this._hoverOpen.cancel();
      this.render(payload);
      this.endSurfaceSwitch(payload);
    } else if (type === 'window-state') {
      // The host may have replaced the native surface box without a page
      // resize reaching us yet, so the hint's anchor is invalid either way.
      this._dockTooltip.invalidate();
      const previous = this._mode;
      this.applyWindowState(payload);
      if (this._mode !== previous) this.paintActiveSurface();
      this.endSurfaceSwitch(payload?.mode);
    } else if (type === 'dock-drag-end') {
      // A native move can swallow the pointerup, so the host is the authority
      // on when the gesture is over (and whether the window actually moved).
      this.finishDockDrag(payload?.dragId ?? null, payload?.accepted !== false);
    } else if (type === 'hover-pointer-region') {
      this.applyHoverPointerRegion(payload);
    }
  }

  // ---------- event CRUD ----------
  addEvent(date = this.selectedISO, time = '09:00') {
    openEventEditor(this, { date, time });
  }

  // The day panel's reminder quick action (P1): a new event that already
  // carries one reminder row, so the editor opens on exactly the field the
  // action promised.  The reminder is only stored when the event is saved.
  addReminder(date = this.selectedISO, time = '09:00') {
    openEventEditor(this, { date, time, initialReminders: [{ minutesBefore: 15, method: 'popup' }] });
  }

  openEvent(event, occurrence) {
    openEventEditor(this, { event, occurrence });
  }

  saveEvent(payload, { scope = 'series', original, occurrence, editingOccurrence } = {}) {
    if (editingOccurrence && scope === 'occurrence') {
      const masterIndex = this.data.events.findIndex((e) => e.id === original.id);
      if (masterIndex >= 0) {
        const master = this.data.events[masterIndex];
        const override = normalizeEvent({
          ...payload,
          id: `${master.id}_override_${occurrence.date}`,
          uid: `${master.uid}_override_${occurrence.date}`,
          recurrenceId: occurrence.date,
          recurrence: null,
          overrides: []
        });
        master.overrides = (master.overrides || []).filter((item) => String(item.recurrenceId).slice(0, 10) !== occurrence.date);
        master.overrides.push(override);
        master.updatedAt = new Date().toISOString();
        this.data.events[masterIndex] = master;
      }
    } else {
      const index = this.data.events.findIndex((e) => e.id === payload.id);
      if (index >= 0) this.data.events[index] = payload;
      else this.data.events.push(payload);
    }
    this.scheduleSave();
    this.refresh();
    showToast(this.t('eventSaved'), 'success');
  }

  async confirmDeleteEvent(event, occurrence, editingOccurrence) {
    if (!event.recurrence || !occurrence) {
      const ok = await openConfirm(this, this.t('deleteConfirm'), { okLabel: this.t('delete'), danger: true });
      if (ok) this.deleteEvent(event, 'all', occurrence);
      return;
    }
    // The handlers receive the dialog's own close function: the awaiting
    // promise only settles when the dialog closes, so a handler that captured
    // the `modal` binding of an `await` would throw before the choice ran.
    return this.openCustomModal(this.t('deleteSeriesConfirm'), (close) => h('div', {
      class: 'modal-actions',
      style: { flexDirection: 'column', alignItems: 'stretch' }
    }, [
      h('button', { type: 'button', class: 'subtle-btn', onclick: () => { close(); this.deleteEvent(event, 'occurrence', occurrence); } }, this.t('thisOccurrence')),
      h('button', { type: 'button', class: 'subtle-btn', onclick: () => { close(); this.deleteEvent(event, 'future', occurrence); } }, this.t('thisAndFuture')),
      h('button', { type: 'button', class: 'danger-btn', onclick: () => { close(); this.deleteEvent(event, 'all', occurrence); } }, this.t('allSeries'))
    ]));
  }

  openCustomModal(title, buildBody) {
    return new Promise((resolve) => {
      let modal = null;
      const close = () => modal?.close();
      const body = typeof buildBody === 'function' ? buildBody(close) : buildBody;
      modal = openModal(h('div', {}, [h('h3', {}, title), body, h('div', { class: 'modal-actions' }, [
        h('button', { type: 'button', class: 'subtle-btn', onclick: () => { close(); resolve(null); } }, this.t('cancel'))
      ])]), { onClose: () => resolve(null) });
    });
  }

  // One Undo affordance for every record deletion (SHV-04).  The caller keeps
  // the record as it was just before the change, so restoring is exact: the
  // recurrence rule, exdates, overrides, dependencies and attachment
  // references are the stored ones, not a reconstruction.
  showUndoToast(message, restore) {
    showToast(message, '', {
      label: this.t('undoDelete'),
      timeout: UNDO_WINDOW_MS,
      onSelect: () => {
        const restored = restore();
        showToast(this.t(restored === false ? 'recordRestoreMissing' : 'recordRestored'), restored === false ? 'error' : 'success');
      }
    });
  }

  restoreEventSnapshot(snapshot) {
    if (!snapshot?.id) return false;
    const index = this.data.events.findIndex((entry) => entry.id === snapshot.id);
    if (index >= 0) this.data.events[index] = snapshot;
    else this.data.events.push(snapshot);
    this.scheduleSave();
    this.refresh();
    return true;
  }

  deleteEvent(event, scope, occurrence) {
    if (this._readOnlyReason) {
      showToast(this.t('futureSchemaReadOnly'), 'error');
      return false;
    }
    const index = this.data.events.findIndex((e) => e.id === event.id);
    const snapshot = index >= 0 ? JSON.parse(JSON.stringify(this.data.events[index])) : null;
    // Deleting one occurrence is an EXDATE tombstone and "this and future"
    // truncates the rule; neither is a trash operation, so neither removes the
    // series.  Deleting the whole series soft-deletes the master and keeps its
    // overrides in place, so Undo restores the edits too.
    let removeSeries = false;
    if (scope === 'all' || !occurrence) {
      removeSeries = Boolean(snapshot);
    } else if (scope === 'occurrence') {
      const master = this.data.events.find((e) => e.id === event.id);
      if (master) master.exdates = [...new Set([...(master.exdates || []), occurrence.date])];
    } else if (scope === 'future') {
      const master = this.data.events.find((e) => e.id === event.id);
      if (master) {
        if (compareISO(occurrence.date, master.start.date) <= 0) removeSeries = true;
        else master.recurrence = { ...master.recurrence, until: { date: addDaysToISO(occurrence.date, -1) }, count: null };
      }
    }
    if (removeSeries && index >= 0) {
      this.data.events[index] = markRecordDeleted(this.data.events[index]);
    }
    this.scheduleSave();
    this.refresh();
    if (removeSeries) {
      this.showUndoToast(this.t('eventDeleted'), () => this.restoreEventSnapshot(snapshot));
    } else {
      // One occurrence and "this and future" rewrite the rule; they are not a
      // trash operation, so there is nothing to undo (SHV-04).
      showToast(this.t(scope === 'occurrence' ? 'eventOccurrenceRemoved' : 'eventFutureRemoved'), 'success');
    }
    return true;
  }

  duplicateEvent(event) {
    const copy = duplicateEvent(event);
    this.data.events.push(copy);
    this.scheduleSave();
    this.refresh();
    showToast(this.t('eventSaved'), 'success');
  }

  addTask(date = this.selectedISO) {
    openTaskEditor(this, { date });
  }

  openTask(task) {
    openTaskEditor(this, { task });
  }

  saveTask(task) {
    const index = this.data.tasks.findIndex((item) => item.id === task.id);
    if (index >= 0) this.data.tasks[index] = task;
    else this.data.tasks.push(task);
    this.scheduleSave();
    this.refresh();
    showToast(this.t('taskSaved'), 'success');
  }

  // Deleting a task keeps the record and every edge that points at it: the
  // dependency graph is not detached, so Undo restores it exactly and a task
  // that depended on this one shows the dependency as trashed instead of
  // silently losing it (SHV-04).
  deleteTask(task) {
    if (this._readOnlyReason) {
      showToast(this.t('futureSchemaReadOnly'), 'error');
      return false;
    }
    const index = this.data.tasks.findIndex((item) => item.id === task.id);
    if (index < 0) return false;
    const snapshot = JSON.parse(JSON.stringify(this.data.tasks[index]));
    this.data.tasks[index] = markRecordDeleted(this.data.tasks[index]);
    this.scheduleSave();
    this.refresh();
    this.showUndoToast(this.t('taskDeleted'), () => this.restoreTaskSnapshot(snapshot));
    return true;
  }

  restoreTaskSnapshot(snapshot) {
    if (!snapshot?.id) return false;
    const index = this.data.tasks.findIndex((entry) => entry.id === snapshot.id);
    if (index >= 0) this.data.tasks[index] = snapshot;
    else this.data.tasks.push(snapshot);
    this.scheduleSave();
    this.refresh();
    return true;
  }

  toggleTask(task) {
    const target = this.data.tasks.find((item) => item.id === task.id);
    if (!target) return;
    // The checkbox is the quick path between "done" and the open state; every
    // other move goes through the editor's status select.
    const next = taskStatus(target) === 'done' || taskStatus(target) === 'cancelled' ? 'todo' : 'done';
    const index = this.data.tasks.indexOf(target);
    try {
      this.data.tasks[index] = transitionTask(target, next);
    } catch (error) {
      showToast(String(error?.message || error), 'error');
      return;
    }
    this.scheduleSave();
    this.refresh();
  }

  taskEstimateText(minutes) {
    if (minutes >= 60 && minutes % 60 === 0) {
      return this.t('taskEstimateHours', { n: this.localize(minutes / 60) });
    }
    return this.t('taskEstimateMinutes', { n: this.localize(minutes) });
  }

  // The task filters are rebuilt only when the language changes, so a filter
  // that is being used keeps its focus and its open dropdown.
  syncTaskFilters() {
    const statusSelect = byId('taskStatusFilter');
    const prioritySelect = byId('taskPriorityFilter');
    if (!statusSelect || !prioritySelect) return;
    if (this._taskFilterLocale !== this.locale) {
      this._taskFilterLocale = this.locale;
      replace(statusSelect, [
        { value: '', label: this.t('taskFilterAll') },
        { value: 'open', label: this.t('taskFilterOpen') },
        ...TASK_STATUSES.map((status) => ({ value: status, label: this.t(TASK_STATUS_LABEL_KEYS[status]) }))
      ].map((option) => h('option', { value: option.value }, option.label)));
      replace(prioritySelect, [
        { value: '', label: this.t('taskFilterAll') },
        ...PRIORITIES.map((priority) => ({ value: priority, label: this.t(priority) }))
      ].map((option) => h('option', { value: option.value }, option.label)));
    }
    statusSelect.value = this.taskFilters.status;
    prioritySelect.value = this.taskFilters.priority;
    for (const [select, label] of [[statusSelect, 'taskFilterStatus'], [prioritySelect, 'taskFilterPriority']]) {
      select.setAttribute('aria-label', this.t(label));
      select.title = this.t(label);
    }
  }

  taskLinks(task) {
    const links = Array.isArray(task.links) ? task.links : [];
    const badges = [];
    for (const link of links) {
      const event = link.kind === 'event' ? this.data.events.find((item) => item.id === link.id) : null;
      // A link whose record is gone is not drawn; the stored reference stays
      // untouched so a restored import can point at it again.
      if (link.kind === 'event' && (!event || isRecordDeleted(event))) continue;
      const label = link.kind === 'event' ? event.title : link.id;
      badges.push(h('button', {
        type: 'button',
        class: `task-link kind-${link.kind}`,
        title: this.t(link.kind === 'event' ? 'taskLinkEvent' : 'taskLinkNote'),
        onclick: (domEvent) => { domEvent.stopPropagation(); this.openTaskLink(link); }
      }, `${link.kind === 'event' ? '◆' : '✎'} ${label}`));
    }
    return badges.length ? h('span', { class: 'task-links' }, badges) : null;
  }

  openTaskLink(link) {
    if (link.kind === 'event') {
      const event = this.data.events.find((item) => item.id === link.id);
      if (event) this.openEvent(event);
      return;
    }
    try {
      const { jy, jm, jd } = parseJalaliDateKey(link.id);
      this.select(jalaliToISO(jy, jm, jd));
    } catch {
      // A note reference that is not a Jalali day key has nowhere to open.
    }
  }

  // The work state and the postpone count are both derived on render: the list
  // never stores a second copy of what the graph or the due history already says.
  taskStateBadges(task) {
    const work = taskWorkState(task, this.data.tasks);
    const badges = [];
    if (work.state === 'blocked') {
      const names = work.blockedBy
        .map((id) => this.data.tasks.find((item) => item.id === id)?.title)
        .filter(Boolean)
        .join(' · ');
      badges.push(h('span', {
        class: 'task-state blocked',
        dataset: { state: 'blocked' },
        title: this.t('taskBlockedBy', { names })
      }, `⛓ ${this.t('taskBlocked')}`));
    } else if (work.state === 'waiting') {
      badges.push(h('span', {
        class: 'task-state waiting',
        dataset: { state: 'waiting' },
        title: work.waitingReason
      }, `⏳ ${this.t('taskWaiting')}`));
    }
    if (work.trashed.length) {
      const names = work.trashed
        .map((id) => this.data.tasks.find((item) => item.id === id)?.title)
        .filter(Boolean)
        .join(' · ');
      badges.push(h('span', {
        class: 'task-state trashed',
        dataset: { state: 'trashed' },
        title: names || this.t('taskDependencyTrashed')
      }, `🗑 ${this.t('taskDependencyTrashed')}`));
    }
    if (work.missing.length) {
      badges.push(h('span', {
        class: 'task-state missing',
        dataset: { state: 'missing' },
        title: work.missing.join(' · ')
      }, `⚠ ${this.t('taskDependencyMissing')}`));
    }
    const stats = taskPostponeStats(task);
    if (stats.count > 0) {
      badges.push(h('span', {
        class: `task-postpone${isRepeatedlyPostponed(task) ? ' repeated' : ''}`,
        dataset: { count: String(stats.count) },
        title: this.t('taskPostponeTitle', { n: this.localize(stats.count) })
      }, `↻ ${this.localize(stats.count)}`));
    }
    return badges;
  }

  renderTaskItem(task) {
    const status = taskStatus(task);
    const meta = [];
    if (task.dueTime) meta.push(this.formatTime(task.dueTime));
    if (task.estimateMinutes != null) meta.push(this.taskEstimateText(task.estimateMinutes));
    return h('div', {
      class: `task-item${status === 'done' ? ' done' : ''}${status === 'cancelled' ? ' cancelled' : ''}`,
      dataset: { taskId: task.id, status }
    }, [
      h('button', {
        type: 'button',
        class: 'check',
        title: status === 'todo' || status === 'in_progress' ? this.t('done') : this.t('taskReopen'),
        'aria-label': status === 'todo' || status === 'in_progress' ? this.t('done') : this.t('taskReopen'),
        onclick: () => this.toggleTask(task)
      }, status === 'done' ? '✓' : status === 'cancelled' ? '—' : ''),
      h('button', {
        type: 'button',
        class: 'label task-open',
        'aria-label': [task.title, this.t(TASK_STATUS_LABEL_KEYS[status]), task.priority !== 'none' ? this.t(task.priority) : null, ...meta].filter(Boolean).join(this.locale === 'fa' ? '، ' : ', '),
        onclick: () => this.openTask(task)
      }, [
        h('span', { class: 'task-title' }, task.title),
        task.nextAction ? h('span', { class: 'task-next' }, task.nextAction) : null,
        h('span', { class: 'task-meta' }, [
          h('span', { class: `task-status status-${status}` }, this.t(TASK_STATUS_LABEL_KEYS[status])),
          task.priority !== 'none' ? h('span', { class: `task-priority prio-${task.priority}` }, this.t(task.priority)) : null,
          ...this.taskStateBadges(task),
          ...meta.map((text) => h('span', { class: 'task-detail' }, text))
        ]),
        this.taskLinks(task)
      ]),
      h('button', { type: 'button', class: 'del', style: { color: 'var(--red)' }, title: this.t('delete'), 'aria-label': this.t('delete'), onclick: () => this.deleteTask(task) }, [createIcon('trash')])
    ]);
  }

  /**
   * One daily-note change from either editor.  The text is held in memory first
   * (so a failed write can never lose it) and then written to the day's folder
   * through the daily storage service; the document's own notes map is only
   * touched when the host is unavailable and the legacy document is the only
   * store that exists.
   */
  setNote(iso, text) {
    const value = String(text || '');
    const day = dayFolderName(iso);
    if (this.daily?.available?.() && day) {
      // The day folder is the one home of the text.  It is held in memory
      // first, so a failed write can never lose it, and written through the
      // daily storage service; the document's map is updated as the index the
      // derived views read, never as a second home.
      this.daily.draft(day, value);
      this.indexNote(day, value);
      this.paintDailyNoteState(day);
      return this.saveDailyNote(day, value);
    }
    // No folder store (browser build, or a host that predates P2): the
    // document's `notes` map is the home of the text, exactly as before P2.
    // The index write is inline for the same reason as `persistableView`'s:
    // this path is exercised on a partial object by the contract tests.
    const key = this.noteKey(iso);
    if (value.trim()) this.data.notes[key] = value;
    else delete this.data.notes[key];
    this._changeSeq += 1;
    this._dirty = true;
    this.invalidate();
    this._saveDebounced();
    this.renderDock();
    this.renderPopupSummaryOnly();
    return Promise.resolve({ ok: true, document: true });
  }

  /**
   * Writes one day's note through the daily storage service.  Blank text deletes
   * the note and the host applies the documented empty-folder policy; nothing is
   * created for an empty day.  A failure keeps the text in memory, records the
   * code and offers the two ways out (retry, change location).
   */
  async saveDailyNote(iso, text = null) {
    const day = dayFolderName(iso);
    if (!day) return { ok: false, code: 'invalid-date' };
    if (this._readOnlyReason) {
      // The document is read-only (a newer schema), so the store is never
      // written either; the text stays in the editor and in memory.
      this.paintDailyNoteState(day);
      return { ok: false, code: 'unsupported' };
    }
    const value = text === null ? this.getNote(day) : String(text ?? '');
    this.daily.draft(day, value);
    const result = await this.daily.flush(day, { text: value });
    this.paintDailyNoteState(day);
    this.renderDailyStoreState();
    if (!result.ok) {
      showToast(`${this.t('dailySaveFailed')}: ${this.t(dailySaveErrorKey(result.code))}`, 'error');
    }
    return result;
  }

  /** Retries the note whose write failed, so the unsaved text is never lost. */
  async retryDailyNote() {
    const pending = this.daily.pendingDays();
    const day = (this._mode === 'popup' ? this.popupISO() : this.selectedISO);
    const target = this.daily.pendingText(day) !== null ? day : pending[0];
    if (!target) return { ok: true };
    return this.saveDailyNote(target, this.daily.pendingText(target) ?? this.getNote(target));
  }

  /**
   * Loads one day from the store the first time it is shown.  Reading never
   * creates a folder; the answer is either the stored text, an empty note or an
   * error code that keeps the in-memory text untouched.
   */
  async loadDailyNote(iso) {
    const day = dayFolderName(iso);
    if (!day || !this.daily || !bridge.isHost) return;
    if (this._dailyLoaded.has(day)) return;
    this._dailyLoaded.add(day);
    const result = await this.daily.load(day);
    // The note the host confirmed is now authoritative for the day it belongs
    // to, so a newly read note repaints the editor that is showing that day.
    // A failed read keeps whatever is already in the editor: nothing is cleared.
    if (result.ok && result.text) {
      if (this._mode === 'popup') {
        if (day === this.popupISO()) this.renderPopupSummaryOnly();
      } else if (day === this.selectedISO) {
        this.updateNotes();
      }
    }
    this.paintDailyNoteState(day);
  }

  /**
   * After the storage location changed, the notes of the days already read are
   * read again from the new place.  Nothing is written and no folder is created:
   * a day whose new location holds no note comes back empty.
   */
  async reloadDailyNotes() {
    if (!this.daily || !bridge.isHost) return;
    for (const day of this._dailyLoaded) {
      await this.daily.load(day);
      if (this._mode === 'popup') {
        if (day === this.popupISO()) this.renderPopupSummaryOnly();
      } else if (day === this.selectedISO) {
        this.updateNotes();
      }
      this.paintDailyNoteState(day);
    }
    this.renderDailyStoreState();
  }

  /**
   * The one controlled migration of the notes the document already holds.  The
   * host writes and verifies each folder, then answers with the keys it
   * confirmed; only those leave the document, so a failed or unmappable note
   * stays where it was and a later launch cannot import it twice.
   */
  async migrateDailyNotes() {
    if (!this.daily || !bridge.isHost || this._dailyMigrated || this._readOnlyReason) return null;
    this._dailyMigrated = true;
    const entry = dailyMigrationEntryOf(this.data);
    if (entry?.complete) return entry;
    const notes = this.data.notes && typeof this.data.notes === 'object' ? this.data.notes : {};
    const keys = Object.keys(notes).filter((key) => String(notes[key] ?? '').trim());
    if (!keys.length) return null;
    const result = await bridge.dailyMigrateNotes(notes);
    if (!result?.ok) {
      this._dailyMigrated = false;
      return null;
    }
    const migrated = Array.isArray(result.migrated) ? result.migrated : [];
    const present = Array.isArray(result.alreadyPresent) ? result.alreadyPresent : [];
    const conflicts = Array.isArray(result.conflicts) ? result.conflicts : [];
    const failed = Array.isArray(result.failed) ? result.failed : [];
    // A verified key stops being *stored* in the document: the day folder is
    // now its one home.  The text stays in the in-memory index the derived views
    // read (search, review, activity, the day dot, the note counter), which is
    // why this is not simply a delete: the entry changes owner, it does not
    // disappear.  Only a key whose write was verified may move, and a conflict
    // keeps the document's text intact beside the folder's own copy.
    let changed = false;
    for (const key of migrated) {
      const text = this.data.notes[key];
      if (typeof text !== 'string' || !text.trim()) continue;
      const iso = this.dailyIsoForKey(key);
      if (!iso) continue;                      // unreadable key: leave it where it is
      this.daily.setConfirmed(iso, text);      // the folder now owns this text
      changed = true;
    }
    for (const key of present) {
      // Already in its folder from an earlier run; the index entry is refilled
      // by the listing below, so the stale document copy can go.
      if (Object.hasOwn(this.data.notes, key)) {
        delete this.data.notes[key];
        changed = true;
      }
    }
    // The ledger entry records the one import; it is not a schema migration, so
    // the document's schema version is unchanged (ADR-014).
    const ledger = Array.isArray(this.data.meta?.schemaMigrations) ? [...this.data.meta.schemaMigrations] : [];
    const nextEntry = dailyMigrationLedgerEntry({
      total: keys.length,
      migrated: migrated.length,
      preserved: present.length + conflicts.length,
      failed: failed.length
    });
    const index = ledger.findIndex((item) => item && item.key === DAILY_MIGRATION_KEY);
    if (index >= 0) ledger[index] = nextEntry;
    else ledger.push(nextEntry);
    this.data.meta = { ...(this.data.meta || {}), schemaMigrations: ledger };
    changed = true;
    this.daily.setMigration({ done: nextEntry.complete, ...nextEntry });
    if (changed) {
      this._changeSeq += 1;
      this._dirty = true;
      this.invalidate();
      this._saveDebounced();
    }
    this.renderDailyStoreState();
    if (migrated.length) {
      showToast(this.t('dailyMigrationDone', { n: this.localize(migrated.length) }), 'success');
    }
    if (failed.length) {
      showToast(this.t('dailyMigrationPartial', { n: this.localize(failed.length) }), 'warning');
    }
    return nextEntry;
  }

  /** The store state both surfaces show: location, availability, migration. */
  async refreshDailyStore() {
    if (!this.daily || !bridge.isHost) return;
    await this.daily.refreshStatus();
    this.renderDailyStoreState();
  }

  /** Paints the store line in both surfaces without rebuilding the dialog. */
  renderDailyStoreState() {
    const state = this.daily?.state || {};
    const kind = this.daily?.statusKind?.() || 'unknown';
    // The whole row (attach action, retry, save state, location) only means
    // something when the host really provides the day-folder store.  With no
    // store — the browser build, or a host that predates P2 — the row is hidden
    // so the note editor keeps exactly its pre-P2 height: a row that could only
    // answer "unsupported" must not take space above the task filters.
    const rowVisible = this.daily?.available?.() === true;
    for (const row of document.querySelectorAll('.daily-store-row')) row.hidden = !rowVisible;
    for (const id of ['popupDailyStore', 'fullDailyStore']) {
      const el = byId(id);
      if (!el) continue;
      const parts = [];
      if (state.root) parts.push(state.root);
      if (kind === 'ok') parts.push(this.t('dailyStoreReady'));
      else if (kind === 'root-missing') parts.push(this.t('dailyStoreRootMissing'));
      else if (kind === 'drive-missing') parts.push(this.t('dailySaveErrorDriveUnavailable'));
      else if (kind === 'error') parts.push(this.t(dailyRootErrorKey(state.problem || 'settings-unreadable')));
      el.textContent = parts.join(' · ');
      el.dataset.dailyState = kind;
    }
    this.paintDailyRetry();
  }

  /** The save state of one day's note, for both editors. */
  paintDailyNoteState(iso) {
    const day = dayFolderName(iso);
    const state = day ? this.daily?.saveState(day) : null;
    const kind = state?.phase === 'failed' ? 'failed' : (day && this.daily?.pendingText(day) !== null ? 'pending' : (state?.phase === 'saved' ? 'saved' : 'idle'));
    const label = kind === 'failed'
      ? `${this.t('dailySaveFailed')}: ${this.t(dailySaveErrorKey(state?.code))}`
      : kind === 'pending' ? this.t('dailySavePending')
        : kind === 'saved' ? this.t('dailySaved') : this.t('autoSave');
    // The document's own autosave indicator (`popupSaveState`/`fullSaveState`) is
    // written by the save path only; the daily note's state has its own elements,
    // so a note write and a document save never overwrite each other's message.
    for (const id of ['popupDailyNoteState', 'fullDailyNoteState']) {
      const el = byId(id);
      if (!el) continue;
      el.textContent = label;
      el.dataset.dailySave = kind;
    }
    this.paintDailyRetry();
  }

  /** The retry action appears exactly while a day's note is still unsaved. */
  paintDailyRetry() {
    const failed = Boolean(this.daily?.lastError);
    for (const id of ['popupDailyRetry', 'fullDailyRetry']) {
      const el = byId(id);
      if (el) el.hidden = !failed;
    }
  }

  /** Adds one attachment to the day's folder through the native picker. */
  async attachDailyFile() {
    const day = this._mode === 'popup' ? this.popupISO() : this.selectedISO;
    if (!dayFolderName(day) || !bridge.isHost) {
      showToast(this.t('dailySaveErrorUnsupported'), 'error');
      return { ok: false, code: 'unsupported' };
    }
    const result = await bridge.dailyAttachFile(day);
    if (result?.cancelled) return { ok: false, code: 'cancelled' };
    if (result?.ok) {
      showToast(this.t('dailyAttachmentSaved', { name: result.fileName || '' }), 'success');
      this.renderDailyStoreState();
    } else {
      showToast(`${this.t('dailySaveFailed')}: ${this.t(dailySaveErrorKey(result?.error))}`, 'error');
    }
    return result;
  }

  /** Picks the storage root with the native folder dialog. */
  async pickDailyRoot() {
    const result = await bridge.dailyPickRoot();
    if (result?.cancelled) return result;
    if (result?.status) this.daily.applyStatus(result.status);
    this.renderDailyStoreState();
    if (result?.ok) {
      showToast(this.t('dailyRootSaved'), 'success');
      await this.reloadDailyNotes();
    } else if (!result?.unsupported) showToast(`${this.t('dailyRootRejected')}: ${this.t(dailyRootErrorKey(result?.error))}`, 'error');
    return result;
  }

  /** Accepts a typed root; the host validates it with the picker's own rules. */
  async setDailyRoot(path) {
    if (!isPlausibleRoot(path)) {
      showToast(`${this.t('dailyRootRejected')}: ${this.t(dailyRootErrorKey('not-absolute'))}`, 'error');
      return { ok: false, error: 'not-absolute' };
    }
    const result = await bridge.dailySetRoot(path);
    if (result?.status) this.daily.applyStatus(result.status);
    this.renderDailyStoreState();
    if (result?.ok) {
      showToast(this.t('dailyRootSaved'), 'success');
      await this.reloadDailyNotes();
    } else if (!result?.unsupported) showToast(`${this.t('dailyRootRejected')}: ${this.t(dailyRootErrorKey(result?.error))}`, 'error');
    return result;
  }

  async resetDailyRoot() {
    const result = await bridge.dailyResetRoot();
    if (result?.status) this.daily.applyStatus(result.status);
    this.renderDailyStoreState();
    if (result?.ok) {
      showToast(this.t('dailyRootReset'), 'success');
      await this.reloadDailyNotes();
    }
    return result;
  }

  // ---------- preferences ----------
  updatePrefs(patch) {
    if (this._preview) {
      // Preview (P7-03): the draft changes and the UI repaints, but the stored
      // document is not touched and no save is scheduled.  Apply is the only
      // path that persists a preview.
      this._preview = previewPatch(this._preview, patch);
      this.applyPreferenceSideEffects(patch);
      return;
    }
    this.data.preferences = normalizePreferences({ ...this.data.preferences, ...patch });
    this.applyPreferenceSideEffects(patch);
    this.scheduleSave();
  }

  applyPreferenceSideEffects(patch) {
    this.rebuildSystems();
    this.applyDocumentPreferences();
    this.syncHoverSettings();
    if (Object.hasOwn(patch, 'popupPinSticky')) {
      this.applyPin(this.prefs.popupPinSticky ? 'sticky' : 'none');
    }
  }

  syncHoverSettings() {
    this._hoverOpen.setDelay(this.prefs.hoverOpenDelayMs);
    this._dismiss.setDelay(this.prefs.hoverCloseDelayMs);
    if (this.prefs.hoverOpenEnabled === false) this._hoverOpen.cancel();
  }

  setLocale(locale) {
    this.updatePrefs({ uiLocale: locale, numberingSystem: locale === 'en' ? 'latn' : 'arabext' });
    this.i18n.setLocale(locale);
    this.locale = this.i18n.locale;
    this.applyDocumentPreferences();
    this.refresh();
  }

  resetPreference(key) {
    const defaults = defaultPreferences();
    if (!Object.hasOwn(defaults, key)) return false;
    this.updatePrefs({ [key]: defaults[key] });
    return true;
  }

  // ---------- settings preview (P7-03) ----------
  // A preview is a temporary layer: the snapshot is the exact stored state, the
  // draft is what the UI paints, and neither reaches the document before Apply.
  beginSettingsPreview() {
    if (this._preview) return true;
    this._preview = createPreview(this.data.preferences);
    return true;
  }

  cancelSettingsPreview() {
    if (!this._preview) return false;
    this._preview = null;
    // The document was never touched, so repainting from it is the whole
    // rollback; only the derived locale and native window values need a resend.
    this.i18n.setLocale(this.data.preferences.uiLocale);
    this.locale = this.i18n.locale;
    this.applyPreferenceSideEffects({ popupPinSticky: this.data.preferences.popupPinSticky });
    this.refresh();
    return true;
  }

  async commitSettingsPreview() {
    if (!this._preview) return false;
    const changed = previewChanges(this._preview);
    if (!changed.length) {
      this._preview = null;
      return true;
    }
    // Machine-owned registration is deferred to Apply: a preview edit must not
    // change the OS startup entry or the global hotkey before it is committed.
    if (changed.includes('startupEnabled') &&
        this._preview.draft.startupEnabled !== this._preview.snapshot.startupEnabled) {
      const result = await bridge.setStartup(Boolean(this._preview.draft.startupEnabled));
      if (!result.ok && !result.unsupported) {
        showToast(result.error || this.t('error'), 'error');
        return false;
      }
      if (result.unsupported) showToast(this.t('restartRequired'));
    }
    const draft = previewDraft(this._preview);
    this._preview = null;
    this.data.preferences = normalizePreferences(draft);
    this.applyPreferenceSideEffects({ popupPinSticky: this.data.preferences.popupPinSticky });
    if (changed.includes('quickCaptureHotkey') || changed.includes('quickCaptureEnabled')) {
      await this.syncHotkeyToHost();
    }
    this.scheduleSave();
    this.refresh();
    return true;
  }

  // Scoped reset (P7-03): only the appearance controls, never language, time
  // zone, pointer timing or a user-authored list.
  resetAppearance() {
    const defaults = defaultPreferences();
    const patch = {};
    for (const key of APPEARANCE_RESET_KEYS) patch[key] = defaults[key];
    this.updatePrefs(patch);
    return true;
  }

  // ---------- profiles (P7-02) ----------
  // A profile is a look: every path here writes preference keys only and never
  // reads or writes an event, task, note, inbox item or trade.
  activeProfile() {
    return resolveActiveProfile(this.data.preferences);
  }

  profileLabel(profile) {
    if (!profile) return '';
    return this.locale === 'fa' ? profile.name : (profile.nameEn || profile.name);
  }

  savedProfiles() {
    return Array.isArray(this.prefs.profiles) ? this.prefs.profiles : [];
  }

  profileList() {
    return [...BUILTIN_PROFILES, ...this.savedProfiles()];
  }

  applyProfileById(id) {
    if (this._readOnlyReason) {
      showToast(this.t('futureSchemaReadOnly'), 'error');
      return false;
    }
    const result = switchProfile(this.data.preferences, id);
    this.updatePrefs(result.preferences);
    if (result.fellBack) showToast(this.t('profileFallback'), 'warning');
    else showToast(this.t('profileApplied', { name: this.profileLabel(result.profile) }), 'success');
    return true;
  }

  saveCurrentAsProfile({ name, kind } = {}) {
    if (this._readOnlyReason) {
      showToast(this.t('futureSchemaReadOnly'), 'error');
      return false;
    }
    const clean = cleanProfileName(name);
    if (!clean) {
      showToast(this.t('profileNameRequired'), 'error');
      return false;
    }
    const saved = this.savedProfiles();
    if (saved.length >= PROFILE_MAX_COUNT) {
      showToast(this.t('profileLimit', { n: this.localize(PROFILE_MAX_COUNT) }), 'error');
      return false;
    }
    const profile = createProfile({
      id: generateId('usr'),
      name: clean,
      kind,
      preferences: this.prefs,
      now: new Date().toISOString()
    });
    if (!profile) {
      showToast(this.t('profileInvalid'), 'error');
      return false;
    }
    this.updatePrefs({ profiles: [...saved, profile], activeProfileId: profile.id });
    showToast(this.t('profileSavedToast', { name: profile.name }), 'success');
    return true;
  }

  deleteProfileById(id) {
    if (this._readOnlyReason) {
      showToast(this.t('futureSchemaReadOnly'), 'error');
      return false;
    }
    const saved = this.savedProfiles();
    const next = saved.filter((profile) => profile.id !== id);
    if (next.length === saved.length) return false;
    const active = this.activeProfile();
    // Deleting the applied profile drops the look back to the personal preset;
    // the records are untouched, so nothing is lost but the shortcut.
    this.updatePrefs({
      profiles: next,
      activeProfileId: active.profile.id === id ? DEFAULT_PROFILE_ID : this.prefs.activeProfileId
    });
    showToast(this.t('profileDeleted'), 'success');
    return true;
  }

  async exportProfileById(id) {
    const profile = this.profileList().find((item) => item.id === id);
    if (!profile) {
      showToast(this.t('profileInvalid'), 'error');
      return false;
    }
    let content;
    try {
      content = serializeProfile(profile, { exportedAt: new Date().toISOString(), appVersion: APP_VERSION });
    } catch (error) {
      showToast(String(error?.message || error), 'error');
      return false;
    }
    const result = await bridge.saveFile(profileFileName(profile), content, {
      mime: 'application/json;charset=utf-8'
    });
    if (result.ok) showToast(this.t('profileExportSaved'), 'success');
    else if (!result.cancelled) showToast(result.error || this.t('error'), 'error');
    return result.ok === true;
  }

  // An imported profile becomes a new local profile with a fresh id: a shared
  // file can never overwrite an existing profile, and the caller decides when
  // to apply it.
  async importProfile() {
    if (this._readOnlyReason) {
      showToast(this.t('futureSchemaReadOnly'), 'error');
      return null;
    }
    const saved = this.savedProfiles();
    if (saved.length >= PROFILE_MAX_COUNT) {
      showToast(this.t('profileLimit', { n: this.localize(PROFILE_MAX_COUNT) }), 'error');
      return null;
    }
    const picked = await bridge.pickFile({ accept: '.json,application/json', maxBytes: PROFILE_MAX_BYTES });
    if (!picked.ok) {
      if (!picked.cancelled) showToast(picked.error || this.t('error'), 'error');
      return null;
    }
    const parsed = parseProfileExport(picked.content);
    if (!parsed.ok) {
      showToast(this.t(profileErrorKey(parsed.code)), 'error');
      return null;
    }
    const profile = createProfile({
      id: generateId('usr'),
      name: parsed.draft.name,
      kind: parsed.draft.kind,
      preferences: parsed.draft.preferences,
      now: new Date().toISOString()
    });
    if (!profile) {
      showToast(this.t('profileInvalid'), 'error');
      return null;
    }
    this.updatePrefs({ profiles: [...saved, profile] });
    if (parsed.ignored.length) {
      showToast(this.t('profileImportedIgnored', {
        name: profile.name, n: this.localize(parsed.ignored.length)
      }), 'warning');
    } else {
      showToast(this.t('profileImported', { name: profile.name }), 'success');
    }
    return profile;
  }

  resetSettings() {
    if (this._preview) {
      // Reset all is a preview edit like any other; Apply is still the only
      // persist point, so Cancel can undo the reset exactly.
      this.updatePrefs(resetPreferences(this.prefs));
      return true;
    }
    this.data.preferences = resetPreferences(this.data.preferences);
    this.rebuildSystems();
    this.applyDocumentPreferences();
    this.syncHoverSettings();
    this.applyPin('none');
    this.scheduleSave();
    this.refresh();
    return true;
  }

  replaceData(data) {
    // A replaced document owns its preferences; a draft from the old one must
    // never be applied on top of it.
    this._preview = null;
    this.data = upgradeData(data);
    this._readOnlyReason = this.data.meta?.readOnlyReason || null;
    this.syncInboxDraftFromDocument();
    // A replaced document owns its own plans; a stale open-draft id would point
    // at nothing (or at an unrelated plan with the same id).
    this._tradeDraftId = null;
    this._tradeNewDraft = false;
    // An imported or restored document may carry an open session; the same
    // restart policy decides whether it is resumed or closed as stale.
    this.applyFocusRecovery();
    this.rebuildSystems();
    this.applyDocumentPreferences();
    this.invalidate();
    const saved = this.persist();
    this.refresh();
    // The emergency recovery needs the write result: only a persisted document
    // may delete the journal it came from.
    return saved;
  }

  // ---------- import / export ----------
  // A rejected transfer must always be visible: size limits are reported with
  // the limit that applied, never swallowed as a silent no-op.
  transferError(result) {
    const limit = Number(result?.limit);
    if (result?.error === 'too-large' && limit > 0) {
      return this.t('fileTooLarge', { limit: (limit / (1024 * 1024)).toFixed(1).replace(/\.0$/, '') });
    }
    return String(result?.error || this.t('error'));
  }

  async exportJson() {
    let content;
    try {
      content = exportDocument(this.data);
    } catch (error) {
      showToast(String(error?.message || error), 'error');
      return;
    }
    const result = await bridge.saveFile('ShavinCalendar-backup.json', content, { mime: 'application/json;charset=utf-8' });
    if (result.ok) showToast(this.t('saved'), 'success');
    else if (!result.cancelled) showToast(this.transferError(result), 'error');
  }

  async importJson() {
    const picked = await bridge.pickFile({ accept: '.json,application/json', maxBytes: MAX_JSON_IMPORT_BYTES });
    if (!picked.ok) {
      if (!picked.cancelled) showToast(this.transferError(picked), 'error');
      return;
    }
    try {
      if (this.data.events.length || this.data.tasks.length) {
        const backup = await bridge.backupNow();
        if (!backup.ok && backup.error !== 'no-data') {
          showToast(`${this.t('backup')}: ${backup.error || this.t('error')}`, 'error');
          return;
        }
      }
      const { data } = importDocument(picked.content);
      const merged = mergeEvents(this.data, data, 'skip');
      this.scheduleSave();
      this.refresh();
      showToast(`${this.t('imported')}: ${merged.added}`, 'success');
    } catch (error) {
      showToast(String(error?.message || error), 'error');
    }
  }

  async importICS() {
    const picked = await bridge.pickFile({ accept: '.ics,text/calendar', maxBytes: MAX_ICS_IMPORT_BYTES });
    if (!picked.ok) {
      if (!picked.cancelled) showToast(this.transferError(picked), 'error');
      return;
    }
    let parsed;
    // A large file is read between slices with a progress panel and a cancel
    // button, so the window stays responsive; a small one keeps the one-shot
    // parse.  Both produce the same report (ADR-018).
    if (picked.content.length >= CHUNK_MIN_TEXT_BYTES) {
      const progress = openWorkProgress(this, { titleKey: 'importProgressTitle', bodyKey: 'importProgressBody' });
      this.chunkedRuns += 1;
      try {
        const result = await parseICSChunked(picked.content, {
          defaultTimeZone: this.prefs.timeZoneId,
          onProgress: (update) => progress.update(update?.ratio),
          signal: progress.signal
        });
        if (result.aborted) {
          showToast(this.t('importCancelled'), 'subtle');
          return;
        }
        parsed = result.parsed;
      } catch (error) {
        showToast(String(error?.message || error), 'error');
        return;
      } finally {
        progress.close();
      }
    } else {
      try {
        parsed = parseICS(picked.content, { defaultTimeZone: this.prefs.timeZoneId });
      } catch (error) {
        showToast(String(error?.message || error), 'error');
        return;
      }
    }
    openImportPreview(this, parsed, picked.name, async (strategy, calendarId) => {
      if (this.data.events.length || this.data.tasks.length) {
        const backup = await bridge.backupNow();
        if (!backup.ok && backup.error !== 'no-data') {
          showToast(`${this.t('backup')}: ${backup.error || this.t('error')}`, 'error');
          return;
        }
      }
      for (const event of parsed.events) event.calendarId = calendarId || 'personal';
      let result;
      try {
        result = mergeEvents(this.data, { events: parsed.events, tasks: [], notes: {} }, strategy);
      } catch (error) {
        showToast(String(error?.message || error), 'error');
        return;
      }
      this.scheduleSave();
      this.refresh();
      showToast(`${this.t('imported')}: ${result.added} · ${this.t('replaced')}: ${result.replaced} · ${this.t('skipped')}: ${result.skipped}`, 'success');
    });
  }

  async exportICS() {
    // Imported properties outside the supported subset are recorded on the
    // event; the exporter cannot write them, so the user is told instead of
    // losing them without a word (DAT-08).
    // iCalendar has no trash concept, so the export carries the active
    // calendar; a soft-deleted event stays in the JSON document and its Undo.
    const exported = activeRecords(this.data.events);
    const unsupported = unsupportedExportProperties(exported);
    const content = serializeICS(exported, { calendarName: this.t('appName') });
    const result = await bridge.saveFile('ShavinCalendar.ics', content);
    if (!result.ok) {
      if (!result.cancelled) showToast(this.transferError(result), 'error');
    } else if (unsupported.length) {
      showToast(this.t('icsExportUnsupported', { props: unsupported.join(', ') }), 'warning');
    } else {
      showToast(this.t('saved'), 'success');
    }
  }

  // ---------- rendering ----------
  // The dock orb, the popup and the full surface are three trees of which only
  // one is visible. A repaint updates the shared body-level chrome and renders
  // the active surface only; each surface is rendered when its mode becomes
  // active (P8-06 / PERF-01, R-11).
  paintActiveSurface() {
    const plan = renderPlan(this._mode);
    this.syncDockChrome();
    // A repaint rebuilds the active tree, so the timeline would otherwise jump
    // back to the top of the day on every save or background tick.  The
    // reader's position is part of the view: capture it before the tree is
    // replaced and restore it afterwards.  A real view change then opens on the
    // clock (scrollTimelineToNow), which runs after this restore.
    const scroll = this.timelineScroll();
    if (plan.dock) this.renderDock();
    if (plan.popup) this.renderPopup();
    if (plan.full) this.renderFull();
    this.restoreTimelineScroll(scroll);
    // The storage banners are body-level and shared by the popup and the full
    // surface; they are cheap to paint and never re-measure the document.
    this.paintStorageBanners();
    this.paintStorageCapacity();
  }

  timelineScroll() {
    const grid = document.querySelector('#calendarStage .time-grid');
    return grid ? grid.scrollTop : null;
  }

  restoreTimelineScroll(value) {
    if (!Number.isFinite(value) || value <= 0) return false;
    const grid = document.querySelector('#calendarStage .time-grid');
    if (!grid) return false;
    grid.scrollTop = value;
    return true;
  }

  refresh() {
    this.invalidate();
    // A time-zone change (immediate or previewed) moves "today" with the
    // reference clock; recomputing here covers apply, cancel and commit.
    this.todayISO = this.localTodayISO();
    this.applyDocumentPreferences();
    this.applyMode(document.body.dataset.mode || 'dock');
    this.paintActiveSurface();
    this.updateNotes();
    this.updatePanelScrollAffordance();
    this.syncStaticLabels();
    this.syncCaptureLabels();
    this.applyCaptureVisibility();
    this.renderHotkeyState();
  }

  // Both note fields start compact and grow to their CSS max-height. A hidden
  // field is skipped and fitted when its surface becomes active.
  fitNoteFields() {
    fitTextarea(byId('popupNote'));
    fitTextarea(byId('fullNote'));
  }

  // The day panel body stays scrollable, but the bottom fade only appears
  // while there is more content below the fold.
  updatePanelScrollAffordance() {
    const panel = byId('dayPanel');
    const body = byId('dayPanelBody');
    if (!panel || !body) return;
    const scrollable = body.scrollHeight > body.clientHeight + 1;
    panel.classList.toggle('is-scrollable', scrollable);
    panel.classList.toggle('at-end', body.scrollTop + body.clientHeight >= body.scrollHeight - 1);
  }

  applyMode(mode) {
    const next = ['dock', 'popup', 'full'].includes(mode) ? mode : 'dock';
    const previous = this._mode;
    this._mode = next;
    document.body.dataset.mode = next;
    // The popover is a full-surface control: another box must not leave it open
    // over the dock or the popup.
    if (next !== 'full') this.closeViewMenu({ restoreFocus: false });
    // The page paints the surface it is on, so `data-view` is the state a reader
    // (and a test) can read instead of the model.
    document.body.dataset.view = this.viewMode;
    if (next !== 'full') this.applyWindowState({ mode: next, fullscreen: false, maximized: false, minimized: false });
    const map = { dock: byId('dockView'), popup: byId('popupView'), full: byId('fullView') };
    for (const [name, el] of Object.entries(map)) {
      if (el) el.classList.toggle('hidden', name !== next);
    }
    if (next !== 'dock') this._hoverOpen.cancel();
    // A hint belongs to the dock box only: leaving it drops the bubble and any
    // deadline still counting down, so a later transition cannot resurrect it.
    this._dockTooltip.mode(next);
    // Safety net for a gesture whose release the host never reported: the dock
    // is the surface a hover approach starts from, so reaching it again ends
    // any Dragging state instead of locking hover out for the session.
    if (next === 'dock') this._hoverOpen.endDrag();
    if (next !== 'popup' && this._captureOpen) this.closeQuickCapture();
    if (next === 'popup' && previous !== 'popup') {
      this.openPopupSession();
      // The host confirmed the popup box, so the one request this hover
      // session made is complete: the machine is Open and the opening guard
      // is released. A delayed or duplicate confirmation is a no-op.
      this._hoverOpen.confirmOpened();
      this.releaseHoverOpening({ confirmed: true });
    } else if (next !== 'popup' && previous === 'popup') {
      this.closePopupSession();
      // The host confirmed the dock box, so the closing session ends and the
      // next genuine approach may arm again.
      this._hoverOpen.confirmClosed();
      this.releaseHoverOpening({ confirmed: true });
    } else if (this._hoverOpening && next !== 'popup') {
      // The host answered a surface other than the popup this hover session
      // asked for, so the request is genuinely cancelled rather than left
      // holding the guard.
      this.releaseHoverOpening({ confirmed: false });
    }
    byId('dockBtn')?.setAttribute('aria-expanded', String(next !== 'dock'));
    // A notice or reminder card raised while the window was the dock orb waits
    // for a surface that can show it (UI-01).
    if (next !== 'dock') this.flushDeferredOverlays();
    // The full surface is laid out now, so its caption boxes can be measured
    // and reported to the host for native hit testing.
    this.syncWindowChrome();
  }

  // Body-level overlays are clipped by the dock-sized window, so the toast and
  // the reminder tray queue their content and both are flushed here: on a mode
  // change and on the window resize the host performs for that change.
  flushDeferredOverlays() {
    flushPendingToasts();
    this._reminderTray.flush();
  }

  // The host owns the real window flags. The page only paints the controls and
  // exposes the state on <body> so CSS can make the fullscreen surface opaque.
  // The flags only mean something on the full surface: a late message from a
  // previous fullscreen session must not mark the dock or popup as fullscreen.
  applyWindowState(state = {}) {
    const next = normalizeWindowState(state, this._mode);
    // A window-state snapshot carries the host mode as well; apply it when it
    // differs so a lost or reordered mode message cannot leave the page on a
    // surface the native window no longer shows.
    if (next.mode !== this._mode) this.applyMode(next.mode);
    this._fullscreen = next.fullscreen;
    this._maximized = next.maximized;
    this._minimized = next.minimized;
    this._presentation = windowPresentation(next);
    document.body.dataset.fullscreen = this._fullscreen ? 'true' : 'false';
    document.body.dataset.maximized = this._maximized ? 'true' : 'false';
    // Maximized and genuine fullscreen are two different states; the surface
    // reads the name instead of inferring it from the two flags.
    document.body.dataset.presentation = this._presentation;
    this.syncWindowControls();
  }

  // The host answers the full window's non-client hit test from these boxes:
  // the header is the caption (native move, Aero Snap, double-click maximize),
  // the window buttons are real caption buttons (Windows 11 Snap Layouts) and
  // the edges are a resize border. The page owns the layout, so it measures and
  // reports; the host validates the report against the window it is on.
  syncWindowChrome() {
    if (this._mode !== 'full') {
      if (this._chromeReported) {
        this._chromeReported = false;
        bridge.windowChrome(null);
      }
      return;
    }
    const box = (el) => {
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
    };
    this._chromeReported = true;
    bridge.windowChrome(buildWindowChrome({
      mode: 'full',
      width: window.innerWidth,
      height: window.innerHeight,
      drag: box(document.querySelector('.full-head')),
      buttons: {
        minimize: box(byId('fullMinimize')),
        maximize: box(byId('fullMaximize')),
        close: box(byId('fullClose'))
      },
      // Every control the header paints stays a client area inside the native
      // caption, so a search or quick-view click never becomes a window move.
      content: [...document.querySelectorAll('.full-head button')].map(box)
    }));
  }

  syncWindowControls() {
    // A re-render can move or resize the header, so the caption report follows
    // every repaint of the full surface.
    this.syncWindowChrome();
    if (!this.i18n) return;
    const set = (id, key, pressed, icon) => {
      const el = byId(id);
      if (!el) return;
      const label = this.t(key);
      el.title = label;
      el.setAttribute('aria-label', label);
      if (pressed !== undefined) el.setAttribute('aria-pressed', String(Boolean(pressed)));
      if (icon) setIcon(el, icon);
    };
    set('fullFullscreen', this._fullscreen ? 'exitFullscreen' : 'enterFullscreen', this._fullscreen,
      this._fullscreen ? 'exit-fullscreen' : 'fullscreen');
    set('fullMaximize', this._maximized ? 'restoreWindow' : 'maximize', this._maximized,
      this._maximized ? 'restore' : 'maximize');
    set('fullMinimize', 'minimize');
    // Fullscreen already owns the monitor; a maximize control would be a second
    // meaning for the same box, so it is disabled until fullscreen ends.
    const maximize = byId('fullMaximize');
    if (maximize) maximize.disabled = this._fullscreen;
  }

  hoverGate() {
    return {
      mode: document.body.dataset.mode || 'dock',
      enabled: this.prefs.hoverOpenEnabled !== false,
      modalOpen: Boolean(document.querySelector('#modalRoot .modal-backdrop')),
      surfaceSwitching: this._surfaceSwitchTarget !== null,
      opening: this._hoverOpening,
      dragging: Boolean(this._activeDockDragId) || this._dockDrag.dragging
    };
  }

  // Hover opens the popup without activating the window, so typing in the
  // foreground application is not interrupted (R-08). The machine hands the
  // session id with the deadline; it is refused when the gate or the guard
  // is closed, and it returns whether the request was actually sent so the
  // machine can release its pending delay without leaving an opening guard.
  openPopupFromHover(sessionId = null) {
    if (!hoverOpenAllowed(this.hoverGate())) return false;
    // Exactly one request per hover session: the guard is closed before the
    // mode message is posted, so a repeated pointerenter or a late deadline
    // cannot post a second one while the host has not acknowledged yet.
    if (this._hoverOpening) return false;
    this._hoverOpening = true;
    this._hoverOpeningSession = sessionId;
    this.openPopup({ source: 'hover', activate: false });
    return true;
  }

  // Host confirmation or a valid cancellation/failure releases the one
  // opening request. A reply for another session is ignored, and the
  // optimistic body mode is never the sole evidence of confirmation.
  releaseHoverOpening({ confirmed = true } = {}) {
    if (!this._hoverOpening) return false;
    this._hoverOpening = false;
    this._hoverOpeningSession = null;
    if (!confirmed) this._hoverOpen.failOpening();
    return true;
  }

  openPopup({ source = 'user', activate = true } = {}) {
    this._lastOpenSource = source;
    this._hoverOpen.cancel();
    this.beginSurfaceSwitch('popup');
    bridge.mode('popup', { activate, source });
  }

  // The popup and the full surface are the same native window at another box.
  // The page requests the mode through this one place so the transparent
  // surface guard is applied before the host resizes.
  openFull() {
    this.beginSurfaceSwitch('full');
    bridge.mode('full');
  }

  // Returning to the dock shrinks the one window. The page paints the dock
  // first and asks the host to close after that, so the popup/full surface is
  // never painted in the dock-sized box.
  closeToDock() {
    this.beginSurfaceSwitch('dock');
    // A deadline armed before the popup existed must not fire into the closed
    // session, and the closing guard holds until the host confirms the dock
    // box, so a delayed acknowledgement cannot admit a new request.
    this._hoverOpen.cancel();
    this._hoverOpen.beginClosing();
    this.applyMode('dock');
    bridge.close();
  }

  // One pointer position feeds both the click/drag threshold and the portable
  // panel box, so the two cannot disagree about where the gesture is.
  trackDockPointer(event) {
    this._dockDrag.pointerMove({
      x: event.clientX, y: event.clientY, pointerId: event.pointerId, buttons: event.buttons
    });
    if (this._panelDrag) {
      this._panelDrag.pointerMove({
        x: event.clientX, y: event.clientY, pointerId: 1, buttons: event.buttons
      });
    }
  }

  // The host owns the native move; the UI only decides when the gesture is a
  // drag. The portable build has no host, so it moves the dock box itself.
  beginDockDrag(detail = {}) {
    this._hoverOpen.cancel();
    // The orb travels with the pointer, so hover may only arm again after a
    // fresh approach, and the click the browser may synthesize on release must
    // never open the popup. Both are set here, before the host blocks, because
    // the native drag can swallow the pointerup that would otherwise report it.
    this._hoverReopenBlocked = true;
    this._suppressDockClickUntil = Date.now() + DOCK_CLICK_SUPPRESS_MS;
    const dragId = ++this._dockDragSeq;
    this._activeDockDragId = dragId;
    if (bridge.isHost) bridge.drag(dragId);
    else this.beginPreviewDockDrag(detail);
  }

  // The gesture ended: refresh the click window (a native drag can outlast the
  // one set at drag start) and keep hover blocked until a fresh approach.
  afterDockGesture({ drag = false } = {}) {
    this.finishPreviewDockDrag({ drag });
    // The gesture released the pointer, so the machine is no longer Dragging
    // even when the host never reports a drag end for it.
    this._hoverOpen.endDrag();
    if (!drag) return;
    this._activeDockDragId = null;
    this._hoverReopenBlocked = true;
    this._suppressDockClickUntil = Date.now() + DOCK_CLICK_SUPPRESS_MS;
  }

  // The host reports the end of a native move because it can swallow the
  // pointerup that would otherwise end the gesture. The tracker is always
  // released here, so the next press starts from a clean state. A reply for an
  // older gesture is ignored: the id only matches the one still waiting.
  finishDockDrag(dragId = null, accepted = true) {
    if (dragId !== null && dragId !== this._activeDockDragId) return;
    const wasDragging = this._dockDrag.dragging;
    this._dockDrag.reset();
    this.finishPreviewDockDrag({ drag: wasDragging && accepted });
    if (wasDragging) this.afterDockGesture({ drag: true });
    this._activeDockDragId = null;
  }

  // ---------- portable dock panel (browser build only) ----------
  previewWorkArea() {
    const width = window.innerWidth || document.documentElement?.clientWidth || 0;
    const height = window.innerHeight || document.documentElement?.clientHeight || 0;
    return { left: 0, top: 0, right: width, bottom: height };
  }

  // The browser viewport is the whole page, so the dock gets its own
  // window-sized box around the orb; the orb and its badge then travel together
  // exactly like the native dock window.
  beginPreviewDockDrag({ x, y, originX, originY } = {}) {
    const view = byId('dockView');
    const orb = byId('dockBtn');
    if (!view || !orb) return;
    const rect = orb.getBoundingClientRect();
    const width = orb.offsetWidth || rect.width;
    const height = orb.offsetHeight || rect.height;
    // The resting box is the drag origin. The orb never moves under the
    // pointer, so this box stays valid for the whole session; only the first
    // gesture (or a dock-size change) measures the layout box.
    const resting = this._previewDockBox;
    const box = resting && Math.abs(resting.width - width) <= 1 && Math.abs(resting.height - height) <= 1
      ? resting
      : {
        left: rect.left + ((rect.width - width) / 2),
        top: rect.top + ((rect.height - height) / 2),
        width,
        height
      };
    this._previewDockBox = box;
    view.style.position = 'fixed';
    view.style.inset = 'auto';
    this.applyPreviewDockBox(box);
    this._panelDrag = createPanelDrag({
      box,
      workAreas: [this.previewWorkArea()],
      snapDistance: this.prefs.dockSnapDistance,
      thresholdPx: 1,
      onMove: (next) => this.applyPreviewDockBox(next),
      onDrop: (result) => {
        this._previewDockBox = result.box;
        this.applyPreviewDockBox(result.box);
      },
      onCancel: (restored) => {
        this._previewDockBox = restored;
        this.applyPreviewDockBox(restored);
      }
    });
    this._panelDrag.pointerDown({
      x: Number.isFinite(originX) ? originX : x,
      y: Number.isFinite(originY) ? originY : y,
      pointerId: 1
    });
    this._panelDrag.pointerMove({ x, y, pointerId: 1, buttons: 1 });
  }

  applyPreviewDockBox(box) {
    const view = byId('dockView');
    if (!view || !box) return;
    view.style.left = `${Math.round(box.left)}px`;
    view.style.top = `${Math.round(box.top)}px`;
    view.style.width = `${Math.round(box.width)}px`;
    view.style.height = `${Math.round(box.height)}px`;
  }

  finishPreviewDockDrag({ drag = false } = {}) {
    if (!this._panelDrag) return;
    if (drag) this._panelDrag.pointerUp({ pointerId: 1 });
    else this._panelDrag.pointerCancel();
    this._panelDrag = null;
  }

  // A viewport change must not leave the preview dock outside the page.
  clampPreviewDock() {
    if (!this._previewDockBox) return;
    const area = this.previewWorkArea();
    // A resize in the middle of a gesture must clamp the drop against the new
    // viewport, not the box that was captured when the press started.
    this._panelDrag?.setWorkAreas([area]);
    const box = clampPanelBox(this._previewDockBox, area);
    this._previewDockBox = box;
    this.applyPreviewDockBox(box);
  }

  // ---------- popup dismiss (DCK-03/DCK-04) ----------
  inputFocused() {
    const el = document.activeElement;
    if (!el || el === document.body) return false;
    if (el.matches?.('input,textarea,select')) return true;
    return el.isContentEditable === true;
  }

  dismissGate() {
    return {
      pin: this._dismiss.pinned,
      modalOpen: Boolean(document.querySelector('#modalRoot .modal-backdrop')),
      modalClosing: this._modalClosing,
      contextMenuOpen: this._contextMenuOpen,
      inputFocused: this.inputFocused()
    };
  }

  syncDismissSuppression() {
    this._dismiss.setSuppressed(dismissSuppressed(this.dismissGate()));
  }

  // The host can see the real cursor while it travels over the desktop between
  // the dock and the popup, where this page gets no pointer event at all. Only
  // a live hover session accepts a sample; the host numbers every sample, so a
  // region queued before a close cannot arm the next session.
  applyHoverPointerRegion(payload) {
    const seq = Number.isInteger(payload?.seq) ? payload.seq : 0;
    if (seq > 0 && seq <= this._hoverRegionSeq) return false;
    if (seq > 0) this._hoverRegionSeq = seq;
    if (this._mode !== 'popup' || !this._dismiss.open) return false;
    this._dismiss.setPointerRegion(payload?.region);
    return true;
  }

  // The host decides window deactivation, so it needs the pin state to keep a
  // pinned popup open when another application takes focus.
  syncPinToHost() {
    bridge.uiState({ popupPinned: this._dismiss.pinned !== 'none' });
  }

  applyPin(pin) {
    this._dismiss.setPin(pin);
    this.renderPin();
    this.syncDismissSuppression();
    this.syncPinToHost();
  }

  cyclePin() {
    const next = nextPinState(this._dismiss.pinned);
    this.applyPin(next);
    if ((next === 'sticky') !== Boolean(this.prefs.popupPinSticky)) {
      this.data.preferences.popupPinSticky = next === 'sticky';
      this.scheduleSave();
    }
    return next;
  }

  renderPin() {
    const btn = byId('popupPin');
    if (!btn) return;
    const pin = this._dismiss.pinned;
    btn.dataset.pin = pin;
    btn.classList.toggle('pinned', pin !== 'none');
    btn.classList.toggle('sticky', pin === 'sticky');
    btn.setAttribute('aria-pressed', String(pin !== 'none'));
    const label = pin === 'sticky' ? this.t('pinSticky') : pin === 'temp' ? this.t('pinTemp') : this.t('pin');
    btn.setAttribute('aria-label', label);
    btn.setAttribute('title', label);
  }

  openPopupSession() {
    this._dismiss.setPin(this.prefs.popupPinSticky ? 'sticky' : 'none');
    this._contextMenuOpen = false;
    this.closeQuickMenu({ restoreFocus: false });
    this.syncDismissSuppression();
    this._dismiss.opened({ source: this._lastOpenSource });
    // The browser fallback renders the popup over the whole viewport, so the
    // pointer is already inside it and no gap has to be crossed.
    if (!bridge.isHost) this._dismiss.enter();
    this.renderPin();
    this.syncPinToHost();
  }

  closePopupSession() {
    this._dismiss.closed();
    this._dismiss.setPin(this.prefs.popupPinSticky ? 'sticky' : 'none');
    this._contextMenuOpen = false;
    this.closeQuickMenu({ restoreFocus: false });
    this._lastOpenSource = 'user';
    this.renderPin();
    bridge.uiState({ popupPinned: false });
  }

  closePopupFromHover() {
    if (this._mode !== 'popup') return;
    // The pointer may still sit where the orb was, so hover may only reopen
    // after the pointer leaves the orb; otherwise the popup could reopen in a
    // loop right after closing (R-08).
    this._hoverReopenBlocked = true;
    this.closeToDock();
  }

  // Escape, the close button and an explicit dismissal all end the session,
  // including a temporary pin.
  dismissPopup() {
    this._hoverReopenBlocked = false;
    this.closeToDock();
  }

  setContextMenuOpen(open) {
    const next = Boolean(open);
    if (this._contextMenuOpen === next) return;
    this._contextMenuOpen = next;
    this.syncDismissSuppression();
  }

  // ---------- view navigation: five tabs plus the twin button (ADR-019) ----------
  // The twin button names and draws the page it opens, so a reader on a
  // supporting page reads where they are even though no tab carries it.  The
  // menu is rendered from `view-nav.js`, so a hint, an aria-checked state or a
  // digit can never disagree with the tab strip.
  renderViewNav() {
    const button = byId('viewMore');
    if (!button) return;
    const name = this.t(viewLabelKey(this.viewMode));
    setIcon(button.querySelector('.view-more-icon'), VIEW_ICONS[this.viewMode] || 'calendar');
    const text = byId('viewMoreLabel');
    if (text) text.textContent = name;
    // The visible name stays the start of the accessible name (WCAG 2.5.3), and
    // aria-current marks the supporting page no tab can mark as selected.
    button.setAttribute('aria-label', this.t('viewMoreLabel', { view: name }));
    button.setAttribute('title', this.t('viewMoreLabel', { view: name }));
    button.setAttribute('aria-expanded', String(this._viewMenuOpen));
    if (isPrimary(this.viewMode) || isSearchView(this.viewMode)) button.removeAttribute('aria-current');
    else button.setAttribute('aria-current', 'true');
    // The rows are painted with the surface, not on the first open: the menu is
    // the button's aria-controls target, so it is always the full list.
    this.renderViewMenu();
  }

  renderViewMenu() {
    const menu = byId('viewMenu');
    if (!menu) return;
    menu.setAttribute('aria-label', this.t('viewMoreLabel', { view: this.t(viewLabelKey(this.viewMode)) }));
    replace(menu, SECONDARY_GROUPS.map((group) => h('div', {
      class: 'view-menu-group',
      role: 'group',
      'aria-label': this.t(GROUP_LABEL_KEYS[group.id])
    }, [
      h('div', { class: 'view-menu-title', role: 'presentation', 'aria-hidden': 'true' },
        this.t(GROUP_LABEL_KEYS[group.id])),
      ...group.views.map((view) => h('button', {
        type: 'button',
        role: 'menuitemradio',
        tabindex: '-1',
        class: `view-menu-item${view === this.viewMode ? ' active' : ''}`,
        'aria-checked': String(view === this.viewMode),
        // The printed digit is decorative for a screen reader; the shortcut
        // itself is announced from the same table.
        ...(shortcutFor(view) ? { 'aria-keyshortcuts': shortcutFor(view) } : {}),
        dataset: { view },
        onclick: () => this.activateViewMenuItem(view)
      }, [
        h('span', { class: 'view-menu-icon', 'aria-hidden': 'true' }, [createIcon(VIEW_ICONS[view])]),
        h('span', { class: 'view-menu-name' }, this.t(viewLabelKey(view))),
        // Three supporting pages have no digit (the table is unchanged), so an
        // empty key cap is left out rather than drawn as a blank box.
        ...(shortcutFor(view) ? [h('kbd', { class: 'view-menu-key', 'aria-hidden': 'true' }, shortcutFor(view))] : [])
      ]))
    ])));
  }

  openViewMenu() {
    const menu = byId('viewMenu');
    const button = byId('viewMore');
    if (!menu || !button) return false;
    this.renderViewMenu();
    menu.classList.remove('hidden');
    menu.tabIndex = -1;
    const box = menu.getBoundingClientRect();
    const anchor = button.getBoundingClientRect();
    const position = placeViewMenu({
      anchor: { left: anchor.left, right: anchor.right, top: anchor.top, bottom: anchor.bottom },
      width: box.width,
      height: box.height,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      rtl: (document.body.dir || document.documentElement.dir) === 'rtl'
    });
    menu.style.left = `${position.left}px`;
    menu.style.top = `${position.top}px`;
    this._viewMenuOpen = true;
    button.setAttribute('aria-expanded', 'true');
    button.setAttribute('aria-controls', 'viewMenu');
    this.focusViewMenuItem(this.viewMenuStartIndex());
    return true;
  }

  // A radio menu opens on the checked row, or on the first row when the open
  // page is a primary one and no row is checked.
  viewMenuStartIndex() {
    const items = [...(byId('viewMenu')?.querySelectorAll('.view-menu-item') || [])];
    const active = items.findIndex((item) => item.getAttribute('aria-checked') === 'true');
    return active < 0 ? 0 : active;
  }

  focusViewMenuItem(index) {
    const items = [...(byId('viewMenu')?.querySelectorAll('.view-menu-item') || [])];
    if (!items.length) return;
    const next = Math.min(Math.max(Number(index) || 0, 0), items.length - 1);
    this._viewMenuIndex = next;
    items[next].focus();
  }

  closeViewMenu({ restoreFocus = true } = {}) {
    const wasOpen = this._viewMenuOpen;
    this._viewMenuOpen = false;
    this._viewMenuIndex = -1;
    byId('viewMenu')?.classList.add('hidden');
    const button = byId('viewMore');
    button?.setAttribute('aria-expanded', 'false');
    if (wasOpen && restoreFocus) button?.focus();
    return wasOpen;
  }

  toggleViewMenu() {
    return this._viewMenuOpen ? this.closeViewMenu() : this.openViewMenu();
  }

  // A row is one destination: the menu closes with focus back on the twin
  // button, which then names the page the reader landed on.
  activateViewMenuItem(id) {
    this.closeViewMenu();
    this.setView(id);
  }

  // ---------- quick context menu (DCK-06) ----------
  // One context menu for both calendar surfaces; a mode without a day cell
  // (the dock) makes the caller fall back to its own shortcut.
  openQuickMenu(event, iso = this.selectedISO) {
    // The popup and the full surface share one menu, but not one target: the
    // full surface acts on its selected day, while the daily panel is pinned
    // to today (P1) and its menu must neither retarget nor change the full
    // surface's selection behind it. Only a mode without a calendar (dock)
    // or a missing menu falls back to the caller's shortcut.
    const mode = document.body.dataset.mode || 'dock';
    if (mode !== 'popup' && mode !== 'full') return false;
    const menu = byId('quickMenu');
    if (!menu) return false;
    event?.preventDefault?.();
    this._quickMenuReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (mode === 'popup') {
      this._quickMenuIso = this.popupISO();
    } else {
      if (iso && iso !== this.selectedISO) this.select(iso);
      this._quickMenuIso = this.selectedISO;
    }
    this._quickMenuMode = mode;
    this.renderQuickMenu();
    menu.classList.remove('hidden');
    const box = menu.getBoundingClientRect();
    const anchor = this.quickMenuAnchor(event);
    const position = clampMenuBox({
      x: anchor.x, y: anchor.y,
      width: box.width, height: box.height,
      viewportWidth: window.innerWidth, viewportHeight: window.innerHeight,
      rtl: (document.body.dir || document.documentElement.dir) === 'rtl'
    });
    menu.style.left = `${position.left}px`;
    menu.style.top = `${position.top}px`;
    this._quickMenuOpen = true;
    this.setContextMenuOpen(true);
    this.focusQuickMenuItem(0);
    return true;
  }

  // A pointer open anchors at the cursor; a keyboard open (Shift+F10 or the
  // Menu key) anchors below the selected day so the menu never covers it. The
  // anchor is the inline start, so the box grows away from the writing edge.
  quickMenuAnchor(event) {
    const hasPointer = event && Number.isFinite(event.clientX) && Number.isFinite(event.clientY)
      && (event.clientX !== 0 || event.clientY !== 0);
    if (hasPointer) return { x: event.clientX, y: event.clientY };
    const rect = document.querySelector(this.quickMenuFocusSelector())?.getBoundingClientRect?.();
    const rtl = (document.body.dir || document.documentElement.dir) === 'rtl';
    return rect ? { x: rtl ? rect.right : rect.left, y: rect.bottom + 2 } : { x: 0, y: 0 };
  }

  // The selected day is the stable focus target in both surfaces; the popup
  // grid is replaced on every selection, so a detached cell is never reused.
  quickMenuFocusSelector() {
    // The daily panel has no day cells to return focus to; its note editor is
    // the surface's one stable focus target.
    return this._quickMenuMode === 'full'
      ? '.month-view .day.selected, .week-head .col-head.selected, .day-head .col-head.selected'
      : '#popupNote';
  }

  renderQuickMenu() {
    const menu = byId('quickMenu');
    if (!menu) return;
    const items = quickMenuItems({ pinned: this._dismiss.pinned !== 'none', t: this.t, surface: this._quickMenuMode === 'full' ? 'full' : 'popup' });
    menu.setAttribute('aria-label', this.t('quickMenu'));
    replace(menu, items.map((item) => h('button', {
      type: 'button',
      role: 'menuitem',
      tabindex: '-1',
      class: `quick-menu-item${item.separatorBefore ? ' separated' : ''}`,
      dataset: { action: item.id },
      onclick: () => this.activateQuickMenuItem(item.id)
    }, [
      h('span', { class: 'quick-menu-icon', 'aria-hidden': 'true' }, [createIcon(item.icon)]),
      h('span', { class: 'quick-menu-label' }, item.label)
    ])));
  }

  focusQuickMenuItem(index) {
    const items = [...(byId('quickMenu')?.querySelectorAll('.quick-menu-item') || [])];
    if (!items.length) return;
    const next = Math.min(Math.max(Number(index) || 0, 0), items.length - 1);
    this._quickMenuIndex = next;
    items[next].focus();
  }

  closeQuickMenu({ restoreFocus = true } = {}) {
    const wasOpen = this._quickMenuOpen;
    this._quickMenuOpen = false;
    this._quickMenuIndex = -1;
    byId('quickMenu')?.classList.add('hidden');
    if (wasOpen) this.setContextMenuOpen(false);
    if (!restoreFocus || !wasOpen) return;
    // The grid is re-rendered when a day is selected, so the previously focused
    // cell may be gone — and a detached-then-replaced popup cell stays connected
    // while another surface is shown. The selected day of the surface that owns
    // the menu is therefore the target, and the remembered element is only the
    // fallback for a surface without one (agenda, reports, ...).
    const previous = this._quickMenuReturnFocus;
    const target = document.querySelector(this.quickMenuFocusSelector())
      || (previous?.isConnected ? previous : null);
    target?.focus?.();
  }

  activateQuickMenuItem(id) {
    const iso = this._quickMenuIso || this.selectedISO;
    // Opening a modal or closing the popup moves focus on purpose; the pin
    // toggle keeps the user in place, so only that one restores focus.
    this.closeQuickMenu({ restoreFocus: id === 'pin' });
    if (id === 'add-event') this.addEvent(iso);
    else if (id === 'add-task') this.addTask(iso);
    else if (id === 'search') openSearch(this);
    else if (id === 'settings') openSettings(this);
    // A page that talks about storage can open the dialog on that section
    // instead of dropping the reader at the top of the list.
    else if (id === 'pin') this.cyclePin();
    else if (id === 'close') this.dismissPopup();
  }

  // The mini-calendar pages one month per step whatever the full surface view
  // mode is, so the wheel never leaves the popup on a week or year step.
  navigateMonth(delta) {
    const step = Math.sign(Number(delta) || 0);
    if (!step) return;
    const index = this.viewYear * 12 + (this.viewMonth - 1) + step;
    this.viewYear = Math.floor(index / 12);
    this.viewMonth = ((index % 12) + 12) % 12 + 1;
    const days = this.system.daysInMonth(this.viewYear, this.viewMonth);
    const current = this.dateParts(this.selectedISO);
    const day = Math.min(current.day, days);
    this.selectedISO = jdnToISO(this.system.toJDN(this.viewYear, this.viewMonth, day));
    this.refresh();
  }

  // There is no mini-calendar in the daily panel to page through, so the
  // wheel keeps its native behaviour everywhere there: the note editor and
  // the compact event list scroll, and nothing changes the date.

  render(mode) {
    this.applyMode(mode ?? document.body.dataset.mode ?? 'dock');
    this.paintActiveSurface();
    // A mode change is also a resize of the one native window, so the note
    // fields and the panel fade follow the new box.
    this.fitNoteFields();
    this.updatePanelScrollAffordance();
  }

  // Body-level state every mode depends on: the focus ring is a body attribute
  // so the island keeps its size, and the dock button is the control that opens
  // the other surfaces. Both are updated by every repaint, whatever the mode.
  syncDockChrome() {
    const focusSession = this.focusActive;
    document.body.dataset.focus = focusSession ? focusSession.state : 'idle';
    const dockButton = byId('dockBtn');
    if (!dockButton) return;
    const base = this.t('dockOpenToday');
    // The visible text is inside a button whose aria-label wins, so the name
    // carries the full primary date a sighted user would infer from the two
    // short clock-free lines (P1).  A running focus session stays announced.
    const when = this.formatDate(this.todayISO);
    dockButton.setAttribute('aria-label', focusSession
      ? `${base} — ${when} · ${this.t(focusSession.state === 'running' ? 'focusStateRunning' : 'focusStatePaused')}`
      : `${base} — ${when}`);
    // No native `title`: the page paints the hint, so it always matches the
    // live capsule box (SHV-08). A repaint can move the anchor, so an open
    // bubble is placed again instead of keeping the old screen position.
    if (this._dockTooltip.visible) this.syncDockTooltip();
  }

  // ---------- dock hint (SHV-08) ----------
  // Hover-open is a stronger affordance on the same control, so a pointer hint
  // is only offered when that machine is off; keyboard focus never competes
  // with it. Everything the gate needs comes from the one hover gate plus the
  // persisted switch, so the two cannot disagree about the surface.
  dockHintGate(source) {
    const gate = this.hoverGate();
    return dockTooltipGate({
      mode: this._mode,
      modalOpen: gate.modalOpen,
      surfaceSwitching: gate.surfaceSwitching,
      dragging: gate.dragging,
      hoverOpenEnabled: this.prefs.hoverOpenEnabled !== false,
      hoverOpening: Boolean(this._hoverOpening),
      source
    });
  }

  syncDockTooltip() {
    const el = byId('dockTooltip');
    if (!el) return;
    if (!this._dockTooltip.visible) {
      el.classList.add('hidden');
      return;
    }
    el.textContent = this.t('openCalendar');
    el.classList.remove('hidden');
    this.placeDockTooltip();
  }

  // The box is recomputed from the live anchor and the visible viewport every
  // time it is painted, so a host resize can never leave the hint at an old
  // screen position. `data-placement` reports below/above/inside (the native
  // dock capsule has no room outside the capsule itself) and the box is always
  // clamped inside the viewport.
  placeDockTooltip() {
    const el = byId('dockTooltip');
    const orb = byId('dockBtn');
    if (!el || !orb || el.classList.contains('hidden')) return;
    const viewport = {
      width: document.documentElement.clientWidth || window.innerWidth || 0,
      height: document.documentElement.clientHeight || window.innerHeight || 0
    };
    // Measure off-screen first: a hint that wraps changes its height, and the
    // placement needs the real box.
    el.style.left = '-9999px';
    el.style.top = '-9999px';
    el.style.maxWidth = `${Math.max(0, viewport.width - TOOLTIP_MARGIN_PX * 2)}px`;
    const tooltipBox = el.getBoundingClientRect();
    const orbBox = orb.getBoundingClientRect();
    const plan = placeDockTooltip({
      anchor: { left: orbBox.left, top: orbBox.top, width: orbBox.width, height: orbBox.height },
      tooltip: { width: tooltipBox.width, height: tooltipBox.height },
      viewport,
      gap: TOOLTIP_GAP_PX,
      margin: TOOLTIP_MARGIN_PX
    });
    el.style.left = `${Math.round(plan.left)}px`;
    el.style.top = `${Math.round(plan.top)}px`;
    el.style.maxWidth = `${Math.round(plan.maxWidth)}px`;
    el.dataset.placement = plan.placement;
  }

  renderDock() {
    const primary = byId('dockPrimary');
    const gregorian = byId('dockGregorian');
    if (!primary || !gregorian) return;
    // No clock and no event badge: the circle carries today's date only.  The
    // accessible name is owned by syncDockChrome, which runs before this
    // repaint and keeps the full primary date (and any focus state) in it.
    const iso = this.localTodayISO();
    primary.textContent = this.formatDockPrimary(iso);
    gregorian.textContent = this.formatDockGregorian(iso);
    this.fitDockLines(primary, gregorian);
  }

  // The tokens fit the widest bundled-font readings, but a user-selected
  // font family can be wider: shrink a line in half-pixel steps until it
  // fits its box instead of ellipsizing the date away.  The primary line
  // never drops below the gregorian size (it stays the dominant reading);
  // the gregorian line's floor is a readable 8px.  Inline sizes reset on
  // every repaint, so a shorter month returns to the token size.
  fitDockLines(primary, gregorian) {
    // The capsule box and its base font depend only on the appearance tokens,
    // which are cheap scalars, and the two lines are the formatted date. When
    // both lines and those tokens are unchanged the sizes fitted on the last
    // paint are still correct, so the shrink loop — which forces a layout read
    // and a style write on every half-pixel step — is skipped entirely (P3).
    // A date rollover, a dock-size/text-size/density/theme change or a wider
    // font all change the key and force a fresh fit.
    const key = [
      primary.textContent, gregorian.textContent,
      this.prefs.dockSize, this.prefs.textSize, this.prefs.density,
      document.body.dataset.theme
    ].join('\u0001');
    const cached = this._dockLineCache;
    if (cached && cached.key === key) {
      primary.style.fontSize = cached.primary == null ? '' : `${cached.primary}px`;
      gregorian.style.fontSize = cached.gregorian == null ? '' : `${cached.gregorian}px`;
      return;
    }
    primary.style.fontSize = '';
    gregorian.style.fontSize = '';
    const gregorianBase = parseFloat(getComputedStyle(gregorian).fontSize);
    const fit = (line, floor) => {
      let size = parseFloat(getComputedStyle(line).fontSize);
      while (line.scrollWidth > line.clientWidth + 1 && size > floor) {
        size = Math.max(floor, size - 0.5);
        line.style.fontSize = `${size}px`;
      }
    };
    fit(primary, gregorianBase);
    fit(gregorian, 8);
    this._dockLineCache = {
      key,
      primary: primary.style.fontSize ? parseFloat(primary.style.fontSize) : null,
      gregorian: gregorian.style.fontSize ? parseFloat(gregorian.style.fontSize) : null
    };
  }

  renderPopup() {
    if (!byId('popupTitle')) return;
    // Daily-first quick panel (P1): today only.  There is no month grid, no
    // navigation and no clock to repaint; the visible range exists solely so
    // today's events and holidays resolve for the compact summary below the
    // note editor.
    const iso = this.popupISO();
    this.beginVisibleRange(addDaysToISO(iso, -45), addDaysToISO(iso, 60));
    byId('popupTitle').textContent = this.formatDate(iso);
    byId('popupSub').textContent = this.formatSecondaryAll(iso) || this.formatSecondary(iso);
    this.renderPopupSummaryOnly();
  }

  openNowNext() {
    this.setView('nownext');
    this.openFull();
  }

  // ---------- inbox (P4-01) ----------
  // The composer buffer lives in the `inboxDraftText` preference, so a reload
  // or a window close keeps a half-typed capture.  An item is only created when
  // the user adds it, and the view never forces a kind, date or duration.
  inboxDraft() {
    return this._inboxDraft;
  }

  get inboxShowDeleted() {
    return this._inboxShowDeleted;
  }

  setInboxDraftText(text) {
    const next = String(text ?? '').slice(0, INBOX_RAW_TEXT_MAX);
    if (this._inboxDraft.text === next) return;
    this._inboxDraft.text = next;
    // Written directly instead of through `updatePrefs`: that path re-applies
    // the document preferences and re-posts the dock settings to the host,
    // which must not happen on every keystroke.  The stored document is the
    // only source of truth, so a settings preview never owns this buffer.
    this.data.preferences.inboxDraftText = next;
    this.scheduleSave();
  }

  setInboxDraftKind(kind) {
    this._inboxDraft.kind = INBOX_KINDS.includes(kind) ? kind : INBOX_DEFAULT_KIND;
  }

  // A replaced document (startup, import, restore) owns its own composer text.
  syncInboxDraftFromDocument() {
    const stored = this.data?.preferences?.inboxDraftText;
    this._inboxDraft = {
      text: typeof stored === 'string' ? stored : '',
      kind: INBOX_KINDS.includes(this._inboxDraft?.kind) ? this._inboxDraft.kind : INBOX_DEFAULT_KIND
    };
  }

  toggleInboxDeleted() {
    this._inboxShowDeleted = !this._inboxShowDeleted;
    if (this.viewMode === 'inbox') this.refresh();
  }

  addInboxItem() {
    const item = this.captureInboxText(this._inboxDraft.text, this._inboxDraft.kind);
    if (item) showToast(this.t('inboxSaved'), 'success');
    return item;
  }

  // Shared, validated capture path for the inbox composer and the quick capture
  // panel (P4-02): one place decides about read-only documents, the text bound
  // and the item cap, so both surfaces behave identically.
  createInboxEntry(rawText, kind = INBOX_DEFAULT_KIND) {
    if (this._readOnlyReason) {
      showToast(this.t('inboxReadOnly'), 'error');
      return null;
    }
    const text = String(rawText ?? '').trim();
    if (!text) {
      showToast(this.t('inboxEmptyText'), 'error');
      return null;
    }
    if (text.length > INBOX_RAW_TEXT_MAX) {
      showToast(this.t('inboxTooLong', { n: this.localize(INBOX_RAW_TEXT_MAX) }), 'error');
      return null;
    }
    if (this.data.inbox.length >= INBOX_MAX_ITEMS) {
      showToast(this.t('inboxFull', { n: this.localize(INBOX_MAX_ITEMS) }), 'error');
      return null;
    }
    let item;
    try {
      item = createInboxItem({ rawText: text, kind });
    } catch (error) {
      showToast(String(error?.message || error), 'error');
      return null;
    }
    this.data.inbox.push(item);
    this.scheduleSave();
    return item;
  }

  captureInboxText(rawText, kind = INBOX_DEFAULT_KIND) {
    const item = this.createInboxEntry(rawText, kind);
    if (!item) return null;
    this._inboxDraft = { text: '', kind: INBOX_DEFAULT_KIND };
    this.prefs.inboxDraftText = '';
    this.refresh();
    return item;
  }

  // ---------- focus session (P5-05 / FOC-01, FOC-02) ----------
  // The clock seam: every focus calculation takes this instant, so a test can
  // move time forward without sleeping.
  focusNow() {
    return Date.now();
  }

  get focusActive() {
    return this.data.focus?.active || null;
  }

  get focusTargetMinutes() {
    const stored = this.data.focus?.targetMinutes;
    return normalizeTargetMinutes(stored) ?? FOCUS_TARGET_MINUTES_DEFAULT;
  }

  get focusDndEnabled() {
    return this.prefs.focusDndEnabled !== false;
  }

  get focusStaleNotice() {
    return this._focusStaleNotice;
  }

  focusElapsed(now = this.focusNow()) {
    return focusElapsedMs(this.focusActive, now);
  }

  focusDayProgress() {
    return focusDayProgress(this.data.focus, {
      date: this.localTodayISO(),
      timeZoneId: this.prefs.timeZoneId,
      now: this.focusNow()
    });
  }

  focusHistory() {
    const history = focusHistory(this.data.focus, { timeZoneId: this.prefs.timeZoneId });
    // History rows show the wall clock of the reference zone, not the machine's
    // local time, so a session means the same thing after a time-zone change.
    const clock = (iso) => {
      const instant = new Date(iso);
      return Number.isFinite(instant.getTime()) ? wallParts(instant, this.prefs.timeZoneId).time : '';
    };
    return {
      ...history,
      days: history.days.map((day) => ({
        ...day,
        sessions: day.sessions.map((session) => ({
          ...session,
          startClock: clock(session.startedAt),
          endClock: clock(session.endedAt)
        }))
      }))
    };
  }

  focusTargetText() {
    const progress = this.focusDayProgress();
    const done = this.localize(Math.floor(progress.totalMs / 60000));
    const target = this.localize(progress.targetMinutes);
    const base = this.t('focusTargetProgress', { done, target });
    return progress.ratio >= 1 ? `${base} · ${this.t('focusTargetReached')}` : base;
  }

  focusDndStateText() {
    if (!this.focusDndEnabled) return this.t('focusDndOff');
    if (!this.focusActive) return this.t('focusDndIdle');
    return this.t('focusDndActive', { n: this.localize(this._focusMutedKeys.size) });
  }

  focusIdeaCountText() {
    return this.t('focusIdeaCount', { n: this.localize(this._focusIdeas) });
  }

  /**
   * Restart/crash recovery.  The stored session comes back paused at its last
   * heartbeat (or is closed as stale), so downtime is never counted as focus
   * time.  Returns the recovery result for tests and diagnostics.
   */
  applyFocusRecovery(now = this.focusNow()) {
    const result = recoverFocusSession(this.data.focus?.active, { now });
    this._focusStaleNotice = result.reason === 'stale';
    if (result.reason === 'none') return result;
    this.data.focus.active = result.active;
    if (result.ended) this.data.focus = appendFocusSession(this.data.focus, result.ended);
    if (result.reason === 'stale') showToast(this.t('focusRecoveredStale'), 'warning');
    return result;
  }

  focusStart() {
    if (this._readOnlyReason) {
      showToast(this.t('focusReadOnly'), 'error');
      return null;
    }
    if (this.focusActive) return this.focusActive;
    const session = startFocusSession({ now: this.focusNow(), targetMinutes: this.focusTargetMinutes });
    this.data.focus.active = session;
    this._focusIdeas = 0;
    this._focusMutedKeys = new Set();
    this._focusStaleNotice = false;
    this.persist();
    this.refresh();
    showToast(this.t('focusStarted'), 'success');
    return session;
  }

  focusPause() {
    const next = pauseFocusSession(this.focusActive, this.focusNow());
    if (!next || next === this.focusActive) return null;
    this.data.focus.active = next;
    this.persist();
    this.refresh();
    return next;
  }

  focusResume() {
    const next = resumeFocusSession(this.focusActive, this.focusNow());
    if (!next || next === this.focusActive) return null;
    this.data.focus.active = next;
    this.persist();
    this.refresh();
    return next;
  }

  focusEnd() {
    const session = this.focusActive;
    if (!session) {
      showToast(this.t('focusNoSession'));
      return null;
    }
    const record = endFocusSession(session, { now: this.focusNow(), reason: 'ended' });
    this.data.focus = appendFocusSession(this.data.focus, record);
    this.data.focus.active = null;
    this.persist();
    this.refresh();
    showToast(this.t('focusEnded'), 'success');
    // Focus DND only defers reminders: ending the session delivers what is due.
    void this.runReminderCheck().catch(() => {});
    return record;
  }

  setFocusTarget(minutes) {
    const normalized = normalizeTargetMinutes(Number(minutes));
    if (!normalized) {
      showToast(this.t('focusTargetHint', {
        min: this.localize(FOCUS_TARGET_MINUTES_MIN),
        max: this.localize(FOCUS_TARGET_MINUTES_MAX)
      }), 'error');
      this.refresh();
      return null;
    }
    if (this._readOnlyReason) {
      showToast(this.t('focusReadOnly'), 'error');
      return null;
    }
    if (this.data.focus.targetMinutes === normalized) return normalized;
    this.data.focus.targetMinutes = normalized;
    this.scheduleSave();
    this.refresh();
    return normalized;
  }

  setFocusDnd(enabled) {
    this.updatePrefs({ focusDndEnabled: Boolean(enabled) });
    this.refresh();
  }

  /**
   * Idea capture inside the focus page: the same validated inbox path, but the
   * stage is not re-rendered, so the session, the caret and the half-typed text
   * all stay where they are.  No modal is opened.
   */
  captureFocusIdea(rawText) {
    const item = this.createInboxEntry(rawText, 'idea');
    if (!item) return null;
    this._focusIdeas += 1;
    const count = byId('focusIdeaCount');
    if (count) count.textContent = this.focusIdeaCountText();
    const input = byId('focusIdeaText');
    if (input) {
      input.value = '';
      input.focus();
    }
    const status = byId('focusIdeaState');
    if (status) status.textContent = this.t('focusIdeaSaved');
    showToast(this.t('focusIdeaSaved'), 'success');
    return item;
  }

  startFocusTicker() {
    if (this._focusTicker) return;
    this.focusTick();
    this._focusTicker = setInterval(() => this.focusTick(), 1000);
  }

  // One tick: repaint the live numbers and write a heartbeat, never a re-render.
  focusTick(now = this.focusNow()) {
    const session = this.focusActive;
    if (this.viewMode === 'focus' && this._mode === 'full') {
      const timer = byId('focusTimer');
      if (timer) {
        const clock = timer.querySelector('.focus-clock') || timer;
        clock.textContent = focusClockText(this, focusElapsedMs(session, now));
      }
      const targetText = byId('focusTargetText');
      if (targetText) targetText.textContent = this.focusTargetText();
      const bar = byId('focusProgressBar');
      if (bar) {
        const progress = this.focusDayProgress();
        bar.setAttribute('aria-valuenow', String(Math.min(progress.targetMinutes, Math.round(progress.totalMs / 60000))));
        const fill = bar.firstElementChild;
        if (fill) fill.style.width = `${Math.min(100, Math.max(0, progress.ratio * 100))}%`;
      }
    }
    if (!session || session.state !== 'running') return;
    const lastSeen = Date.parse(session.lastSeenAt || session.startedAt);
    if (!Number.isFinite(lastSeen) || now - lastSeen >= FOCUS_HEARTBEAT_MS) {
      this.data.focus.active = touchFocusSession(session, now);
      this.scheduleSave();
    }
  }

  openFocus() {
    this.setView('focus');
    this.openFull();
  }

  deleteInboxItem(id) {
    if (this._readOnlyReason) {
      showToast(this.t('futureSchemaReadOnly'), 'error');
      return null;
    }
    const index = this.data.inbox.findIndex((entry) => entry?.id === id);
    if (index < 0) return null;
    // The inbox keeps its own state machine; the snapshot is what makes Undo
    // restore the exact prior state, including a conversion trace.
    const snapshot = JSON.parse(JSON.stringify(this.data.inbox[index]));
    let next;
    try {
      next = markInboxDeleted(this.data.inbox[index]);
    } catch (error) {
      showToast(String(error?.message || error), 'error');
      return null;
    }
    this.data.inbox[index] = next;
    this.scheduleSave();
    this.refresh();
    this.showUndoToast(this.t('inboxDeleted'), () => this.restoreInboxSnapshot(snapshot));
    return next;
  }

  restoreInboxSnapshot(snapshot) {
    if (!snapshot?.id) return false;
    let restored;
    try {
      restored = normalizeInboxItem(snapshot);
    } catch {
      return false;
    }
    const index = this.data.inbox.findIndex((entry) => entry?.id === restored.id);
    if (index >= 0) this.data.inbox[index] = restored;
    else this.data.inbox.push(restored);
    this.scheduleSave();
    this.refresh();
    return true;
  }

  // ---------- inbox → event/task/note (P4-05 / CAP-05) ----------
  // One conversion is one document write: the target record and the source trace
  // are applied together, so a refused conversion changes nothing.  The target id
  // is derived from the inbox id, so converting twice cannot duplicate the record.
  async convertInboxItem(id, type) {
    if (this._readOnlyReason) {
      showToast(this.t('inboxReadOnly'), 'error');
      return null;
    }
    const item = this.data.inbox.find((entry) => entry?.id === id);
    if (!item) {
      showToast(this.t('inboxConvertMissing'), 'error');
      return null;
    }
    if (item.state === 'deleted') {
      showToast(this.t('inboxConvertDeleted'), 'error');
      return null;
    }
    if (item.convertedTo) {
      showToast(this.t('inboxConvertAlready'), 'error');
      return null;
    }

    if (type === 'note') {
      return this.applyInboxConversion(id, { type: 'note', dateISO: this.todayISO });
    }

    // An event or a task goes through the same confirmation as a quick capture
    // (P4-04): the fields are shown and nothing is created before the user confirms.
    let parsed = null;
    let parseFailed = false;
    try {
      parsed = parsePersianText(item.rawText, { now: new Date(), timeZone: this.prefs.timeZoneId });
    } catch {
      parseFailed = true;
    }
    const decision = await openCaptureReview(this, {
      rawText: item.rawText, parsed, parseFailed, kind: type, convert: true
    });
    if (!decision || decision.action === 'cancelled' || decision.action === 'inbox') return null;
    let input;
    try {
      input = decision.action === 'event'
        ? captureReviewEventInput(decision.review)
        : captureReviewTaskInput(decision.review);
    } catch (error) {
      showToast(String(error?.message || error), 'error');
      return null;
    }
    return this.applyInboxConversion(id, { type: decision.action, input });
  }

  applyInboxConversion(id, options = {}) {
    let plan;
    try {
      plan = applyInboxConversionToDocument(this.data, id, { ...options, now: new Date().toISOString() });
    } catch (error) {
      showToast(this.t(inboxConversionErrorKey(error?.code)), 'error');
      return null;
    }
    this.scheduleSave();
    this.refresh();
    if (plan.type === 'note') {
      const when = this.formatDate(options.dateISO || this.todayISO);
      showToast(this.t('inboxConvertNoteSaved', { when }), 'success');
    } else {
      showToast(this.t('inboxConvertSaved', { type: this.t(inboxConversionLabelKey(plan.type)) }), 'success');
    }
    return plan;
  }

  async confirmRevertInboxItem(id) {
    if (this._readOnlyReason) {
      showToast(this.t('inboxReadOnly'), 'error');
      return null;
    }
    const item = this.data.inbox.find((entry) => entry?.id === id);
    if (!item) {
      showToast(this.t('inboxConvertMissing'), 'error');
      return null;
    }
    let plan;
    try {
      plan = buildInboxConversionRevert(item, {
        events: this.data.events, tasks: this.data.tasks, notes: this.data.notes
      });
    } catch (error) {
      showToast(this.t(inboxConversionErrorKey(error?.code)), 'error');
      return null;
    }
    const ok = await openConfirm(this, this.t(plan.type === 'note' ? 'inboxConvertUndoNoteConfirm' : 'inboxConvertUndoConfirm'), {
      okLabel: this.t('inboxConvertUndo'), title: this.t('inboxConvertUndoTitle'), danger: true
    });
    if (!ok) return null;
    return this.revertInboxItem(id);
  }

  revertInboxItem(id) {
    let plan;
    try {
      plan = applyInboxConversionRevertToDocument(this.data, id, { now: new Date().toISOString() });
    } catch (error) {
      showToast(this.t(inboxConversionErrorKey(error?.code)), 'error');
      return null;
    }
    this.scheduleSave();
    this.refresh();
    showToast(this.t(plan.remove || plan.note ? 'inboxConvertUndone' : 'inboxConvertUndoMissing'), 'success');
    return plan;
  }

  async confirmDeleteInboxItem(id) {
    const item = this.data.inbox.find((entry) => entry?.id === id);
    if (!item || item.state === 'deleted') return false;
    const ok = await openConfirm(this, this.t('inboxDeleteConfirm'), {
      okLabel: this.t('delete'),
      title: this.t('inboxDeleteTitle'),
      danger: true
    });
    if (!ok) return false;
    return Boolean(this.deleteInboxItem(id));
  }

  // ---------- attachments (P4-06 / CAP-06 / DAT-09) ----------
  // The host owns the picker, the managed copy and the hash; the UI only ever
  // holds metadata, so nothing here reads a user file or builds a path.
  async pickAttachmentFile() {
    const result = await bridge.attachFile();
    if (!result || result.unsupported) return { ok: false, error: 'host-only' };
    return result;
  }

  async attachmentStatuses(entries) {
    const files = (entries || []).filter((entry) => entry?.storedId);
    if (!files.length) return { ok: true, statuses: [] };
    const result = await bridge.attachmentStatus(files);
    return result?.ok ? result : { ok: false, statuses: [] };
  }

  async openStoredAttachment(entry) {
    const result = await bridge.openAttachment(entry);
    if (result?.ok) return true;
    showToast(this.t(result?.error === 'missing-file' ? 'attachmentMissing' : 'attachmentOpenFailed'), 'error');
    return false;
  }

  openInboxAttachments(id) {
    const item = this.data.inbox.find((entry) => entry?.id === id);
    if (!item) return null;
    return openInboxAttachmentsDialog(this, item);
  }

  // Inbox attachments are saved from their own dialog, so the write is one
  // validated document edit that the debounced save then persists.
  saveInboxAttachments(id, attachments) {
    if (this._readOnlyReason) {
      showToast(this.t('inboxReadOnly'), 'error');
      return false;
    }
    const index = this.data.inbox.findIndex((entry) => entry?.id === id);
    if (index < 0) return false;
    this.data.inbox[index] = normalizeInboxItem({ ...this.data.inbox[index], attachments });
    this.scheduleSave();
    this.refresh();
    return true;
  }

  // ---------- activity memory (P3-04) ----------
  // The page is a query over the shared document, so its whole state is memory:
  // the range always ends on an anchor day, and the query never becomes a
  // preference or a stored record.
  get activityQuery() {
    return this._activityQuery;
  }

  get activityDays() {
    return this._activityDays;
  }

  get activityIncludeDeleted() {
    return this._activityIncludeDeleted;
  }

  get activityAtLatest() {
    return compareISO(this._activityAnchor, this.localTodayISO()) >= 0;
  }

  activityModel() {
    const key = [
      this.version, this._activityAnchor, this._activityDays,
      this._activityQuery, this._activityIncludeDeleted, this.prefs.timeZoneId
    ].join('|');
    if (this._activityCache?.key === key) return this._activityCache.model;
    const range = activityRangeFor(this._activityAnchor, this._activityDays);
    const model = buildActivityMemory({
      events: this.data.events,
      tasks: this.data.tasks,
      notes: this.data.notes,
      inbox: this.data.inbox,
      from: range.from,
      to: range.to,
      timeZoneId: this.prefs.timeZoneId,
      query: this._activityQuery,
      includeDeleted: this._activityIncludeDeleted
    });
    this._activityCache = { key, model };
    return model;
  }

  setActivityQuery(value) {
    const next = String(value ?? '');
    if (next === this._activityQuery) return;
    this._activityQuery = next;
    this.refreshActivityResults();
  }

  clearActivityQuery() {
    this._activityQuery = '';
    this.refresh();
    byId('activityQuery')?.focus();
  }

  setActivityDays(days) {
    const next = Math.min(ACTIVITY_MAX_DAYS, Math.max(1, Math.round(Number(days) || ACTIVITY_DEFAULT_DAYS)));
    if (next === this._activityDays) return;
    this._activityDays = next;
    // A range change starts again from today, so the page cannot be left on a
    // window that no longer contains the day the user was reading.
    this._activityAnchor = this.localTodayISO();
    this.refresh();
    byId('activityRangeSelect')?.focus();
  }

  toggleActivityDeleted() {
    this._activityIncludeDeleted = !this._activityIncludeDeleted;
    this.refresh();
    byId('activityShowDeleted')?.focus();
  }

  // Typing must not rebuild the toolbar, otherwise the caret would leave the
  // search field on every keystroke; only the results and the count change.
  refreshActivityResults() {
    const host = byId('activityResults');
    if (!host) {
      this.refresh();
      return;
    }
    replace(host, renderActivityResults(this));
    const count = byId('activityCount');
    if (count) count.textContent = activitySummaryText(this);
    const clear = byId('activityClearQuery');
    if (clear) clear.hidden = !this._activityQuery;
  }

  // A row is only a reference: opening it hands the stored record to the editor
  // that already owns it. No write happens here.
  openActivitySource(entry) {
    const kind = entry?.source?.kind;
    const id = entry?.source?.id;
    if (kind === 'event') {
      const event = this.data.events.find((item) => item?.id === id);
      if (event) {
        this.openEvent(event, null);
        return;
      }
    } else if (kind === 'task') {
      const task = this.data.tasks.find((item) => item?.id === id);
      if (task) {
        this.openTask(task);
        return;
      }
    } else if (kind === 'note') {
      // The daily note has no editor of its own; the day panel owns it, so the
      // row selects its day and puts the caret in that note.
      this.select(entry.date);
      const field = byId('fullNote');
      if (field) {
        field.focus();
        field.scrollIntoView({ block: 'nearest' });
      }
      return;
    } else if (kind === 'inbox') {
      if (entry.convertedTo) {
        const converted = entry.convertedTo;
        const target = converted.type === 'event'
          ? this.data.events.find((item) => item?.id === converted.id)
          : converted.type === 'task'
            ? this.data.tasks.find((item) => item?.id === converted.id)
            : null;
        if (target) {
          if (converted.type === 'event') this.openEvent(target, null);
          else this.openTask(target);
          return;
        }
      }
      this.setView('inbox');
      const row = document.querySelector(`.inbox-item[data-inbox-id="${CSS.escape(String(id))}"]`);
      if (row) {
        row.scrollIntoView({ block: 'center' });
        row.classList.add('flash');
        setTimeout(() => row.classList.remove('flash'), 1200);
      }
      return;
    }
    showToast(this.t('activityNoSource'), 'error');
  }

  // ---------- daily review and weekly planning (P5-06) ----------
  // The review is a query over the shared document.  The period and the anchor
  // are session view state, never a preference or a stored record, and nothing
  // here reschedules anything: a move is one confirmed write to the task that
  // already exists.
  get reviewPeriod() {
    return this._reviewPeriod;
  }

  get reviewAnchor() {
    return this._reviewAnchor;
  }

  /** The persisted week start as a 0 = Sunday … 6 = Saturday index. */
  get weekStartsOn() {
    return { saturday: 6, sunday: 0, monday: 1 }[this.prefs.firstDayOfWeek] ?? 6;
  }

  reviewModel() {
    const options = {
      period: this._reviewPeriod,
      anchorISO: this._reviewAnchor,
      now: new Date(),
      timeZoneId: this.prefs.timeZoneId,
      weekStartsOn: this.weekStartsOn,
      tasks: this.data.tasks,
      notes: this.data.notes,
      focus: this.data.focus
    };
    const work = (this.data.tasks?.length || 0) + Object.keys(this.data.notes || {}).length
      + (this.data.focus?.sessions?.length || 0);
    // The live focus row and "today" move with the clock, so the cached model is
    // keyed by the minute instead of being frozen for the whole session.
    const minute = Math.floor(Date.now() / 60000);
    const result = this.derivedModel('review', `v${this.version}:${minute}:${options.period}:${options.anchorISO}:${options.timeZoneId}:${options.weekStartsOn}`, {
      work,
      build: () => buildReview(options),
      buildChunked: (runOptions) => buildReviewChunked(options, runOptions),
      pending: () => buildReview({ ...options, tasks: undefined, notes: undefined, focus: undefined })
    });
    return result.pending ? { ...result.model, pending: true, progress: result.progress } : result.model;
  }

  setReviewPeriod(period) {
    if (!REVIEW_PERIODS.includes(period) || period === this._reviewPeriod) return;
    this._reviewPeriod = period;
    this.refresh();
    document.querySelector(`.review-period-btn[data-period="${period}"]`)?.focus();
  }

  navigateReview(delta) {
    const step = this._reviewPeriod === 'week' ? 7 : 1;
    this._reviewAnchor = addDaysToISO(this._reviewAnchor, delta * step);
    this.refresh();
  }

  reviewToday() {
    this._reviewAnchor = this.localTodayISO();
    this.refresh();
    byId('reviewToday')?.focus();
  }

  // A row is only a reference: opening it hands the stored record to the editor
  // that already owns it. No write happens here.
  openReviewSource(item) {
    const kind = item?.source?.kind;
    const id = item?.source?.id;
    if (kind === 'task') {
      const task = this.data.tasks.find((entry) => entry?.id === id);
      if (task) {
        this.openTask(task);
        return;
      }
    } else if (kind === 'note') {
      this.select(item.day);
      const field = byId('fullNote');
      if (field) {
        field.focus();
        field.scrollIntoView({ block: 'nearest' });
      }
      return;
    } else if (kind === 'focus') {
      this.setView('focus');
      return;
    }
    showToast(this.t('activityNoSource'), 'error');
  }

  // The move flow is explicit: pick a date, then confirm it.  Nothing changes
  // until the confirmation resolves true.
  pickReviewMove(taskId) {
    const task = this.data.tasks.find((entry) => entry?.id === taskId);
    if (!task) {
      showToast(this.t('reviewMoveUnavailable'), 'error');
      return;
    }
    if (!isTaskOpen(task)) {
      showToast(this.t('reviewMoveClosed'), 'error');
      return;
    }
    openDatePicker(this, task.dueDate || this.localTodayISO(), (picked) => {
      this.moveReviewTask(taskId, picked);
    });
  }

  async moveReviewTask(taskId, nextDueDate) {
    if (this._readOnlyReason) {
      showToast(this.t('reviewMoveReadOnly'), 'error');
      return false;
    }
    const task = this.data.tasks.find((entry) => entry?.id === taskId);
    if (!task) {
      showToast(this.t('reviewMoveUnavailable'), 'error');
      return false;
    }
    const plan = planTaskMove({ task, nextDueDate });
    if (!plan.ok) {
      const key = plan.reason === 'unchanged' ? 'reviewMoveUnchanged'
        : plan.reason === 'closed-task' ? 'reviewMoveClosed' : 'reviewMoveUnavailable';
      showToast(this.t(key), plan.reason === 'unchanged' ? '' : 'error');
      return false;
    }
    const confirmed = await openConfirm(this, this.t('reviewMoveConfirm', {
      title: task.title,
      date: this.formatDate(nextDueDate)
    }), { okLabel: this.t('reviewMoveConfirmOk'), title: this.t('reviewMove') });
    if (!confirmed) return false;
    // Re-read after the dialog: the task may have changed while it was open.
    const live = this.data.tasks.find((entry) => entry?.id === taskId);
    const fresh = live ? planTaskMove({ task: live, nextDueDate }) : { ok: false, reason: 'missing-task' };
    if (!fresh.ok) {
      showToast(this.t(fresh.reason === 'unchanged' ? 'reviewMoveUnchanged' : 'reviewMoveUnavailable'),
        fresh.reason === 'unchanged' ? '' : 'error');
      return false;
    }
    const index = this.data.tasks.findIndex((entry) => entry?.id === taskId);
    this.data.tasks[index] = normalizeTask(fresh.task);
    this.scheduleSave();
    this.refresh();
    showToast(this.t('reviewMoved'), 'success');
    return true;
  }

  // ---------- unified exact search (P4-07 / CAP-07) ----------
  // The page is a query over the shared document: the index is derived from the
  // document on first use, dropped on every change, and never persisted.  The
  // query, the kind filters, the range and the sort are session view state, so
  // no search ever touches a preference or the data file.
  get searchText() {
    return this._searchText;
  }

  get searchFrom() {
    return this._searchFrom;
  }

  get searchTo() {
    return this._searchTo;
  }

  get searchSort() {
    return this._searchSort;
  }

  searchIndexForDocument() {
    if (this._searchIndexCache) return this._searchIndexCache;
    const sources = searchIndexSources(this.data);
    const timeZoneId = this.prefs.timeZoneId;
    // A big document builds its index between slices, so the first query shows
    // the indexing state instead of freezing the window (ADR-018).
    const result = this.derivedModel('search', `v${this.version}:${timeZoneId}`, {
      work: sources.length,
      build: () => buildSearchIndexFromSources(sources, { timeZoneId }),
      buildChunked: async (options) => {
        const built = await buildSearchIndexChunked(this.data, { ...options, timeZoneId });
        return { aborted: built.aborted, model: built.index };
      },
      pending: () => null
    });
    if (result.pending) return null;
    this._searchIndexCache = result.model;
    return result.model;
  }

  searchModel() {
    const index = this.searchIndexForDocument();
    if (!index) return this.pendingSearchModel();
    return runSearchIndex(index, this._searchText, {
      kinds: this._searchKinds,
      from: this._searchFrom || null,
      to: this._searchTo || null,
      sort: this._searchSort
    });
  }

  /** The same shape as a query result, with nothing found yet. */
  pendingSearchModel() {
    return {
      pending: true,
      progress: this.derivedProgress('search'),
      query: this._searchText,
      kinds: [...this._searchKinds],
      from: this._searchFrom || null,
      to: this._searchTo || null,
      sort: this._searchSort,
      results: [],
      total: 0,
      limit: SEARCH_MAX_RESULTS,
      truncated: false,
      excludedUndated: 0
    };
  }

  setSearchText(value) {
    const next = String(value ?? '').slice(0, SEARCH_QUERY_MAX);
    if (next === this._searchText) return;
    this._searchText = next;
    // Only the results and the count are replaced, so the caret stays in the
    // field while the user types.
    this.refreshSearchResults();
  }

  clearSearchText() {
    this._searchText = '';
    this.refresh();
    byId('searchQuery')?.focus();
  }

  toggleSearchKind(kind) {
    if (!SEARCH_KINDS.includes(kind)) return;
    const enabled = new Set(this._searchKinds);
    if (enabled.has(kind)) enabled.delete(kind);
    else enabled.add(kind);
    // Turning every kind off would ask an empty question, so the last one stays.
    if (!enabled.size) return;
    this._searchKinds = SEARCH_KINDS.filter((entry) => enabled.has(entry));
    this.refresh();
    document.querySelector(`.search-kind-chip[data-kind="${kind}"]`)?.focus();
  }

  // Moving one end past the other carries the range with it, so the filter can
  // never become an inverted range the query would have to refuse.
  setSearchDate(which, value) {
    const next = isValidISO(value) ? value : '';
    if (which === 'from') {
      if (next === this._searchFrom) return;
      this._searchFrom = next;
      if (next && this._searchTo && compareISO(next, this._searchTo) > 0) this._searchTo = next;
    } else if (which === 'to') {
      if (next === this._searchTo) return;
      this._searchTo = next;
      if (next && this._searchFrom && compareISO(this._searchFrom, next) > 0) this._searchFrom = next;
    } else {
      return;
    }
    this.refresh();
    byId(which === 'from' ? 'searchFrom' : 'searchTo')?.focus();
  }

  clearSearchRange() {
    this._searchFrom = '';
    this._searchTo = '';
    this.refresh();
    byId('searchFrom')?.focus();
  }

  setSearchSort(value) {
    if (!SEARCH_SORT_MODES.includes(value) || value === this._searchSort) return;
    this._searchSort = value;
    this.refresh();
    byId('searchSort')?.focus();
  }

  refreshSearchResults() {
    const host = byId('searchResults');
    if (!host) {
      this.refresh();
      return;
    }
    replace(host, renderSearchResults(this));
    const count = byId('searchCount');
    if (count) count.textContent = searchSummaryText(this);
    const clear = byId('searchClearQuery');
    if (clear) clear.hidden = !this._searchText;
  }

  // A result is only a reference: opening it hands the stored record to the
  // editor that already owns it.  No write happens here.
  openSearchResult(result) {
    const kind = result?.source?.kind || result?.kind;
    const id = result?.source?.id || result?.id;
    if (kind === 'event') {
      const event = this.data.events.find((item) => item?.id === id);
      if (event) {
        this.openEvent(event, null);
        return;
      }
    } else if (kind === 'task') {
      const task = this.data.tasks.find((item) => item?.id === id);
      if (task) {
        this.openTask(task);
        return;
      }
    } else if (kind === 'note') {
      if (result?.date) {
        this.select(result.date);
        const field = byId('fullNote');
        if (field) {
          field.focus();
          field.scrollIntoView({ block: 'nearest' });
        }
        return;
      }
    } else if (kind === 'inbox') {
      this.setView('inbox');
      const row = document.querySelector(`.inbox-item[data-inbox-id="${CSS.escape(String(id))}"]`);
      if (row) {
        row.scrollIntoView({ block: 'center' });
        row.classList.add('flash');
        setTimeout(() => row.classList.remove('flash'), 1200);
      }
      return;
    } else if (kind === 'trade') {
      const trade = (Array.isArray(this.data.trades) ? this.data.trades : []).find((item) => item?.id === id);
      if (trade) {
        this.setView('trades');
        if (trade.state === 'draft') this.editTradeDraft(id);
        else this.openTradeOutcome(id);
        return;
      }
    }
    showToast(this.t('searchNoSource'), 'error');
  }

  // ---------- pre-trade plan (P6-02 / TRD-02) ----------
  // The page records the user's own plan.  Nothing here scores a setup, reads a
  // price or suggests a direction: the only writes are the fields the user
  // types, the checklist ticks and the user's own plan decision.
  get tradeReadOnly() {
    return Boolean(this._readOnlyReason);
  }

  get tradeTemplate() {
    return normalizeTradeTemplate(this.prefs.tradeTemplate) || defaultTradeTemplate();
  }

  get tradeDraftId() {
    const entry = this.activeTradeDraft();
    return entry ? entry.id : null;
  }

  // The open draft is explicit when the user picked one, otherwise the newest
  // saved draft: that is what makes a reload land on the half-written plan.
  activeTradeDraft() {
    if (this._tradeNewDraft) return null;
    const list = Array.isArray(this.data.trades) ? this.data.trades : [];
    if (this._tradeDraftId) {
      const open = list.find((entry) => entry?.id === this._tradeDraftId);
      if (open && open.state === 'draft' && !isRecordDeleted(open)) return open;
    }
    return sortedTradeEntries(list, { includeDecided: false })[0] || null;
  }

  // A form without a saved record yet: the template is shown, nothing is stored
  // until the first edit creates the draft.
  tradeFormEntry() {
    const entry = this.activeTradeDraft();
    if (entry) return entry;
    const template = this.tradeTemplate;
    return {
      id: null,
      state: 'draft',
      date: this.localTodayISO(),
      sessionId: null,
      setup: '',
      rationale: '',
      invalidation: '',
      plannedRisk: { mode: 'percent', value: null },
      requiredFields: template.requiredFields,
      checklist: template.checklist.map((item) => ({ ...item, checked: false })),
      templateVersion: template.version,
      rules: template.rules.map((rule) => ({ ...rule })),
      planDecidedAt: null
    };
  }

  tradeSessionOptions() {
    const options = [{ id: '', label: this.t('tradeSessionNone') }];
    for (const session of Array.isArray(this.prefs.tradingSessions) ? this.prefs.tradingSessions : []) {
      options.push({ id: session.id, label: sessionLabel(session) });
    }
    return options;
  }

  tradeStatusText(status) {
    if (status.complete) return this.t('tradeComplete');
    const missing = status.missingFields.map((field) => this.t(tradeFieldLabelKey(field)));
    const parts = [];
    if (missing.length) parts.push(this.t('tradeMissingFields', { fields: missing.join(this.locale === 'fa' ? '، ' : ', ') }));
    if (status.uncheckedItems.length) {
      parts.push(this.t('tradeUnchecked', { n: this.localize(status.uncheckedItems.length) }));
    }
    return parts.join(' · ');
  }

  startNewTradePlan() {
    this._tradeNewDraft = true;
    this._tradeDraftId = null;
    this.refresh();
    byId('tradeSetup')?.focus();
  }

  editTradeDraft(id) {
    const entry = this.data.trades.find((item) => item?.id === id);
    if (!entry || entry.state !== 'draft') return;
    this._tradeNewDraft = false;
    this._tradeDraftId = id;
    this.refresh();
    byId('tradeSetup')?.focus();
  }

  async confirmDeleteTrade(id) {
    if (this.tradeReadOnly) {
      showToast(this.t('tradeReadOnly'), 'error');
      return false;
    }
    const entry = this.data.trades.find((item) => item?.id === id);
    if (!entry || isRecordDeleted(entry)) return false;
    const ok = await openConfirm(this, this.t('tradeDeleteConfirm'), {
      okLabel: this.t('tradeDeleteAction'),
      title: this.t('tradeDeleteTitle'),
      danger: true
    });
    if (!ok) return false;
    return this.deleteTrade(id);
  }

  deleteTrade(id) {
    if (this.tradeReadOnly) {
      showToast(this.t('tradeReadOnly'), 'error');
      return false;
    }
    const index = this.data.trades.findIndex((item) => item?.id === id);
    if (index < 0) return false;
    const snapshot = JSON.parse(JSON.stringify(this.data.trades[index]));
    this.data.trades[index] = markTradeDeleted(this.data.trades[index]);
    // The form must not keep binding a draft that just left the page.
    if (this._tradeDraftId === id) {
      this._tradeDraftId = null;
      this._tradeNewDraft = true;
    }
    this.scheduleSave();
    this.refresh();
    this.showUndoToast(this.t('tradeDeleted'), () => this.restoreTradeSnapshot(snapshot));
    return true;
  }

  restoreTradeSnapshot(snapshot) {
    if (!snapshot?.id) return false;
    let restored;
    try {
      restored = restoreTradeEntry(snapshot);
    } catch {
      return false;
    }
    const index = this.data.trades.findIndex((entry) => entry?.id === restored.id);
    if (index >= 0) this.data.trades[index] = restored;
    else this.data.trades.push(restored);
    this.scheduleSave();
    this.refresh();
    return true;
  }

  // The draft is created by the first edit, not by opening the page: an empty
  // form is not a record.
  ensureTradeDraft() {
    if (this._readOnlyReason) {
      showToast(this.t('tradeReadOnly'), 'error');
      return null;
    }
    const existing = this.activeTradeDraft();
    if (existing) {
      this._tradeDraftId = existing.id;
      this._tradeNewDraft = false;
      return existing;
    }
    if (!Array.isArray(this.data.trades)) this.data.trades = [];
    if (this.data.trades.length >= TRADE_ENTRIES_MAX) {
      showToast(this.t('tradeFull', { n: this.localize(TRADE_ENTRIES_MAX) }), 'error');
      return null;
    }
    let entry;
    try {
      entry = createTradeEntry({ date: this.localTodayISO(), template: this.tradeTemplate });
    } catch (error) {
      showToast(String(error?.message || error), 'error');
      return null;
    }
    this.data.trades.push(entry);
    this._tradeDraftId = entry.id;
    this._tradeNewDraft = false;
    return entry;
  }

  applyTradePatch(patch) {
    const entry = this.ensureTradeDraft();
    if (!entry) return null;
    let next;
    try {
      next = updateTradeEntry(entry, patch, { now: new Date().toISOString() });
    } catch (error) {
      showToast(this.t('tradeTextTooLong'), 'error');
      return null;
    }
    const index = this.data.trades.findIndex((item) => item?.id === entry.id);
    if (index < 0) return null;
    this.data.trades[index] = next;
    this.scheduleSave();
    this.syncTradeStatus();
    return next;
  }

  setTradeField(field, value) {
    if (!TRADE_FIELDS.includes(field) || field === 'plannedRisk') return;
    const max = field === 'setup' ? TRADE_SETUP_MAX : TRADE_TEXT_MAX;
    this.applyTradePatch({ [field]: String(value ?? '').slice(0, max) });
  }

  setTradeRiskMode(mode) {
    if (!TRADE_RISK_MODES.includes(mode)) return;
    const entry = this.ensureTradeDraft();
    if (!entry) return;
    this.applyTradePatch({ plannedRisk: { ...entry.plannedRisk, mode } });
  }

  setTradeRiskValue(value) {
    const entry = this.ensureTradeDraft();
    if (!entry) return;
    const text = String(value ?? '').trim();
    const number = text === '' ? null : Number(text);
    // An unusable figure is stored as "not recorded" instead of a guess.
    const next = number !== null && Number.isFinite(number) && number >= 0 && number <= TRADE_RISK_MAX ? number : null;
    this.applyTradePatch({ plannedRisk: { ...entry.plannedRisk, value: next } });
  }

  setTradeChecklistChecked(itemId, checked) {
    const entry = this.activeTradeDraft();
    if (!entry) return;
    this.applyTradePatch({
      checklist: entry.checklist.map((item) => (item.id === itemId ? { ...item, checked: Boolean(checked) } : item))
    });
  }

  setTradeSession(sessionId) {
    this.applyTradePatch({ sessionId: sessionId || null });
  }

  // Only the small status region is updated while typing, so the caret and the
  // focus never leave the field the user is in.
  syncTradeStatus() {
    const completeness = byId('tradeCompleteness');
    if (!completeness) return;
    const status = tradePlanStatus(this.tradeFormEntry());
    const readOnly = Boolean(this._readOnlyReason);
    const hasDraft = Boolean(this.tradeDraftId);
    completeness.textContent = this.tradeStatusText(status);
    completeness.dataset.complete = String(status.complete);
    const saveState = byId('tradeSaveState');
    if (saveState && hasDraft) saveState.textContent = this.t('tradeDraftSaved');
    const approve = byId('tradeApprove');
    if (approve) approve.disabled = !status.complete || !hasDraft || readOnly;
    const skip = byId('tradeSkip');
    if (skip) skip.disabled = !hasDraft || readOnly;
  }

  async approveTradePlan() {
    const entry = this.activeTradeDraft();
    if (!entry) return false;
    if (this._readOnlyReason) {
      showToast(this.t('tradeReadOnly'), 'error');
      return false;
    }
    const status = tradePlanStatus(entry);
    if (!status.complete) {
      showToast(this.t('tradeIncomplete'), 'error');
      this.refresh();
      return false;
    }
    const confirmed = await openConfirm(this, this.t('tradeApproveConfirm'), {
      okLabel: this.t('tradeApproveConfirmOk'), title: this.t('tradeApprove')
    });
    if (!confirmed) return false;
    // Re-read after the dialog: the entry may have changed while it was open.
    const live = this.data.trades.find((item) => item?.id === entry.id);
    if (!live || live.state !== 'draft') {
      showToast(this.t('tradeIncomplete'), 'error');
      return false;
    }
    let approved;
    try {
      approved = approveTradePlanEntry(live, { now: new Date().toISOString() });
    } catch (error) {
      showToast(this.t('tradeIncomplete'), 'error');
      this.refresh();
      return false;
    }
    const index = this.data.trades.findIndex((item) => item?.id === entry.id);
    this.data.trades[index] = approved;
    this._tradeDraftId = null;
    this._tradeNewDraft = false;
    this.scheduleSave();
    this.refresh();
    showToast(this.t('tradeApproved'), 'success');
    return true;
  }

  async skipTradePlan() {
    const entry = this.activeTradeDraft();
    if (!entry) return false;
    if (this._readOnlyReason) {
      showToast(this.t('tradeReadOnly'), 'error');
      return false;
    }
    const confirmed = await openConfirm(this, this.t('tradeSkipConfirm'), {
      okLabel: this.t('tradeSkipConfirmOk'), title: this.t('tradeSkip')
    });
    if (!confirmed) return false;
    const live = this.data.trades.find((item) => item?.id === entry.id);
    if (!live || live.state !== 'draft') return false;
    const skipped = skipTradePlanEntry(live, { now: new Date().toISOString() });
    const index = this.data.trades.findIndex((item) => item?.id === entry.id);
    this.data.trades[index] = skipped;
    this._tradeDraftId = null;
    this._tradeNewDraft = false;
    this.scheduleSave();
    this.refresh();
    showToast(this.t('tradeSkipped'), 'success');
    return true;
  }

  // ---------- journal links and interchange (P6-06 / TRD-06) ----------
  // A link is a reference to a record the calendar already owns: opening one
  // hands the stored record to its own editor, and nothing is copied.
  tradeLinkTarget(link) {
    if (link?.kind === 'event') {
      const event = this.data.events.find((item) => item?.id === link.id);
      if (!event?.start?.date || isRecordDeleted(event)) return null;
      return { label: `${this.formatDate(event.start.date)} · ${event.title}` };
    }
    if (link?.kind === 'task') {
      const task = this.data.tasks.find((item) => item?.id === link.id);
      return task && !isRecordDeleted(task) ? { label: task.title } : null;
    }
    if (link?.kind === 'note') {
      try {
        const { jy, jm, jd } = parseJalaliDateKey(link.id);
        const iso = jalaliToISO(jy, jm, jd);
        if (!isValidISO(iso)) return null;
        const text = this.getNote(iso).trim();
        return { label: text ? `${this.formatDate(iso)} · ${text.slice(0, 40)}` : this.formatDate(iso), date: iso };
      } catch {
        return null;
      }
    }
    return null;
  }

  // The candidates are the records of the plan's own day, so a link is a
  // choice among things that already exist instead of a second copy of them.
  tradeLinkCandidates(entry) {
    if (!isValidISO(entry?.date)) return [];
    const date = entry.date;
    const out = [];
    const seen = new Set();
    const push = (kind, id, label) => {
      const key = `${kind}:${id}`;
      if (!id || seen.has(key)) return;
      seen.add(key);
      out.push({ kind, id, label });
    };
    for (const event of this.data.events) {
      if (!event?.id || isRecordDeleted(event) || !expandOccurrences(event, date, date).length) continue;
      push('event', event.id, `${this.formatDate(date)} · ${event.title}`);
    }
    for (const task of this.data.tasks) {
      if (!task?.id || isRecordDeleted(task) || task.dueDate !== date) continue;
      push('task', task.id, task.title);
    }
    const note = this.getNote(date).trim();
    if (note) push('note', this.noteKey(date), `${this.formatDate(date)} · ${note.slice(0, 40)}`);
    return out;
  }

  setTradeLinks(id, links) {
    if (this._readOnlyReason) {
      showToast(this.t('tradeReadOnly'), 'error');
      return false;
    }
    const index = this.data.trades.findIndex((item) => item?.id === id);
    if (index < 0) return false;
    let next;
    try {
      next = updateTradeLinks(this.data.trades[index], links, { now: new Date().toISOString() });
    } catch (error) {
      showToast(String(error?.message || error), 'error');
      return false;
    }
    this.data.trades[index] = next;
    this.scheduleSave();
    this.refresh();
    return true;
  }

  linkTradeRecord(id, value) {
    const separator = String(value || '').indexOf(':');
    if (separator <= 0) return false;
    const kind = String(value).slice(0, separator);
    const linkId = String(value).slice(separator + 1);
    const entry = (Array.isArray(this.data.trades) ? this.data.trades : []).find((item) => item?.id === id);
    if (!entry || isRecordDeleted(entry) || !linkId) return false;
    const links = Array.isArray(entry.links) ? entry.links : [];
    if (links.some((link) => link.kind === kind && link.id === linkId)) return false;
    if (links.length >= TRADE_LINKS_MAX) {
      showToast(this.t('tradeLinksFull', { n: this.localize(TRADE_LINKS_MAX) }), 'error');
      return false;
    }
    return this.setTradeLinks(id, [...links, { kind, id: linkId }]);
  }

  removeTradeLink(id, link) {
    const entry = (Array.isArray(this.data.trades) ? this.data.trades : []).find((item) => item?.id === id);
    if (!entry || isRecordDeleted(entry)) return false;
    const links = (Array.isArray(entry.links) ? entry.links : [])
      .filter((item) => !(item.kind === link?.kind && item.id === link?.id));
    return this.setTradeLinks(id, links);
  }

  openTradeLink(link) {
    const target = this.tradeLinkTarget(link);
    if (!target) {
      showToast(this.t('tradeLinkMissing'), 'error');
      return;
    }
    if (link.kind === 'event') {
      const event = this.data.events.find((item) => item?.id === link.id);
      if (event) this.openEvent(event, null);
      return;
    }
    if (link.kind === 'task') {
      const task = this.data.tasks.find((item) => item?.id === link.id);
      if (task) this.openTask(task);
      return;
    }
    if (link.kind === 'note' && target.date) {
      this.select(target.date);
      const field = byId('fullNote');
      if (field) {
        field.focus();
        field.scrollIntoView({ block: 'nearest' });
      }
    }
  }

  // The JSON file is the restore format: it carries metadata, the format
  // version and the document schema, and the import merges by stable record id.
  async exportTradeJournal() {
    const entries = Array.isArray(this.data.trades) ? this.data.trades : [];
    if (!entries.length) {
      showToast(this.t('tradeExportEmpty'), 'error');
      return;
    }
    let content;
    try {
      content = serializeTradeJournal(entries, {
        exportedAt: new Date().toISOString(),
        timeZone: this.prefs.timeZoneId
      });
    } catch (error) {
      showToast(this.transferError({ error: error?.code, limit: error?.limit }), 'error');
      return;
    }
    const result = await bridge.saveFile(`${TRADE_JOURNAL_FILE_NAME}.json`, content, {
      mime: 'application/json;charset=utf-8'
    });
    if (result.ok) showToast(this.t('tradeExportSaved'), 'success');
    else if (!result.cancelled) showToast(this.transferError(result), 'error');
  }

  async exportTradeJournalCsv() {
    const entries = Array.isArray(this.data.trades) ? this.data.trades : [];
    if (!entries.length) {
      showToast(this.t('tradeExportEmpty'), 'error');
      return;
    }
    let content;
    try {
      content = serializeTradeJournalCsv(entries, {
        exportedAt: new Date().toISOString(),
        timeZone: this.prefs.timeZoneId
      });
    } catch (error) {
      showToast(this.transferError({ error: error?.code, limit: error?.limit }), 'error');
      return;
    }
    const result = await bridge.saveFile(`${TRADE_JOURNAL_FILE_NAME}.csv`, content, {
      mime: 'text/csv;charset=utf-8'
    });
    if (result.ok) showToast(this.t('tradeCsvSaved'), 'success');
    else if (!result.cancelled) showToast(this.transferError(result), 'error');
  }

  async importTradeJournal() {
    if (this._readOnlyReason) {
      showToast(this.t('tradeReadOnly'), 'error');
      return;
    }
    const picked = await bridge.pickFile({ accept: '.json,application/json', maxBytes: TRADE_JOURNAL_MAX_BYTES });
    if (!picked.ok) {
      if (!picked.cancelled) showToast(this.transferError(picked), 'error');
      return;
    }
    const parsed = parseTradeJournal(picked.content);
    if (!parsed.ok) {
      showToast(parsed.code === 'too-large'
        ? this.transferError({ error: 'too-large', limit: parsed.limit })
        : this.t(tradeJournalErrorKey(parsed.code)), 'error');
      return;
    }
    if (!parsed.trades.length) {
      showToast(this.t('tradeImportEmpty'), 'error');
      return;
    }
    const merged = mergeTradeJournal(this.data.trades, parsed.trades, {
      exists: (link) => Boolean(this.tradeLinkTarget(link))
    });
    if (!merged.added) {
      showToast(this.t('tradeImportNothing'), 'success');
      return;
    }
    // The application backup is the safety net for the whole document; the
    // journal file itself is only a portable copy of these records (P8-03 owns
    // the whole-document restore).  A surface without a backup API (the browser
    // preview) can still import, because the merge is additive and never
    // rewrites a stored record.
    const backup = await bridge.backupNow();
    if (!backup.ok && !backup.unsupported && backup.error !== 'no-data') {
      showToast(`${this.t('backup')}: ${backup.error || this.t('error')}`, 'error');
      return;
    }
    const candidate = { ...this.data, trades: merged.trades };
    try {
      // A merge that the document cannot hold is refused before it is applied.
      serializeData(candidate);
    } catch (error) {
      showToast(String(error?.message || error), 'error');
      return;
    }
    this.data.trades = merged.trades;
    this.scheduleSave();
    this.refresh();
    showToast(this.t('tradeImportDone', {
      added: this.localize(merged.added),
      skipped: this.localize(merged.skipped)
    }), 'success');
    if (merged.rejected.length) {
      showToast(this.t('tradeImportRejected', { n: this.localize(merged.rejected.length) }), 'error');
    } else if (merged.danglingLinks) {
      showToast(this.t('tradeImportDangling', { n: this.localize(merged.danglingLinks) }), 'error');
    }
  }

  // ---------- post-trade outcome (P6-03 / TRD-03) ----------
  openTradeOutcome(id) {
    const entry = (Array.isArray(this.data.trades) ? this.data.trades : []).find((item) => item?.id === id);
    if (!entry || entry.state !== 'approved') return null;
    return openTradeOutcomeDialog(this, entry);
  }

  // The dialog collects the patch and this method is the only writer: the core
  // proves the pre-trade plan is unchanged before the record is replaced.
  saveTradeOutcome(id, patch) {
    if (this._readOnlyReason) {
      showToast(this.t('tradeReadOnly'), 'error');
      return null;
    }
    const index = this.data.trades.findIndex((item) => item?.id === id);
    if (index < 0) return null;
    let next;
    try {
      next = recordTradeOutcomeEntry(this.data.trades[index], patch, { now: new Date().toISOString() });
    } catch (error) {
      const key = error?.code === 'trade-not-approved'
        ? 'tradeOutcomeNeedsPlan'
        : error instanceof RangeError ? 'tradeTextTooLong' : 'tradeOutcomeSaveFailed';
      showToast(this.t(key), 'error');
      return null;
    }
    this.data.trades[index] = next;
    this.scheduleSave();
    this.refresh();
    showToast(this.t('tradeOutcomeSaved'), 'success');
    return next;
  }

  // ---------- personal cross-module report (P7-05 / RPT-01) ----------
  // The report is a query over the shared document.  Its period, anchor and
  // expanded drill panels are session view state, never a preference, and the
  // page never writes: a drill row only hands the stored record to the editor
  // that already owns it.
  get reportPeriod() {
    return this._reportPeriod;
  }

  get reportAnchor() {
    return this._reportAnchor;
  }

  reportModel() {
    const options = {
      period: this._reportPeriod,
      anchorISO: this._reportAnchor,
      now: new Date(),
      timeZoneId: this.prefs.timeZoneId,
      weekStartsOn: this.weekStartsOn,
      calendar: this.prefs.primaryCalendar,
      calendarOptions: { provider: this.prefs.hijriProvider, adjust: this.prefs.hijriAdjust },
      events: this.data.events,
      tasks: this.data.tasks,
      focus: this.data.focus,
      trades: this.data.trades
    };
    const work = (this.data.events?.length || 0) + (this.data.tasks?.length || 0)
      + (this.data.trades?.length || 0);
    // Same rule as the review: a metric that reads the live clock is keyed by
    // the minute, so a cached model is never more than a minute old.
    const minute = Math.floor(Date.now() / 60000);
    const result = this.derivedModel('report', `v${this.version}:${minute}:${options.period}:${options.anchorISO}:${options.timeZoneId}:${options.calendar}`, {
      work,
      build: () => buildPersonalReport(options),
      buildChunked: (runOptions) => buildPersonalReportChunked(options, runOptions),
      pending: () => buildPersonalReport({
        ...options, events: undefined, tasks: undefined, focus: undefined, trades: undefined
      })
    });
    return result.pending ? { ...result.model, pending: true, progress: result.progress } : result.model;
  }

  setReportPeriod(period) {
    if (!REPORT_PERIODS.includes(period) || period === this._reportPeriod) return;
    this._reportPeriod = period;
    this._reportDrill.clear();
    this.refresh();
    document.querySelector(`.report-period-btn[data-period="${period}"]`)?.focus();
  }

  navigateReport(delta) {
    if (this._reportPeriod === 'month') {
      // A month is a calendar month, so a step is the neighbouring month, not
      // a fixed number of days.
      const range = reportRange({
        period: 'month',
        anchorISO: this._reportAnchor,
        timeZoneId: this.prefs.timeZoneId,
        calendar: this.prefs.primaryCalendar,
        calendarOptions: { provider: this.prefs.hijriProvider, adjust: this.prefs.hijriAdjust }
      });
      this._reportAnchor = delta > 0 ? addDaysToISO(range.to, 1) : addDaysToISO(range.from, -1);
    } else {
      this._reportAnchor = addDaysToISO(this._reportAnchor, delta * (this._reportPeriod === 'week' ? 7 : 1));
    }
    this._reportDrill.clear();
    this.refresh();
  }

  reportToday() {
    this._reportAnchor = this.localTodayISO();
    this._reportDrill.clear();
    this.refresh();
    byId('reportToday')?.focus();
  }

  reportDrillOpen(metricId) {
    return this._reportDrill.has(metricId);
  }

  toggleReportDrill(metricId) {
    if (this._reportDrill.has(metricId)) this._reportDrill.delete(metricId);
    else this._reportDrill.add(metricId);
    this.refresh();
    document.querySelector(`.report-drill-toggle[data-drill-metric="${CSS.escape(String(metricId))}"]`)?.focus();
  }

  // A drill row is only a reference: opening it hands the stored record to the
  // editor that already owns it.  No write happens here.
  openReportSource(item) {
    const kind = item?.kind;
    const id = item?.id;
    if (kind === 'event') {
      const event = this.data.events.find((entry) => entry?.id === id);
      if (event) {
        this.openEvent(event, null);
        return;
      }
    } else if (kind === 'task') {
      const task = this.data.tasks.find((entry) => entry?.id === id);
      if (task) {
        this.openTask(task);
        return;
      }
    } else if (kind === 'focus') {
      this.setView('focus');
      return;
    } else if (kind === 'trade') {
      const trade = (Array.isArray(this.data.trades) ? this.data.trades : []).find((entry) => entry?.id === id);
      if (trade) {
        this.setView('trades');
        if (trade.state === 'draft') this.editTradeDraft(id);
        else this.openTradeOutcome(id);
        return;
      }
    }
    showToast(this.t('reportSourceMissing'), 'error');
  }

  // ---------- behaviour and adherence report (P6-05 / TRD-05) ----------
  // The report is a query over the records the page already owns.  It writes
  // nothing, stores nothing and interprets nothing: it counts what the user
  // recorded and hands every number its own denominator and sample size.
  get tradeReportPeriod() {
    return this._tradeReportPeriod;
  }

  tradeReportModel() {
    return buildTradeReport({
      trades: this.data.trades,
      sessions: this.prefs.tradingSessions,
      period: this._tradeReportPeriod,
      now: new Date(),
      timeZoneId: this.prefs.timeZoneId,
      weekStartsOn: this.weekStartsOn
    });
  }

  setTradeReportPeriod(period) {
    if (!TRADE_REPORT_PERIODS.includes(period) || period === this._tradeReportPeriod) return;
    this._tradeReportPeriod = period;
    this.refresh();
    document.querySelector(`.trade-report-period-btn[data-period="${period}"]`)?.focus();
  }

  // Editing the template never rewrites a decided plan: a draft follows the
  // template, an approved or abandoned entry keeps the snapshot it was judged
  // against.
  updateTradeTemplate(patch) {
    const current = this.tradeTemplate;
    // Every edit is a new revision.  A plan records the revision it was written
    // against, so bumping here never changes an earlier record's own snapshot.
    const template = normalizeTradeTemplate({ ...current, ...patch, version: current.version + 1 });
    if (!template) return;
    this.data.preferences = normalizePreferences({ ...this.data.preferences, tradeTemplate: template });
    const draft = this.activeTradeDraft();
    if (draft) {
      const index = this.data.trades.findIndex((item) => item?.id === draft.id);
      if (index >= 0) this.data.trades[index] = applyTradeTemplate(draft, template);
    }
    this.scheduleSave();
    this.refresh();
  }

  setTradeRequiredField(field, required) {
    if (!TRADE_FIELDS.includes(field)) return;
    const current = this.tradeTemplate.requiredFields;
    const requiredFields = required
      ? [...new Set([...current, field])]
      : current.filter((item) => item !== field);
    this.updateTradeTemplate({ requiredFields });
    showToast(this.t('tradeTemplateSaved'), 'success');
  }

  renameTradeTemplateItem(itemId, label) {
    const checklist = this.tradeTemplate.checklist.map((item) => (item.id === itemId
      ? { ...item, label: String(label ?? '').slice(0, TRADE_CHECKLIST_LABEL_MAX) }
      : item));
    this.updateTradeTemplate({ checklist });
  }

  setTradeTemplateItemRequired(itemId, required) {
    const checklist = this.tradeTemplate.checklist.map((item) => (item.id === itemId
      ? { ...item, required: Boolean(required) }
      : item));
    this.updateTradeTemplate({ checklist });
  }

  removeTradeTemplateItem(itemId) {
    this.updateTradeTemplate({ checklist: this.tradeTemplate.checklist.filter((item) => item.id !== itemId) });
  }

  addTradeTemplateItem(label) {
    const text = String(label ?? '').trim();
    if (!text) {
      showToast(this.t('tradeTemplateEmptyLabel'), 'error');
      return;
    }
    if (this.tradeTemplate.checklist.length >= TRADE_CHECKLIST_MAX_ITEMS) {
      showToast(this.t('tradeFull', { n: this.localize(TRADE_CHECKLIST_MAX_ITEMS) }), 'error');
      return;
    }
    this.updateTradeTemplate({
      checklist: [...this.tradeTemplate.checklist, {
        id: generateId('chk'),
        label: text.slice(0, TRADE_CHECKLIST_LABEL_MAX),
        required: false
      }]
    });
    showToast(this.t('tradeTemplateSaved'), 'success');
  }

  // ---------- strategy rules (P6-04 / TRD-04) ----------
  // The rules are the user's own text.  Nothing here suggests a rule, and the
  // rule list only feeds the plan snapshot and the descriptive review.
  addTradeRule(text) {
    const value = String(text ?? '').trim();
    if (!value) {
      showToast(this.t('tradeRuleEmptyText'), 'error');
      return;
    }
    if (this.tradeTemplate.rules.length >= TRADE_RULES_MAX) {
      showToast(this.t('tradeFull', { n: this.localize(TRADE_RULES_MAX) }), 'error');
      return;
    }
    this.updateTradeTemplate({
      rules: [...this.tradeTemplate.rules, { id: generateId('rule'), text: value.slice(0, TRADE_RULE_TEXT_MAX) }]
    });
    showToast(this.t('tradeTemplateSaved'), 'success');
  }

  renameTradeRule(ruleId, text) {
    const value = String(text ?? '').slice(0, TRADE_RULE_TEXT_MAX);
    if (!value.trim()) {
      // An empty rule is not a rule; the field is restored instead of dropping
      // the user's rule from the template without a word.
      showToast(this.t('tradeRuleEmptyText'), 'error');
      this.refresh();
      return;
    }
    this.updateTradeTemplate({
      rules: this.tradeTemplate.rules.map((rule) => (rule.id === ruleId ? { ...rule, text: value } : rule))
    });
  }

  removeTradeRule(ruleId) {
    this.updateTradeTemplate({
      rules: this.tradeTemplate.rules.filter((rule) => rule.id !== ruleId)
    });
  }

  // ---------- quick capture (P4-02) ----------
  // The panel is opened by the global shortcut, the tray entry or the popup's
  // own button. It writes only to the inbox, through the same validated path as
  // the composer: no parsing, no event/task/note creation and no schema change.
  get captureOpen() {
    return this._captureOpen;
  }

  get hotkeyState() {
    return this._hotkeyState;
  }

  openQuickCapture() {
    if (this._readOnlyReason) {
      showToast(this.t('quickCaptureReadOnly'), 'error');
      return false;
    }
    if ((document.body.dataset.mode || 'dock') !== 'popup') this.openPopup();
    this._captureOpen = true;
    this.applyCaptureVisibility();
    const input = byId('captureText');
    if (input) {
      // The composer buffer is shared, so a half-typed capture from an earlier
      // session is still there when the shortcut opens the panel.
      if (!input.value && this._inboxDraft.text) input.value = this._inboxDraft.text;
      input.focus();
      const end = input.value.length;
      try { input.setSelectionRange(end, end); } catch { /* selection is a nicety */ }
    }
    return true;
  }

  closeQuickCapture() {
    if (!this._captureOpen) return false;
    this._captureOpen = false;
    this.applyCaptureVisibility();
    return true;
  }

  applyCaptureVisibility() {
    const panel = byId('capturePanel');
    if (!panel) return;
    panel.classList.toggle('hidden', !this._captureOpen);
    panel.setAttribute('aria-hidden', String(!this._captureOpen));
    // The covered popup content is hidden in CSS through this flag, which also
    // takes it out of the tab order and the accessibility tree without touching
    // the grid element that the popup re-creates on every render.
    document.body.dataset.captureOpen = this._captureOpen ? 'true' : 'false';
  }

  // Every static control in index.html carries a Persian label in the markup.
  // On an English locale those labels must change too, otherwise a screen
  // reader announces a Persian name for an English UI (LOC-01 / A11Y-01).
  syncStaticLabels() {
    const surface = (id, value) => {
      const el = byId(id);
      if (el) el.setAttribute('aria-label', value);
    };
    const label = (id, value) => {
      const el = byId(id);
      if (!el) return;
      el.setAttribute('aria-label', value);
      el.title = value;
    };
    const text = (id, value) => {
      const el = byId(id);
      if (el) el.textContent = value;
    };

    surface('dockView', this.t('dockLabel'));
    surface('popupView', this.t('popupLabel'));
    surface('fullView', this.t('fullLabel'));
    surface('popupEvents', this.t('dayEvents'));
    surface('reminderTray', this.t('reminders'));
    surface('quickMenu', this.t('quickMenu'));
    surface('viewMenu', this.t('viewMoreLabel', { view: this.t(viewLabelKey(this.viewMode)) }));

    label('popupClose', this.t('close'));
    label('fullSearch', this.t('search'));
    label('fullPopup', this.t('quickView'));
    label('fullClose', this.t('backToDock'));
    label('fullPrev', this.t('previous'));
    label('fullNext', this.t('next'));
    this.syncWindowControls();

    text('popupFull', this.t('fullView'));
    text('popupClearNote', this.t('clear'));
    text('quickActionsTitle', this.t('quickActions'));
    text('panelAddReminder', this.t('reminderAdd'));
    text('panelQuickTask', `+ ${this.t('addTask')}`);
    text('panelQuickEvent', `+ ${this.t('addEvent')}`);
    text('eventsSectionTitle', this.t('events'));
    text('tasksSectionTitle', this.t('tasks'));
    text('panelKicker', this.t('selectedDay'));
    text('panelAddEvent', `+ ${this.t('add')}`);
    text('panelAddTask', `+ ${this.t('add')}`);
    label('panelAddEvent', this.t('addEvent'));
    label('panelAddTask', this.t('addTask'));
    text('todayBtn', this.t('today'));
    text('fullAddEvent', `+ ${this.t('addEvent')}`);
    text('fullAddTask', `+ ${this.t('addTask')}`);
    text('fullSettings', this.t('settings'));
    text('fullImport', this.t('importICS'));
    text('fullExport', this.t('exportICS'));

    const tabs = document.querySelector('.view-tabs');
    if (tabs) tabs.setAttribute('aria-label', this.t('views'));
    const popupNoteLabel = document.querySelector('label[for="popupNote"]');
    if (popupNoteLabel) popupNoteLabel.textContent = this.t('dailyNoteToday');
    const fullNoteLabel = document.querySelector('label[for="fullNote"]');
    if (fullNoteLabel) fullNoteLabel.textContent = this.t('notes');
    // Daily storage (P2): the attachment action, the retry action and the store
    // line are the same in both surfaces, so they are labelled in one place.
    text('popupAttachFile', `+ ${this.t('dailyAttach')}`);
    text('fullAttachFile', `+ ${this.t('dailyAttach')}`);
    text('popupDailyRetry', this.t('dailyRetrySave'));
    text('fullDailyRetry', this.t('dailyRetrySave'));
    label('popupAttachFile', this.t('dailyAttach'));
    label('fullAttachFile', this.t('dailyAttach'));
    this.renderDailyStoreState();
    this.paintDailyNoteState(this._mode === 'popup' ? this.popupISO() : this.selectedISO);
    const period = byId('periodLabel');
    if (period) period.title = this.t('chooseDate');
    label('taskStatusFilter', this.t('filterStatus'));
    label('taskPriorityFilter', this.t('filterPriority'));
    // The pin label depends on pin state, so renderPin owns it — but it must
    // repaint here too, or a locale switch leaves the hidden popup's pin
    // announced in the previous language.
    this.renderPin();
  }

  syncCaptureLabels() {
    for (const [id, text] of Object.entries({
      captureTitle: this.t('quickCaptureTitle'),
      captureHint: this.t('quickCaptureHint'),
      captureSave: this.t('quickCaptureSave'),
      captureReview: this.t('captureReview')
    })) {
      const el = byId(id);
      if (el) el.textContent = text;
    }
    const input = byId('captureText');
    if (input) input.placeholder = this.t('quickCapturePlaceholder');
    const captureClose = byId('captureClose');
    if (captureClose) {
      captureClose.title = this.t('close');
      captureClose.setAttribute('aria-label', this.t('close'));
    }
  }

  submitQuickCapture() {
    const input = byId('captureText');
    const item = this.captureInboxText(input?.value ?? '');
    if (!item) return null;
    if (input) input.value = '';
    this.closeQuickCapture();
    showToast(this.t('quickCaptureSaved'), 'success');
    return item;
  }

  // ---------- capture review (P4-04) ----------
  // The parser only proposes (ADR-007) and this is the single path from a
  // capture to a timed event or a task: the dialog shows every field it will
  // write, and nothing is created until the user confirms.  Cancelling writes
  // nothing and leaves the raw text in the field and in the draft preference.
  async reviewQuickCapture() {
    if (this._readOnlyReason) {
      showToast(this.t('inboxReadOnly'), 'error');
      return null;
    }
    const input = byId('captureText');
    const rawText = String(input?.value ?? this._inboxDraft.text ?? '').trim();
    if (!rawText) {
      showToast(this.t('inboxEmptyText'), 'error');
      return null;
    }
    let parsed = null;
    let parseFailed = false;
    try {
      parsed = parsePersianText(rawText, { now: new Date(), timeZone: this.prefs.timeZoneId });
    } catch {
      // A parse failure is shown as an issue, never as a silent empty review.
      parseFailed = true;
    }
    const decision = await openCaptureReview(this, { rawText, parsed, parseFailed });
    const action = decision?.action;
    if (action === 'cancelled' || !action) {
      input?.focus();
      return null;
    }
    if (action === 'inbox') {
      const item = this.captureInboxText(rawText);
      if (!item) return null;
      if (input) input.value = '';
      this.closeQuickCapture();
      showToast(this.t('quickCaptureSaved'), 'success');
      return item;
    }
    let record;
    try {
      record = action === 'event'
        ? normalizeEvent(captureReviewEventInput(decision.review))
        : normalizeTask(captureReviewTaskInput(decision.review));
    } catch (error) {
      showToast(String(error?.message || error), 'error');
      return null;
    }
    if (action === 'event') this.saveEvent(record);
    else this.saveTask(record);
    if (input) input.value = '';
    this.setInboxDraftText('');
    this.closeQuickCapture();
    return record;
  }

  // The host owns registration; the UI persists the preference and shows the
  // state the host actually applied (registered, conflict, permission, ...).
  async syncHotkeyToHost() {
    let result;
    try {
      result = await bridge.setHotkey(this.prefs.quickCaptureEnabled !== false,
        this.prefs.quickCaptureHotkey || HOTKEY_DEFAULT_GESTURE);
    } catch {
      // An unanswered request must not break the UI; the status line stays empty.
      return null;
    }
    if (result?.unsupported) return null;
    if (result?.ok) this.applyHotkeyState(result);
    else this.applyHotkeyState({ ...(result || {}), ok: false, enabled: true });
    return this._hotkeyState;
  }

  applyHotkeyState(state) {
    this._hotkeyState = state || null;
    this.renderHotkeyState();
    if (this._hotkeyState && this._hotkeyState.enabled !== false && !hotkeyStatusOk(this._hotkeyState)) {
      showToast(this.t(hotkeyStatusMessageKey(this._hotkeyState)), 'warning');
    }
  }

  hotkeyStateText() {
    if (!this._hotkeyState) return '';
    return this.t(hotkeyStatusMessageKey(this._hotkeyState));
  }

  renderHotkeyState() {
    const el = byId('hotkeyState');
    if (el) el.textContent = this.hotkeyStateText();
  }

  setQuickCaptureEnabled(enabled) {
    this.updatePrefs({ quickCaptureEnabled: Boolean(enabled) });
    // The host registration follows the committed preference, not a preview.
    return this._preview ? Promise.resolve(null) : this.syncHotkeyToHost();
  }

  renderPopupSummaryOnly() {
    if (!byId('popupSummary')) return;
    const iso = this.popupISO();
    const info = this.dayInfo(iso);
    const summary = byId('popupSummary');
    // The summary and the event list depend on the popup's day and the
    // document; the note field and the save state are painted on every call so
    // they never go stale while the lists stay correct (P3).
    if (this._renderGate.shouldRebuild('popupSummary', popupSummarySignature(this))) {
      replace(summary, [
        h('strong', {}, this.formatDate(iso)),
        h('span', { class: info.isHoliday ? 'is-holiday' : '' }, info.holidays.length ? info.holidays.map((entry) => entry.title).join(this.locale === 'fa' ? '، ' : ', ') : (info.events.length ? info.events.map((item) => item.event.title).join(this.locale === 'fa' ? '، ' : ', ') : this.t('noEvents')))
      ]);
      const list = byId('popupEvents');
      replace(list, info.events.slice(0, 4).map((item) => h('button', {
        type: 'button',
        class: 'quick-item',
        'aria-label': `${item.occurrence.allDay ? this.t('allDay') : this.formatTime(item.occurrence.time)}, ${item.event.title}`,
        onclick: () => this.openEvent(item.event, item.occurrence)
      }, [
        h('i', { class: 'swatch', 'aria-hidden': 'true', style: { background: item.event.color || this.categoryColor(item.event.category) } }),
        h('span', { class: 'time' }, item.occurrence.allDay ? this.t('allDay') : this.formatTime(item.occurrence.time)),
        h('span', { class: 'label' }, item.event.title)
      ])));
    }
    const note = byId('popupNote');
    if (note && document.activeElement !== note) note.value = this.getNote(iso);
    fitTextarea(note);
    this.paintDailyNoteState(iso);
  }

  monthGridFor(iso, weeks) {
    const parts = this.dateParts(iso);
    return { year: parts.year, month: parts.month, weeks };
  }

  beginVisibleRange(fromISO, toISO) {
    // The occurrence index only changes when the requested range or the
    // document changes. `invalidate()` nulls `_visibleIndex` on every data or
    // preference change, so a non-null index already reflects the current
    // version; rebuilding it on every repaint of the same surface is the same
    // duplicated calculation the gate removes from the DOM (P3). A surface
    // switch that changes the range still rebuilds.
    if (this._visibleIndex && this._visibleRange
      && this._visibleRange.fromISO === fromISO && this._visibleRange.toISO === toISO) {
      return;
    }
    this._visibleRange = { fromISO, toISO };
    this._visibleIndex = this.buildOccurrenceIndex(fromISO, toISO);
  }

  renderFull() {
    if (!byId('calendarStage')) return;
    if (document.body.dataset.mode !== 'full') return;
    this.beginVisibleRange(addDaysToISO(this.selectedISO, -400), addDaysToISO(this.selectedISO, 500));
    byId('brandName').textContent = this.t('appName');
    byId('brandVersion').textContent = this.appVersion;
    byId('fullClock').textContent = this.formatTime(this.referenceWallTime().time);
    byId('fullToday').textContent = this.formatDate(this.todayISO);
    for (const tab of document.querySelectorAll('.view-tabs .tab')) {
      const active = tab.dataset.view === this.viewMode;
      tab.classList.toggle('active', active);
      // The data attribute is the routing key; the label comes from i18n.
      tab.textContent = this.t(viewLabelKey(tab.dataset.view));
      tab.id = `view-tab-${tab.dataset.view}`;
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', String(active));
      tab.setAttribute('aria-controls', 'calendarStage');
      tab.tabIndex = active ? 0 : -1;
    }
    this.renderViewNav();
    const stage = byId('calendarStage');
    const activeTab = document.querySelector(`.view-tabs .tab[data-view="${this.viewMode}"]`);
    if (stage) {
      stage.setAttribute('role', 'tabpanel');
      // A supporting page has no tab, so the twin button that named and opened
      // it labels the panel instead of an empty reference.
      stage.setAttribute('aria-labelledby', activeTab ? activeTab.id : 'viewMore');
      if (!stage.hasAttribute('tabindex')) stage.setAttribute('tabindex', '0');
    }
    // The stage tree is the expensive part of a full repaint (a month grid is
    // 42 day buttons, a year view 168). It is rebuilt only when the signature
    // of the state that feeds its DOM changes; a clock tick, a save or a
    // reminder poll that leaves the view, the selection and the document
    // untouched repaints the chrome and the day panel but not the grid (P3).
    if (this._renderGate.shouldRebuild('stage', stageSignature(this))) {
      let content;
      if (this.viewMode === 'month') content = renderMonth(this);
      else if (this.viewMode === 'week') content = renderWeek(this);
      else if (this.viewMode === 'day') content = renderDay(this);
      else if (this.viewMode === 'year') content = renderYear(this);
      else if (this.viewMode === 'nownext') content = renderNowNext(this);
      else if (this.viewMode === 'inbox') content = renderInbox(this);
      else if (this.viewMode === 'history') content = renderActivity(this);
      else if (this.viewMode === 'focus') content = renderFocus(this);
      else if (this.viewMode === 'review') content = renderReview(this);
      else if (this.viewMode === 'reports') content = renderReports(this);
      else if (this.viewMode === 'trades') content = renderTrades(this);
      else if (this.viewMode === 'search') content = renderSearch(this);
      else content = renderAgenda(this);
      replace(stage, content);
      // Observability hook for the perf harness: counts actual stage rebuilds
      // (not renderFull calls), so a gated refresh that skips the rebuild is
      // distinguishable from one that performs it.
      this.__stageRebuilds = (this.__stageRebuilds || 0) + 1;
    }

    const parts = this.dateParts(this.selectedISO);
    const label = this.viewMode === 'year'
      ? `${this.localize(this.viewYear)}`
      : this.viewMode === 'week'
        ? `${this.t('weekOf')} ${this.formatDate(this.weekStartISO(this.selectedISO))}`
        : this.viewMode === 'day'
          ? this.formatDate(this.selectedISO)
          : this.viewMode === 'nownext'
            ? this.t('nowNext')
            : this.viewMode === 'inbox'
              ? this.t('inbox')
              : this.viewMode === 'history'
                ? this.t('history')
                : this.viewMode === 'focus'
                  ? this.t('focus')
                  : this.viewMode === 'review'
                    ? this.t('review')
                    : this.viewMode === 'reports'
                      ? this.t('reports')
                      : this.viewMode === 'trades'
                      ? this.t('trades')
                      : this.viewMode === 'search'
                        ? this.t('search')
                        : `${this.system.monthName(parts.month, this.locale)} ${this.localize(parts.year)}`;
    byId('periodLabel').textContent = label;
    byId('todayBtn').textContent = this.t('today');
    byId('fullAddEvent').textContent = `+ ${this.t('addEvent')}`;
    byId('fullAddTask').textContent = `+ ${this.t('addTask')}`;
    byId('fullSettings').textContent = this.t('settings');
    byId('fullImport').textContent = this.t('importICS');
    byId('fullExport').textContent = this.t('exportICS');
    byId('fullSearch').title = this.t('search');
    byId('fullPopup').title = this.t('quickView');
    byId('fullClose').title = this.t('backToDock');
    this.syncWindowControls();

    this.renderDayPanel();
    this.renderCompanionPanel();
    byId('companionClocksTitle').textContent = this.t('companionClocks');
    byId('tradingSessionsTitle').textContent = this.t('tradingSessions');
    byId('statusZone').textContent = `${this.prefs.timeZoneId} · ${this.formatSecondaryAll(this.selectedISO)}`;
    const inboxActive = inboxCounts(this.data.inbox).active;
    byId('statusCounts').textContent = `${activeRecords(this.data.events).length} ${this.t('eventCount')} · ${activeRecords(this.data.tasks).length} ${this.t('taskCount')} · ${Object.keys(this.data.notes).length} ${this.t('noteCount')} · ${this.t('inboxCountSummary', { n: this.localize(inboxActive) })}`;
    byId('statusData').textContent = this.t('dataSafe');
  }

  renderCompanionPanel() {
    const clockList = byId('companionClocks');
    const sessionList = byId('sessionList');
    if (!clockList || !sessionList) return;
    const now = new Date();
    // The zone clocks and the session states only change on a minute boundary,
    // so the 15 s clock tick rebuilds at most once per minute instead of on
    // every tick. The configured zones/sessions are part of the signature, so
    // an edit to either forces a rebuild (P3).
    const wallMinute = Math.floor(now.getTime() / 60000);
    if (this._renderGate.shouldRebuild('companion', companionSignature(this, wallMinute))) {
      const zones = (this.prefs.companionZones || []).filter((zone) => zone.enabled !== false);
      const clocks = companionClocks(now, zones);
      replace(clockList, clocks.length ? clocks.map((clock) => h('div', {
        class: 'companion-clock', dataset: { zone: clock.id }, title: `${clock.id} · ${clock.offsetLabel}`
      }, [
        h('span', { class: 'companion-label' }, clock.label),
        h('span', { class: 'companion-time' }, this.formatTime(clock.time)),
        h('span', { class: 'companion-meta' }, `${this.formatDate(clock.date)} · ${clock.offsetLabel}`)
      ])) : [h('div', { class: 'muted' }, this.t('noCompanionZones'))]);
      const sessions = (this.prefs.tradingSessions || []).filter((session) => session.enabled !== false);
      const separator = this.locale === 'fa' ? '، ' : ', ';
      replace(sessionList, sessions.length ? sessions.map((session) => {
        const state = sessionStateAt(now, session);
        const next = nextSessionTransition(now, session);
        const days = session.weekdays.map((day) => weekdayName(day, this.locale, true)).join(separator);
        const hours = `${this.formatTime(session.start)}–${this.formatTime(session.end)}`;
        const nextLabel = next ? this.t(next.type === 'open' ? 'sessionOpensAt' : 'sessionClosesAt', { time: this.formatTime(next.time) }) : '';
        const localDate = wallParts(now, session.timeZoneId).date;
        const closedToday = isSessionException(session, localDate);
        return h('div', { class: `session-item ${state.open ? 'open' : 'closed'}${closedToday ? ' exception' : ''}`, dataset: { session: session.id, state: state.open ? 'open' : 'closed' } }, [
          h('div', { class: 'session-head' }, [
            h('span', { class: 'session-label' }, session.label || hours),
            h('span', { class: 'session-state' }, state.open ? this.t('sessionOpen') : this.t('sessionClosed'))
          ]),
          h('div', { class: 'session-meta' }, `${hours} · ${days} · ${session.timeZoneId}`),
          closedToday ? h('div', { class: 'session-exception' }, this.t('sessionExceptionToday')) : null,
          nextLabel ? h('div', { class: 'session-next' }, nextLabel) : null
        ]);
      }) : [h('div', { class: 'muted' }, this.t('noSessions'))]);
    }
  }

  renderDayPanel() {
    const info = this.dayInfo(this.selectedISO);
    byId('dayPanelTitle').textContent = this.formatDate(this.selectedISO);
    byId('dayPanelSub').textContent = this.formatSecondary(this.selectedISO);
    // The three lists are rebuilt only when the day, the document or the task
    // filters change; the title, the note field and the (cheap) filter sync run
    // on every repaint so the panel never shows stale chrome (P3).
    if (this._renderGate.shouldRebuild('panel', panelSignature(this))) {
      replace(byId('holidayList'), info.holidays.map((entry) => h('div', { class: 'holiday-item', title: `${entry.provider} · ${entry.sourceUrl}` }, [
        h('span', {}, '◆'), h('span', {}, entry.title), h('span', { class: 'muted' }, entry.category === 'official' ? this.t('official') : this.t('observance'))
      ])));
      replace(byId('eventList'), info.events.length ? info.events.map((item) => h('div', { class: 'event-item' }, [
        h('button', {
          type: 'button',
          class: 'event-main',
          'aria-label': `${item.occurrence.allDay ? this.t('allDay') : this.formatTime(item.occurrence.time)}, ${item.event.title}`,
          onclick: () => this.openEvent(item.event, item.occurrence)
        }, [
          h('i', { class: 'swatch', 'aria-hidden': 'true', style: { background: item.event.color || this.categoryColor(item.event.category) } }),
          h('span', { class: 'label' }, [
            h('span', { class: 'time' }, item.occurrence.allDay ? this.t('allDay') : this.formatTime(item.occurrence.time)),
            h('strong', {}, item.event.title)
          ])
        ]),
        h('div', { class: 'event-actions' }, [
          h('button', { type: 'button', title: this.t('edit'), 'aria-label': this.t('edit'), onclick: () => this.openEvent(item.event, item.occurrence) }, [createIcon('edit')]),
          h('button', { type: 'button', title: this.t('duplicate'), 'aria-label': this.t('duplicate'), onclick: () => this.duplicateEvent(item.event) }, [createIcon('duplicate')]),
          h('button', { type: 'button', class: 'del', title: this.t('delete'), 'aria-label': this.t('delete'), onclick: () => this.confirmDeleteEvent(item.event, item.occurrence, Boolean(item.event.recurrence)) }, [createIcon('trash')])
        ])
      ])) : [h('div', { class: 'muted' }, this.t('noEvents'))]);
      const visibleTasks = filterTasks(info.tasks, this.taskFilters);
      replace(byId('taskList'), visibleTasks.length
        ? visibleTasks.map((task) => this.renderTaskItem(task))
        : [h('div', { class: 'muted' }, info.tasks.length ? this.t('taskFilterEmpty') : this.t('noTasks'))]);
    }
    this.syncTaskFilters();
    const note = byId('fullNote');
    if (note && document.activeElement !== note) note.value = this.getNote(this.selectedISO);
    fitTextarea(note);
  }

  updateNotes() {
    const popup = byId('popupNote');
    const full = byId('fullNote');
    const popupIso = this._mode === 'popup' ? this.popupISO() : this.selectedISO;
    if (popup && document.activeElement !== popup) popup.value = this.getNote(popupIso);
    if (full && document.activeElement !== full) full.value = this.getNote(this.selectedISO);
    for (const id of ['popupNote', 'fullNote']) {
      const el = byId(id);
      if (el) el.placeholder = this.t('notePlaceholder');
    }
    // The save state of the day on screen, not one shared sentence: an unsaved
    // or failed write must stay visible in both surfaces.
    this.paintDailyNoteState(popupIso);
    this.paintDailyNoteState(this.selectedISO);
    this.renderDailyStoreState();
    // Reading a day never creates its folder; the store is asked only for a day
    // that is actually being shown.
    void this.loadDailyNote(popupIso);
    void this.loadDailyNote(this.selectedISO);
    this.fitNoteFields();
  }

  // ---------- clocks and reminders ----------
  startClock() {
    const tick = () => {
      const wall = this.referenceWallTime();
      // The dock circle and the daily panel carry no clock (P1); only the
      // full surface header still shows the time of day.
      const fullClock = byId('fullClock');
      if (fullClock) fullClock.textContent = this.formatTime(wall.time);
      if (this.todayISO !== wall.date) {
        this.todayISO = wall.date;
        this.renderDock();
        if (this._mode === 'popup') this.renderPopup();
      }
      // The page reports live distances, so it is recomputed when the displayed
      // minute changes. An open modal owns the focus and is left alone.
      if (this._mode === 'full') this.renderCompanionPanel();
      if (this.viewMode === 'nownext' && this._mode === 'full' && !document.querySelector('#modalRoot .modal-backdrop')) {
        if (this._nowNextMinute !== wall.time) {
          this._nowNextMinute = wall.time;
          this.renderFull();
        }
      }
    };
    tick();
    setInterval(tick, 15000);
  }

  // The polling scheduler only asks the pure policy whether a delivery is due;
  // the repeat policy, the quiet window and the action state decide the answer.
  // A durable Windows task (P5-04) wakes the app and asks for an extra check,
  // but every delivery still happens here, so there is one dedupe ledger.
  startReminders() {
    const check = () => { this.runReminderCheck().catch(() => {}); };
    setTimeout(check, 4000);
    this._reminderTimer = setInterval(check, 60000);
  }

  // Every reminder candidate the policy has to judge: event occurrences in the
  // visible window plus open tasks with a due date. Collecting them is separate
  // from delivering, so the same list also feeds the persisted plan.
  collectReminderCandidates() {
    const candidates = [];
    const from = addDaysToISO(this.todayISO, -1);
    const to = addDaysToISO(this.todayISO, 2);

    for (const item of this.occurrencesInRange(from, to, { max: 2000 })) {
      const date = item.occurrence.date;
      const time = item.occurrence.allDay ? '09:00' : item.occurrence.time;
      let instant;
      try {
        instant = wallTimeToInstant(date, time, item.event.start.tz || this.prefs.timeZoneId).instant;
      } catch { continue; }
      for (const reminder of item.event.reminders || []) {
        const key = reminderKey({ eventId: item.event.id, date, time, minutesBefore: reminder.minutesBefore });
        if (!key) continue;
        candidates.push({
          key,
          baseFireAt: instant.getTime() - reminder.minutesBefore * 60000,
          title: item.event.title,
          body: `${time} ${item.event.title}`,
          date,
          time,
          kind: 'event',
          recordId: item.event.id,
          occurrence: item.occurrence
        });
      }
    }

    for (const task of this.data.tasks) {
      // A finished, cancelled or trashed task is not a reminder source.
      if (!isTaskOpen(task) || isRecordDeleted(task) || !task.dueDate) continue;
      const reminders = task.reminders?.length
        ? task.reminders
        : (task.reminderMinutes != null ? [{ minutesBefore: task.reminderMinutes }] : []);
      if (!reminders.length) continue;
      const time = task.dueTime || '09:00';
      let instant;
      try {
        instant = wallTimeToInstant(task.dueDate, time, this.prefs.timeZoneId).instant;
      } catch { continue; }
      for (const reminder of reminders) {
        const key = reminderKey({ taskId: task.id, date: task.dueDate, time, minutesBefore: reminder.minutesBefore });
        if (!key) continue;
        candidates.push({
          key,
          baseFireAt: instant.getTime() - reminder.minutesBefore * 60000,
          title: task.title,
          body: `${time} ${task.title}`,
          date: task.dueDate,
          time,
          kind: 'task',
          recordId: task.id
        });
      }
    }
    return candidates;
  }

  // Reminders are the in-app feature; `notificationsEnabled` only decides
  // whether Windows also shows a toast. The durable plan must stay enabled so
  // a scheduled tick can wake the app for the in-app card.
  reminderPlanEnabled() {
    return Boolean(this.prefs.remindersEnabled);
  }

  buildPlan(candidates, now = Date.now()) {
    return buildReminderPlan({
      candidates,
      now,
      firedKeys: this._fired,
      state: this._reminderState,
      quietHours: this.prefs.reminderQuietHours,
      timeZoneId: this.prefs.timeZoneId
    });
  }

  // One check: judge the candidates, deliver what is due, then publish the plan
  // the Windows tick reads. The plan is rebuilt after delivery so a delivered
  // reminder leaves the sidecar immediately (P5-04 / AC-2).
  async runReminderCheck() {
    if (!this.reminderPlanEnabled()) {
      this.publishReminderPlan({ entries: [], dueKeys: [], nextFireAt: null });
      return { delivered: 0 };
    }
    const candidates = this.collectReminderCandidates();
    const plan = this.buildPlan(candidates);
    const byKey = new Map(candidates.map((candidate) => [candidate.key, candidate]));
    let delivered = 0;
    for (const key of plan.dueKeys) {
      const candidate = byKey.get(key);
      if (!candidate) continue;
      if (await this.deliverReminder({ ...candidate, quietHours: this.prefs.reminderQuietHours })) delivered += 1;
    }
    this.publishReminderPlan(delivered ? this.buildPlan(candidates) : plan);
    return { delivered };
  }

  // The host persists this beside the document and registers the wake-up task
  // from `enabled`. An unchanged payload is not posted again, so a 60 s poll
  // does not churn the file or the Task Scheduler.
  publishReminderPlan(plan) {
    if (!bridge.isHost) return;
    const payload = serializeReminderPlan(plan, { enabled: this.reminderPlanEnabled() });
    // `generatedAt` moves on every call, so the change test compares only what
    // the host acts on: the flag and the deliveries.
    const key = JSON.stringify({ enabled: payload.enabled, items: payload.items });
    if (key === this._lastReminderPlanKey) return;
    this._lastReminderPlanKey = key;
    void bridge.setReminderPlan(payload).then((state) => {
      if (state?.ok) this.applyReminderSchedulerState(state);
    }).catch(() => {});
  }

  applyReminderSchedulerState(state) {
    this._reminderSchedulerState = state || null;
    if (state?.notifications) this._notificationCapability = state.notifications;
    this.renderReminderSchedulerState();
  }

  async refreshReminderSchedulerState() {
    if (!bridge.isHost) {
      this.applyReminderSchedulerState({ ok: false, scheduler: 'unsupported', notifications: this._notificationCapability });
      return null;
    }
    try {
      const state = await bridge.reminderSchedulerState();
      this.applyReminderSchedulerState(state);
      return state;
    } catch {
      return null;
    }
  }

  reminderSchedulerText() {
    const state = this._reminderSchedulerState;
    if (!state) return '';
    const parts = [this.t(state.scheduler === 'task' ? 'reminderSchedulerTask' : 'reminderSchedulerInProcess')];
    const notifications = state.notifications || this._notificationCapability;
    // The status line reports delivery, not only the OS probe: the user's own
    // switch is just as authoritative as a system-disabled state.
    if (!this.prefs.notificationsEnabled || (notifications && notifications.available === false)) {
      parts.push(this.t('reminderNotificationsSystemOff'));
    }
    return parts.join(' ');
  }

  // The settings page renders a live line; the text is written through
  // textContent by the shared helper, never as markup.
  renderReminderSchedulerState() {
    for (const id of ['reminderSchedulerState']) {
      const el = byId(id);
      if (el) el.textContent = this.reminderSchedulerText();
    }
  }

  // ---------- backup health (P8-03) ----------

  async refreshBackupHealth() {
    if (!bridge.isHost) {
      this.applyBackupHealth({ unsupported: true });
      return null;
    }
    try {
      const result = await bridge.backupHealth();
      this.applyBackupHealth(result?.ok ? result.health : { unsupported: true });
      return result;
    } catch {
      return null;
    }
  }

  applyBackupHealth(health) {
    this._backupHealth = health && typeof health === 'object' ? health : null;
    this.renderBackupHealth();
  }

  backupHealthView() {
    return backupHealthView(this._backupHealth, (key) => this.t(key), (iso) => this.formatDateTime(iso));
  }

  // The settings page renders live rows; every value is written through
  // textContent by the shared helper, never as markup.
  renderBackupHealth() {
    const el = byId('backupHealth');
    if (!el) return;
    const view = this.backupHealthView();
    el.dataset.state = view.stateKey;
    el.replaceChildren(...view.lines.map((line) => h('div', { class: 'backup-health-row' }, [
      h('span', { class: 'backup-health-label' }, line.label),
      h('span', { class: 'backup-health-value' }, line.value)
    ])));
  }

  // One delivery: the policy says whether it is due, a quiet window defers it,
  // and a re-armed delivery (snooze / interval) has its own fire key so it can
  // fire again without repeating the delivery it replaced.
  async deliverReminder({ key, baseFireAt, title, body, date, time, kind, recordId, occurrence = null, quietHours, now = Date.now() }) {
    const entry = this._reminderState[key] || null;
    const fireState = reminderFireState({
      fireAt: baseFireAt,
      entry,
      now,
      quietHours,
      timeZoneId: this.prefs.timeZoneId
    });
    if (!fireState.due) return false;
    // Focus DND (P5-05 / AC-4): only the defined reminder delivery is muted,
    // and it is deferred rather than dropped - the fire key is not recorded, so
    // the same reminder is delivered as soon as the session ends.
    if (shouldMuteNotification('reminder', { session: this.focusActive, dndEnabled: this.focusDndEnabled })) {
      this._focusMutedKeys.add(key);
      const stateLine = byId('focusDndState');
      if (stateLine) stateLine.textContent = this.focusDndStateText();
      return false;
    }
    const fireKey = reminderFireKey(key, entry);
    if (this._fired.has(fireKey)) return false;
    this._fired.add(fireKey);
    this.persist();
    this._reminderTray.show({
      key,
      title,
      time,
      meta: `${this.t(kind === 'task' ? 'reminderKindTask' : 'reminderKindEvent')} · ${this.formatDate(date)}`,
      fireAt: fireState.fireAt,
      date,
      kind,
      recordId,
      occurrence
    });
    // "Windows notifications" is the OS delivery switch only. Turning it off
    // keeps the in-app card above, so a reminder is never silently lost.
    if (this.prefs.notificationsEnabled) {
      const result = await bridge.notify(this.t('appName'), body, {
        date,
        kind,
        recordId,
        eventId: kind === 'event' ? recordId : null
      });
      if (result?.capability) this._notificationCapability = result.capability;
      // A disabled system notification state is explained once per session: the
      // in-app card is still there, so the reminder itself is never lost.
      if (result && result.ok === false && !this._notificationBlockedShown) {
        if (result.error === 'permission' || result.error === 'system-disabled') {
          this._notificationBlockedShown = true;
          showToast(this.t(result.error === 'system-disabled' ? 'reminderNotificationsSystemOff' : 'notificationBlocked'), 'error');
        }
      }
    }
    return true;
  }

  // The five actions are idempotent: the token is derived from the delivery and
  // the action, so a second click (or a retried call) is a no-op, and a closed
  // reminder refuses every later action.
  applyReminderAction({ key, action, minutes = null, item = null }) {
    if (!key) return { changed: false, reason: 'missing-key' };
    const actionId = reminderActionToken(key, action, item?.fireAt || null);
    const result = applyReminderAction(this._reminderState, {
      key,
      action,
      actionId,
      now: new Date().toISOString(),
      minutes,
      policy: this.prefs.reminderRepeatPolicy,
      quietHours: this.prefs.reminderQuietHours,
      timeZoneId: this.prefs.timeZoneId
    });
    if (!result.changed) {
      if (result.reason === 'policy-stop') showToast(this.t('reminderPolicyStop'), 'error');
      else if (result.reason === 'terminal' || result.reason === 'duplicate') showToast(this.t('reminderClosed'));
      else showToast(this.t('warning'), 'error');
      this._reminderTray.remove(key);
      return result;
    }
    this._reminderState = result.state;
    this.persistReminderState();
    this._reminderTray.remove(key);
    if (action === 'done') showToast(this.t('reminderDoneToast'), 'success');
    else if (action === 'cancel') showToast(this.t('reminderCancelledToast'));
    else if (action === 'later') {
      showToast(result.nextFireAt ? this.t('reminderLaterToast') : this.t('reminderLaterStoppedToast'));
    } else if (action === 'snooze') {
      const until = result.entry?.snoozeUntil ? new Date(result.entry.snoozeUntil) : null;
      const clock = until ? wallParts(until, this.prefs.timeZoneId) : null;
      showToast(this.t('reminderSnoozedToast', { time: clock ? this.formatTime(clock.time) : '' }), 'success');
    } else if (action === 'reschedule') {
      // The instance is closed here; the user moves the record and its new
      // start produces a fresh reminder instance with its own key.
      showToast(this.t('reminderRescheduleToast'));
      const record = item?.kind === 'task'
        ? this.data.tasks.find((task) => task.id === item.recordId)
        : this.data.events.find((event) => event.id === item.recordId);
      if (record) {
        if (item?.kind === 'task') this.openTask(record);
        else this.openEvent(record, item?.occurrence || null);
      }
    }
    return result;
  }

  persistReminderState() {
    const meta = { ...(this.data.meta || {}) };
    if (Object.keys(this._reminderState).length) meta.reminderActions = this._reminderState;
    else delete meta.reminderActions;
    this.data.meta = meta;
    this.scheduleSave();
  }

  // ---------- wiring ----------
  bindEvents() {
    const click = (id, handler) => { const el = byId(id); if (el) el.addEventListener('click', handler); };
    // A click must stay immediate: drop any pending hover deadline first.
    click('dockBtn', (event) => {
      // A native drag can make the browser synthesize a click on release; it
      // must never open the popup. A fresh pointer press clears this window,
      // and keyboard activation (detail 0) is never suppressed.
      if (event.detail !== 0 && Date.now() < this._suppressDockClickUntil) {
        this._suppressDockClickUntil = 0;
        return;
      }
      this._hoverReopenBlocked = false;
      this.openPopup({ source: 'click' });
    });
    const dockOrb = byId('dockBtn');
    if (dockOrb) {
      let windowDragBound = false;
      // A refused setPointerCapture (or a capture the window move drops) must
      // not end the gesture, so the window keeps receiving the move and the
      // release until the tracker reports the end.
      const onWindowPointerMove = (event) => {
        if (!this._dockDrag.tracking) return;
        if (dockOrb.contains(event.target)) return;
        if (endDockGesture(event)) return;
        this.trackDockPointer(event);
      };
      const onWindowPointerEnd = (event) => {
        if (!this._dockDrag.tracking) return;
        endDockGesture(event);
      };
      const onWindowPointerCancel = () => {
        if (!this._dockDrag.tracking) return;
        cancelDockGesture();
      };
      const bindWindowDragFallback = () => {
        if (windowDragBound) return;
        windowDragBound = true;
        window.addEventListener('pointermove', onWindowPointerMove, true);
        window.addEventListener('pointerup', onWindowPointerEnd, true);
        window.addEventListener('pointercancel', onWindowPointerCancel, true);
      };
      const unbindWindowDragFallback = () => {
        if (!windowDragBound) return;
        windowDragBound = false;
        window.removeEventListener('pointermove', onWindowPointerMove, true);
        window.removeEventListener('pointerup', onWindowPointerEnd, true);
        window.removeEventListener('pointercancel', onWindowPointerCancel, true);
      };
      // A native drag owns the mouse until it ends and can swallow the
      // pointerup, so the gesture is also ended by a boundary event or a move
      // that arrives with no button pressed.
      const endDockGesture = (event) => {
        if (event && (event.buttons & 1) === 1) return false;
        if (!this._dockDrag.tracking) return false;
        const result = this._dockDrag.pointerUp({ pointerId: event?.pointerId ?? -1 });
        // A boundary event can carry no id or another pointer's; the gesture
        // still ends so the tracker cannot stay armed and block hover forever.
        if (this._dockDrag.tracking) this._dockDrag.reset();
        unbindWindowDragFallback();
        this.afterDockGesture(result);
        return true;
      };
      const cancelDockGesture = () => {
        unbindWindowDragFallback();
        if (!this._dockDrag.tracking) return;
        const wasDragging = this._dockDrag.dragging;
        // A cancel restores the portable panel instead of dropping it at the
        // point where the capture was lost.
        this.finishPreviewDockDrag({ drag: false });
        this._dockDrag.pointerCancel();
        this.afterDockGesture({ drag: wasDragging, tap: false });
      };
      dockOrb.addEventListener('pointerdown', (event) => {
        if (this._mode !== 'dock' || event.button !== 0 || event.isPrimary === false) return;
        // A press hides the hint and marks the gesture as pointer-driven, so
        // the focus that follows it never paints a keyboard hint (SHV-08).
        this._dockPointerActive = true;
        this._dockTooltip.hide();
        // A press owns the pointer for the gesture: a pending hover deadline
        // is dropped and the machine records Dragging until the gesture ends,
        // so a drag can never be mistaken for a fresh hover approach.
        this._hoverOpen.beginDrag();
        // The orb is a button; a press that becomes a drag must not start a
        // text selection or the browser's own drag.
        event.preventDefault();
        // A new press is a new gesture; it may legitimately be a click. A
        // previous gesture whose pointerup was swallowed settles where it
        // stopped instead of rewinding to its start.
        this._suppressDockClickUntil = 0;
        this._hoverOpen.cancel();
        this.finishPreviewDockDrag({ drag: true });
        // Without capture a move that leaves the orb before the threshold is
        // delivered to whatever is under the cursor, so a fast drag is lost.
        try { dockOrb.setPointerCapture(event.pointerId); } catch { /* capture is best effort */ }
        bindWindowDragFallback();
        this._dockDrag.pointerDown({
          x: event.clientX, y: event.clientY, pointerId: event.pointerId,
          button: event.button, primary: event.isPrimary
        });
      });
      dockOrb.addEventListener('pointermove', (event) => {
        if (endDockGesture(event)) return;
        this.trackDockPointer(event);
      });
      dockOrb.addEventListener('pointerup', () => { this._dockPointerActive = false; });
      dockOrb.addEventListener('pointerup', endDockGesture);
      dockOrb.addEventListener('pointercancel', cancelDockGesture);
      dockOrb.addEventListener('lostpointercapture', () => {
        // Capture is also released implicitly after a plain click; only a drag
        // that lost it needs the gesture cancelled, so a tap still clicks.
        if (this._dockDrag.dragging) cancelDockGesture();
      });
      dockOrb.addEventListener('dragstart', (event) => event.preventDefault());
      // Keyboard focus is the same hint without the delay; a focus caused by a
      // press is not a keyboard user, so it stays quiet.
      dockOrb.addEventListener('focus', () => {
        if (this._dockPointerActive) return;
        if (this.dockHintGate('focus').allowed) this._dockTooltip.focus();
      });
      dockOrb.addEventListener('blur', () => this._dockTooltip.blur());
      dockOrb.addEventListener('pointerenter', (event) => {
        // Arriving on the island restores the dock's full opacity before
        // anything else: the host dims only while the pointer is away, and a
        // dimmed island must never swallow the first approach (SHV-11).
        bridge.dockPointer(true);
        // After a hover-close the pointer can still be on the orb; a fresh
        // approach (leave first) is required so the popup cannot flap. A
        // gesture that is still in progress never arms hover. Touch has no
        // hover, so its boundary event must not arm a transition either; the
        // tap itself is the immediate activation path.
        if (endDockGesture(event)) return;
        if (!hoverPointerAllowed(event.pointerType)) return;
        // The hint arms after the pointer settles on the capsule, and only when
        // hover-open (a stronger affordance on the same box) is off. Touch has
        // no hover, so its boundary event arms nothing.
        if (this.dockHintGate('pointer').allowed) this._dockTooltip.pointerEnter({ pointerType: event.pointerType });
        if (this._hoverReopenBlocked) return;
        this._hoverOpen.enter({ enabled: hoverOpenAllowed(this.hoverGate()) });
      });
      dockOrb.addEventListener('pointerleave', (event) => {
        // A leave is the fresh-approach boundary even when it also ends a
        // gesture whose pointerup a native drag swallowed. While the button is
        // still down the orb travels with the pointer, so it is not an approach.
        // The Dragging state is released by the gesture end (afterDockGesture),
        // never by the boundary event alone.
        endDockGesture(event);
        this._dockPointerActive = false;
        // Leaving the island starts the host's idle delay; the host still
        // samples the real cursor before it dims, so a boundary event the page
        // reported for a window that has already moved cannot dim the dock
        // under the pointer.
        bridge.dockPointer(false);
        this._dockTooltip.pointerLeave();
        if (event && (event.buttons & 1) === 1) return;
        this._hoverReopenBlocked = false;
        this._hoverOpen.leave();
      });
      if (!bridge.isHost) {
        window.addEventListener('resize', () => this.clampPreviewDock());
      }
      // Escape always drops the hint, even while another surface owns the key
      // handler; it is a transient visual, never a focus trap.
      document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') this._dockTooltip.escape();
      });
    }

    // Crossing the dock -> popup gap: entering the popup cancels the grace
    // deadline, leaving it re-arms the dismissal. The host window moves under
    // a stationary pointer, so a move or a press inside the panel is also an
    // arrival; relying on pointerenter alone loses the crossing.
    const popupView = byId('popupView');
    if (popupView) {
      const enterPopup = () => {
        // Detaching a dialog can deliver a late boundary event for the surface
        // underneath even after the frame that removed it, so a modal close
        // keeps the guard for a short settle window.
        if (this._modalClosing || performance.now() - this._modalClosedAt < 250) return;
        this._dismiss.enter();
      };
      popupView.addEventListener('pointerenter', enterPopup);
      popupView.addEventListener('pointermove', enterPopup);
      popupView.addEventListener('pointerdown', enterPopup);
      popupView.addEventListener('pointerleave', () => this._dismiss.leave());
      popupView.addEventListener('pointercancel', () => this._dismiss.leave());
      // P1: the daily panel has no day cells, so the panel itself owns the
      // right-click: anywhere except an editable field (or the capture panel
      // layered over it) opens today's quick menu. Editable fields keep the
      // platform menu; either way the open menu suspends the hover close.
      popupView.addEventListener('contextmenu', (event) => {
        const target = event.target instanceof Element ? event.target : null;
        if (!target || target.closest('#capturePanel, #quickMenu')
          || target.closest('input, textarea, select, [contenteditable]')) {
          this.setContextMenuOpen(true);
          return;
        }
        if (!this.openQuickMenu(event, this.popupISO())) this.setContextMenuOpen(true);
      });
    }

    const quickMenu = byId('quickMenu');
    if (quickMenu) {
      quickMenu.addEventListener('keydown', (event) => {
        if (!this._quickMenuOpen) return;
        if (event.key === 'Escape' || event.key === 'Tab') {
          event.preventDefault();
          event.stopPropagation();
          this.closeQuickMenu();
          return;
        }
        const count = quickMenu.querySelectorAll('.quick-menu-item').length;
        const next = menuIndexFor(event.key, this._quickMenuIndex, count);
        if (next === null) return;
        event.preventDefault();
        event.stopPropagation();
        this.focusQuickMenuItem(next);
      });
      // The menu is a transient surface: a pointer press anywhere outside it
      // dismisses it, and the press itself still reaches its real target.
      quickMenu.addEventListener('pointerdown', (event) => event.stopPropagation());
    }

    // Modal, context-menu and text-field state all change the dismiss gate.
    const modalRoot = byId('modalRoot');
    if (modalRoot && typeof MutationObserver !== 'undefined') {
      new MutationObserver(() => this.syncDismissSuppression()).observe(modalRoot, { childList: true });
    }
    // The platform menu swallows pointer events while it is open, so the first
    // event after it closes is what lifts the suppression. The UI's own quick
    // menu keeps the same flag set until it is dismissed.
    const clearPlatformMenu = () => {
      if (this._quickMenuOpen) return;
      this.setContextMenuOpen(false);
    };
    document.addEventListener('pointerdown', (event) => {
      if (this._viewMenuOpen && !event.target.closest?.('#viewMenu, #viewMore')) {
        this.closeViewMenu({ restoreFocus: false });
      }
      if (this._quickMenuOpen && !event.target.closest?.('#quickMenu')) {
        this.closeQuickMenu({ restoreFocus: false });
        return;
      }
      clearPlatformMenu();
    }, { passive: true });
    document.addEventListener('pointermove', clearPlatformMenu, { passive: true });
    document.addEventListener('keydown', clearPlatformMenu);
    document.addEventListener('focusin', () => this.syncDismissSuppression());
    // Detaching a focused dialog makes Chromium fire pointer boundary events
    // for the surface underneath; ignore them until the frame settles.
    document.addEventListener('shavin:modal-closing', () => { this._modalClosing = true; });
    document.addEventListener('shavin:modal-closed', () => {
      this._modalClosedAt = performance.now();
      requestAnimationFrame(() => {
        this._modalClosing = false;
        this.syncDismissSuppression();
      });
    });
    document.addEventListener('focusout', () => setTimeout(() => this.syncDismissSuppression(), 0));

    click('popupClose', () => this.dismissPopup());
    click('popupPin', () => this.cyclePin());
    click('popupFull', () => this.openFull());
    click('captureClose', () => this.closeQuickCapture());
    click('captureSave', () => this.submitQuickCapture());
    click('captureReview', () => this.reviewQuickCapture());
    const captureText = byId('captureText');
    if (captureText) {
      captureText.addEventListener('input', () => this.setInboxDraftText(captureText.value));
      captureText.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          this.closeQuickCapture();
          return;
        }
        // Ctrl+Enter saves without leaving the keyboard; plain Enter stays a
        // newline so a multi-line capture is never cut short.
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
          event.preventDefault();
          this.submitQuickCapture();
        }
      });
    }
    click('popupClearNote', () => { byId('popupNote').value = ''; fitTextarea(byId('popupNote')); this.setNote(this.popupISO(), ''); this.renderPopupSummaryOnly(); });
    // Daily storage (P2): the attachment picker and the one retry action for an
    // unsaved note.  Neither creates a folder on its own: the host writes only
    // when a file was really chosen or the save really ran.
    click('popupAttachFile', () => { void this.attachDailyFile(); });
    click('fullAttachFile', () => { void this.attachDailyFile(); });
    click('popupDailyRetry', () => { void this.retryDailyNote(); });
    click('fullDailyRetry', () => { void this.retryDailyNote(); });
    click('fullClose', () => this.closeToDock());
    click('fullPopup', () => this.openPopup());
    click('fullFullscreen', () => bridge.fullscreen(!this._fullscreen));
    click('fullMaximize', () => bridge.maximize(!this._maximized));
    click('fullMinimize', () => bridge.minimize());
    // The header search control opens the search page (ADR-019), the same one
    // `0` and Ctrl+F reach; the record-search dialog stays on the quick menu.
    click('fullSearch', () => this.openSearchView());
    click('fullSettings', () => openSettings(this));
    click('fullAddEvent', () => this.addEvent());
    click('fullAddTask', () => this.addTask());
    click('todayBtn', () => this.today());
    click('fullPrev', () => this.navigate(-1));
    click('fullNext', () => this.navigate(1));
    click('fullImport', () => this.importICS());
    click('fullExport', () => this.exportICS());
    click('panelAddEvent', () => this.addEvent());
    click('panelAddTask', () => this.addTask());
    click('panelQuickEvent', () => this.addEvent());
    click('panelQuickTask', () => this.addTask());
    click('panelAddReminder', () => this.addReminder());
    click('periodLabel', () => openDatePicker(this, this.selectedISO, (iso) => { if (iso) this.select(iso); }));

    for (const tab of document.querySelectorAll('.view-tabs .tab')) {
      tab.addEventListener('click', () => this.setView(tab.dataset.view));
    }
    // A tablist is one Tab stop: arrow keys move between tabs, Home/End jump
    // to the ends.  In RTL the visual direction is mirrored, so ArrowLeft is
    // the next tab and ArrowRight the previous one.
    const tabList = document.querySelector('.view-tabs');
    if (tabList) {
      tabList.addEventListener('keydown', (event) => {
        const tabs = [...tabList.querySelectorAll('.tab')];
        const index = tabs.indexOf(document.activeElement);
        if (index < 0) return;
        const rtl = (document.body.dir || document.documentElement.dir) === 'rtl';
        let next = null;
        if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = tabs.length - 1;
        else if (event.key === 'ArrowLeft') next = (index + (rtl ? 1 : -1) + tabs.length) % tabs.length;
        else if (event.key === 'ArrowRight') next = (index + (rtl ? -1 : 1) + tabs.length) % tabs.length;
        if (next == null) return;
        event.preventDefault();
        tabs[next].focus();
        this.setView(tabs[next].dataset.view);
      });
    }

    // The twin button opens the grouped menu; the menu itself is one column in
    // both writing directions, so Up/Down are never mirrored, Home/End jump to
    // the ends and Escape closes it and returns focus to the button.
    click('viewMore', () => this.toggleViewMenu());
    const viewMenu = byId('viewMenu');
    if (viewMenu) {
      viewMenu.addEventListener('keydown', (event) => {
        if (!this._viewMenuOpen) return;
        if (event.key === 'Escape' || event.key === 'Tab') {
          event.preventDefault();
          event.stopPropagation();
          this.closeViewMenu();
          return;
        }
        const count = viewMenu.querySelectorAll('.view-menu-item').length;
        const next = menuIndexFor(event.key, this._viewMenuIndex, count);
        if (next === null) {
          // A digit is the shortcut the row prints, so it opens that page from
          // inside the menu too and the menu does not stay open behind it.
          const shortcutView = viewForShortcut(event.key);
          if (!shortcutView) return;
          event.preventDefault();
          event.stopPropagation();
          this.closeViewMenu();
          this.setView(shortcutView);
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        this.focusViewMenuItem(next);
      });
      viewMenu.addEventListener('pointerdown', (event) => event.stopPropagation());
    }
    const popupNote = byId('popupNote');
    if (popupNote) popupNote.addEventListener('input', () => { fitTextarea(popupNote); this._noteDebounced(this.popupISO(), popupNote.value); });
    const fullNote = byId('fullNote');
    if (fullNote) fullNote.addEventListener('input', () => { fitTextarea(fullNote); this._noteDebounced(this.selectedISO, fullNote.value); });
    const dayPanelBody = byId('dayPanelBody');
    if (dayPanelBody) dayPanelBody.addEventListener('scroll', () => this.updatePanelScrollAffordance(), { passive: true });
    // The task filters only change what the day list shows; they never touch
    // the document, so no save is scheduled.
    for (const [id, key] of [['taskStatusFilter', 'status'], ['taskPriorityFilter', 'priority']]) {
      const filter = byId(id);
      if (filter) filter.addEventListener('change', () => { this.taskFilters[key] = filter.value; this.refresh(); });
    }

    // Only the two headers are window drag regions. The guard keeps every
    // button, field, link and role=button control on its own gesture, and a
    // fullscreen window never starts a move.
    const bindWindowDragZone = (selector) => {
      const zone = document.querySelector(selector);
      if (!zone) return;
      zone.addEventListener('pointerdown', (event) => {
        if (!canStartWindowDrag(event, { fullscreen: this._fullscreen })) return;
        event.preventDefault();
        bridge.drag();
      });
      zone.addEventListener('dragstart', (event) => event.preventDefault());
    };
    bindWindowDragZone('.popup-head.drag-zone');
    bindWindowDragZone('.full-head.drag-zone');

    document.addEventListener('keydown', (event) => {
      // An open dialog owns the keyboard: its own handler traps Tab and
      // settles Escape.  Without this guard Escape in a dialog also dismissed
      // the popup/full surface behind it.
      if (document.querySelector('#modalRoot .modal-card')) return;
      // Ctrl+F is the desktop convention for search and owns the key even in a
      // text field, so the search page opens from wherever the reader is.
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey
        && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        this.openSearchView();
        return;
      }
      // Escape in a text field leaves the field first; the popup stays open so
      // a half-typed note is never dismissed by a single key press.  The search
      // query is session state rather than a form to protect, so its Escape is
      // the way back to the page the search was opened from.
      if (event.key === 'Escape' && event.target.matches('input,textarea,select')) {
        if (isSearchView(this.viewMode) && this._mode === 'full') {
          event.preventDefault();
          this.closeSearchView();
          return;
        }
        event.target.blur();
        return;
      }
      if (event.target.matches('input,textarea,select')) return;
      // Keyboard equivalent of the context menu (AC-4): Shift+F10 and the Menu
      // key open the same menu for the selected day; Escape closes it.
      if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
        event.preventDefault();
        if (this._quickMenuOpen) this.closeQuickMenu();
        else this.openQuickMenu(null, this.selectedISO);
        return;
      }
      // F11 is the desktop convention: it enters fullscreen from the full
      // surface and leaves it from fullscreen.
      if (event.key === 'F11') {
        event.preventDefault();
        if (this._mode === 'full') bridge.fullscreen(!this._fullscreen);
        else this.openFull();
        return;
      }
      if (event.key === 'Escape') {
        // Escape closes the shortest-lived surface first: the grouped menu, then
        // the search page (back to the page it was opened from), and only then
        // the popup/full surface itself.
        if (this._viewMenuOpen) {
          event.preventDefault();
          this.closeViewMenu();
          return;
        }
        if (isSearchView(this.viewMode) && this._mode === 'full') {
          event.preventDefault();
          this.closeSearchView();
          return;
        }
        // Escape leaves genuine fullscreen before it dismisses the surface, so
        // the user always has a visible keyboard exit.
        if (this._fullscreen) {
          event.preventDefault();
          bridge.fullscreen(false);
          return;
        }
        this.dismissPopup();
        return;
      }
      if (event.key === 'ArrowRight') this.navigate(this.locale === 'fa' ? -1 : 1);
      else if (event.key === 'ArrowLeft') this.navigate(this.locale === 'fa' ? 1 : -1);
      else if (event.key.toLowerCase() === 't') this.today();
      else if (event.key.toLowerCase() === 'n') this.addEvent();
      else if (event.key.toLowerCase() === 'f') this.openFull();
      else if (event.key.toLowerCase() === 'p') this.openPopup();
      else if (event.key === 'PageUp') this.navigate(-1);
      else if (event.key === 'PageDown') this.navigate(1);
      else if (event.key === 'ArrowDown') { if (this._mode !== 'popup') this.select(addDaysToISO(this.selectedISO, 7)); }
      else if (event.key === 'ArrowUp') { if (this._mode !== 'popup') this.select(addDaysToISO(this.selectedISO, -7)); }
      else if (viewForShortcut(event.key)) this.setView(viewForShortcut(event.key));
    });

    window.addEventListener('online', () => {});
    // The host resizes the one native window between the dock, popup and full
    // boxes, so a resize is also the moment a queued notice becomes readable.
    // The note fields and the panel fade follow the new box. A live resize
    // raises far more events than frames, so the layout reads are coalesced to
    // one run per animation frame instead of one forced reflow per event.
    const onResize = createResizeCoalescer(() => {
      // The host resize moves the capsule, so an open hint's anchor is stale.
      this._dockTooltip.invalidate();
      this.flushDeferredOverlays();
      this.fitNoteFields();
      this.updatePanelScrollAffordance();
      // A live resize moves the caption boxes with the window.
      this.syncWindowChrome();
    });
    window.addEventListener('resize', onResize);
  }
}
