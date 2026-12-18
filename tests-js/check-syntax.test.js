// The PR gate's syntax check: the file list is discovered from disk, so a
// module added later is checked without editing package.json, and a broken file
// fails the command with its own path.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  CHECK_ROOTS, ROOT, checkFiles, discoverSyntaxFiles
} from '../scripts/check-syntax.mjs';

const packageJson = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

test('the check command is the discovery script, not a hand-maintained list', () => {
  assert.equal(packageJson.scripts.check, 'node scripts/check-syntax.mjs');
  assert.equal(packageJson.dependencies, undefined, 'playwright is a dev dependency');
  assert.equal(packageJson.devDependencies.playwright, '^1.56.1');
});

test('discovery covers the UI, the scripts and the browser suites', () => {
  const files = discoverSyntaxFiles();
  for (const expected of [
    'src/ShavinCalendar.App/Web/js/ui/app.js',
    'src/ShavinCalendar.App/Web/js/core/preview.js',
    'src/ShavinCalendar.App/Web/js/main.js',
    'scripts/check-syntax.mjs',
    'scripts/run-browser-suites.mjs',
    'tests-js/browser/integration.mjs'
  ]) {
    assert.ok(files.includes(expected), `${expected} is checked`);
  }
  assert.ok(files.every((file) => file.endsWith('.js') || file.endsWith('.mjs')),
    'only JavaScript files are checked');
  assert.deepEqual([...files].sort(), files, 'the list is sorted');
  assert.equal(new Set(files).size, files.length, 'no file is checked twice');
  for (const root of CHECK_ROOTS) {
    assert.ok(files.some((file) => file.startsWith(`${root}/`)), `${root} is covered`);
  }
});

test('a syntax error fails the check with the offending path', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shavin-check-'));
  try {
    fs.writeFileSync(path.join(dir, 'good.mjs'), 'export const value = 1;\n');
    fs.writeFileSync(path.join(dir, 'bad.mjs'), 'export const value = ;\n');
    assert.deepEqual(checkFiles(['good.mjs'], { root: dir }), []);
    const failures = checkFiles(['good.mjs', 'bad.mjs'], { root: dir });
    assert.equal(failures.length, 1, 'only the broken file fails');
    assert.equal(failures[0].file, 'bad.mjs');
    assert.match(failures[0].message, /SyntaxError/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
