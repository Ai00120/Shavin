// Shared helpers for the settings browser suites.  The dialog paints one
// section at a time (a tablist on a wide surface, a select on a narrow one), so
// a suite that wants a control from another section has to select it first.
//
// This module lives outside tests-js/browser on purpose: the browser runner
// treats every *.mjs in that directory as a suite.
import { SETTINGS_SECTION_IDS } from '../../src/ShavinCalendar.App/Web/js/ui/settings.js';

export const SETTINGS_SECTIONS = SETTINGS_SECTION_IDS;

// Click the tab when the tablist is painted, otherwise drive the select, so the
// same helper works at 1100 DIP and at the 400 DIP popup.
export async function selectSettingsSection(page, section) {
  if (!SETTINGS_SECTIONS.includes(section)) throw new Error(`unknown settings section: ${section}`);
  await page.evaluate((id) => {
    const tab = document.querySelector(`[data-settings-tab="${id}"]`);
    if (tab && tab.offsetParent !== null) {
      tab.click();
      return;
    }
    const select = document.getElementById('settingsNavSelect');
    select.value = id;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }, section);
  await page.waitForFunction((id) => {
    const panel = document.querySelector(`[data-settings-panel="${id}"]`);
    return Boolean(panel) && !panel.hidden;
  }, section);
}

// The row element of one setting, whichever section paints it.
export function settingsRow(page, rowId) {
  return page.locator(`[data-setting-row="${rowId}"]`);
}
