#!/usr/bin/env node
// Syntax-checks every JavaScript file the UI ships and every script and browser
// suite we run.  The file list is discovered from disk, so a module added later
// is covered without editing a hand-maintained list in package.json.
//
// Usage:
//   node scripts/check-syntax.mjs
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CHECK_ROOTS = [
  'src/ShavinCalendar.App/Web/js',
  'scripts',
  'tests-js/browser'
];

const EXTENSIONS = new Set(['.js', '.mjs']);
const SKIPPED_DIRECTORIES = new Set(['node_modules']);

export function discoverSyntaxFiles(roots = CHECK_ROOTS, root = ROOT) {
  const files = [];
  const walk = (relative) => {
    const absolute = path.join(root, relative);
    let entries;
    try {
      entries = fs.readdirSync(absolute, { withFileTypes: true });
    } catch (error) {
      throw new Error(`Cannot read ${relative}: ${error.message}`);
    }
    for (const entry of entries) {
      const childRelative = path.join(relative, entry.name);
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRECTORIES.has(entry.name)) walk(childRelative);
      } else if (entry.isFile() && EXTENSIONS.has(path.extname(entry.name))) {
        files.push(childRelative);
      }
    }
  };
  for (const relative of roots) walk(relative);
  return files.map((file) => file.split(path.sep).join('/')).sort();
}

export function checkFiles(files, { root = ROOT } = {}) {
  const failures = [];
  for (const file of files) {
    const result = spawnSync(process.execPath, ['--check', path.join(root, file)], {
      encoding: 'utf8',
      windowsHide: true
    });
    if (result.error) {
      failures.push({ file, message: result.error.message });
    } else if (result.status !== 0) {
      failures.push({ file, message: (result.stderr || result.stdout || '').trim() });
    }
  }
  return failures;
}

function main() {
  let files;
  try {
    files = discoverSyntaxFiles();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
    return;
  }
  if (files.length === 0) {
    console.error('No JavaScript files found to check.');
    process.exitCode = 1;
    return;
  }

  const failures = checkFiles(files);
  for (const failure of failures) {
    console.error(`\nFAIL ${failure.file}`);
    if (failure.message) console.error(failure.message.replace(/^/gm, '  '));
  }
  if (failures.length > 0) {
    console.error(`\n${failures.length} of ${files.length} files failed the syntax check.`);
    process.exitCode = 1;
    return;
  }
  console.log(`Syntax check passed for ${files.length} files.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main();
