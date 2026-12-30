// Product-version contract (SHV-12): VERSION.txt is the only authority and
// every runtime, build, installer and packaging location is derived from it.
// The checks below execute the generator, the Python reader and the real
// storage module instead of only matching source text.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  BUILD_PROPS, GENERATED_MODULE, NSIS_INCLUDE, ROOT, RELEASE_MANIFEST, SBOM,
  generatedFiles, parseProductVersion, readProductVersion,
  syncVersion, toFileVersion
} from '../scripts/generate-version.mjs';
import { APP_VERSION, SCHEMA_VERSION, createDefaultData, upgradeData } from '../src/ShavinCalendar.App/Web/js/core/storage.js';

const read = (relative) => readFileSync(path.join(ROOT, relative), 'utf8');
const version = readProductVersion();
const fileVersion = toFileVersion(version);

function writeText(root, relative, text) {
  const absolute = path.join(root, relative);
  mkdirSync(path.dirname(absolute), { recursive: true });
  writeFileSync(absolute, text);
}

// A realistic checkout: every file the generator inspects exists, at the
// requested line ending, before the first sync.
function seedCheckout(root, seedVersion, eol = '\n') {
  const write = (relative, text) => writeText(root, relative, text.replaceAll('\n', eol));
  write('package.json', `${JSON.stringify({ name: 'shavin-calendar', version: seedVersion }, null, 2)}\n`);
  write('package-lock.json', `${JSON.stringify({ name: 'shavin-calendar', version: seedVersion, packages: { '': { name: 'shavin-calendar', version: seedVersion } } }, null, 2)}\n`);
  write('src/ShavinCalendar.App/Web/index.html', `<small><span id="brandVersion">${seedVersion}</span></small>\n`);
  write('docs/SBOM.json', `${JSON.stringify({ metadata: { component: { version: seedVersion } }, components: [{ name: 'ShavinCalendar.App', version: seedVersion }, { name: 'ShavinCalendar.Core', version: seedVersion }] }, null, 2)}\n`);
  write('docs/RELEASE_MANIFEST.json', `${JSON.stringify({ version: seedVersion, releaseLabel: seedVersion }, null, 2)}\n`);
  for (const [relative, content] of Object.entries(generatedFiles(seedVersion))) write(relative, content);
}

function runPython(args) {
  for (const command of ['python3', 'python']) {
    const result = spawnSync(command, args, { cwd: ROOT, encoding: 'utf8' });
    if (result.error?.code !== 'ENOENT') return { ...result, command };
  }
  return { status: null, stdout: '', stderr: 'no python interpreter found', command: null };
}

test('VERSION.txt declares the one valid product version', () => {
  assert.match(version, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*)?$/);
  assert.equal(parseProductVersion(`Product: Shavin Calendar\nVersion: ${version}\n`), version);
  assert.throws(() => parseProductVersion('Product: Shavin Calendar\n'), /Version:/);
  assert.throws(() => parseProductVersion('Version: not-a-version\n'), /invalid version/);
});

test('the prerelease tag never leaks into the numeric file version', () => {
  assert.equal(fileVersion, version.split('-')[0].split('.').concat(['0']).slice(0, 4).join('.'));
  assert.match(fileVersion, /^\d+\.\d+\.\d+\.\d+$/);
});

test('the documented checkout is in sync with VERSION.txt', () => {
  const result = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'generate-version.mjs'), '--check'], {
    cwd: ROOT, encoding: 'utf8'
  });
  assert.equal(result.status, 0, `${result.stdout}${result.stderr}`);
  assert.match(result.stdout, new RegExp(version.replaceAll('.', '\\.')));
});

test('the generated JavaScript module is the runtime source', () => {
  assert.equal(APP_VERSION, version);
  assert.ok(read(GENERATED_MODULE).includes(`export const APP_VERSION = '${version}';`));
  const storage = read('src/ShavinCalendar.App/Web/js/core/storage.js');
  assert.ok(storage.includes("from './version.generated.js'"), 'storage reads the generated module');
  assert.doesNotMatch(storage, /export const APP_VERSION\s*=\s*['"]/, 'storage keeps no version literal');
});

test('the static HTML fallback matches the authoritative version', () => {
  const match = read('src/ShavinCalendar.App/Web/index.html').match(/<span id="brandVersion">([^<]*)<\/span>/);
  assert.ok(match, 'the full surface keeps a static version fallback');
  assert.equal(match[1], version);
});

test('new and upgraded documents carry the product version', () => {
  assert.equal(createDefaultData().appVersion, version);
  assert.equal(upgradeData({}).appVersion, version);
});

test('package metadata and the lockfile agree with VERSION.txt', () => {
  const pkg = JSON.parse(read('package.json'));
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(pkg.version, version);
  assert.equal(lock.version, version);
  assert.equal(lock.packages[''].version, version);
});

test('the WPF build consumes the generated MSBuild properties', () => {
  const props = read(BUILD_PROPS);
  for (const [name, value] of [
    ['Version', version],
    ['AssemblyVersion', fileVersion],
    ['FileVersion', fileVersion],
    ['InformationalVersion', version]
  ]) {
    assert.ok(props.includes(`<${name}>${value}</${name}>`), `${BUILD_PROPS} declares ${name}`);
  }
  for (const project of ['src/ShavinCalendar.App/ShavinCalendar.App.csproj', 'src/ShavinCalendar.Core/ShavinCalendar.Core.csproj']) {
    assert.doesNotMatch(read(project), /<(Version|AssemblyVersion|FileVersion|InformationalVersion)>/, `${project} keeps no version literal`);
  }
});

test('the installer consumes the generated NSIS include', () => {
  const include = read(NSIS_INCLUDE);
  assert.ok(include.includes(`!define APP_VERSION "${version}"`));
  assert.ok(include.includes(`!define APP_FILE_VERSION "${fileVersion}"`));
  const nsi = read('installer/ShavinCalendar.nsi');
  assert.ok(nsi.includes('!include "version.nsh"'));
  assert.doesNotMatch(nsi, /^!define APP_VERSION /m);
  assert.match(nsi, /!define SETUP_OUTFILE "[^"]*ShavinCalendar-\$\{APP_VERSION\}-Setup\.exe"/);
  assert.match(nsi, /VIProductVersion "\$\{APP_FILE_VERSION\}"/);
  assert.doesNotMatch(nsi, /\d+\.\d+\.\d+-preview\.\d+/);
});

test('the packaging scripts read VERSION.txt instead of a literal', () => {
  const python = runPython(
    ['-c', 'import sys; sys.path.insert(0, "scripts"); from product_version import product_version, file_version; print(product_version()); print(file_version())']
  );
  assert.equal(python.status, 0, python.stderr);
  const [reportedVersion, reportedFileVersion] = python.stdout.trim().split(/\r?\n/);
  assert.equal(reportedVersion, version);
  assert.equal(reportedFileVersion, fileVersion);
  for (const script of [
    'scripts/make_manifest.py', 'scripts/make_portable.py', 'scripts/make_release.py', 'scripts/make_ai_handoff.py'
  ]) {
    const text = read(script);
    assert.ok(text.includes('product_version'), `${script} imports the shared reader`);
    assert.doesNotMatch(text, /\d+\.\d+\.\d+-preview\.\d+/, `${script} keeps no version literal`);
  }
  const powershell = read('installer/tests/Invoke-InstallerScenarios.ps1');
  assert.ok(powershell.includes('VERSION.txt'));
  assert.doesNotMatch(powershell, /\d+\.\d+\.\d+-preview\.\d+/);
});

test('the release manifest and the SBOM agree with VERSION.txt', () => {
  const manifest = JSON.parse(read(RELEASE_MANIFEST));
  assert.equal(manifest.version, version);
  assert.equal(manifest.releaseLabel, version);
  const sbom = JSON.parse(read(SBOM));
  assert.equal(sbom.metadata.component.version, version);
  for (const name of ['ShavinCalendar.App', 'ShavinCalendar.Core']) {
    assert.equal(sbom.components.find((component) => component.name === name).version, version);
  }
});

test('the schema version stays independent from the product version', () => {
  assert.equal(SCHEMA_VERSION, 5);
  assert.ok(Number.isInteger(SCHEMA_VERSION));
  assert.ok(!read(GENERATED_MODULE).includes('SCHEMA_VERSION'), 'the generated module carries only the product version');
});

test('a temp checkout is written and then a drift is detected', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'shavin-version-'));
  try {
    seedCheckout(root, '1.0.0');

    const written = syncVersion({ root, write: true, version: '9.9.9-preview.2' });
    assert.equal(written.ok, true, JSON.stringify(written.changes));
    assert.equal(JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version, '9.9.9-preview.2');
    assert.equal(JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8')).packages[''].version, '9.9.9-preview.2');
    assert.match(readFileSync(path.join(root, 'src', 'ShavinCalendar.App', 'Web', 'index.html'), 'utf8'), /9\.9\.9-preview\.2/);
    assert.equal(generatedFiles('9.9.9-preview.2')[NSIS_INCLUDE].includes('!define APP_FILE_VERSION "9.9.9.0"'), true);

    const drift = syncVersion({ root, write: false, version: '9.9.9-preview.3' });
    assert.equal(drift.ok, false);
    assert.ok(drift.changes.some((change) => !change.ok && change.file === 'package.json'));
    assert.ok(existsSync(path.join(root, BUILD_PROPS)));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a Windows CRLF checkout is in sync and keeps its line endings', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'shavin-version-crlf-'));
  try {
    seedCheckout(root, version, '\r\n');

    // The generator emits LF; a CRLF checkout must compare equal instead of
    // failing `version:check` on every Windows runner.
    const check = syncVersion({ root, write: false, version });
    assert.equal(check.ok, true, JSON.stringify(check.changes.filter((change) => !change.ok)));

    const bumped = syncVersion({ root, write: true, version: '9.9.9-preview.4' });
    assert.equal(bumped.ok, true, JSON.stringify(bumped.changes));
    for (const relative of [BUILD_PROPS, NSIS_INCLUDE, GENERATED_MODULE, 'package.json', 'package-lock.json', 'docs/SBOM.json', 'docs/RELEASE_MANIFEST.json']) {
      const text = readFileSync(path.join(root, relative), 'utf8');
      assert.ok(text.includes('\r\n'), `${relative} kept CRLF`);
      assert.equal(text.replaceAll('\r\n', '').includes('\n'), false, `${relative} has no lone LF`);
      assert.ok(text.includes('9.9.9-preview.4'), `${relative} was updated`);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
