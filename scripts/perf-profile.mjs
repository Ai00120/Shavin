// Repeatable performance profile for Shavin Calendar (P8-06 / PERF-01).
//
// The script owns its own static server, builds deterministic synthetic
// documents (no user data, no personal content), and measures the render,
// search and storage paths in Node and in Chromium:
//
//   node scripts/perf-profile.mjs --label baseline --out docs/evidence/perf-baseline.json
//
// It never writes a document, never touches %LOCALAPPDATA% and never sends
// anything over the network. The numbers are the only output, so the same
// script can be run before and after a change and compared field by field.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { writeFileSync, mkdirSync } from 'node:fs';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import { chromium } from 'playwright';
import {
  serializeData, parseDataJson, validateData, utf8ByteLength
} from '../src/ShavinCalendar.App/Web/js/core/storage.js';
import { buildDocument } from './perf-dataset.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WEB = join(ROOT, 'src/ShavinCalendar.App/Web');
const args = process.argv.slice(2);
const argValue = (name, fallback = null) => {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const LABEL = argValue('--label', 'run');
const OUT = argValue('--out', null);
const RUNS = Number(argValue('--runs', '5'));

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const round = (value) => (value == null ? null : Math.round(value * 100) / 100);
const mb = (bytes) => Math.round((bytes / (1024 * 1024)) * 100) / 100;

// ---------- static server ----------
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2'
};
async function startServer() {
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    const relative = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '');
    try {
      const body = await readFile(join(WEB, relative));
      response.writeHead(200, { 'content-type': MIME[extname(relative)] || 'application/octet-stream' });
      response.end(body);
    } catch {
      response.writeHead(404);
      response.end('not found');
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, base: `http://127.0.0.1:${server.address().port}/index.html` };
}

// ---------- storage hot path (Node, no DOM) ----------
function measureStorage(label, data) {
  const json = serializeData(data);
  const bytes = utf8ByteLength(json);
  const serialize = [];
  const parse = [];
  const validate = [];
  const heap = [];
  for (let run = 0; run < RUNS; run += 1) {
    global.gc?.();
    let started = performance.now();
    validateData(data);
    validate.push(performance.now() - started);

    started = performance.now();
    serializeData(data);
    serialize.push(performance.now() - started);

    started = performance.now();
    parseDataJson(json);
    parse.push(performance.now() - started);

    global.gc?.();
    heap.push(process.memoryUsage().heapUsed);
  }
  return {
    label,
    bytes,
    megabytes: mb(bytes),
    events: data.events.length,
    validateMs: round(median(validate)),
    serializeMs: round(median(serialize)),
    parseMs: round(median(parse)),
    heapMb: mb(median(heap))
  };
}

// ---------- browser scenarios ----------
async function pageMetrics(client) {
  // Without a forced collection the heap number swings by tens of megabytes
  // between two identical runs, which would hide the real difference.
  await client.send('HeapProfiler.collectGarbage').catch(() => {});
  const { metrics } = await client.send('Performance.getMetrics');
  const value = (name) => metrics.find((entry) => entry.name === name)?.value ?? null;
  return {
    taskSeconds: value('TaskDuration'),
    scriptSeconds: value('ScriptDuration'),
    layoutSeconds: value('LayoutDuration'),
    styleSeconds: value('RecalcStyleDuration'),
    heapBytes: value('JSHeapUsedSize'),
    nodes: value('Nodes')
  };
}

async function openPage(browser, base, documentJson) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, locale: 'fa-IR' });
  await context.addInitScript((json) => {
    if (!sessionStorage.getItem('perf.seeded')) {
      localStorage.setItem('shavin.calendar.v3', json);
      sessionStorage.setItem('perf.seeded', '1');
    }
  }, documentJson);
  const page = await context.newPage();
  const client = await context.newCDPSession(page);
  await client.send('Performance.enable');
  return { context, page, client };
}

async function measureBrowser(browser, base, documentJson, datasetLabel, expectedEvents) {
  const started = performance.now();
  const { context, page, client } = await openPage(browser, base, documentJson);
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error?.message || error)));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });

  const before = await pageMetrics(client);
  await page.goto(base, { waitUntil: 'load' });
  await page.waitForFunction(() => Boolean(window.ShavinApp && window.ShavinBridge
    && document.getElementById('dockPrimary')?.textContent.trim().length));
  const loadedEvents = await page.evaluate(() => window.ShavinApp.data.events.length);
  if (loadedEvents !== expectedEvents) {
    throw new Error(`the ${datasetLabel} dataset did not reach the page (${loadedEvents} of ${expectedEvents} events): ` +
      'the measurement would be meaningless');
  }
  const coldMs = performance.now() - started;
  const afterLoad = await pageMetrics(client);

  const evaluate = (fn, argument) => page.evaluate(fn, argument);

  // Render counters: the instance methods are wrapped so the same page can
  // report how often each surface is repainted by a single refresh().
  await evaluate(() => {
    const app = window.ShavinApp;
    app.__perf = { dock: 0, popup: 0, full: 0 };
    for (const surface of ['renderDock', 'renderPopup', 'renderFull']) {
      const original = app[surface].bind(app);
      app[surface] = (...rest) => {
        app.__perf[surface.replace('render', '').toLowerCase()] += 1;
        return original(...rest);
      };
    }
  });

  const resetCounters = () => evaluate(() => {
    window.ShavinApp.__perf = { dock: 0, popup: 0, full: 0 };
  });
  const readCounters = () => evaluate(() => ({ ...window.ShavinApp.__perf }));

  // Dock refresh: what a clock tick, a save or a selection change costs while
  // the popup and the full surface are hidden.
  await evaluate(() => window.ShavinBridge.mode('dock'));
  await evaluate(() => window.ShavinApp.refresh());
  await resetCounters();
  const dockRefresh = [];
  for (let run = 0; run < RUNS; run += 1) {
    dockRefresh.push(await evaluate(() => {
      const startedAt = performance.now();
      window.ShavinApp.refresh();
      return performance.now() - startedAt;
    }));
  }
  const dockCounters = await readCounters();

  // Popup open from the dock: the host sends the mode, the UI renders.
  const popupOpen = [];
  for (let run = 0; run < RUNS; run += 1) {
    await evaluate(() => window.ShavinBridge.mode('dock'));
    popupOpen.push(await evaluate(() => {
      const startedAt = performance.now();
      window.ShavinBridge.mode('popup');
      return performance.now() - startedAt;
    }));
  }

  // Popup refresh: the active surface is the popup, so a repaint must not
  // touch the hidden dock or the hidden full surface.
  await evaluate(() => window.ShavinBridge.mode('popup'));
  await resetCounters();
  const popupRefresh = [];
  for (let run = 0; run < RUNS; run += 1) {
    popupRefresh.push(await evaluate(() => {
      const startedAt = performance.now();
      window.ShavinApp.refresh();
      return performance.now() - startedAt;
    }));
  }
  const popupRefreshCounters = await readCounters();

  // Month change while the popup is the active surface.
  await resetCounters();
  const monthChange = [];
  for (let run = 0; run < RUNS; run += 1) {
    monthChange.push(await evaluate((step) => {
      const startedAt = performance.now();
      window.ShavinApp.navigateMonth(step);
      return performance.now() - startedAt;
    }, run % 2 === 0 ? 1 : -1));
  }
  const monthChangeCounters = await readCounters();

  // Full-surface refresh: the active surface is the calendar stage. The stage
  // rebuild counter (P3) separates a renderFull call from an actual grid
  // rebuild, so a gated refresh that skips the rebuild is visible.
  await evaluate(() => window.ShavinBridge.mode('full'));
  await resetCounters();
  await evaluate(() => { window.ShavinApp.__stageRebuilds = 0; });
  const fullRefresh = [];
  for (let run = 0; run < RUNS; run += 1) {
    fullRefresh.push(await evaluate(() => {
      const startedAt = performance.now();
      window.ShavinApp.refresh();
      return performance.now() - startedAt;
    }));
  }
  const fullCounters = await readCounters();
  const stageRebuilds = await evaluate(() => window.ShavinApp.__stageRebuilds || 0);

  // Search: the first query builds the index, the following ones reuse it.
  await evaluate(() => window.ShavinApp.setView('search'));
  const searchCold = await evaluate(() => {
    const startedAt = performance.now();
    window.ShavinApp.setSearchText('synthetic');
    return performance.now() - startedAt;
  });
  const searchWarm = [];
  for (let run = 0; run < RUNS; run += 1) {
    searchWarm.push(await evaluate((query) => {
      const startedAt = performance.now();
      window.ShavinApp.setSearchText(query);
      return performance.now() - startedAt;
    }, run % 2 === 0 ? 'synthetic note' : 'synthetic'));
  }
  const searchHits = await evaluate(() => document.querySelectorAll('#searchResults .search-result').length);

  // Save: the UI-thread cost of one document write (validate + serialise +
  // the storage write; the host owns the atomic file replace).
  const saveMs = [];
  for (let run = 0; run < RUNS; run += 1) {
    saveMs.push(await evaluate(async () => {
      const startedAt = performance.now();
      await window.ShavinApp.persist();
      return performance.now() - startedAt;
    }));
  }

  const final = await pageMetrics(client);
  const result = {
    dataset: datasetLabel,
    events: await evaluate(() => window.ShavinApp.data.events.length),
    coldStartMs: round(coldMs),
    popupOpenMs: round(median(popupOpen)),
    monthChangeMs: round(median(monthChange)),
    dockRefreshMs: round(median(dockRefresh)),
    popupRefreshMs: round(median(popupRefresh)),
    fullRefreshMs: round(median(fullRefresh)),
    searchColdMs: round(searchCold),
    searchWarmMs: round(median(searchWarm)),
    searchHits,
    saveMs: round(median(saveMs)),
    renders: {
      dockRefresh: dockCounters,
      popupRefresh: popupRefreshCounters,
      popupMonthChange: monthChangeCounters,
      fullRefresh: fullCounters
    },
    // Actual stage-grid rebuilds during the full-refresh loop (P3). Before the
    // repaint gate this equals the number of refreshes; after it, a refresh
    // that leaves the view/selection/document unchanged rebuilds zero times.
    stageRebuilds,
    cpu: {
      taskSeconds: round((final.taskSeconds ?? 0) - (before.taskSeconds ?? 0)),
      scriptSeconds: round((final.scriptSeconds ?? 0) - (before.scriptSeconds ?? 0)),
      layoutSeconds: round((final.layoutSeconds ?? 0) - (before.layoutSeconds ?? 0)),
      styleSeconds: round((final.styleSeconds ?? 0) - (before.styleSeconds ?? 0))
    },
    heapMb: mb(final.heapBytes ?? 0),
    heapAfterLoadMb: mb(afterLoad.heapBytes ?? 0),
    nodes: final.nodes,
    errors
  };
  await context.close();
  return result;
}

// 50 000 events is a stress case: it is far beyond the documented 5 MB
// document cap, so it is measured in memory only and never written.
async function measureStress(browser, base, documentJson) {
  const { context, page } = await openPage(browser, base, documentJson);
  await page.goto(base, { waitUntil: 'load' });
  await page.waitForFunction(() => Boolean(window.ShavinApp));
  const result = await page.evaluate(({ count }) => {
    const app = window.ShavinApp;
    const original = app.data.events;
    const events = [];
    for (let i = 0; i < count; i += 1) {
      const day = new Date(Date.UTC(2025, 0, 6) + (i % 730) * 86400000).toISOString().slice(0, 10);
      events.push(window.ShavinCore.normalizeEvent({
        id: `evt_stress_${i}`,
        uid: `stress-${i}@shavin.local`,
        title: `Stress event ${i}`,
        start: { date: day, time: '09:00', tz: 'Asia/Tehran' },
        durationMinutes: 60,
        recurrence: i % 10 === 0 ? { freq: 'weekly', interval: 1 } : null
      }));
    }
    app.data.events = events;
    window.ShavinBridge.mode('popup');
    app.invalidate();
    const popupAt = performance.now();
    app.refresh();
    const popupMs = performance.now() - popupAt;
    const monthAt = performance.now();
    app.navigateMonth(1);
    const monthMs = performance.now() - monthAt;
    const fullAt = performance.now();
    window.ShavinBridge.mode('full');
    const fullMs = performance.now() - fullAt;
    app.data.events = original;
    window.ShavinBridge.mode('dock');
    app.invalidate();
    app.refresh();
    return {
      events: count,
      popupOpenMs: Math.round(popupMs * 100) / 100,
      monthChangeMs: Math.round(monthMs * 100) / 100,
      fullOpenMs: Math.round(fullMs * 100) / 100
    };
  }, { count: 50000 });
  await context.close();
  return result;
}

// ---------- main ----------
const { server, base } = await startServer();
// The browser measurements need Chromium. When it cannot be launched (a
// sandbox without the browser binary, for example) the storage hot path is
// still measured and the browser portion is recorded as NOT RUN instead of
// crashing the whole profile, so a baseline is never lost to an environment.
let browser = null;
let browserError = null;
try {
  browser = await chromium.launch();
} catch (error) {
  browserError = String(error?.message || error);
}
const results = {
  label: LABEL,
  generatedAt: new Date().toISOString(),
  environment: {
    node: process.version,
    platform: `${os.platform()} ${os.release()}`,
    cpu: os.cpus()[0]?.model || 'unknown',
    cores: os.cpus().length,
    runs: RUNS,
    chromium: browser ? browser.version() : 'NOT RUN',
    browserAvailable: Boolean(browser)
  },
  storage: [],
  browser: [],
  stress: null,
  browserError
};

try {
  // The documented document cap is 5 MB: 500 events is ~0.7 MB, 2 000 events
  // is the ~2 MB save budget and 5 000 events sits at the cap. A 50 000 event
  // document cannot exist under that cap, so it is only a memory stress case.
  const small = buildDocument({ events: 500, tasks: 120, notes: 60 });
  const twoMegabyte = buildDocument({ events: 2000, tasks: 200, notes: 120 });
  const atCap = buildDocument({ events: 5000, tasks: 400, notes: 200 });
  const storageDocs = [
    ['500 events', small],
    ['2000 events (~2 MB)', twoMegabyte],
    ['5000 events (~5 MB cap)', atCap]
  ];
  for (const [label, data] of storageDocs) results.storage.push(measureStorage(label, data));

  if (browser) {
    for (const [label, data] of [['500', small], ['5000', atCap]]) {
      results.browser.push(await measureBrowser(browser, base, JSON.stringify(data), label, data.events.length));
    }
    results.stress = await measureStress(browser, base, JSON.stringify(small));
  }
} finally {
  if (browser) await browser.close();
  server.close();
}

const text = JSON.stringify(results, null, 2);
if (OUT) {
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, `${text}\n`);
}

const line = (name, value, unit = 'ms') => `${name.padEnd(24)} ${String(value).padStart(10)} ${unit}`;
console.log(`\n== Shavin perf profile (${LABEL}) ==`);
console.log(`env: node ${results.environment.node}, ${results.environment.platform}, ${results.environment.cores} cores, chromium ${results.environment.chromium}`);
console.log('\n-- storage hot path (Node, median of runs) --');
for (const entry of results.storage) {
  console.log(`${entry.label}: ${entry.megabytes} MB, validate ${entry.validateMs} ms, serialize ${entry.serializeMs} ms, parse ${entry.parseMs} ms, heap ${entry.heapMb} MB`);
}
if (!results.environment.browserAvailable) {
  console.log('\n-- browser: NOT RUN (Chromium is not available in this environment) --');
}
for (const entry of results.browser) {
  console.log(`\n-- browser: ${entry.dataset} events (${entry.heapMb} MB JS heap) --`);
  console.log(line('cold start', entry.coldStartMs));
  console.log(line('popup open', entry.popupOpenMs));
  console.log(line('month change', entry.monthChangeMs));
  console.log(line('dock refresh', entry.dockRefreshMs));
  console.log(line('popup refresh', entry.popupRefreshMs));
  console.log(line('full refresh', entry.fullRefreshMs));
  console.log(line('search (cold index)', entry.searchColdMs));
  console.log(line('search (warm)', entry.searchWarmMs));
  console.log(line('save (UI thread)', entry.saveMs));
  console.log(`renders per refresh: dock mode ${JSON.stringify(entry.renders.dockRefresh)}`);
  console.log(`renders per refresh: popup mode ${JSON.stringify(entry.renders.popupRefresh)}`);
  console.log(`renders per month change: popup mode ${JSON.stringify(entry.renders.popupMonthChange)}`);
  console.log(`renders per refresh: full mode ${JSON.stringify(entry.renders.fullRefresh)}`);
  console.log(`stage grid rebuilds per full refresh loop: ${entry.stageRebuilds}`);
  console.log(`cpu: task ${entry.cpu.taskSeconds} s, script ${entry.cpu.scriptSeconds} s, layout ${entry.cpu.layoutSeconds} s, style ${entry.cpu.styleSeconds} s`);
  if (entry.errors.length) console.log(`page errors: ${entry.errors.join(' | ')}`);
}
if (results.stress) {
  console.log('\n-- stress (in memory only, beyond the 5 MB document cap) --');
  console.log(`${results.stress.events} events: popup open ${results.stress.popupOpenMs} ms, month change ${results.stress.monthChangeMs} ms, full open ${results.stress.fullOpenMs} ms`);
}
console.log(`\ntotal wall time ${Math.round(performance.now())} ms`);
