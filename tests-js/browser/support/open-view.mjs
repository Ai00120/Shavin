// Shared view navigation for the browser suites (ADR-019).
//
// The full surface paints five primary views as tabs and the seven supporting
// views inside the twin button's grouped menu, so a suite never has to know
// where a page lives: openView(page, id) takes the one path the build offers and
// waits until the surface reports the view it now paints.
//
// This file lives in tests-js/browser/support/ because the runner discovers
// every *.mjs directly inside tests-js/browser and would otherwise execute the
// helper as a suite of its own.

import { isPrimary, isSearchView } from '../../../src/ShavinCalendar.App/Web/js/core/view-nav.js';

export const primaryTab = (id) => `.view-tabs .tab[data-view="${id}"]`;
export const viewMenuItem = (id) => `#viewMenu .view-menu-item[data-view="${id}"]`;

// Waits for the page to be on `id`.  The body attribute is the paint signal and
// `viewMode` is the model, so a suite never races the next render.
export async function waitForView(page, id) {
  await page.waitForFunction((view) => {
    const body = document.body;
    if (!body) return false;
    if (body.dataset.view && body.dataset.view !== view) return false;
    return window.ShavinApp?.viewMode === view;
  }, id);
}

export async function openView(page, id) {
  if (isPrimary(id)) {
    await page.locator(primaryTab(id)).click();
  } else if (isSearchView(id)) {
    // Search has no tab and no menu row: its own entry is the header control
    // (the `0` shortcut and Ctrl+F are its keyboard paths).
    await page.locator('#fullSearch').click();
  } else {
    await page.locator('#viewMore').click();
    await page.locator(viewMenuItem(id)).click();
  }
  await waitForView(page, id);
}

// The twin button always names the page it opens, so this is the visible label a
// supporting view is identified by (a primary view names itself the same way).
export async function activeViewName(page) {
  return (await page.locator('#viewMoreLabel').textContent()).trim();
}

// The label of one grouped-menu row, read from the open menu.
export async function openMenuLabels(page) {
  await page.locator('#viewMore').click();
  const labels = await page.locator('#viewMenu .view-menu-name').allTextContents();
  await page.keyboard.press('Escape');
  return labels.map((label) => label.trim());
}
