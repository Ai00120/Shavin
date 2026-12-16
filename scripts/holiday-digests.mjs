#!/usr/bin/env node
// Verifies the integrity digest of every bundled holiday dataset, or rewrites
// it with --write after an intentional data edit.  Offline only: it reads the
// local files and touches nothing else.  The digest covers the parsed payload
// with the `integrity` key removed, so formatting changes do not affect it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { datasetDigest, integrityState } from '../src/ShavinCalendar.App/Web/js/core/holidays.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const directory = path.join(root, 'src/ShavinCalendar.App/Web/data/holidays');
const write = process.argv.includes('--write');
let failures = 0;

for (const name of fs.readdirSync(directory).filter((file) => file.endsWith('.json')).sort()) {
  const file = path.join(directory, name);
  const dataset = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (write) {
    dataset.integrity = { algorithm: 'sha256', value: datasetDigest(dataset) };
    fs.writeFileSync(file, `${JSON.stringify(dataset, null, 2)}\n`);
    console.log(`${name}: wrote ${dataset.integrity.value}`);
    continue;
  }
  const state = integrityState(dataset);
  console.log(`${name}: ${state}`);
  if (state !== 'verified') failures += 1;
}

process.exit(failures ? 1 : 0);
