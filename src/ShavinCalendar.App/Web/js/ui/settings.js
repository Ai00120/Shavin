// Settings surface.  Every control writes through the controller so the same
// validation and persistence path is used everywhere.
import { h, openModal, button, formRow, field, select, showToast, replace } from './dom.js';
import { createIcon } from './icons.js';
import { openConfirm } from './dialogs.js';
import { bridge } from './bridge.js';
import { openEncryptedBackupCreate, openEncryptedBackupRestore } from './backup-encryption.js';
import { CALENDAR_IDS, HIJRI_PROVIDERS, localizeDigits, weekdayName, weekdayOrder } from '../core/calendar-system.js';
import { COMMON_TIME_ZONES, resolveTimeZoneId } from '../core/timezone.js';
import { SESSION_EXCEPTIONS_MAX, isValidSessionDate } from '../core/trading-sessions.js';
import { HOLIDAY_CATEGORIES } from '../core/holidays.js';
import { HOTKEY_DEFAULT_GESTURE, HOTKEY_MAX_LENGTH, normalizeHotkeyGesture } from '../core/hotkey.js';
import { formatBytes, storageUsageRows } from '../core/storage-health.js';
import {
  DAILY_DEFAULT_FOLDER, DAILY_EMPTY_FOLDER_POLICY, DAILY_NOTE_FILE, dailyRootErrorKey, isPlausibleRoot
} from '../core/daily-storage.js';
import { RELEASES_URL, VERIFY_COMMAND_HINT, formatBuildDate } from '../core/updates.js';
import { buildSettingsIndex, searchSettings } from '../core/settings-search.js';
import {
  resolveAccent, THEME_IDS, THEME_LABEL_KEYS, TEXT_SIZES, DENSITIES, POPUP_SIZES,
  WINDOW_OPACITY_MIN_PERCENT, WINDOW_OPACITY_MAX_PERCENT,
  DOCK_IDLE_DELAY_MIN_MS, DOCK_IDLE_DELAY_MAX_MS,
  DOCK_IDLE_OPACITY_MIN_PERCENT, DOCK_IDLE_OPACITY_MAX_PERCENT,
  dockIdlePreviewOpacity
} from '../core/appearance.js';
import {
  BUILTIN_PROFILES, PROFILE_KINDS, PROFILE_NAME_MAX, isBuiltinProfile
} from '../core/profiles.js';
import {
  REMINDER_REPEAT_INTERVAL_MIN_MINUTES, REMINDER_REPEAT_INTERVAL_MAX_MINUTES,
  REMINDER_REPEAT_MAX_REPEATS_MIN, REMINDER_REPEAT_MAX_REPEATS_MAX
} from '../core/reminders.js';

// The dialog's information architecture.  Each row is created once and placed
// in exactly one section, so a setting cannot be left without a destination and
// the search index, the navigation and the painted panels all read one table.
// `rowIds` covers every rendered row (52, including the daily storage root P2
// added); sections without rows hold a list (profiles, companion clocks,
// sessions) or the about block.
export const SETTINGS_SECTIONS = Object.freeze([
  {
    id: 'general', titleKey: 'settingsSectionGeneral', icon: 'settings',
    rowIds: ['general.language', 'general.theme', 'general.firstDay', 'general.digits', 'general.timeFormat']
  },
  {
    id: 'calendar', titleKey: 'settingsSectionCalendar', icon: 'calendar',
    rowIds: ['calendar.primary', 'calendar.secondary', 'calendar.timeZone', 'calendar.weekNumbers', 'calendar.reducedMotion']
  },
  {
    id: 'dock', titleKey: 'settingsSectionDock', icon: 'dock-mark',
    rowIds: ['dock.snapDistance', 'dock.hoverOpen', 'dock.hoverOpenDelay', 'dock.hoverCloseDelay', 'dock.pinSticky',
      'dock.size', 'dock.popupSize', 'dock.windowOpacity']
  },
  {
    id: 'dockIdle', titleKey: 'settingsSectionDockIdle', icon: 'moon',
    rowIds: ['dockIdle.enabled', 'dockIdle.delay', 'dockIdle.opacity', 'dockIdle.preview']
  },
  {
    id: 'appearance', titleKey: 'appearance', icon: 'palette',
    rowIds: ['appearance.accent', 'appearance.fontFamily', 'appearance.textSize', 'appearance.density']
  },
  { id: 'profiles', titleKey: 'profiles', icon: 'duplicate', rowIds: [] },
  { id: 'clocks', titleKey: 'settingsSectionClocks', icon: 'timer', rowIds: [] },
  {
    id: 'holidays', titleKey: 'holidays', icon: 'target',
    rowIds: ['holidays.show', 'holidays.country', 'holidays.region', 'holidays.coverage', 'holidays.hijriMethod', 'holidays.hijriAdjust']
  },
  {
    id: 'reminders', titleKey: 'reminders', icon: 'bell',
    rowIds: ['reminders.enabled', 'reminders.notifications', 'reminders.scheduler', 'reminders.repeatMode',
      'reminders.repeatInterval', 'reminders.repeatMax']
  },
  {
    id: 'automation', titleKey: 'settingsSectionAutomation', icon: 'pin',
    rowIds: ['automation.quietEnabled', 'automation.quietStart', 'automation.quietEnd',
      'automation.startup', 'automation.hotkeyEnabled', 'automation.hotkey']
  },
  {
    id: 'storage', titleKey: 'settingsSectionStorage', icon: 'database',
    rowIds: ['storage.dailyRoot', 'storage.capacity', 'storage.usage', 'storage.trash', 'storage.trashRetention']
  },
  {
    id: 'backup', titleKey: 'backup', icon: 'restore',
    rowIds: ['backup.health', 'backup.dataPath', 'backup.restore']
  },
  { id: 'about', titleKey: 'about', icon: 'info', rowIds: [] }
]);

// The searchable name of every row.  `keywordKeys` adds the words a user is
// likely to type but that are not in the label (e.g. «۲۴» for the time format).
export const SETTINGS_ROWS = Object.freeze({
  'general.language': { section: 'general', titleKey: 'language' },
  'general.theme': { section: 'general', titleKey: 'theme' },
  'general.firstDay': { section: 'general', titleKey: 'firstDayOfWeek' },
  'general.digits': { section: 'general', titleKey: 'digits', keywordKeys: ['persianDigits', 'latinDigits'] },
  'general.timeFormat': { section: 'general', titleKey: 'timeFormat', keywordKeys: ['twentyFour', 'twelve'] },
  'calendar.primary': { section: 'calendar', titleKey: 'primaryCalendar' },
  'calendar.secondary': { section: 'calendar', titleKey: 'secondaryCalendars' },
  'calendar.timeZone': { section: 'calendar', titleKey: 'timeZone' },
  'calendar.weekNumbers': { section: 'calendar', titleKey: 'weekNumbers', hintKey: 'weekNumbersHint' },
  'calendar.reducedMotion': { section: 'calendar', titleKey: 'reducedMotion', hintKey: 'reducedMotionHint' },
  'dock.snapDistance': { section: 'dock', titleKey: 'dockSnapDistance' },
  'dock.hoverOpen': { section: 'dock', titleKey: 'hoverOpen', hintKey: 'hoverOpenHint' },
  'dock.hoverOpenDelay': { section: 'dock', titleKey: 'hoverOpenDelay' },
  'dock.hoverCloseDelay': { section: 'dock', titleKey: 'hoverCloseDelay' },
  'dock.pinSticky': { section: 'dock', titleKey: 'pinStickySetting', hintKey: 'pinStickyHint' },
  'dock.size': { section: 'dock', titleKey: 'dockSize', hintKey: 'dockSizeHint' },
  'dock.popupSize': { section: 'dock', titleKey: 'popupSize', hintKey: 'popupSizeHint' },
  'dock.windowOpacity': { section: 'dock', titleKey: 'windowOpacity', hintKey: 'opacityHint' },
  'dockIdle.enabled': { section: 'dockIdle', titleKey: 'dockIdleDim', hintKey: 'dockIdleDimHint' },
  'dockIdle.delay': { section: 'dockIdle', titleKey: 'dockIdleDelay', hintKey: 'dockIdleDelayHint' },
  'dockIdle.opacity': { section: 'dockIdle', titleKey: 'dockIdleOpacity', hintKey: 'dockIdleOpacityHint' },
  'dockIdle.preview': { section: 'dockIdle', titleKey: 'dockIdlePreview', hintKey: 'dockIdlePreviewHint' },
  'appearance.accent': { section: 'appearance', titleKey: 'accent' },
  'appearance.fontFamily': { section: 'appearance', titleKey: 'fontFamily' },
  'appearance.textSize': { section: 'appearance', titleKey: 'fontSize', hintKey: 'textSizeHint' },
  'appearance.density': { section: 'appearance', titleKey: 'density', hintKey: 'densityHint' },
  'holidays.show': { section: 'holidays', titleKey: 'showHolidays', hintKey: 'showHolidaysHint' },
  'holidays.country': { section: 'holidays', titleKey: 'holidayCountry' },
  'holidays.region': { section: 'holidays', titleKey: 'holidayRegion' },
  'holidays.coverage': { section: 'holidays', titleKey: 'holidayCoverage' },
  'holidays.hijriMethod': { section: 'holidays', titleKey: 'hijriMethod' },
  'holidays.hijriAdjust': { section: 'holidays', titleKey: 'hijriAdjust' },
  'reminders.enabled': { section: 'reminders', titleKey: 'remindersEnabled', hintKey: 'remindersEnabledHint' },
  'reminders.notifications': { section: 'reminders', titleKey: 'notifications', hintKey: 'notificationsHint' },
  'reminders.scheduler': { section: 'reminders', titleKey: 'reminderScheduler' },
  'reminders.repeatMode': { section: 'reminders', titleKey: 'reminderRepeatMode' },
  'reminders.repeatInterval': { section: 'reminders', titleKey: 'reminderRepeatIntervalMinutes' },
  'reminders.repeatMax': { section: 'reminders', titleKey: 'reminderRepeatMax', hintKey: 'reminderRepeatHint' },
  'automation.quietEnabled': { section: 'automation', titleKey: 'reminderQuietEnabled', hintKey: 'reminderQuietEnabledHint' },
  'automation.quietStart': { section: 'automation', titleKey: 'reminderQuietStart' },
  'automation.quietEnd': { section: 'automation', titleKey: 'reminderQuietEnd', hintKey: 'reminderQuietHint' },
  'automation.startup': { section: 'automation', titleKey: 'startup', hintKey: 'startupHint' },
  'automation.hotkeyEnabled': { section: 'automation', titleKey: 'quickCaptureHotkeyEnabled', hintKey: 'quickCaptureEnabledHint' },
  'automation.hotkey': { section: 'automation', titleKey: 'quickCaptureHotkey' },
  'storage.dailyRoot': {
    section: 'storage', titleKey: 'dailyStorageRoot', hintKey: 'dailyStorageRootHint',
    keywordKeys: ['dailyStorageChoose', 'dailyStorageChange', 'dailyStorageReset']
  },
  'storage.capacity': { section: 'storage', titleKey: 'storageCapacity' },
  'storage.usage': { section: 'storage', titleKey: 'storageUsageTitle' },
  'storage.trash': { section: 'storage', titleKey: 'trash' },
  'storage.trashRetention': { section: 'storage', titleKey: 'trashRetentionLabel', hintKey: 'trashRetentionHint' },
  'backup.health': { section: 'backup', titleKey: 'backupHealth' },
  'backup.dataPath': { section: 'backup', titleKey: 'dataPath' },
  'backup.restore': { section: 'backup', titleKey: 'restore' }
});

export const SETTINGS_SECTION_IDS = Object.freeze(SETTINGS_SECTIONS.map((section) => section.id));

// The section the dialog was last showing.  Session state only: it is never
// stored in the document and never sent over the bridge.
let lastSectionId = '';

// A row toggle has no visible text label, so wrapping it keeps the same
// comfortable click target as a check row without changing the box size.
const toggleHit = (input) => h('label', { class: 'check-hit' }, [input]);

export function openSettings(state, sectionId = '') {
  const t = state.t;
  // A named destination wins; otherwise the dialog returns to the section the
  // user was last in, so a nested dialog (a backup passphrase, a confirmation)
  // never sends them back to the top of the list.
  const requested = SETTINGS_SECTION_IDS.includes(sectionId)
    ? sectionId
    : (SETTINGS_SECTION_IDS.includes(lastSectionId) ? lastSectionId : SETTINGS_SECTION_IDS[0]);
  let activeSection = requested;
  lastSectionId = requested;
  const prefs = state.prefs;
  const previewing = state.previewActive;
  // One label per check row: the wrapping label carries the only visible name,
  // and the hint explains the effect without repeating it. formRow recognizes
  // the labelled wrapper and does not add a second label.
  const checkRow = (key, input, hintKey = '') => formRow(
    t(key),
    h('label', { class: 'check-row' }, [input, h('span', {}, t(key))]),
    hintKey ? { hint: t(hintKey) } : {}
  );
  // The durable scheduler state belongs to the host; asking again when the page
  // opens keeps the line truthful after a resume or a settings change.
  void state.refreshReminderSchedulerState();
  const card = h('div', { class: 'settings-dialog' });
  if (previewing) card.dataset.settingsPreview = 'on';
  // A dialog that only needs to repaint (language, reset, profile) must not end
  // the preview; closing it any other way cancels and restores the snapshot.
  let keepPreview = false;
  const rerender = () => {
    keepPreview = true;
    const section = activeSection;
    modal.close();
    openSettings(state, section);
  };
  const closeBtn = h('button', { type: 'button', class: 'icon-btn modal-close', title: t('close'), 'aria-label': t('close'), onclick: () => modal.close() }, [createIcon('close')]);

  const apply = (patch, { refresh = true } = {}) => {
    state.updatePrefs(patch);
    if (refresh) state.refresh();
  };

  const langButtons = h('div', { class: 'segmented' }, [
    h('button', { type: 'button', class: prefs.uiLocale === 'fa' ? 'on' : '', onclick: () => { state.setLocale('fa'); rerender(); } }, 'فارسی'),
    h('button', { type: 'button', class: prefs.uiLocale === 'en' ? 'on' : '', onclick: () => { state.setLocale('en'); rerender(); } }, 'English')
  ]);

  // The ordered preference IDs are also the preview IDs.  The miniature is
  // decorative; the button keeps just the localized theme name as its name.
  const themePicker = h('div', {
    class: 'theme-picker',
    id: 'themePicker',
    role: 'group'
  }, THEME_IDS.map((id) => {
    const name = t(THEME_LABEL_KEYS[id]);
    const selected = prefs.theme === id;
    return h('button', {
      type: 'button', class: `theme-option${selected ? ' on' : ''}`,
      dataset: { themeChoice: id },
      'aria-pressed': selected ? 'true' : 'false',
      'aria-label': name,
      title: name,
      onclick: (event) => {
        apply({ theme: id });
        for (const btn of themePicker.children) {
          const on = btn === event.currentTarget;
          btn.classList.toggle('on', on);
          btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        }
      }
    }, [
      h('span', { class: 'theme-preview', dataset: { theme: id }, 'aria-hidden': 'true' }, [
        h('span', { class: 'theme-preview-rail' }),
        h('span', { class: 'theme-preview-panel' }, [
          h('span', { class: 'theme-preview-heading' }, t('today')),
          h('span', { class: 'theme-preview-line' }),
          h('span', { class: 'theme-preview-field' }, h('span', { class: 'theme-preview-field-line' }))
        ]),
        h('span', { class: 'theme-preview-controls' }, [
          h('span', { class: 'theme-preview-day' }, state.localize(12)),
          h('span', { class: 'theme-preview-primary' }, '+'),
          h('span', { class: 'theme-preview-secondary' }, '−')
        ])
      ]),
      h('span', { class: 'theme-option-name' }, name)
    ]);
  }));

  const secondaryBox = h('div', { class: 'segmented', id: 'secondaryCalendarControl' });
  // The dialog is not re-rendered after a toggle, so every handler reads the
  // live stored value. Building the patch from the opening snapshot dropped
  // the previous toggle in the same session.
  const renderSecondaryBox = () => {
    const selected = new Set(state.prefs.secondaryCalendars || []);
    const primary = state.prefs.primaryCalendar;
    secondaryBox.replaceChildren(...CALENDAR_IDS.filter((id) => id !== primary).map((id) => {
      const btn = h('button', {
        type: 'button',
        class: selected.has(id) ? 'on' : '',
        'aria-pressed': selected.has(id) ? 'true' : 'false'
      }, state.systemLabel(id));
      btn.addEventListener('click', () => {
        const current = new Set(state.prefs.secondaryCalendars || []);
        if (current.has(id)) current.delete(id); else current.add(id);
        apply({ secondaryCalendars: [...current] });
        btn.classList.toggle('on', current.has(id));
        btn.setAttribute('aria-pressed', current.has(id) ? 'true' : 'false');
      });
      return btn;
    }));
  };
  renderSecondaryBox();

  const primarySelect = select(CALENDAR_IDS.map((id) => ({ value: id, label: state.systemLabel(id) })), prefs.primaryCalendar, {
    onchange: (event) => {
      const primary = event.target.value;
      // A calendar is either the primary or a secondary one, never both.
      const secondary = (state.prefs.secondaryCalendars || []).filter((id) => id !== primary);
      apply({ primaryCalendar: primary, secondaryCalendars: secondary });
      renderSecondaryBox();
    }
  });

  const firstDaySelect = select(['saturday', 'sunday', 'monday'].map((day) => ({ value: day, label: t(day) })), prefs.firstDayOfWeek, {
    onchange: (event) => apply({ firstDayOfWeek: event.target.value })
  });

  const digitsSelect = select([{ value: 'arabext', label: t('persianDigits') }, { value: 'latn', label: t('latinDigits') }], prefs.numberingSystem, {
    onchange: (event) => apply({ numberingSystem: event.target.value })
  });

  const hourCycleSelect = select([{ value: 'h23', label: t('twentyFour') }, { value: 'h12', label: t('twelve') }], prefs.hourCycle, {
    onchange: (event) => apply({ hourCycle: event.target.value })
  });

  const dockSizeSelect = select([
    { value: 'small', label: t('small') },
    { value: 'medium', label: t('medium') },
    { value: 'large', label: t('large') }
  ], prefs.dockSize || 'medium', {
    'aria-label': t('dockSize'),
    onchange: (event) => apply({ dockSize: event.target.value })
  });

  // Appearance (P7-01).  Every control writes one documented preference key
  // through the same validated path; the reset button restores that key alone.
  const resetButton = (key, labelKey) => h('button', {
    type: 'button',
    class: 'icon-btn appearance-reset',
    title: t('resetSetting'),
    'aria-label': `${t('resetSetting')}: ${t(labelKey)}`,
    dataset: { resetSetting: key },
    onclick: () => {
      state.resetPreference(key);
      rerender();
    }
  }, [createIcon('reset')]);

  const accentNote = (resolved) => {
    if (state.prefs.theme === 'high-contrast') return t('appearanceHighContrast');
    if (resolved.source === 'adjusted' || resolved.source === 'theme-fallback') return t('accentContrastAdjusted');
    return '';
  };
  const accent = resolveAccent(prefs.accent, prefs.theme);
  const accentHint = h('div', { class: 'hint', id: 'accentHint', role: 'status', 'aria-live': 'polite' }, accentNote(accent));
  const accentInput = h('input', {
    type: 'color',
    class: 'accent-input',
    id: 'accentColor',
    value: accent.accent,
    'aria-label': t('accent'),
    onchange: (event) => {
      state.updatePrefs({ accent: event.target.value });
      const resolved = resolveAccent(state.prefs.accent, state.prefs.theme);
      // A value the validator folds back to the theme is shown as the theme
      // colour, so the swatch never disagrees with what is painted.
      accentInput.value = resolved.accent;
      accentHint.textContent = accentNote(resolved);
    }
  });
  const themeAccentBtn = button(t('accentThemeDefault'), 'subtle-btn', () => {
    state.updatePrefs({ accent: '' });
    rerender();
  });

  const fontSelect = select([
    { value: 'auto', label: t('fontAuto') },
    { value: 'vazirmatn', label: t('fontVazirmatn') },
    { value: 'segoe', label: 'Segoe UI' },
    { value: 'tahoma', label: 'Tahoma' }
  ], prefs.fontFamily, {
    id: 'fontFamilySelect',
    'aria-label': t('fontFamily'),
    onchange: (event) => state.updatePrefs({ fontFamily: event.target.value })
  });

  const segmented = (key, values, labels) => {
    const box = h('div', {
      class: 'segmented appearance-segmented',
      id: `${key}Control`,
      role: 'group',
      'aria-label': labels.group,
      dataset: { appearanceControl: key }
    }, values.map((value) => h('button', {
      type: 'button',
      class: prefs[key] === value ? 'on' : '',
      dataset: { value },
      'aria-pressed': prefs[key] === value ? 'true' : 'false',
      onclick: (event) => {
        state.updatePrefs({ [key]: value });
        for (const button of box.children) {
          button.classList.toggle('on', button === event.currentTarget);
          button.setAttribute('aria-pressed', button === event.currentTarget ? 'true' : 'false');
        }
      }
    }, labels.value(value))));
    return box;
  };

  const textSizeControl = segmented('textSize', Object.keys(TEXT_SIZES), {
    group: t('fontSize'), value: (value) => t(value)
  });
  const densityControl = segmented('density', Object.keys(DENSITIES), {
    group: t('density'), value: (value) => t(value)
  });

  const popupSizeSelect = select(Object.keys(POPUP_SIZES).map((value) => ({ value, label: t(value) })), prefs.popupSize, {
    id: 'popupSizeSelect',
    'aria-label': t('popupSize'),
    onchange: (event) => state.updatePrefs({ popupSize: event.target.value })
  });

  // A hand-edited opacity outside the presets must stay visible; the validator
  // keeps it inside 60..100, so the list is always a real value.
  const opacityValues = [...new Set([60, 70, 80, 90, WINDOW_OPACITY_MAX_PERCENT, prefs.windowOpacity])]
    .filter((value) => value >= WINDOW_OPACITY_MIN_PERCENT && value <= WINDOW_OPACITY_MAX_PERCENT)
    .sort((a, b) => a - b);
  const opacitySelect = select(opacityValues.map((value) => ({
    value: String(value), label: t('opacityPercent', { n: state.localize(value) })
  })), String(prefs.windowOpacity), {
    id: 'windowOpacitySelect',
    'aria-label': t('windowOpacity'),
    onchange: (event) => state.updatePrefs({ windowOpacity: Number(event.target.value) })
  });

  // Dock idle dimming (SHV-11).  The switch is one appearance key; the delay
  // and the target opacity are two more.  Nothing here touches `windowOpacity`,
  // and the miniature dock shows the dimmed look live, so a safe default can be
  // judged before it is enabled.
  // The miniature paints the same circular dock the desktop shows (P1): the
  // mark above today's two date lines, never a clock.
  const dockToday = state.todayISO || state.localTodayISO();
  const dockIdleSample = h('span', { class: 'dock', 'aria-hidden': 'true' }, [
    h('span', { class: 'dock-orb dock-idle-sample' }, [
      h('span', { class: 'dock-mark' }, [createIcon('dock-mark', { className: 'icon dock-mark-icon' })]),
      h('span', { class: 'dock-body' }, [
        h('span', { class: 'dock-line dock-primary' }, state.formatDockPrimary ? state.formatDockPrimary(dockToday) : ''),
        h('span', { class: 'dock-line dock-gregorian' }, state.formatDockGregorian ? state.formatDockGregorian(dockToday) : '')
      ])
    ])
  ]);
  const dockIdlePreview = h('span', {
    class: 'dock-idle-preview',
    id: 'dockIdlePreview'
  }, [dockIdleSample]);
  // The preview reads the live stored values, not the snapshot of this dialog,
  // so two changes in one session never leave it showing the old pair.
  const syncDockIdlePreview = () => {
    const live = state.prefs;
    dockIdlePreview.style.opacity = String(dockIdlePreviewOpacity({
      enabled: live.dockIdleDimEnabled === true,
      opacityPercent: live.dockIdleOpacity,
      windowOpacityPercent: live.windowOpacity
    }));
  };
  syncDockIdlePreview();

  const dockIdleEnabled = h('input', {
    type: 'checkbox',
    id: 'dockIdleDimSetting',
    checked: prefs.dockIdleDimEnabled === true,
    onchange: (event) => {
      const enabled = Boolean(event.target.checked);
      dockIdleDelaySelect.disabled = !enabled;
      dockIdleOpacitySelect.disabled = !enabled;
      apply({ dockIdleDimEnabled: enabled });
      syncDockIdlePreview();
    }
  });

  // A hand-edited but valid delay outside the presets must still be shown, so
  // the select always renders the value the host will actually use.
  const dockIdleDelays = [...new Set([5000, 10000, 15000, 30000, 60000, prefs.dockIdleDelayMs])]
    .filter((ms) => ms >= DOCK_IDLE_DELAY_MIN_MS && ms <= DOCK_IDLE_DELAY_MAX_MS)
    .sort((a, b) => a - b);
  const dockIdleDelaySelect = select(dockIdleDelays.map((ms) => ({
    value: String(ms), label: t('dockIdleDelaySeconds', { n: state.localize(Math.round(ms / 1000)) })
  })), String(prefs.dockIdleDelayMs), {
    id: 'dockIdleDelaySelect',
    'aria-label': t('dockIdleDelay'),
    onchange: (event) => apply({ dockIdleDelayMs: Number(event.target.value) })
  });

  const dockIdleOpacities = [...new Set([30, 40, 50, 60, 70, prefs.dockIdleOpacity])]
    .filter((percent) => percent >= DOCK_IDLE_OPACITY_MIN_PERCENT && percent <= DOCK_IDLE_OPACITY_MAX_PERCENT)
    .sort((a, b) => a - b);
  const dockIdleOpacitySelect = select(dockIdleOpacities.map((percent) => ({
    value: String(percent), label: t('dockIdleOpacityPercent', { n: state.localize(percent) })
  })), String(prefs.dockIdleOpacity), {
    id: 'dockIdleOpacitySelect',
    'aria-label': t('dockIdleOpacity'),
    onchange: (event) => {
      apply({ dockIdleOpacity: Number(event.target.value) });
      syncDockIdlePreview();
    }
  });
  dockIdleDelaySelect.disabled = prefs.dockIdleDimEnabled !== true;
  dockIdleOpacitySelect.disabled = prefs.dockIdleDimEnabled !== true;

  // 0 disables snapping; the host still keeps the dock inside the work area.
  // A hand-edited value outside the presets must stay visible.
  const snapDistances = [...new Set([0, 8, 16, 24, 32, prefs.dockSnapDistance])].sort((a, b) => a - b);
  const dockSnapSelect = select(snapDistances.map((px) => ({
    value: String(px),
    label: px === 0 ? t('snapOff') : t('snapDistancePx', { n: state.localize(px) })
  })), String(prefs.dockSnapDistance), {
    onchange: (event) => apply({ dockSnapDistance: Number(event.target.value) })
  });

  // A hand-edited but valid delay outside the presets must still be shown,
  // otherwise the select would silently display a different value.
  const hoverDelays = [...new Set([200, 300, 500, 800, prefs.hoverOpenDelayMs])].sort((a, b) => a - b);
  const hoverDelaySelect = select(hoverDelays.map((ms) => ({
    value: String(ms), label: t('hoverDelayMs', { n: state.localize(ms) })
  })), String(prefs.hoverOpenDelayMs), {
    onchange: (event) => apply({ hoverOpenDelayMs: Number(event.target.value) })
  });
  const hoverOpenEnabled = h('input', {
    type: 'checkbox',
    checked: prefs.hoverOpenEnabled !== false,
    onchange: (event) => {
      hoverDelaySelect.disabled = !event.target.checked;
      hoverCloseDelaySelect.disabled = !event.target.checked;
      apply({ hoverOpenEnabled: event.target.checked });
    }
  });
  hoverDelaySelect.disabled = prefs.hoverOpenEnabled === false;

  // Hover-close timing: the same value bridges the dock -> popup gap and waits
  // before a final pointer leave dismisses the popup.
  const closeDelays = [...new Set([300, 500, 800, 1200, prefs.hoverCloseDelayMs])].sort((a, b) => a - b);
  const hoverCloseDelaySelect = select(closeDelays.map((ms) => ({
    value: String(ms), label: t('hoverDelayMs', { n: state.localize(ms) })
  })), String(prefs.hoverCloseDelayMs), {
    onchange: (event) => apply({ hoverCloseDelayMs: Number(event.target.value) })
  });
  hoverCloseDelaySelect.disabled = prefs.hoverOpenEnabled === false;
  const pinSticky = h('input', {
    type: 'checkbox',
    checked: prefs.popupPinSticky === true,
    onchange: (event) => apply({ popupPinSticky: event.target.checked })
  });

  const weekNumbers = h('input', { type: 'checkbox', checked: prefs.weekNumbers, onchange: (event) => { apply({ weekNumbers: event.target.checked }); document.body.classList.toggle('show-week-numbers', event.target.checked); } });
  const reducedMotion = h('input', { type: 'checkbox', checked: prefs.reducedMotion, onchange: (event) => { apply({ reducedMotion: event.target.checked }); document.body.classList.toggle('reduced-motion', event.target.checked); } });
  const showHolidays = h('input', { type: 'checkbox', checked: prefs.showHolidays, onchange: (event) => apply({ showHolidays: event.target.checked }) });
  const remindersEnabled = h('input', { type: 'checkbox', id: 'remindersEnabledSetting', checked: prefs.remindersEnabled, onchange: (event) => apply({ remindersEnabled: event.target.checked }) });
  const notificationsEnabled = h('input', {
    type: 'checkbox',
    id: 'notificationsEnabledSetting',
    checked: prefs.notificationsEnabled,
    onchange: (event) => {
      apply({ notificationsEnabled: event.target.checked });
      // The scheduler line reports the effective delivery state, so it is
      // refreshed without rebuilding the whole dialog.
      state.renderReminderSchedulerState();
    }
  });

  // Reminder policy (P5-03): the repeat stop policy and the quiet window.  Both
  // are additive preference keys; nothing about the stored reminders changes.
  const repeatPolicy = prefs.reminderRepeatPolicy;
  const quietHours = prefs.reminderQuietHours;
  const repeatModeSelect = select([
    { value: 'none', label: t('reminderRepeatNone') },
    { value: 'interval', label: t('reminderRepeatInterval') }
  ], repeatPolicy.mode, {
    id: 'reminderRepeatMode',
    onchange: (event) => apply({ reminderRepeatPolicy: { ...state.prefs.reminderRepeatPolicy, mode: event.target.value } })
  });
  const repeatIntervalInput = field('number', {
    id: 'reminderRepeatInterval',
    value: repeatPolicy.intervalMinutes,
    min: String(REMINDER_REPEAT_INTERVAL_MIN_MINUTES),
    max: String(REMINDER_REPEAT_INTERVAL_MAX_MINUTES),
    step: '5',
    onchange: (event) => apply({
      reminderRepeatPolicy: { ...state.prefs.reminderRepeatPolicy, intervalMinutes: Number(event.target.value) }
    })
  });
  const repeatMaxInput = field('number', {
    id: 'reminderRepeatMax',
    value: repeatPolicy.maxRepeats,
    min: String(REMINDER_REPEAT_MAX_REPEATS_MIN),
    max: String(REMINDER_REPEAT_MAX_REPEATS_MAX),
    step: '1',
    onchange: (event) => apply({
      reminderRepeatPolicy: { ...state.prefs.reminderRepeatPolicy, maxRepeats: Number(event.target.value) }
    })
  });
  const quietEnabled = h('input', {
    type: 'checkbox',
    id: 'reminderQuietEnabled',
    checked: quietHours.enabled,
    onchange: (event) => {
      quietStart.disabled = !event.target.checked;
      quietEnd.disabled = !event.target.checked;
      apply({ reminderQuietHours: { ...state.prefs.reminderQuietHours, enabled: event.target.checked } });
    }
  });
  const quietStart = field('time', {
    id: 'reminderQuietStart',
    value: quietHours.start,
    disabled: !quietHours.enabled,
    onchange: (event) => apply({ reminderQuietHours: { ...state.prefs.reminderQuietHours, start: event.target.value } })
  });
  const quietEnd = field('time', {
    id: 'reminderQuietEnd',
    value: quietHours.end,
    disabled: !quietHours.enabled,
    onchange: (event) => apply({ reminderQuietHours: { ...state.prefs.reminderQuietHours, end: event.target.value } })
  });
  const startupEnabled = h('input', { type: 'checkbox', checked: prefs.startupEnabled, onchange: async (event) => {
    // In a preview the OS startup entry is untouched until Apply; that is the
    // one place the host registration runs.
    if (state.previewActive) {
      apply({ startupEnabled: event.target.checked });
      return;
    }
    const result = await bridge.setStartup(event.target.checked);
    if (result.ok || result.unsupported) {
      apply({ startupEnabled: event.target.checked });
      if (result.unsupported) showToast(t('restartRequired'));
    } else {
      event.target.checked = !event.target.checked;
      showToast(result.error || t('error'), 'error');
    }
  } });

  // Global quick capture (P4-02). The UI owns the stored gesture, the host owns
  // registration: a conflict or a denied registration is shown here instead of
  // being hidden, and the calendar keeps working without the shortcut.
  const hotkeyStateLine = h('div', { class: 'hint hotkey-state', id: 'hotkeyState', role: 'status', 'aria-live': 'polite' }, state.hotkeyStateText());
  const hotkeyInput = h('input', {
    type: 'text',
    class: 'hotkey-input',
    id: 'hotkeyGesture',
    value: prefs.quickCaptureHotkey || HOTKEY_DEFAULT_GESTURE,
    maxlength: String(HOTKEY_MAX_LENGTH),
    spellcheck: 'false',
    autocomplete: 'off',
    'aria-label': t('quickCaptureHotkey'),
    placeholder: HOTKEY_DEFAULT_GESTURE
  });
  hotkeyInput.disabled = prefs.quickCaptureEnabled === false;
  const commitHotkey = async () => {
    const gesture = normalizeHotkeyGesture(hotkeyInput.value);
    if (!gesture) {
      // An unusable text must not replace the stored, working gesture.
      hotkeyInput.value = state.prefs.quickCaptureHotkey;
      hotkeyStateLine.textContent = t('hotkeyInvalid');
      showToast(t('hotkeyInvalid'), 'error');
      return;
    }
    hotkeyInput.value = gesture;
    state.updatePrefs({ quickCaptureHotkey: gesture });
    // Registration is host-owned and happens on Apply, never on a preview edit.
    if (!state.previewActive) await state.syncHotkeyToHost();
    hotkeyStateLine.textContent = state.hotkeyStateText();
  };
  hotkeyInput.addEventListener('change', commitHotkey);

  const hotkeyEnabled = h('input', {
    type: 'checkbox',
    id: 'hotkeyEnabled',
    checked: prefs.quickCaptureEnabled !== false,
    onchange: async (event) => {
      hotkeyInput.disabled = !event.target.checked;
      await state.setQuickCaptureEnabled(event.target.checked);
      hotkeyStateLine.textContent = state.hotkeyStateText();
    }
  });

  const timezoneSelect = select([...new Set([prefs.timeZoneId, ...COMMON_TIME_ZONES])].map((zone) => ({ value: zone, label: zone })), prefs.timeZoneId, {
    id: 'timeZoneSelect',
    'aria-label': t('timeZone'),
    onchange: (event) => apply({ timeZoneId: event.target.value })
  });

  // Companion clocks and trading sessions are stored in the preferences block,
  // so a toggle or label edit goes through the same validated save path as
  // every other setting.
  const companionZoneList = h('div', { class: 'zone-list' });
  const renderCompanionZoneList = () => {
    const zones = state.prefs.companionZones || [];
    if (!zones.length) {
      replace(companionZoneList, h('div', { class: 'muted' }, t('noCompanionZones')));
      return;
    }
    replace(companionZoneList, zones.map((zone, index) => {
      const toggle = h('input', {
        type: 'checkbox',
        checked: zone.enabled !== false,
        'aria-label': `${t('enableZone')}: ${zone.id}`,
        dataset: { zoneToggle: zone.id }
      });
      toggle.addEventListener('change', () => {
        apply({ companionZones: state.prefs.companionZones.map((item, i) => (i === index ? { ...item, enabled: toggle.checked } : item)) });
        renderCompanionZoneList();
      });
      const label = h('input', {
        type: 'text',
        class: 'zone-label',
        value: zone.label || '',
        placeholder: zone.id,
        maxlength: '40',
        'aria-label': `${t('zoneLabel')}: ${zone.id}`,
        dataset: { zoneLabel: zone.id }
      });
      label.addEventListener('change', () => {
        apply({ companionZones: state.prefs.companionZones.map((item, i) => (i === index ? { ...item, label: label.value.trim() } : item)) });
      });
      const remove = h('button', {
        type: 'button',
        class: 'icon-btn',
        title: t('delete'),
        'aria-label': `${t('delete')}: ${zone.id}`,
        dataset: { zoneRemove: zone.id },
        onclick: () => {
          apply({ companionZones: state.prefs.companionZones.filter((_, i) => i !== index) });
          renderCompanionZoneList();
        }
      }, [createIcon('trash')]);
      return h('div', { class: `zone-row${zone.enabled === false ? ' off' : ''}`, dataset: { zone: zone.id } }, [
        toggleHit(toggle), label, h('span', { class: 'zone-id' }, zone.id), remove
      ]);
    }));
  };
  renderCompanionZoneList();

  const addCompanionZone = (value) => {
    const id = resolveTimeZoneId(value);
    const zones = state.prefs.companionZones || [];
    if (!id) { showToast(t('invalidTimeZone'), 'error'); return false; }
    if (zones.some((zone) => zone.id === id)) { showToast(t('zoneExists'), 'warning'); return false; }
    apply({ companionZones: [...zones, { id, label: '', enabled: true }] });
    renderCompanionZoneList();
    return true;
  };
  const zoneAddSelect = select(COMMON_TIME_ZONES.map((zone) => ({ value: zone, label: zone })), COMMON_TIME_ZONES[0], { 'aria-label': t('addZone') });
  const zoneAddBtn = button(t('addZone'), 'subtle-btn', () => { addCompanionZone(zoneAddSelect.value); });
  const customZoneInput = h('input', {
    type: 'text',
    class: 'zone-custom',
    placeholder: 'Europe/Amsterdam · W. Europe Standard Time',
    maxlength: '64',
    'aria-label': t('addZone')
  });
  const customZoneBtn = button(t('addZone'), 'subtle-btn', () => {
    if (addCompanionZone(customZoneInput.value)) customZoneInput.value = '';
  });

  const sessionList = h('div', { class: 'settings-sessions' });
  const sessionZoneOptions = () => [...new Set([
    state.prefs.timeZoneId,
    ...COMMON_TIME_ZONES,
    ...(state.prefs.companionZones || []).map((zone) => zone.id),
    ...(state.prefs.tradingSessions || []).map((session) => session.timeZoneId)
  ])];
  const renderSessionList = () => {
    const sessions = state.prefs.tradingSessions || [];
    if (!sessions.length) {
      replace(sessionList, h('div', { class: 'muted' }, t('noSessions')));
      return;
    }
    replace(sessionList, sessions.map((session, index) => {
      const update = (patch) => {
        apply({ tradingSessions: state.prefs.tradingSessions.map((item, i) => (i === index ? { ...item, ...patch } : item)) });
      };
      const label = h('input', {
        type: 'text',
        class: 'session-label',
        value: session.label || '',
        placeholder: `${session.start}–${session.end}`,
        maxlength: '40',
        'aria-label': t('sessionLabel'),
        dataset: { sessionLabel: session.id }
      });
      label.addEventListener('change', () => update({ label: label.value.trim() }));
      const zone = select(sessionZoneOptions().map((id) => ({ value: id, label: id })), session.timeZoneId, {
        'aria-label': t('sessionZone'),
        dataset: { sessionZone: session.id },
        onchange: (event) => update({ timeZoneId: event.target.value })
      });
      const start = h('input', { type: 'time', value: session.start, 'aria-label': t('sessionStart'), dataset: { sessionStart: session.id } });
      const end = h('input', { type: 'time', value: session.end, 'aria-label': t('sessionEnd'), dataset: { sessionEnd: session.id } });
      const commitTimes = () => {
        if (!start.value || !end.value) return;
        if (start.value === end.value) {
          showToast(t('invalidSession'), 'error');
          start.value = session.start;
          end.value = session.end;
          return;
        }
        update({ start: start.value, end: end.value });
      };
      start.addEventListener('change', commitTimes);
      end.addEventListener('change', commitTimes);
      const days = h('div', { class: 'weekday-toggles', role: 'group', 'aria-label': t('sessionDays') }, [0, 1, 2, 3, 4, 5, 6].map((day) => {
        const active = session.weekdays.includes(day);
        const dayBtn = h('button', {
          type: 'button',
          class: `weekday-toggle${active ? ' on' : ''}`,
          title: weekdayName(day, state.locale),
          'aria-label': weekdayName(day, state.locale),
          'aria-pressed': String(active),
          dataset: { sessionDay: session.id, day: String(day) }
        }, weekdayName(day, state.locale, true));
        dayBtn.addEventListener('click', () => {
          const set = new Set(state.prefs.tradingSessions[index].weekdays);
          if (set.has(day)) set.delete(day); else set.add(day);
          // A session without working days can never open, so the last day stays on.
          if (!set.size) { showToast(t('sessionDays'), 'warning'); return; }
          update({ weekdays: [...set].sort((a, b) => a - b) });
          renderSessionList();
        });
        return dayBtn;
      }));
      const enabled = h('input', {
        type: 'checkbox',
        checked: session.enabled !== false,
        'aria-label': `${t('enableZone')}: ${session.label || session.id}`,
        dataset: { sessionToggle: session.id }
      });
      enabled.addEventListener('change', () => {
        update({ enabled: enabled.checked });
        renderSessionList();
      });
      // Non-trading dates are explicit user choices; no market holiday feed is
      // applied, so a session never closes on a date the user did not name.
      const exceptions = Array.isArray(session.exceptions) ? session.exceptions : [];
      const exceptionDate = h('input', {
        type: 'date',
        'aria-label': t('sessionExceptionDate'),
        dataset: { sessionExceptionInput: session.id }
      });
      const addException = button(t('addException'), 'subtle-btn', () => {
        const value = exceptionDate.value;
        if (!isValidSessionDate(value)) { showToast(t('invalidSessionDate'), 'error'); return; }
        if (exceptions.includes(value)) { showToast(t('sessionExceptionExists'), 'warning'); return; }
        if (exceptions.length >= SESSION_EXCEPTIONS_MAX) { showToast(t('sessionExceptionsFull'), 'warning'); return; }
        update({ exceptions: [...exceptions, value].sort() });
        renderSessionList();
      });
      addException.dataset.sessionExceptionAdd = session.id;
      const exceptionBlock = h('div', { class: 'session-exceptions' }, [
        h('span', { class: 'session-exceptions-title' }, t('sessionExceptions')),
        exceptions.length
          ? h('div', { class: 'session-exception-list' }, exceptions.map((date) => h('span', {
            class: 'session-exception-chip',
            dataset: { sessionException: date },
            title: date
          }, [
            h('span', {}, state.formatDate(date)),
            h('button', {
              type: 'button',
              class: 'icon-btn',
              title: t('delete'),
              'aria-label': `${t('delete')} ${date}`,
              dataset: { sessionExceptionRemove: date },
              onclick: () => {
                update({ exceptions: exceptions.filter((item) => item !== date) });
                renderSessionList();
              }
            }, [createIcon('trash')])
          ])))
          : h('span', { class: 'muted' }, t('noExceptions')),
        h('div', { class: 'session-exception-add' }, [exceptionDate, addException])
      ]);
      const remove = h('button', {
        type: 'button',
        class: 'icon-btn',
        title: t('delete'),
        'aria-label': t('delete'),
        onclick: () => {
          apply({ tradingSessions: state.prefs.tradingSessions.filter((_, i) => i !== index) });
          renderSessionList();
        }
      }, [createIcon('trash')]);
      return h('div', { class: `session-editor${session.enabled === false ? ' off' : ''}`, dataset: { session: session.id } }, [
        h('div', { class: 'session-editor-head' }, [toggleHit(enabled), label, remove]),
        h('div', { class: 'session-editor-grid' }, [
          formRow(t('sessionZone'), zone),
          formRow(t('sessionStart'), start),
          formRow(t('sessionEnd'), end)
        ]),
        days,
        exceptionBlock
      ]);
    }));
  };
  renderSessionList();

  const addSession = () => {
    const sessions = state.prefs.tradingSessions || [];
    apply({
      tradingSessions: [...sessions, {
        id: `session_${Date.now().toString(36)}_${sessions.length + 1}`,
        label: '',
        timeZoneId: state.prefs.timeZoneId,
        weekdays: [1, 2, 3, 4, 5],
        start: '09:00',
        end: '17:00',
        exceptions: [],
        enabled: true
      }]
    });
    renderSessionList();
  };

  const hijriProvider = select(Object.values(HIJRI_PROVIDERS).map((p) => ({ value: p.id, label: state.locale === 'fa' ? p.labelFa : p.labelEn })), prefs.hijriProvider, {
    onchange: (event) => apply({ hijriProvider: event.target.value })
  });
  const hijriAdjust = select([-2, -1, 0, 1, 2].map((n) => ({ value: String(n), label: `${n > 0 ? '+' : ''}${n}` })), String(prefs.hijriAdjust), {
    onchange: (event) => apply({ hijriAdjust: Number(event.target.value) })
  });

  const licenseText = (status) => ({
    verified: t('holidayLicenseVerified'),
    'public-domain': t('holidayLicensePublicDomain'),
    unconfirmed: t('holidayLicenseUnconfirmed'),
    unknown: t('holidayLicenseUnknown')
  })[status] || status;

  const coverageStatusText = (status) => ({
    complete: t('holidayCoverageComplete'),
    partial: t('holidayCoveragePartial'),
    'observances-only': t('holidayCoverageObservancesOnly'),
    unavailable: t('holidayCoverageUnavailable')
  })[status] || status;

  const digits = (value) => localizeDigits(value, state.locale, state.prefs.numberingSystem);
  const yearList = (years) => (years.length
    ? years.map((year) => digits(year)).join(state.locale === 'fa' ? '، ' : ', ')
    : t('holidayVerifiedYearsNone'));
  const coverageText = () => {
    const coverage = state.holidays.coverage(state.prefs.holidayCountry, { region: state.prefs.holidayRegion });
    const parts = [coverageStatusText(coverage.status)];
    if (coverage.years) {
      parts.push(`${t('holidayYears')}: ${digits(coverage.years[0])}–${digits(coverage.years[1])}`);
      parts.push(`${t('holidayVerifiedYears')}: ${yearList(coverage.verifiedYears)}`);
    }
    const regions = coverage.regions.map((region) => (region === '*' ? t('holidayRegionAllValue') : region));
    parts.push(`${t('holidayRegions')}: ${regions.length ? regions.join('، ') : '—'}`);
    if (coverage.rejected.length) parts.push(`${t('holidayUnavailable')}: ${coverage.rejected.map((item) => item.id || '—').join('، ')}`);
    return parts.join(' · ');
  };
  const coverageInfo = h('div', { class: 'hint', id: 'holidayCoverageInfo' }, coverageText());

  const regionOptions = () => {
    const regions = new Set();
    for (const item of state.holidays.metadata()) {
      if (item.country !== state.prefs.holidayCountry && item.country !== '*') continue;
      if (item.region !== '*') regions.add(item.region);
    }
    const options = [{ value: '', label: t('holidayRegionAll') }];
    for (const region of [...regions].sort()) options.push({ value: region, label: region });
    const current = state.prefs.holidayRegion || '';
    if (current && !regions.has(current)) options.push({ value: current, label: current });
    return options;
  };
  const regionSelect = select(regionOptions(), state.prefs.holidayRegion || '', {
    onchange: (event) => { apply({ holidayRegion: event.target.value }); coverageInfo.textContent = coverageText(); }
  });
  regionSelect.id = 'holidayRegionSelect';
  const refreshRegionSelect = () => {
    const current = state.prefs.holidayRegion || '';
    regionSelect.replaceChildren(...regionOptions().map((option) =>
      h('option', { value: option.value, selected: option.value === current }, option.label)));
    regionSelect.value = current;
  };

  const countrySelect = select([
    { value: 'IR', label: state.locale === 'fa' ? 'ایران' : 'Iran' },
    { value: 'NL', label: state.locale === 'fa' ? 'هلند (پوشش کامل موجود نیست)' : 'Netherlands (no full dataset)' },
    { value: 'US', label: state.locale === 'fa' ? 'آمریکا (پوشش کامل موجود نیست)' : 'United States (no full dataset)' }
  ], state.prefs.holidayCountry, {
    onchange: (event) => {
      apply({ holidayCountry: event.target.value, holidayRegion: '' });
      refreshRegionSelect();
      coverageInfo.textContent = coverageText();
    }
  });

  const datasetRows = () => {
    const { datasets, rejected } = state.holidays.report();
    const rows = datasets.map((item) => {
      const meta = [
        h('div', { class: 'dataset-meta' }, `${t('holidayYears')}: ${digits(item.effectiveYears[0])}–${digits(item.effectiveYears[1])} · ${t('holidayVerifiedYears')}: ${yearList(item.verifiedYears)} · ${t('holidayRegions')}: ${item.region === '*' ? t('holidayRegionAllValue') : item.region}`),
        h('div', { class: 'dataset-meta' }, `${t('holidaySource')}: ${item.provider} — ${item.sourceUrl}`),
        h('div', { class: 'dataset-meta' }, `${t('holidayLicense')}: ${licenseText(item.licenseStatus)} — ${item.license}`),
        h('div', { class: 'dataset-meta' }, `${t('holidayRetrieved')}: ${item.retrievedAt} · ${t('holidayIntegrity')}: ${t('holidayIntegrityVerified')} · ${t('holidayProvenance')}: ${item.authoritative ? t('holidayProvenanceAuthoritative') : t('holidayProvenanceUnofficial')}`)
      ];
      if (!item.verifiedYears.length) {
        meta.push(h('div', { class: 'dataset-meta dataset-note', dataset: { yearCoverage: 'unverified' } }, t('holidayCoverageUnverifiedNote')));
      }
      return h('div', { class: 'dataset-row', dataset: { datasetId: item.id, state: item.status } }, [
        h('div', { class: 'dataset-head' }, `${item.id} · ${item.version} · ${item.country}${item.region === '*' ? '' : `/${item.region}`}`),
        ...meta
      ]);
    });
    for (const item of rejected) {
      rows.push(h('div', { class: 'dataset-row', dataset: { datasetId: item.id || '', state: 'unavailable' } }, [
        h('div', { class: 'dataset-head' }, `${item.id || '—'} · ${item.version || '—'}`),
        h('div', { class: 'dataset-meta' }, `${t('holidayUnavailable')} — ${item.reasons.join(', ')}`)
      ]));
    }
    for (const issue of state.holidayLoadIssues || []) {
      rows.push(h('div', { class: 'dataset-row', dataset: { file: issue.file, state: 'unavailable' } }, [
        h('div', { class: 'dataset-head' }, issue.file),
        h('div', { class: 'dataset-meta' }, `${t('holidayUnavailable')} — ${issue.reason}`)
      ]));
    }
    if (!rows.length) rows.push(h('div', { class: 'dataset-meta' }, t('holidayCoverageUnavailable')));
    return rows;
  };
  const datasetsInfo = h('div', { class: 'report-box dataset-list', id: 'holidayDatasetList' }, datasetRows());

  const categoryToggles = h('div', { id: 'holidayCategoryToggles' }, HOLIDAY_CATEGORIES.map((category) => h('label', { class: 'check-row' }, [
    h('input', {
      type: 'checkbox',
      dataset: { holidayCategory: category },
      checked: state.prefs.holidayCategories?.[category] !== false,
      // Compose with the live value: the opening snapshot would re-enable a
      // category that the previous toggle in this session turned off.
      onchange: (event) => apply({ holidayCategories: { ...state.prefs.holidayCategories, [category]: event.target.checked } })
    }),
    h('span', {}, t(category))
  ])));

  const dataPath = h('div', { class: 'hint' }, '...');
  bridge.dataPath().then((result) => { dataPath.textContent = result.path || '—'; });

  // Storage capacity (SHV-03).  The meter reads the same measured value the
  // popup and the full surface show; the app repaints this box while the dialog
  // is open, so an Apply that changes the document updates it live.
  const storageBox = h('div', {
    class: 'storage-meter',
    id: 'storageCapacity',
    role: 'status',
    'aria-live': 'polite'
  });
  state.refreshCapacity();
  replace(storageBox, state.storageCapacityNodes(state.capacity));

  // Aggregate usage (SHV-07): the core document, the shard set, Trash and the
  // attachment copies are reported separately by the host.  A browser build
  // has no files to measure, so it keeps the explicit "unsupported" line.
  const usageBox = h('div', {
    class: 'storage-usage',
    id: 'storageUsage',
    role: 'status',
    'aria-live': 'polite'
  }, [h('div', { class: 'hint' }, t('storageUsageUnsupported'))]);
  if (bridge.isHost) {
    bridge.storageUsage().then((result) => {
      const rows = storageUsageRows(result?.ok ? result.usage : null);
      if (!rows.length) return;
      replace(usageBox, rows.map((row) => h('div', { class: 'storage-usage-row' }, [
        h('span', { class: 'storage-usage-label' }, t(row.key)),
        h('span', { class: 'storage-usage-value' }, formatBytes(row.bytes))
      ])));
    }).catch(() => { /* the unsupported line stays */ });
  }

  // Trash (SHV-05).  The count and the estimated bytes are the same derived
  // value the History page shows; the two actions are the real navigation and
  // the retention opt-out, so nothing here can delete a record.
  const trashSummary = h('div', {
    class: 'trash-storage-summary',
    id: 'trashStorageSummary',
    role: 'status',
    'aria-live': 'polite'
  }, state.trashSummaryText());
  const trashRetention = h('input', {
    type: 'checkbox',
    id: 'trashRetentionSetting',
    checked: state.trashRetentionEnabled,
    onchange: (event) => {
      apply({ trashRetentionEnabled: event.target.checked });
      trashSummary.textContent = state.trashSummaryText();
    }
  });
  // The switch is its own check row so the panel never shows two names for one
  // control; the summary and the two actions stay a plain group.
  const trashRetentionRow = checkRow('trashRetentionLabel', trashRetention, 'trashRetentionHint');
  const trashControls = h('div', { class: 'trash-storage' }, [
    trashSummary,
    h('div', { class: 'modal-actions', style: { justifyContent: 'flex-start' } }, [
      button(t('trashOpen'), 'subtle-btn', () => {
        modal.close();
        state.openTrash();
      }, { dataset: { openTrash: '' } }),
      button(t('trashEmptyAction'), 'subtle-btn', async () => {
        modal.close();
        await state.emptyTrash();
      }, { dataset: { emptyTrash: '' } })
    ])
  ]);

  const backupSelect = select([], '', { 'aria-label': t('backup') });
  const refreshBackups = async () => {
    const result = await bridge.listBackups();
    backupSelect.replaceChildren();
    if (!result.backups?.length) backupSelect.append(h('option', { value: '' }, state.locale === 'fa' ? 'پشتیبانی یافت نشد' : 'No backups found'));
    for (const item of result.backups || []) backupSelect.append(h('option', { value: item.name }, `${item.name} — ${Math.round(item.size / 1024)} KB`));
  };
  refreshBackups();

  // Backup health (P8-03).  The host owns the snapshot; the rows are painted
  // through textContent by the shared renderer, never as markup.
  const backupHealthBox = h('div', {
    class: 'report-box backup-health',
    id: 'backupHealth',
    role: 'status',
    'aria-live': 'polite'
  });
  const refreshBackupHealth = async () => {
    await state.refreshBackupHealth();
    state.renderBackupHealth();
  };
  refreshBackupHealth();

  // Encrypted backup is a separate, clearly labelled group: the plaintext
  // actions above stay the default and the recovery path.
  const encryptedButtons = h('div', { class: 'modal-actions', style: { justifyContent: 'flex-start' } }, [
    button(t('encryptedBackupCreate'), 'subtle-btn', () => {
      if (!bridge.isHost) { showToast(t('encryptedBackupUnsupported'), 'error'); return; }
      openEncryptedBackupCreate(state, { reopen: () => openSettings(state) });
    }, { dataset: { encryptedBackupCreate: '' } }),
    button(t('encryptedBackupRestore'), 'subtle-btn', () => {
      if (!bridge.isHost) { showToast(t('encryptedBackupUnsupported'), 'error'); return; }
      openEncryptedBackupRestore(state, { reopen: () => openSettings(state) });
    }, { dataset: { encryptedBackupRestore: '' } })
  ]);
  const dataButtons = h('div', { class: 'modal-actions', style: { justifyContent: 'flex-start' } }, [
    button(t('backupNow'), 'subtle-btn', async () => {
      const result = await bridge.backupNow();
      if (result.ok) { showToast(`${t('backupCreated')}: ${result.path || ''}`, 'success'); refreshBackups(); refreshBackupHealth(); }
      else showToast(result.error || t('unsupported'), 'error');
    }),
    button(t('restore'), 'subtle-btn', async () => {
      if (!backupSelect.value) return;
      const ok = await openConfirm(state, t('restoreWarning'), { okLabel: t('restore'), danger: true });
      if (!ok) { openSettings(state); return; }
      const result = await bridge.restoreBackup(backupSelect.value);
      if (result.ok && result.data) {
        state.replaceData(result.data);
        modal.close();
        showToast(t('saved'), 'success');
      } else showToast(result.error || t('unsupported'), 'error');
    }),
    button(t('exportData'), 'subtle-btn', () => state.exportJson()),
    button(t('importData'), 'subtle-btn', () => state.importJson()),
    button(t('diagnostics'), 'subtle-btn', async () => {
      const result = await bridge.exportDiagnostics();
      if (result.ok) showToast(result.path || t('saved'), 'success');
      else showToast(result.error || t('unsupported'), 'error');
    }),
    button(t('openDataFolder'), 'subtle-btn', async () => {
      const result = await bridge.openDataFolder();
      if (!result.ok && !result.unsupported) showToast(result.error || t('error'), 'error');
    })
  ]);

  // Profiles (P7-02).  A preset or a saved look is applied through the one
  // validated preference path; the records are never read or written here.
  const profileKindLabel = (kind) => t(`profileKind${kind.charAt(0).toUpperCase()}${kind.slice(1)}`);
  const profileRow = (profile, activeId) => {
    const isActive = profile.id === activeId;
    const builtin = isBuiltinProfile(profile);
    const label = state.profileLabel(profile);
    const kindLabel = profileKindLabel(profile.kind);
    return h('div', {
      class: `profile-row${isActive ? ' active' : ''}`,
      dataset: { profile: profile.id }
    }, [
      h('div', { class: 'profile-identity' }, [
        h('span', { class: 'profile-name' }, label),
        kindLabel !== label ? h('span', { class: 'profile-kind' }, kindLabel) : null,
        builtin ? h('span', { class: 'profile-badge' }, t('profileBuiltinBadge')) : null,
        isActive ? h('span', { class: 'profile-badge on' }, t('profileActive')) : null
      ]),
      h('div', { class: 'profile-actions' }, [
        h('button', {
          type: 'button',
          class: 'subtle-btn',
          dataset: { profileApply: profile.id },
          'aria-label': `${t('profileApply')}: ${state.profileLabel(profile)}`,
          onclick: () => {
            if (state.applyProfileById(profile.id)) rerender();
          }
        }, t('profileApply')),
        h('button', {
          type: 'button',
          class: 'subtle-btn',
          dataset: { profileExport: profile.id },
          'aria-label': `${t('profileExport')}: ${state.profileLabel(profile)}`,
          onclick: () => { void state.exportProfileById(profile.id); }
        }, t('profileExport')),
        builtin ? null : h('button', {
          type: 'button',
          class: 'icon-btn',
          dataset: { profileDelete: profile.id },
          title: t('profileDelete'),
          'aria-label': `${t('profileDelete')}: ${state.profileLabel(profile)}`,
          onclick: async () => {
            const ok = await openConfirm(state, t('profileDeleteConfirm'), {
              okLabel: t('profileDelete'), danger: true
            });
            if (!ok) { openSettings(state); return; }
            state.deleteProfileById(profile.id);
            openSettings(state);
          }
        }, [createIcon('trash')])
      ])
    ]);
  };
  const active = state.activeProfile();
  const savedProfiles = state.savedProfiles();
  const profileNameInput = h('input', {
    type: 'text',
    class: 'profile-name-input',
    id: 'profileNameInput',
    maxlength: String(PROFILE_NAME_MAX),
    placeholder: t('profileNamePlaceholder'),
    'aria-label': t('profileName')
  });
  const profileKindSelect = select(PROFILE_KINDS.map((kind) => ({
    value: kind, label: profileKindLabel(kind)
  })), 'personal', { id: 'profileKindSelect', 'aria-label': t('profileKind') });
  const profilesBody = h('div', { class: 'settings-stack' }, [
    h('p', { class: 'hint' }, t('profilesHint')),
    h('div', {
      class: 'hint profile-state',
      id: 'profileState',
      role: 'status',
      'aria-live': 'polite'
    }, `${t('profileActive')}: ${state.profileLabel(active.profile)}${active.fellBack ? ` — ${t('profileFallback')}` : ''}`),
    h('div', { class: 'profile-group-label' }, t('profilePresets')),
    h('div', { class: 'profile-list', id: 'profilePresetList' },
      BUILTIN_PROFILES.map((profile) => profileRow(profile, active.fellBack ? '' : active.profile.id))),
    h('div', { class: 'profile-group-label' }, t('profileSavedList')),
    h('div', { class: 'profile-list', id: 'profileSavedList' }, savedProfiles.length
      ? savedProfiles.map((profile) => profileRow(profile, active.fellBack ? '' : active.profile.id))
      : [h('div', { class: 'muted', id: 'profileEmpty' }, t('profileEmpty'))]),
    h('div', { class: 'profile-save-row' }, [
      profileNameInput,
      profileKindSelect,
      h('button', {
        type: 'button',
        class: 'primary-btn',
        id: 'profileSaveBtn',
        onclick: () => {
          if (state.saveCurrentAsProfile({
            name: profileNameInput.value,
            kind: profileKindSelect.value
          })) rerender();
        }
      }, t('profileSave')),
      h('button', {
        type: 'button',
        class: 'subtle-btn',
        id: 'profileImportBtn',
        onclick: async () => {
          const profile = await state.importProfile();
          if (profile) rerender();
        }
      }, t('profileImport'))
    ])
  ]);

  const companionBody = h('div', { class: 'settings-stack' }, [
    h('p', { class: 'hint' }, t('companionHint')),
    companionZoneList,
    h('div', { class: 'zone-add' }, [zoneAddSelect, zoneAddBtn, customZoneInput, customZoneBtn])
  ]);
  const sessionsBody = h('div', { class: 'settings-stack' }, [
    sessionList,
    h('div', { class: 'modal-actions', style: { justifyContent: 'flex-start' } }, [
      button(t('addSession'), 'subtle-btn', addSession)
    ])
  ]);

  const applyPreview = async () => {
    const applied = await state.commitSettingsPreview();
    if (applied) showToast(t('settingsApplied'), 'success');
    // A failed commit keeps the draft (and its reason) on screen.
    rerender();
  };
  const footer = state.previewActive
    ? h('div', { class: 'modal-actions settings-preview-actions' }, [
      h('button', {
        type: 'button',
        class: 'subtle-btn',
        dataset: { settingsCancel: '' },
        onclick: () => {
          state.cancelSettingsPreview();
          showToast(t('settingsPreviewCancelled'), 'warning');
          rerender();
        }
      }, t('cancel')),
      h('button', {
        type: 'button',
        class: 'primary-btn',
        dataset: { settingsApply: '' },
        onclick: () => { void applyPreview(); }
      }, t('applySettings'))
    ])
    : h('div', { class: 'modal-actions' }, [
      h('button', {
        type: 'button',
        class: 'subtle-btn',
        dataset: { settingsPreview: '' },
        onclick: () => {
          state.beginSettingsPreview();
          rerender();
        }
      }, t('settingsPreview')),
      button(t('close'), 'primary-btn', () => modal.close())
    ]);

  // Enter applies a preview and Escape cancels it (openModal closes, onClose
  // restores).  A focused button keeps its own Enter behaviour, and a
  // multi-line field keeps Enter as a newline.
  card.addEventListener('keydown', (event) => {
    if (!state.previewActive) return;
    if (event.key !== 'Enter' || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
    const target = event.target;
    if (target instanceof HTMLElement) {
      if (['BUTTON', 'TEXTAREA', 'A', 'SELECT'].includes(target.tagName) || target.isContentEditable) return;
      // Flush a pending change event before the draft is committed.
      target.blur();
    }
    event.preventDefault();
    setTimeout(() => { void applyPreview(); }, 0);
  });

  // ---- rows -------------------------------------------------------------
  // One element per setting, created once and then placed in its section, so
  // the section map (SETTINGS_SECTIONS) and the painted dialog cannot drift.
  const rows = new Map();
  const row = (id, element) => {
    element.dataset.settingRow = id;
    rows.set(id, element);
    return element;
  };

  row('general.language', formRow(t('language'), langButtons));
  row('general.theme', formRow(t('theme'), themePicker, { full: true }));
  row('general.firstDay', formRow(t('firstDayOfWeek'), firstDaySelect));
  row('general.digits', formRow(t('digits'), digitsSelect));
  row('general.timeFormat', formRow(t('timeFormat'), hourCycleSelect));

  row('calendar.primary', formRow(t('primaryCalendar'), primarySelect));
  row('calendar.secondary', formRow(t('secondaryCalendars'), secondaryBox));
  row('calendar.timeZone', formRow(t('timeZone'), timezoneSelect));
  row('calendar.weekNumbers', checkRow('weekNumbers', weekNumbers, 'weekNumbersHint'));
  row('calendar.reducedMotion', checkRow('reducedMotion', reducedMotion, 'reducedMotionHint'));

  row('dock.snapDistance', formRow(t('dockSnapDistance'), dockSnapSelect));
  row('dock.hoverOpen', checkRow('hoverOpen', hoverOpenEnabled, 'hoverOpenHint'));
  row('dock.hoverOpenDelay', formRow(t('hoverOpenDelay'), hoverDelaySelect));
  row('dock.hoverCloseDelay', formRow(t('hoverCloseDelay'), hoverCloseDelaySelect));
  row('dock.pinSticky', checkRow('pinStickySetting', pinSticky, 'pinStickyHint'));
  row('dock.size', formRow(t('dockSize'), h('div', { class: 'appearance-control' }, [
    dockSizeSelect, resetButton('dockSize', 'dockSize')
  ]), { hint: t('dockSizeHint') }));
  row('dock.popupSize', formRow(t('popupSize'), h('div', { class: 'appearance-control' }, [
    popupSizeSelect, resetButton('popupSize', 'popupSize')
  ]), { hint: t('popupSizeHint') }));
  row('dock.windowOpacity', formRow(t('windowOpacity'), h('div', { class: 'appearance-control' }, [
    opacitySelect, resetButton('windowOpacity', 'windowOpacity')
  ]), { hint: t('opacityHint') }));

  row('dockIdle.enabled', checkRow('dockIdleDim', dockIdleEnabled, 'dockIdleDimHint'));
  row('dockIdle.delay', formRow(t('dockIdleDelay'), h('div', { class: 'appearance-control' }, [
    dockIdleDelaySelect, resetButton('dockIdleDelayMs', 'dockIdleDelay')
  ]), { hint: t('dockIdleDelayHint') }));
  row('dockIdle.opacity', formRow(t('dockIdleOpacity'), h('div', { class: 'appearance-control' }, [
    dockIdleOpacitySelect, resetButton('dockIdleOpacity', 'dockIdleOpacity')
  ]), { hint: t('dockIdleOpacityHint') }));
  row('dockIdle.preview', formRow(t('dockIdlePreview'), h('div', { class: 'appearance-control' }, [
    dockIdlePreview
  ]), { hint: t('dockIdlePreviewHint') }));

  row('appearance.accent', formRow(t('accent'), h('div', { class: 'appearance-control' }, [
    accentInput, themeAccentBtn, resetButton('accent', 'accent')
  ]), { hint: accentHint }));
  row('appearance.fontFamily', formRow(t('fontFamily'), h('div', { class: 'appearance-control' }, [
    fontSelect, resetButton('fontFamily', 'fontFamily')
  ])));
  row('appearance.textSize', formRow(t('fontSize'), h('div', { class: 'appearance-control' }, [
    textSizeControl, resetButton('textSize', 'fontSize')
  ]), { hint: t('textSizeHint') }));
  row('appearance.density', formRow(t('density'), h('div', { class: 'appearance-control' }, [
    densityControl, resetButton('density', 'density')
  ]), { hint: t('densityHint') }));

  row('holidays.show', checkRow('showHolidays', showHolidays, 'showHolidaysHint'));
  row('holidays.country', formRow(t('holidayCountry'), countrySelect));
  row('holidays.region', formRow(t('holidayRegion'), regionSelect));
  row('holidays.coverage', formRow(t('holidayCoverage'), coverageInfo));
  row('holidays.hijriMethod', formRow(t('hijriMethod'), hijriProvider));
  row('holidays.hijriAdjust', formRow(t('hijriAdjust'), hijriAdjust));

  row('reminders.enabled', checkRow('remindersEnabled', remindersEnabled, 'remindersEnabledHint'));
  row('reminders.notifications', checkRow('notifications', notificationsEnabled, 'notificationsHint'));
  row('reminders.scheduler', formRow(t('reminderScheduler'), h('div', {
    class: 'hint reminder-scheduler-state',
    id: 'reminderSchedulerState',
    role: 'status',
    'aria-live': 'polite'
  }, state.reminderSchedulerText()), { full: true }));
  row('reminders.repeatMode', formRow(t('reminderRepeatMode'), repeatModeSelect));
  row('reminders.repeatInterval', formRow(t('reminderRepeatIntervalMinutes'), repeatIntervalInput));
  row('reminders.repeatMax', formRow(t('reminderRepeatMax'), repeatMaxInput, { hint: t('reminderRepeatHint') }));

  row('automation.quietEnabled', checkRow('reminderQuietEnabled', quietEnabled, 'reminderQuietEnabledHint'));
  row('automation.quietStart', formRow(t('reminderQuietStart'), quietStart));
  row('automation.quietEnd', formRow(t('reminderQuietEnd'), quietEnd, { hint: t('reminderQuietHint') }));
  row('automation.startup', checkRow('startup', startupEnabled, 'startupHint'));
  row('automation.hotkeyEnabled', checkRow('quickCaptureHotkeyEnabled', hotkeyEnabled, 'quickCaptureEnabledHint'));
  row('automation.hotkey', formRow(t('quickCaptureHotkey'), h('div', { class: 'hotkey-row' }, [
    hotkeyInput,
    h('div', { class: 'hint' }, t('quickCaptureHotkeyHint', { gesture: HOTKEY_DEFAULT_GESTURE })),
    hotkeyStateLine
  ])));

  // Daily note storage (P2).  The native folder picker chooses the root; the
  // selected path is shown, changing it later is one button, and a typed path
  // goes through the host's own validation.  Nothing here creates a folder: the
  // host creates the root the user just chose, and a day folder only appears
  // when a note or an attachment is really saved.
  // Assigned where the row is built (below) and called from `refreshDailyPath`,
  // which also runs once before that point: a `let` keeps the early call a
  // no-op instead of a temporal-dead-zone error.
  let syncDailyRootRow = null;
  const dailyStoreLine = h('div', { class: 'hint daily-root-path', id: 'dailyRootPath', role: 'status', 'aria-live': 'polite' }, '—');
  // The layout line states the one deterministic structure and the documented
  // retention rule, so the documented policy is visible where the root is set.
  const dailyStoreRule = h('div', {
    class: 'hint daily-root-rule',
    id: 'dailyRootRule'
  }, state.locale === 'fa'
    ? `ساختار پوشه‌ها: <root>\\<yyyy-MM-dd>\\${DAILY_NOTE_FILE} · سیاست پوشه خالی: ${DAILY_EMPTY_FOLDER_POLICY}`
    : `Folder layout: <root>\\<yyyy-MM-dd>\\${DAILY_NOTE_FILE} · empty-folder policy: ${DAILY_EMPTY_FOLDER_POLICY}`);
  const dailyRootPathInput = h('input', {
    type: 'text',
    class: 'daily-root-input',
    id: 'dailyRootInput',
    autocomplete: 'off',
    spellcheck: 'false',
    placeholder: `F:\\${DAILY_DEFAULT_FOLDER}`,
    'aria-label': t('dailyStorageRoot')
  });
  const applyDailyRoot = async (path) => {
    if (!isPlausibleRoot(path)) {
      showToast(`${t('dailyRootRejected')}: ${t(dailyRootErrorKey('not-absolute'))}`, 'error');
      return null;
    }
    const result = await state.setDailyRoot ? state.setDailyRoot(path) : await bridge.dailySetRoot(path, { create: false });
    if (result?.status && state.daily?.applyStatus) state.daily.applyStatus(result.status);
    refreshDailyPath(result);
    if (result?.ok) showToast(t('dailyRootSaved'), 'success');
    else if (!result?.unsupported) showToast(`${t('dailyRootRejected')}: ${t(dailyRootErrorKey(result?.error))}`, 'error');
    return result;
  };
  const refreshDailyPath = (result = null) => {
    const live = state.daily?.state;
    const path = result?.root || live?.root || '';
    const custom = result?.status ? result.status.isCustom === true : live?.isCustom === true;
    const problem = result?.status ? result.status.problem : live?.problem;
    dailyRootPathInput.value = path;
    const state_ = problem ? t(dailyRootErrorKey(problem)) : (custom ? t('dailyStorageCustom') : t('dailyStorageDefault'));
    dailyStoreLine.textContent = path ? `${path} · ${state_}` : '—';
    dailyStoreLine.dataset.dailyState = problem ? 'error' : 'ok';
    if (syncDailyRootRow) syncDailyRootRow();
  };
  refreshDailyPath();
  if (bridge.isHost && state.refreshDailyStore) {
    void state.refreshDailyStore().then(() => refreshDailyPath());
  }
  const dailyRootActions = h('div', { class: 'modal-actions', style: { justifyContent: 'flex-start' } }, [
    button(t('dailyStorageChoose'), 'subtle-btn', async () => {
      if (!bridge.isHost) { showToast(t('dailySaveErrorUnsupported'), 'error'); return; }
      const result = await bridge.dailyPickRoot();
      if (result?.cancelled) return;
      if (result?.status && state.daily?.applyStatus) state.daily.applyStatus(result.status);
      refreshDailyPath(result);
      if (result?.ok) showToast(t('dailyRootSaved'), 'success');
      else showToast(`${t('dailyRootRejected')}: ${t(dailyRootErrorKey(result?.error))}`, 'error');
    }, { dataset: { dailyPickRoot: '' } }),
    button(t('dailyStorageChange'), 'subtle-btn', async () => {
      await applyDailyRoot(dailyRootPathInput.value.trim());
    }, { dataset: { dailySetRoot: '' } }),
    button(t('dailyStorageReset'), 'subtle-btn', async () => {
      if (!bridge.isHost) { showToast(t('dailySaveErrorUnsupported'), 'error'); return; }
      const result = await bridge.dailyResetRoot();
      if (result?.status && state.daily?.applyStatus) state.daily.applyStatus(result.status);
      refreshDailyPath(result);
      if (result?.ok) showToast(t('dailyRootReset'), 'success');
    }, { dataset: { dailyResetRoot: '' } })
  ]);
  // The path and its three actions share one line: the storage section has to
  // fit one panel without a scroll of its own (NAV-07) and the actions belong
  // beside the value they change.
  const dailyRootTop = h('div', { class: 'daily-root-top' }, [
    dailyRootPathInput,
    dailyRootActions
  ]);
  const dailyRootBox = h('div', { class: 'daily-root-settings', id: 'dailyRootSettings' }, [
    dailyStoreLine,
    dailyRootTop,
    dailyStoreRule
  ]);
  // The daily-root row is the whole point of P2 only where the host really
  // provides the day-folder store: choosing a folder, creating it and writing a
  // note are all host actions.  A browser build (no host) or a host that predates
  // P2 answers `dailyStatus` without a root, so the row would be four controls
  // that can only say "unsupported" and it would push the storage section past
  // its one-panel budget.  The row stays registered and searchable in every
  // build (one row table, one search index) and is only hidden until the store
  // is confirmed, which is discovered asynchronously after the page starts.
  // No second hint line: `dailyStoreRule` inside the box already states the
  // folder layout and the empty-folder policy in full, and the storage section
  // has to fit one panel without a scroll of its own (NAV-07).
  const dailyRootRow = row('storage.dailyRoot', formRow(t('dailyStorageRoot'), dailyRootBox, { full: true }));
  syncDailyRootRow = () => {
    const supported = bridge.hasDailyStorage === true;
    if (dailyRootRow) dailyRootRow.hidden = !supported;
  };
  syncDailyRootRow();

  row('storage.capacity', formRow(t('storageCapacity'), storageBox, { full: true }));
  row('storage.usage', formRow(t('storageUsageTitle'), usageBox, { full: true }));
  row('storage.trash', formRow(t('trash'), trashControls, { full: true }));
  row('storage.trashRetention', trashRetentionRow);
  row('backup.health', formRow(t('backupHealth'), backupHealthBox, { full: true }));
  row('backup.dataPath', formRow(t('dataPath'), dataPath, { full: true }));
  row('backup.restore', formRow(t('restore'), backupSelect, { full: true }));

  // Scoped reset (P7-03) stays the appearance group's own action; the keys it
  // clears (APPEARANCE_RESET_KEYS) span the appearance, dock and idle panels,
  // and the confirmation text still names the whole group.
  const resetAppearanceActions = h('div', { class: 'modal-actions', style: { justifyContent: 'flex-start' } }, [
    h('button', {
      type: 'button',
      class: 'subtle-btn',
      dataset: { resetAppearance: '' },
      onclick: async () => {
        const ok = await openConfirm(state, t('confirmResetAppearance'), {
          title: t('resetAppearance'), okLabel: t('resetAppearance'), danger: true
        });
        if (!ok) { rerender(); return; }
        state.resetAppearance();
        rerender();
      }
    }, t('resetAppearance'))
  ]);

  // About (ADR-017).  The app performs no network request, so the only update
  // path is this panel: it names what is installed and offers one manual
  // hand-off to the fixed release page.  The version comes from
  // version.generated.js (VERSION.txt); the build date and the architecture come
  // from the host's own executable; the data path reuses the existing bridge
  // action.  Nothing here is stored, and no value can be edited.
  const aboutValue = (id) => h('span', { class: 'about-value', id }, '—');
  const aboutBuildDate = aboutValue('aboutBuildDate');
  const aboutArchitecture = aboutValue('aboutArchitecture');
  const aboutDataPath = aboutValue('aboutDataPath');
  const aboutFact = (label, value) => h('div', { class: 'about-fact' }, [h('dt', {}, label), h('dd', {}, value)]);
  const aboutFacts = h('dl', { class: 'about-facts', id: 'aboutFacts' }, [
    aboutFact(t('version'), state.appVersion),
    aboutFact(t('aboutBuildDate'), aboutBuildDate),
    aboutFact(t('aboutArchitecture'), aboutArchitecture),
    aboutFact(t('dataPath'), aboutDataPath)
  ]);
  bridge.appInfo().then((result) => {
    aboutBuildDate.textContent = formatBuildDate(result?.buildDate) || '—';
    aboutArchitecture.textContent = result?.architecture || '—';
  }).catch(() => { /* the panel keeps its placeholder */ });
  bridge.dataPath().then((result) => { aboutDataPath.textContent = result?.path || '—'; })
    .catch(() => { /* the panel keeps its placeholder */ });

  const aboutUpdates = h('div', { class: 'about-block', id: 'aboutUpdates' }, [
    h('p', { class: 'hint' }, t('updateManualHint')),
    bridge.isHost
      ? h('div', { class: 'modal-actions', style: { justifyContent: 'flex-start' } }, [
        button(t('checkForUpdates'), 'subtle-btn', async () => {
          const result = await bridge.openReleasesPage();
          showToast(result?.ok ? t('updateOpened') : t('updateOpenFailed'), result?.ok ? 'success' : 'error');
        }, { dataset: { checkUpdates: '' } })
      ])
      : h('p', { class: 'hint', id: 'updateBrowserHint' }, t('updateBrowserHint')),
    // Selectable in every mode: in the browser build this text is the only way
    // to reach the page, and in the host it is what the button opens.
    h('p', { class: 'updates-address' }, [h('code', { class: 'updates-url', id: 'updatesUrl' }, RELEASES_URL)])
  ]);

  const aboutVerify = h('details', { class: 'about-verify', id: 'aboutVerify' }, [
    h('summary', {}, t('verifyShaTitle')),
    h('p', { class: 'hint' }, t('verifyShaHint')),
    h('p', { class: 'updates-address' }, [h('code', { class: 'verify-command', id: 'verifyCommand' }, VERIFY_COMMAND_HINT)])
  ]);

  const grid = (...ids) => h('div', { class: 'settings-grid' }, ids.map((id) => rows.get(id)));
  const panelContent = {
    general: [grid('general.language', 'general.theme', 'general.firstDay', 'general.digits', 'general.timeFormat')],
    calendar: [grid('calendar.primary', 'calendar.secondary', 'calendar.timeZone', 'calendar.weekNumbers', 'calendar.reducedMotion')],
    dock: [grid('dock.snapDistance', 'dock.hoverOpen', 'dock.hoverOpenDelay', 'dock.hoverCloseDelay', 'dock.pinSticky',
      'dock.size', 'dock.popupSize', 'dock.windowOpacity')],
    dockIdle: [
      h('p', { class: 'hint' }, t('dockIdleDimHint')),
      grid('dockIdle.enabled', 'dockIdle.delay', 'dockIdle.opacity', 'dockIdle.preview')
    ],
    appearance: [
      h('p', { class: 'hint' }, t('appearanceHint')),
      grid('appearance.accent', 'appearance.fontFamily', 'appearance.textSize', 'appearance.density'),
      resetAppearanceActions
    ],
    profiles: [profilesBody],
    clocks: [companionBody, sessionsBody],
    holidays: [
      grid('holidays.show', 'holidays.country', 'holidays.region', 'holidays.coverage', 'holidays.hijriMethod', 'holidays.hijriAdjust'),
      categoryToggles,
      datasetsInfo
    ],
    reminders: [
      grid('reminders.enabled', 'reminders.notifications', 'reminders.scheduler', 'reminders.repeatMode',
        'reminders.repeatInterval', 'reminders.repeatMax')
    ],
    automation: [
      grid('automation.quietEnabled', 'automation.quietStart', 'automation.quietEnd',
        'automation.startup', 'automation.hotkeyEnabled', 'automation.hotkey')
    ],
    storage: [
      grid('storage.dailyRoot', 'storage.capacity', 'storage.usage', 'storage.trash', 'storage.trashRetention')
    ],
    backup: [
      grid('backup.health', 'backup.dataPath', 'backup.restore'),
      dataButtons,
      h('p', { class: 'muted', id: 'encryptedBackupHint' }, t('encryptedBackupPlaintextHint')),
      encryptedButtons
    ],
    about: [
      h('p', { class: 'muted' }, `${t('appName')} — ${t('dataSafe')}`),
      aboutFacts,
      aboutUpdates,
      aboutVerify,
      h('div', { class: 'modal-actions', style: { justifyContent: 'flex-start' } }, [
        button(t('resetSettings'), 'subtle-btn', async () => {
          const ok = await openConfirm(state, t('confirmResetSettings'), {
            title: t('resetSettings'), okLabel: t('resetSettings'), danger: true
          });
          if (!ok) { rerender(); return; }
          state.resetSettings();
          rerender();
        }, { dataset: { resetAllSettings: '' } })
      ])
    ]
  };

  // ---- panels, navigation and search ------------------------------------
  const panels = new Map();
  for (const section of SETTINGS_SECTIONS) {
    panels.set(section.id, h('div', {
      class: 'settings-section settings-panel',
      id: `${section.id}Section`,
      role: 'tabpanel',
      'aria-labelledby': `settingsTab-${section.id}`,
      dataset: { settingsPanel: section.id },
      hidden: section.id !== activeSection
    }, [h('h4', {}, t(section.titleKey)), ...(panelContent[section.id] || [])]));
  }

  const tabs = new Map();
  for (const section of SETTINGS_SECTIONS) {
    tabs.set(section.id, h('button', {
      type: 'button',
      class: `settings-tab${section.id === activeSection ? ' on' : ''}`,
      id: `settingsTab-${section.id}`,
      role: 'tab',
      'aria-selected': section.id === activeSection ? 'true' : 'false',
      'aria-controls': `${section.id}Section`,
      tabindex: section.id === activeSection ? '0' : '-1',
      dataset: { settingsTab: section.id },
      onclick: () => selectSection(section.id)
    }, [createIcon(section.icon), h('span', {}, t(section.titleKey))]));
  }

  const nav = h('div', {
    class: 'settings-nav',
    id: 'settingsNav',
    role: 'tablist',
    'aria-orientation': 'vertical',
    'aria-label': t('settingsSections')
  }, [...tabs.values()]);

  // Narrow surfaces cannot show a column, so the same list becomes one select.
  const navSelect = h('select', {
    class: 'settings-nav-select',
    id: 'settingsNavSelect',
    'aria-label': t('settingsSections'),
    onchange: (event) => selectSection(event.target.value)
  }, SETTINGS_SECTIONS.map((section) => h('option', {
    value: section.id,
    selected: section.id === activeSection
  }, t(section.titleKey))));

  const panelsWrap = h('div', { class: 'settings-panels', id: 'settingsPanels' }, [...panels.values()]);

  const searchInput = h('input', {
    type: 'search',
    class: 'settings-search',
    id: 'settingsSearch',
    autocomplete: 'off',
    placeholder: t('settingsSearchPlaceholder'),
    'aria-label': t('settingsSearch')
  });
  const searchClear = h('button', {
    type: 'button',
    class: 'icon-btn settings-search-clear',
    id: 'settingsSearchClear',
    title: t('settingsSearchClear'),
    'aria-label': t('settingsSearchClear'),
    hidden: true,
    onclick: () => { searchInput.value = ''; applySearch(); searchInput.focus(); }
  }, [createIcon('close')]);
  const searchRow = h('div', { class: 'settings-search-row' }, [
    createIcon('search', { className: 'icon settings-search-icon' }),
    searchInput,
    searchClear
  ]);
  const resultsPanel = h('div', {
    class: 'settings-panel settings-results',
    id: 'settingsSearchResults',
    role: 'region',
    'aria-label': t('settingsSearch'),
    hidden: true
  });
  panelsWrap.append(resultsPanel);

  function selectSection(id, { focusTab = false, focusRow = false } = {}) {
    if (!panels.has(id)) return;
    activeSection = id;
    lastSectionId = id;
    for (const [key, panel] of panels) panel.hidden = key !== id;
    for (const [key, tab] of tabs) {
      const on = key === id;
      tab.classList.toggle('on', on);
      tab.setAttribute('aria-selected', on ? 'true' : 'false');
      tab.tabIndex = on ? 0 : -1;
    }
    navSelect.value = id;
    if (searchInput.value.trim()) {
      searchInput.value = '';
      applySearch();
    }
    panelsWrap.scrollTop = 0;
    if (focusTab) tabs.get(id).focus();
    if (focusRow) {
      panels.get(id)?.querySelector('input, select, textarea, button')?.focus();
    }
  }

  // Arrow/Home/End move between tabs (roving tabindex), as the tablist pattern
  // requires; the dialog keeps its own Tab trap and Escape.
  nav.addEventListener('keydown', (event) => {
    const ids = SETTINGS_SECTION_IDS;
    const current = ids.indexOf(activeSection);
    let next = null;
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') next = ids[(current + 1) % ids.length];
    else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') next = ids[(current - 1 + ids.length) % ids.length];
    else if (event.key === 'Home') next = ids[0];
    else if (event.key === 'End') next = ids[ids.length - 1];
    if (!next) return;
    event.preventDefault();
    selectSection(next, { focusTab: true });
  });

  const searchIndex = buildSettingsIndex(SETTINGS_SECTIONS, SETTINGS_ROWS, t);
  const searchStatus = h('p', {
    class: 'hint settings-search-status',
    id: 'settingsSearchStatus',
    role: 'status',
    'aria-live': 'polite'
  }, t('settingsSearchHint'));

  const jumpToRow = (rowId, sectionId) => {
    selectSection(sectionId);
    const target = rows.get(rowId);
    if (!target) return;
    target.scrollIntoView({ block: 'nearest' });
    target.querySelector('input, select, textarea, button')?.focus();
  };

  function applySearch() {
    const result = searchSettings(searchIndex, searchInput.value);
    const searching = Boolean(result.query);
    searchClear.hidden = !searching;
    if (!searching) {
      resultsPanel.hidden = true;
      for (const [key, panel] of panels) panel.hidden = key !== activeSection;
      for (const tab of tabs.values()) tab.hidden = false;
      searchStatus.textContent = t('settingsSearchHint');
      return;
    }
    const matching = new Set(result.sections.map((section) => section.id));
    for (const [key, tab] of tabs) tab.hidden = !matching.has(key);
    for (const panel of panels.values()) panel.hidden = true;
    resultsPanel.hidden = false;
    if (result.empty) {
      searchStatus.textContent = t('settingsSearchNoResults');
      resultsPanel.replaceChildren(h('p', { class: 'hint', id: 'settingsSearchEmpty' }, t('settingsSearchNoResults')));
      return;
    }
    searchStatus.textContent = t('settingsSearchResults', { count: state.localize(result.total) });
    const entries = [];
    for (const section of result.sections) {
      for (const match of section.rows) {
        const info = SETTINGS_ROWS[match.rowId];
        const rowTitle = t(info.titleKey);
        entries.push(h('button', {
          type: 'button',
          class: 'settings-result',
          dataset: { settingsResult: match.rowId },
          'aria-label': t('settingsSearchResultLabel', { section: section.title, row: rowTitle }),
          onclick: () => jumpToRow(match.rowId, section.id)
        }, [
          h('span', { class: 'settings-result-section' }, section.title),
          h('span', { class: 'settings-result-title' }, rowTitle)
        ]));
      }
    }
    resultsPanel.replaceChildren(...entries);
  }

  searchInput.addEventListener('input', () => applySearch());
  searchInput.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      // Clearing the field is local to the search; the dialog keeps its own
      // Escape-to-cancel, so this one must not bubble.
      event.stopPropagation();
      event.preventDefault();
      searchInput.value = '';
      applySearch();
      return;
    }
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const first = resultsPanel.querySelector('[data-settings-result]');
    if (!first) return;
    const rowId = first.dataset.settingsResult;
    jumpToRow(rowId, SETTINGS_ROWS[rowId].section);
  });

  const shell = h('div', { class: 'settings-shell' }, [
    // The hint belongs to the field it explains, so it rides in the column and
    // never takes a line from the panel below.
    h('div', { class: 'settings-nav-column' }, [searchRow, searchStatus, nav, navSelect]),
    panelsWrap
  ]);
  const previewBanner = state.previewActive
    ? h('div', {
      class: 'hint settings-preview-banner',
      id: 'settingsPreviewBanner',
      role: 'status'
    }, t('settingsPreviewHint'))
    : null;
  card.append(...[closeBtn, h('h3', {}, t('settings')), previewBanner, shell, footer].filter(Boolean));
  const modal = openModal(card, {
    wide: true,
    onClose: () => {
      // Closing the surface without Apply must leave the stored values exactly
      // as they were; a pure repaint re-render keeps the draft instead.
      if (!keepPreview) state.cancelSettingsPreview();
      keepPreview = false;
    }
  });
  // The navigation is the first stop, not the first field: one Tab from the
  // open dialog reaches the section's first control.  A narrow surface hides
  // the tablist and shows the select instead, and a hidden tab cannot take
  // focus, so the select is the navigation there.
  const collapsed = nav.getClientRects().length === 0;
  (collapsed ? navSelect : tabs.get(activeSection))?.focus();
  applySearch();
}
