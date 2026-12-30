// Windows validation contract (WIN-VALIDATION-01).
//
// The repository may only claim a Windows check when a workflow actually runs it
// or a manual evidence record exists.  This guard keeps three things aligned:
// the workflows, the status matrix in docs/WINDOWS_VALIDATION_CHECKLIST_FA.md,
// and the release/installer/signing documents.  A green Windows `build` job is
// compile + automated test evidence; it is never runtime, installer or signing
// evidence.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeWindowsEvidence } from '../src/ShavinCalendar.App/Web/js/core/release-gate.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORKFLOWS = path.join(ROOT, '.github', 'workflows');
const CHECKLIST = path.join(ROOT, 'docs', 'WINDOWS_VALIDATION_CHECKLIST_FA.md');
const INSTALLER_DOC = path.join(ROOT, 'docs', 'INSTALLER_LIFECYCLE_FA.md');
const SIGNING_DOC = path.join(ROOT, 'docs', 'SIGNING_FA.md');
const GATES_DOC = path.join(ROOT, 'docs', 'RELEASE_QA_GATES_FA.md');
const WINDOWS_EVIDENCE = path.join(ROOT, 'docs', 'evidence', 'windows');

const read = (file) => readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const workflow = (name) => read(path.join(WORKFLOWS, name));

function jobBlock(source, jobName) {
  const lines = source.split(/\r?\n/);
  const start = lines.findIndex((line) => line === `  ${jobName}:`);
  assert.notEqual(start, -1, `missing job ${jobName}`);
  let end = lines.length;
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^ {2}[A-Za-z0-9_-]+:$/.test(lines[index]) || /^[A-Za-z]/.test(lines[index])) {
      end = index;
      break;
    }
  }
  return lines.slice(start, end).join('\n');
}

function resultCell(doc, id) {
  const line = doc.split(/\r?\n/).find((candidate) => candidate.startsWith(`| \`${id}\``));
  assert.ok(line, `docs/WINDOWS_VALIDATION_CHECKLIST_FA.md must keep a ${id} row`);
  const cells = line.split('|').map((cell) => cell.trim());
  const result = cells[cells.length - 2];
  assert.match(result, /^(PASS|FAIL|BLOCKED|NOT RUN)\b/, `${id} must end with a PASS/FAIL/BLOCKED/NOT RUN result`);
  return result;
}

function validEvidenceRecords() {
  if (!existsSync(WINDOWS_EVIDENCE)) return [];
  const raw = [];
  for (const name of readdirSync(WINDOWS_EVIDENCE)) {
    if (!name.endsWith('.json') || name === 'TEMPLATE.json') continue;
    const parsed = JSON.parse(read(path.join(WINDOWS_EVIDENCE, name)));
    raw.push(...(Array.isArray(parsed) ? parsed : [parsed]));
  }
  return normalizeWindowsEvidence(raw).records;
}

const STATUS_IDS = [
  'BUILD-VERIFIED',
  'LINUX-CHROMIUM',
  'INSTALLER-COMPILED',
  'INSTALLER-COMPILED-WINDOWS',
  'INSTALLER-LIFECYCLE-CI',
  'INSTALLER-EXECUTED',
  'UPGRADE-TESTED',
  'REPAIR-TESTED',
  'UNINSTALL-TESTED',
  'WEBVIEW2-RUNTIME',
  'DPI-MULTI-MONITOR',
  'VISUAL-REDESIGN',
  'NATIVE-DRAG-MANUAL',
  'AUTHENTICODE-VERIFIED'
];

const MANUAL_WINDOWS_IDS = [
  'INSTALLER-EXECUTED',
  'UPGRADE-TESTED',
  'REPAIR-TESTED',
  'UNINSTALL-TESTED',
  'WEBVIEW2-RUNTIME',
  'DPI-MULTI-MONITOR',
  'VISUAL-REDESIGN',
  'NATIVE-DRAG-MANUAL',
  'AUTHENTICODE-VERIFIED'
];

test('every workflow keeps read-only contents permission', () => {
  for (const name of ['pr-validation.yml', 'nightly-validation.yml', 'release-windows.yml']) {
    const source = workflow(name);
    assert.match(source, /^permissions:\n  contents: read$/m, `${name} must request contents: read only`);
  }
});

test('only the protected release packaging job reads the signing secrets', () => {
  // SHV-17 changed this contract: the packaging job may read exactly the two
  // Authenticode secrets, inside the `release-signing` environment.  PR and
  // nightly validation still hold no secret at all, so a fork can never reach a
  // certificate, and the packaging job cannot be reached from a PR either.
  for (const name of ['pr-validation.yml', 'nightly-validation.yml']) {
    const source = workflow(name);
    assert.equal(/\$\{\{\s*secrets\./.test(source), false, `${name} must not read repository secrets`);
    assert.equal(/AUTHENTICODE_|Invoke-AuthenticodeSigning/i.test(source), false, `${name} must not sign`);
  }
  const release = workflow('release-windows.yml');
  const secrets = (release.match(/\$\{\{\s*secrets\.([A-Za-z0-9_]+)\s*\}\}/g) || [])
    .map((match) => match.replace(/\$\{\{\s*secrets\./, '').replace(/\s*\}\}/, ''))
    .sort();
  assert.deepEqual(secrets, ['AUTHENTICODE_PFX_BASE64', 'AUTHENTICODE_PFX_PASSWORD']);
  assert.match(release, /environment: release-signing/, 'the secrets belong to a protected environment');
  assert.equal(/\bpassphrase\b/i.test(release), false, 'the workflow carries no credential field of its own');
});

test('the PR build job runs only supported Windows checks and reports its scope', () => {
  const build = jobBlock(workflow('pr-validation.yml'), 'build');
  assert.match(build, /runs-on: windows-latest/);
  for (const expected of [
    'dotnet restore ShavinCalendar.sln',
    'dotnet build src/ShavinCalendar.App/ShavinCalendar.App.csproj',
    'dotnet test src/ShavinCalendar.Core.Tests/ShavinCalendar.Core.Tests.csproj',
    'node --test tests-js/*.test.js',
    'npm run check',
    '--results-directory artifacts/dotnet-tests',
    'artifacts/ci/windows-environment.txt',
    'GITHUB_STEP_SUMMARY',
    'pr-windows-test-evidence'
  ]) {
    assert.ok(build.includes(expected), `the build job must keep ${expected}`);
  }
  assert.match(build, /### Validation scope/, 'the build job must publish its scope');
  assert.ok(build.includes('NOT RUN'), 'the build job scope must name what it does not run');

  // Unsupported or misleading work must not appear in the required check: this
  // job is a compile + automated test job, not a runtime or packaging job.
  for (const forbidden of ['makensis', 'choco install', 'Invoke-InstallerScenarios', 'dotnet publish', 'npx playwright']) {
    assert.equal(build.includes(forbidden), false, `the PR build job must not run ${forbidden}`);
  }
  assert.equal(build.includes('continue-on-error'), false, 'a failing step must fail the required check');
});

test('the PR browser suites run in four isolated Linux shards with a stable required gate', () => {
  const shards = jobBlock(workflow('pr-validation.yml'), 'browser-shards');
  assert.ok(shards.includes('runs-on: ubuntu-24.04'));
  assert.ok(shards.includes('shard: [1, 2, 3, 4]'));
  assert.ok(shards.includes('fail-fast: false'), 'all shards must finish so every failure is visible');
  assert.ok(shards.includes('--shard-index ${{ matrix.shard }}'));
  assert.ok(shards.includes('--shard-count 4'));
  assert.ok(shards.includes('pr-browser-suite-shard-${{ matrix.shard }}'));
  assert.equal(/windows/i.test(shards), false, 'Chromium shards must run on Linux');

  const gate = jobBlock(workflow('pr-validation.yml'), 'browser');
  assert.ok(gate.includes('name: browser'));
  assert.ok(gate.includes('if: always()'));
  assert.ok(gate.includes('needs: [browser-shards]'));
  assert.ok(gate.includes('needs.browser-shards.result'));
  assert.equal(gate.includes('continue-on-error'), false, 'the aggregate browser check remains blocking');
});

test('the nightly job compiles the installer natively before the JS suite runs', () => {
  const nightly = jobBlock(workflow('nightly-validation.yml'), 'full-validation');
  assert.match(nightly, /runs-on: windows-latest/);
  assert.ok(nightly.includes('choco install nsis'), 'nightly must install NSIS for the native compile check');
  assert.ok(nightly.includes('makensis'), 'nightly must verify makensis is present');
  const installIndex = nightly.indexOf('choco install nsis');
  const unitTestIndex = nightly.indexOf('node --test tests-js/*.test.js');
  assert.ok(installIndex !== -1 && installIndex < unitTestIndex, 'NSIS must be installed before the JS suite runs');
  assert.ok(nightly.includes('--results-directory artifacts/dotnet-tests'));
  assert.ok(nightly.includes('full-validation-windows-evidence'));
  assert.ok(nightly.includes('separate four-shard Linux matrix'), 'nightly browser coverage must be parallel and separate from Windows validation');
  assert.ok(nightly.includes('NOT RUN'), 'the nightly scope must name what it does not run');
});

test('the nightly browser suites use the same four-shard Linux gate', () => {
  const source = workflow('nightly-validation.yml');
  const shards = jobBlock(source, 'browser-shards');
  assert.ok(shards.includes('runs-on: ubuntu-24.04'));
  assert.ok(shards.includes('shard: [1, 2, 3, 4]'));
  assert.ok(shards.includes('npx playwright install --with-deps chromium'));
  assert.ok(shards.includes('--shard-index ${{ matrix.shard }}'));
  assert.ok(shards.includes('nightly-browser-suite-shard-${{ matrix.shard }}'));
  assert.ok(shards.includes('Chromium, not WebView2'));

  const gate = jobBlock(source, 'browser');
  assert.ok(gate.includes('name: browser'));
  assert.ok(gate.includes('needs: [browser-shards]'));
  assert.ok(gate.includes('needs.browser-shards.result'));
});

test('the release job compiles and verifies packaging without executing it', () => {
  const release = workflow('release-windows.yml');
  assert.match(jobBlock(release, 'validate'), /uses: \.\/\.github\/workflows\/nightly-validation\.yml/);
  const packageJob = jobBlock(release, 'package');
  assert.match(packageJob, /runs-on: windows-latest/);
  assert.ok(packageJob.includes('makensis.exe'));
  assert.ok(packageJob.includes('release-gate.mjs --strict'));
  assert.match(packageJob, /### Packaging scope/);
  assert.ok(packageJob.includes('NOT RUN'), 'packaging must state that it does not execute the installer');
});

test('the Windows checklist is a complete, machine-readable status matrix', () => {
  const doc = read(CHECKLIST);
  for (const id of STATUS_IDS) resultCell(doc, id);
  assert.ok(resultCell(doc, 'BUILD-VERIFIED').startsWith('PASS'));
  assert.ok(resultCell(doc, 'LINUX-CHROMIUM').startsWith('PASS'));
  assert.match(resultCell(doc, 'BUILD-VERIFIED'), /نه\*\* اجرای Runtime|not runtime/i);
});

test('the CI installer lifecycle row is only filled by its own report', () => {
  const doc = read(CHECKLIST);
  const result = resultCell(doc, 'INSTALLER-LIFECYCLE-CI');
  const report = path.join(ROOT, 'docs', 'evidence', 'installer-lifecycle', 'report.json');
  if (!existsSync(report)) {
    assert.ok(result.startsWith('NOT RUN'), 'without a committed lifecycle report the row must stay NOT RUN');
  }
  const row = doc.split(/\r?\n/).find((line) => line.startsWith('| `INSTALLER-LIFECYCLE-CI`'));
  assert.match(row, /Invoke-InstallerSmoke\.ps1/, 'the row must name the harness it depends on');
  assert.match(row, /installer-lifecycle-report/, 'the row must name the artifact that carries the evidence');
  // The CI job never counts as WPF/WebView2, interactive or manual evidence.
  assert.ok(doc.includes('installer-lifecycle'), 'the job must be listed in the scope table');
  assert.match(doc, /برنامه را اجرا نمی‌کند/, 'the checklist must say the job never launches the app');
});

test('unexecuted Windows checks stay NOT RUN until evidence exists', () => {
  const records = validEvidenceRecords();
  if (records.length > 0) return;
  const doc = read(CHECKLIST);
  for (const id of MANUAL_WINDOWS_IDS) {
    const result = resultCell(doc, id);
    assert.ok(result.startsWith('NOT RUN'), `${id} must stay NOT RUN while docs/evidence/windows has no record`);
  }
  const template = JSON.parse(read(path.join(WINDOWS_EVIDENCE, 'TEMPLATE.json')));
  assert.match(template[0].scenario, /^<.[^>]+>$/, 'TEMPLATE.json must keep its placeholder values');
  assert.match(read(path.join(WINDOWS_EVIDENCE, 'README_FA.md')), /NOT RUN/);
});

test('the release manifest no longer embeds stale test counts', () => {
  const manifest = JSON.parse(read(path.join(ROOT, 'docs', 'RELEASE_MANIFEST.json')));
  assert.equal(manifest.testSummary.javascriptUnit, undefined, 'the manifest must not hard-code JS test counts');
  assert.equal(manifest.testSummary.dotnetCoreUnit, undefined, 'the manifest must not hard-code .NET test counts');
  assert.match(manifest.testSummary.source, /CI|suites\.json/, 'the manifest must point at the CI evidence');
  assert.equal(manifest.testSummary.windowsRuntime, 'not executed in this environment');
  const generator = read(path.join(ROOT, 'scripts', 'make_manifest.py'));
  assert.equal(/69\/69|23\/23/.test(generator), false, 'make_manifest.py must not hard-code test counts');
});
