// Persisted popup drag position (UX-DOCK-02). The popup reuses the dock's
// canonical device-pixel registry value and geometry; only a real drag writes
// it, so a mode change or a programmatic placement can never replace the user's
// choice. The pure placement rules are exercised by PopupPositionTests.cs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');
const mainWindow = read('src/ShavinCalendar.App/MainWindow.xaml.cs');
const geometry = read('src/ShavinCalendar.Core/DockGeometry.cs');
const position = read('src/ShavinCalendar.Core/DockPosition.cs');
const dragDoc = read('docs/DOCK_DRAG_FA.md');
const limitations = read('docs/KNOWN_LIMITATIONS_FA.md');

const setMode = () =>
  mainWindow.match(/private void SetMode\([\s\S]*?private void RestoreFromMinimized/)?.[0] ?? '';

test('the popup position is one canonical registry value, separate from the dock', () => {
  assert.match(mainWindow, /private const string PopupPositionValueName = "PopupPosition";/);
  assert.match(mainWindow, /private void LoadPopupPosition\(\)[\s\S]*?DockPosition\.TryParseCanonical\(canonical, out var leftPx, out var topPx\)[\s\S]*?_hasPopupPosition = true;/);
  assert.match(mainWindow, /private void SavePopupPosition\(\)[\s\S]*?DockPosition\.FormatCanonical\(_popupLeftPx, _popupTopPx\)/);
  assert.match(mainWindow, /LoadPopupPosition\(\);/);
  // The parser is shared with the dock, so there is no second coordinate system.
  assert.match(position, /public static bool TryParseCanonical\(string\? text, out double leftPx, out double topPx\)/);
});

test('every popup open restores the saved box, including the hover preview', () => {
  const source = setMode();
  assert.match(source, /"popup" => DockGeometry\.ResolvePopup\(\s*_hasPopupPosition, _popupLeftPx, _popupTopPx,/);
  const popupArm = source.match(/"popup" => DockGeometry\.ResolvePopup\([\s\S]*?\),/)?.[0] ?? '';
  assert.doesNotMatch(popupArm, /source|hover|SavePopupPosition|_hasPopupPosition = true/);
});

test('only a real popup drag persists the position', () => {
  const dragCase = mainWindow.match(/case "drag":([\s\S]*?)break;/)?.[1] ?? '';
  assert.match(dragCase, /if \(_mode == "dock"\) CompleteDockDrag\(\);\s*else if \(_mode == "popup"\) CompletePopupDrag\(\);\s*else CompleteWindowDrag\(\);/);
  assert.match(dragCase, /var accepted = TryNativeDrag\(\);\s*if \(accepted\)\s*\{/);
  assert.match(mainWindow, /private void CompletePopupDrag\(\)[\s\S]*?if \(_mode != "popup" \|\| !IsLoaded\) return;[\s\S]*?DockGeometry\.ResolvePopup\(\s*true, rect\.Left, rect\.Top,[\s\S]*?_hasPopupPosition = true;[\s\S]*?SavePopupPosition\(\);/);
  // The only write path is the drag completion.
  assert.equal((mainWindow.match(/SavePopupPosition\(\);/g) || []).length, 1);
});

test('a programmatic placement or a location change never overwrites the saved position', () => {
  const source = setMode();
  assert.doesNotMatch(source, /_popupLeftPx =|_popupTopPx =|_hasPopupPosition = true/);
  const onLocation = mainWindow.match(/private void OnLocationChanged\([\s\S]*?private void OnWindowStateChanged/)?.[0] ?? '';
  assert.doesNotMatch(onLocation, /_popupLeftPx|_popupTopPx|_hasPopupPosition|SavePopupPosition/);
});

test('the resolver clamps into the owning work area and falls back to the dock-relative box', () => {
  assert.match(geometry, /public static WindowPlacement ResolvePopup\(/);
  assert.match(geometry, /FindMonitorIndexForPlacement\(\s*monitors, new WindowPlacement\(storedLeftPx, storedTopPx, widthDip, heightDip\)\)/);
  assert.match(geometry, /return PlacePopup\(dockLeftPx, dockTopPx, dockWidthDip, dockHeightDip, widthDip, heightDip, dockArea\);/);
  assert.match(geometry, /public static WindowPlacement PlacePopup\(\s*double dockLeftPx, double dockTopPx, double dockWidthDip, double dockHeightDip,/,
    'the edge-island popup placement takes the capsule width and height');
  assert.match(geometry, /public static WindowPlacement PlacePopupAt\(/);
  assert.match(geometry, /Clamp\(ToDip\(leftPx, scale\), work\.Left \+ margin, work\.Right - width - margin\)/);
});

test('the positioning docs record the persisted popup contract', () => {
  assert.match(dragDoc, /PopupPosition/);
  assert.doesNotMatch(dragDoc, /موقعیت Drag‌شده‌ی Popup ذخیره نمی‌شود/);
  assert.doesNotMatch(limitations, /موقعیت Drag‌شده‌ی Popup ذخیره نمی‌شود/);
});
