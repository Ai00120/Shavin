// Window-state transitions and resize handling, exercised without WPF.
//
// The host -> page bridge is loaded with a mocked WebView2 `window.chrome`
// object, so the tests prove the messages the native shell sends reach the
// page and the messages the page sends reach the host. The resize policy is a
// pure coalescer with an injected frame clock, so no real browser is needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  normalizeWindowState, windowPresentation, WINDOW_PRESENTATIONS
} from '../src/ShavinCalendar.App/Web/js/ui/window-state.js';
import { createResizeCoalescer } from '../src/ShavinCalendar.App/Web/js/ui/resize-coalescer.js';

const BRIDGE_FILE = path.resolve(
  import.meta.dirname, '../src/ShavinCalendar.App/Web/js/ui/bridge.js');
let importSeq = 0;

function installMockHost(t) {
  const messages = [];
  globalThis.window = {
    chrome: {
      webview: {
        postMessage(message) {
          messages.push(JSON.parse(JSON.stringify(message)));
        }
      }
    }
  };
  globalThis.document = { body: { dataset: {} } };
  t.after(() => {
    delete globalThis.window;
    delete globalThis.document;
    delete globalThis.SHAVIN_BRIDGE_HANDSHAKE;
  });
  return messages;
}

async function loadBridge() {
  const url = `${pathToFileURL(BRIDGE_FILE).href}?window-state=${++importSeq}`;
  return (await import(url)).bridge;
}

test('window flags only exist on the full surface', () => {
  assert.deepEqual(
    normalizeWindowState({ mode: 'dock', fullscreen: true, maximized: true, minimized: true }),
    { mode: 'dock', fullscreen: false, maximized: false, minimized: false });
  assert.deepEqual(
    normalizeWindowState({ mode: 'popup', fullscreen: true }),
    { mode: 'popup', fullscreen: false, maximized: false, minimized: false });
  assert.deepEqual(
    normalizeWindowState({ mode: 'full', fullscreen: true, maximized: false, minimized: false }),
    { mode: 'full', fullscreen: true, maximized: false, minimized: false });
});

test('an unknown or missing mode falls back to the surface the page is painting', () => {
  assert.equal(normalizeWindowState({ mode: 'nope' }, 'popup').mode, 'popup');
  assert.deepEqual(
    normalizeWindowState({ fullscreen: true }, 'full'),
    { mode: 'full', fullscreen: true, maximized: false, minimized: false });
  assert.equal(normalizeWindowState(null, 'invalid').mode, 'dock');
});

test('maximized and genuine fullscreen are named as different presentations', () => {
  assert.deepEqual(WINDOW_PRESENTATIONS, ['normal', 'maximized', 'fullscreen']);
  assert.equal(windowPresentation({ fullscreen: true, maximized: false }), 'fullscreen');
  assert.equal(windowPresentation({ fullscreen: false, maximized: true }), 'maximized');
  assert.equal(windowPresentation({ fullscreen: false, maximized: false }), 'normal');
  // A stale pair of flags must never name both states at once.
  assert.equal(windowPresentation({ fullscreen: true, maximized: true }), 'fullscreen');
  assert.equal(windowPresentation(null), 'normal');
  assert.equal(windowPresentation({}), 'normal');
});

test('the page reports the full caption geometry to the host and clears it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const messages = installMockHost(t);
  const bridge = await loadBridge();
  messages.length = 0;

  bridge.windowChrome({
    width: 1100,
    height: 780,
    drag: { left: 0, top: 0, width: 1100, height: 56 },
    buttons: { close: { left: 1000, top: 10, width: 36, height: 36 } }
  });
  bridge.windowChrome(null);

  assert.deepEqual(messages.map((message) => message.action), ['windowChrome', 'windowChrome']);
  assert.equal(messages[0].drag.height, 56);
  assert.equal(messages[0].buttons.close.left, 1000);
  assert.equal(messages[1].drag, undefined, 'a null report clears the caption');
  assert.equal(messages[1].buttons, undefined);
});

test('the mocked host drives fullscreen, maximize and minimize state into the page', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const messages = installMockHost(t);
  const bridge = await loadBridge();
  const states = [];
  const modes = [];
  bridge.on((type, payload) => {
    if (type === 'window-state') states.push(payload);
    if (type === 'host-mode') modes.push(payload);
  });

  assert.equal(bridge.isHost, true);
  assert.equal(messages[0].action, 'ready');

  window.ShavinHost.windowStateChanged({ mode: 'full', fullscreen: true, maximized: false, minimized: false });
  window.ShavinHost.windowStateChanged({ mode: 'full', fullscreen: false, maximized: true, minimized: false });
  window.ShavinHost.windowStateChanged({ mode: 'full', fullscreen: false, maximized: false, minimized: true });
  window.ShavinHost.hostModeChanged('popup');

  assert.deepEqual(states.map((state) => [state.fullscreen, state.maximized, state.minimized]), [
    [true, false, false],
    [false, true, false],
    [false, false, true]
  ]);
  assert.deepEqual(modes, ['popup']);
});

test('the page sends the explicit window actions the host handles', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const messages = installMockHost(t);
  const bridge = await loadBridge();
  messages.length = 0;

  bridge.fullscreen(false);
  bridge.maximize(true);
  bridge.minimize();
  bridge.close();
  bridge.mode('popup', { activate: false });

  assert.deepEqual(messages.map((message) => message.action), [
    'fullscreen', 'maximize', 'minimize', 'close', 'mode'
  ]);
  assert.equal(messages[0].enabled, false);
  assert.equal(messages[1].enabled, true);
  assert.equal(messages[4].mode, 'popup');
  assert.equal(messages[4].activate, false);
  assert.equal(globalThis.document.body.dataset.mode, 'popup');
});

test('a resize storm runs the layout reads once per animation frame', () => {
  const frames = [];
  const cancelled = [];
  let runs = 0;
  let handle = 0;
  const schedule = createResizeCoalescer(() => { runs += 1; }, {
    requestFrame: (callback) => {
      frames.push(callback);
      handle += 1;
      return handle;
    },
    cancelFrame: (value) => cancelled.push(value)
  });

  schedule();
  schedule();
  schedule();
  assert.equal(frames.length, 1, 'three resize events share one frame');
  assert.equal(runs, 0, 'nothing runs before the frame');
  assert.equal(schedule.pending(), true);

  frames.shift()();
  assert.equal(runs, 1);
  assert.equal(schedule.pending(), false);

  schedule();
  assert.equal(frames.length, 1, 'a later resize requests a new frame');
  schedule.cancel();
  assert.deepEqual(cancelled, [2]);
  assert.equal(schedule.pending(), false);
  assert.equal(frames.length, 1);
});

test('a resize raised from inside the frame is scheduled for the next frame', () => {
  const frames = [];
  let runs = 0;
  let schedule;
  schedule = createResizeCoalescer(() => {
    runs += 1;
    if (runs === 1) schedule();
  }, {
    requestFrame: (callback) => {
      frames.push(callback);
      return frames.length;
    },
    cancelFrame: () => {}
  });

  schedule();
  const first = frames.shift();
  first();
  assert.equal(runs, 1);
  assert.equal(schedule.pending(), true, 'the nested resize is not lost');
  frames.shift()();
  assert.equal(runs, 2);
});
