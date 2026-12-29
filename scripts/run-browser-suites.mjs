#!/usr/bin/env node
// Runs every Playwright browser suite in tests-js/browser against the app in
// src/ShavinCalendar.App/Web.
//
// The runner owns the static server on 127.0.0.1:8099, discovers the suites
// instead of keeping a hand-written list, keeps going after a failure and exits
// non-zero when any suite failed.  A suite is any *.mjs file in tests-js/browser,
// so a debugging probe does not belong in that directory.
//
// Usage:
//   node scripts/run-browser-suites.mjs [--json <path>] [--timeout <ms>]
//     [--shard-index <1-based-index> --shard-count <count>]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { selectSuiteShard } from './browser-suite-sharding.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB_ROOT = path.join(ROOT, 'src', 'ShavinCalendar.App', 'Web');
const SUITE_DIR = path.join(ROOT, 'tests-js', 'browser');
const HOST = '127.0.0.1';
const PORT = 8099;
const BASE_URL = `http://${HOST}:${PORT}/index.html`;
const DEFAULT_SUMMARY = path.join(ROOT, 'artifacts', 'browser-suites', 'summary.json');
const DEFAULT_TIMEOUT_MS = 300_000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
};

function parseArgs(argv) {
  const options = { json: DEFAULT_SUMMARY, timeoutMs: DEFAULT_TIMEOUT_MS, shardIndex: null, shardCount: null };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--json') {
      if (!argv[index + 1]) throw new Error('--json needs a file path');
      options.json = path.resolve(argv[index + 1]);
      index += 1;
    } else if (arg === '--timeout') {
      const value = Number(argv[index + 1]);
      if (!Number.isFinite(value) || value <= 0) throw new Error('--timeout needs a positive number of milliseconds');
      options.timeoutMs = value;
      index += 1;
    } else if (arg === '--shard-index') {
      const value = Number(argv[index + 1]);
      if (!Number.isInteger(value) || value < 1) throw new Error('--shard-index needs a positive 1-based integer');
      options.shardIndex = value;
      index += 1;
    } else if (arg === '--shard-count') {
      const value = Number(argv[index + 1]);
      if (!Number.isInteger(value) || value < 1) throw new Error('--shard-count needs a positive integer');
      options.shardCount = value;
      index += 1;
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node scripts/run-browser-suites.mjs [--json <path>] [--timeout <ms>] [--shard-index <1-based-index> --shard-count <count>]');
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if ((options.shardIndex === null) !== (options.shardCount === null)) {
    throw new Error('--shard-index and --shard-count must be supplied together');
  }
  if (options.shardCount !== null && options.shardIndex > options.shardCount) {
    throw new Error('--shard-index cannot be greater than --shard-count');
  }
  return options;
}

function resolveRequestPath(requestUrl) {
  const pathname = decodeURIComponent(new URL(requestUrl, `http://${HOST}`).pathname);
  if (pathname.includes('\0')) return null;
  const target = path.resolve(WEB_ROOT, `.${pathname}`);
  const relative = path.relative(WEB_ROOT, target);
  if (relative.startsWith('..') || path.isAbsolute(relative)) return null;
  return target;
}

function createStaticServer() {
  return http.createServer((request, response) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' });
      response.end();
      return;
    }
    let filePath;
    try {
      filePath = resolveRequestPath(request.url);
    } catch {
      filePath = null;
    }
    if (!filePath) {
      response.writeHead(403);
      response.end('Forbidden');
      return;
    }
    fs.stat(filePath, (statError, stats) => {
      if (statError) {
        response.writeHead(404);
        response.end('Not found');
        return;
      }
      const resolved = stats.isDirectory() ? path.join(filePath, 'index.html') : filePath;
      fs.readFile(resolved, (readError, body) => {
        if (readError) {
          response.writeHead(404);
          response.end('Not found');
          return;
        }
        response.writeHead(200, {
          'Content-Type': MIME[path.extname(resolved).toLowerCase()] ?? 'application/octet-stream',
          'Content-Length': body.length,
          'Cache-Control': 'no-store'
        });
        response.end(request.method === 'HEAD' ? undefined : body);
      });
    });
  });
}

function listen(server) {
  return new Promise((resolve, reject) => {
    const onError = (error) => {
      server.off('listening', onListening);
      reject(error);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(PORT, HOST);
  });
}

function closeServer(server) {
  return new Promise((resolve) => server.close(() => resolve()));
}

function killTree(child, signal) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    return;
  }
  try {
    child.kill(signal ?? 'SIGKILL');
  } catch {
    // The child already exited between the check and the signal.
  }
}

function runSuite(suitePath, timeoutMs) {
  const startedAt = Date.now();
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [suitePath], {
      cwd: ROOT,
      env: { ...process.env, SHAVIN_BASE: BASE_URL },
      stdio: 'inherit',
      windowsHide: true
    });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child, 'SIGKILL');
    }, timeoutMs);
    const finish = (exitCode, error) => {
      clearTimeout(timer);
      resolve({ exitCode, durationMs: Date.now() - startedAt, timedOut, error });
    };
    child.once('error', (error) => finish(null, error.message));
    child.once('close', (code) => finish(code));
  });
}

function formatDuration(milliseconds) {
  if (milliseconds < 1000) return `${milliseconds}ms`;
  const seconds = milliseconds / 1000;
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m ${(seconds - minutes * 60).toFixed(1)}s`;
}

function printTable(results) {
  const nameWidth = Math.max(5, ...results.map((result) => result.name.length));
  console.log('');
  console.log('Browser suite results');
  console.log('-'.repeat(nameWidth + 26));
  for (const result of results) {
    const status = result.status === 'pass' ? 'PASS' : 'FAIL';
    const exit = result.exitCode === null ? 'no exit code' : `exit ${result.exitCode}`;
    const note = result.status === 'pass' ? '' : `  (${result.timedOut ? 'timed out' : exit})`;
    console.log(`${status}  ${result.name.padEnd(nameWidth)}  ${formatDuration(result.durationMs).padStart(8)}${note}`);
  }
  console.log('-'.repeat(nameWidth + 26));
}

function writeSummary(file, payload) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
}

function discoverSuites() {
  return fs.readdirSync(SUITE_DIR)
    .filter((entry) => entry.endsWith('.mjs'))
    .sort();
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const discoveredSuites = discoverSuites();
  const suites = options.shardCount === null
    ? discoveredSuites
    : selectSuiteShard(discoveredSuites, options.shardIndex, options.shardCount);
  const shard = options.shardCount === null ? null : { index: options.shardIndex, count: options.shardCount };
  const startedAt = Date.now();
  const results = [];
  let server = null;
  let fatalError = null;

  try {
    server = createStaticServer();
    await listen(server);
    console.log(`Serving ${path.relative(ROOT, WEB_ROOT)} on http://${HOST}:${PORT}`);
    const shardLabel = shard ? ` (shard ${shard.index}/${shard.count})` : '';
    console.log(`Running ${suites.length} of ${discoveredSuites.length} browser suites from ${path.relative(ROOT, SUITE_DIR)}${shardLabel}`);

    for (const name of suites) {
      console.log(`\n=== ${name} ===`);
      const outcome = await runSuite(path.join(SUITE_DIR, name), options.timeoutMs);
      const status = outcome.exitCode === 0 ? 'pass' : 'fail';
      results.push({
        name,
        status,
        exitCode: outcome.exitCode,
        durationMs: outcome.durationMs,
        ...(outcome.timedOut ? { timedOut: true } : {}),
        ...(outcome.error ? { error: outcome.error } : {})
      });
      if (status === 'fail') console.log(`--- ${name} failed`);
    }
  } catch (error) {
    fatalError = error;
    console.error(`\nBrowser suite runner failed: ${error.message}`);
    if (error.code === 'EADDRINUSE') {
      console.error(`Port ${PORT} is already in use; stop the other server and run again.`);
    }
  } finally {
    if (server) await closeServer(server);
  }

  const failed = results.filter((result) => result.status !== 'pass');
  const totalDurationMs = Date.now() - startedAt;
  const payload = {
    generatedAt: new Date().toISOString(),
    baseUrl: BASE_URL,
    discoveredSuiteCount: discoveredSuites.length,
    shard,
    node: process.version,
    platform: `${process.platform} ${process.arch}`,
    suites: results,
    totals: {
      total: results.length,
      passed: results.length - failed.length,
      failed: failed.length,
      durationMs: totalDurationMs
    },
    ...(fatalError ? { error: fatalError.message } : {})
  };
  writeSummary(options.json, payload);

  if (results.length > 0) printTable(results);
  const failedNames = failed.map((result) => result.name);
  const suiteLabel = results.length === 1 ? 'suite' : 'suites';
  console.log(`\n${results.length} ${suiteLabel}: ${results.length - failed.length} passed, ${failed.length} failed in ${formatDuration(totalDurationMs)}`);
  if (failedNames.length > 0) console.log(`Failed suites: ${failedNames.join(', ')}`);
  const summaryPath = path.relative(ROOT, options.json);
  console.log(`Summary: ${summaryPath.startsWith('..') ? options.json : summaryPath}`);

  const intentionallyEmptyShard = shard !== null && discoveredSuites.length > 0 && results.length === 0;
  if (fatalError || failed.length > 0 || (results.length === 0 && !intentionallyEmptyShard)) process.exitCode = 1;
}

await main();
