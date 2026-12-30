// Installer lifecycle smoke contract (SHV-16).
//
// The Windows harness (installer/tests/Invoke-InstallerSmoke.ps1) executes the
// NSIS file transaction in a disposable directory.  This suite guards three
// things the release process depends on:
//   1. the report vocabulary is one contract shared by the harness, the pure
//      validator and the workflow, so a scenario cannot be renamed on one side;
//   2. a lifecycle result is its own evidence level and can never satisfy the
//      WPF/WebView2, interactive UI, signing or manual user-machine level;
//   3. the harness only writes and deletes inside its per-run work root.
//
// The isolation guards are also executed for real through PowerShell when the
// host provides `pwsh` (both GitHub runners do); otherwise that one test is
// skipped and the static contract still runs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  EVIDENCE_LEVELS,
  INSTALLER_LIFECYCLE_FORMAT,
  INSTALLER_LIFECYCLE_SCENARIOS,
  INSTALLER_LIFECYCLE_VERSION,
  evaluateEvidenceLevels,
  evaluateReleaseGates,
  normalizeInstallerLifecycleReport
} from '../src/ShavinCalendar.App/Web/js/core/release-gate.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HARNESS = path.join(ROOT, 'installer', 'tests', 'Invoke-InstallerSmoke.ps1');
const PROBE = path.join(ROOT, 'tests-js', 'fixtures', 'installer-lifecycle', 'isolation-probe.ps1');
const WORKFLOWS = path.join(ROOT, '.github', 'workflows');
const LIFECYCLE_DOC = path.join(ROOT, 'docs', 'INSTALLER_LIFECYCLE_FA.md');

const harness = readFileSync(HARNESS, 'utf8');
const fixture = (name) => JSON.parse(
  readFileSync(path.join(ROOT, 'tests-js', 'fixtures', 'installer-lifecycle', name), 'utf8')
);
const level = (levels, id) => levels.find((item) => item.id === id);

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

test('the harness and the evaluator share one scenario vocabulary', () => {
  assert.equal(INSTALLER_LIFECYCLE_FORMAT, 'shavin-installer-lifecycle');
  assert.equal(INSTALLER_LIFECYCLE_VERSION, 1);
  const declared = harness.match(/\$script:ScenarioIds = @\(([^)]*)\)/);
  assert.ok(declared, 'the harness must declare its scenario list once');
  const ids = [...declared[1].matchAll(/'([^']+)'/g)].map((match) => match[1]);
  assert.deepEqual(ids, [...INSTALLER_LIFECYCLE_SCENARIOS], 'a scenario was renamed on one side only');
  assert.ok(harness.includes(`format           = '${INSTALLER_LIFECYCLE_FORMAT}'`));
  assert.match(harness, /^\s+version {10}= 1$/m);
  for (const scenario of INSTALLER_LIFECYCLE_SCENARIOS) {
    assert.ok(harness.includes(`'${scenario}'`), `the harness never mentions ${scenario}`);
  }
});

test('a complete passing report is lifecycle evidence', () => {
  const report = normalizeInstallerLifecycleReport(fixture('pass.json'));
  assert.equal(report.valid, true);
  assert.equal(report.result, 'pass');
  assert.equal(report.ok, true, JSON.stringify(report.problems));
  assert.deepEqual(report.problems, []);
  assert.deepEqual(report.tally, { pass: 6, fail: 0, 'not-run': 0 });
  assert.equal(report.compile.bytes, 12345678);
  assert.equal(report.isolation.userDataTouched, false);
});

test('a failing scenario fails the lifecycle evidence', () => {
  const report = normalizeInstallerLifecycleReport(fixture('fail.json'));
  assert.equal(report.result, 'fail');
  assert.equal(report.ok, false);
  const levels = evaluateEvidenceLevels({ installerLifecycle: fixture('fail.json') });
  assert.equal(level(levels, 'installer-lifecycle-ci').status, 'fail');
  assert.match(level(levels, 'installer-lifecycle-ci').detail, /uninstall=fail/);
});

test('a not-run scenario is partial, never a pass', () => {
  const report = normalizeInstallerLifecycleReport(fixture('partial.json'));
  assert.equal(report.result, 'partial');
  assert.equal(report.ok, false);
  const levels = evaluateEvidenceLevels({ installerLifecycle: fixture('partial.json') });
  assert.equal(level(levels, 'installer-lifecycle-ci').status, 'partial');
});

test('a missing scenario is reported instead of silently ignored', () => {
  const report = normalizeInstallerLifecycleReport(fixture('missing-scenario.json'));
  assert.ok(report.problems.includes('missing-scenario:repair-state'));
  assert.notEqual(report.result, 'pass');
  assert.equal(report.ok, false);
});

test('a report that admits touching user data can never pass', () => {
  const report = normalizeInstallerLifecycleReport(fixture('unsafe.json'));
  assert.equal(report.result, 'fail', 'the trap in the fixture is a "pass" result with an unsafe isolation block');
  assert.ok(report.problems.includes('isolation-user-data-touched'));
  assert.equal(report.ok, false);
});

test('an unknown scenario cannot widen the contract', () => {
  const report = normalizeInstallerLifecycleReport(fixture('claims-runtime.json'));
  assert.ok(report.problems.includes('unknown-scenario:runtime'));
  assert.equal(report.ok, false);
  assert.equal(report.scenarios.length, INSTALLER_LIFECYCLE_SCENARIOS.length);
});

test('an unusable or absent report is not-run, not a pass', () => {
  assert.equal(normalizeInstallerLifecycleReport(null).result, 'not-run');
  assert.equal(normalizeInstallerLifecycleReport({ format: 'other' }).result, 'not-run');
  const levels = evaluateEvidenceLevels({});
  assert.equal(level(levels, 'installer-lifecycle-ci').status, 'not-run');
  assert.equal(level(levels, 'nsis-compile').status, 'not-run');
  assert.match(level(levels, 'installer-lifecycle-ci').detail, /no installer lifecycle report/);
});

test('a green lifecycle report never satisfies the runtime, UI, signing or manual levels', () => {
  const levels = evaluateEvidenceLevels({ installerLifecycle: fixture('pass.json') });
  assert.deepEqual(levels.map((item) => item.id), EVIDENCE_LEVELS.map((item) => item.id));
  assert.equal(level(levels, 'nsis-compile').status, 'pass');
  assert.equal(level(levels, 'installer-lifecycle-ci').status, 'pass');
  for (const id of ['wpf-webview2-runtime', 'interactive-ui', 'manual-user-machine', 'signing']) {
    assert.equal(level(levels, id).status, 'not-run', `${id} must not be satisfied by installer evidence`);
  }
  assert.match(level(levels, 'wpf-webview2-runtime').detail, /never launches the app/);
  for (const item of levels) assert.ok(item.proves.length > 10, `${item.id} must state what it proves`);

  // The release gates are derived from their own records, so the installer gate
  // stays open next to a passing lifecycle report.
  const gates = evaluateReleaseGates({ windowsEvidence: [], artifacts: [], blockersSupplied: false });
  assert.equal(gates.gates.find((item) => item.id === 'windows-installer').status, 'not-run');
  assert.equal(gates.statusLabel, 'developer-preview-unsigned');
});

test('the harness only installs into a disposable per-run directory', () => {
  assert.match(harness, /Join-Path \$WorkRoot \("install-\{0\}\\ShavinCalendar" -f \$script:RunId\)/);
  assert.match(harness, /throw 'the test install directory must not be the default application directory'/);
  assert.match(harness, /the work root must not overlap the user data directory/);
  assert.match(harness, /the work root must not sit inside/);
  assert.match(harness, /if \(\$script:InstallDir -match '\\s'\)/);
  // The only /D= value is the sandbox path; the default install directory and
  // %LOCALAPPDATA% are never passed as a target.
  assert.match(harness, /"\/D=\$script:InstallDir"/);
  const defaultDir = /\$env:LOCALAPPDATA\s+'Programs\\ShavinCalendar'/g;
  assert.equal((harness.match(defaultDir) || []).length, 1, 'the default directory is named once, to refuse it');
  assert.doesNotMatch(harness, /\/D=\$(env:)?LOCALAPPDATA/i);
  assert.doesNotMatch(harness, /Start-Process[^\n]*\$env:LOCALAPPDATA/);
});

test('the harness restores registry, Startup and shell state it may have touched', () => {
  assert.match(harness, /function Save-RegKey/);
  assert.match(harness, /reg\.exe export \$RegPath \$File \/y/);
  assert.match(harness, /reg\.exe import \$File/);
  assert.match(harness, /function Get-RunValues/);
  assert.match(harness, /the unrelated Startup values were not restored/);
  assert.match(harness, /Remove-ItemProperty -Path \$script:RunKeyPs -Name \$script:RunValue/);
  assert.match(harness, /Assert-ShellOwnedPath/);
  assert.match(harness, /refusing to remove a shell path this product does not own/);
  // Data directory is compared, never created or deleted by the harness.
  assert.match(harness, /\$script:DataBefore = Get-TreeHash \$script:DataDir/);
  assert.match(harness, /the user data directory hash changed/);
  assert.doesNotMatch(harness, /Remove-Item[^\n]*\$script:DataDir/);
  assert.doesNotMatch(harness, /New-Item[^\n]*\$script:DataDir/);
});

test('the harness never launches the application and reports NOT RUN honestly', () => {
  assert.doesNotMatch(harness, /--quit/, 'starting or stopping the app is runtime work, not installer work');
  assert.equal((harness.match(/^\s+\$process = Start-Process/gm) || []).length, 1, 'only Invoke-Setup may start a process');
  assert.match(harness, /WebView2 Runtime is not registered on this runner/);
  assert.match(harness, /not-run/);
  assert.match(harness, /WPF\/WebView2 runtime, interactive UI review, Authenticode signing and the manual Windows 10\/11 matrix are NOT RUN/);
  assert.match(harness, /if \(\$resultState -eq 'fail'\) \{ exit 1 \}/);
  assert.match(harness, /realInstallTouched = \(\$script:DefaultInstallAfter -ne \$script:DefaultInstallBefore\)/);
  assert.match(harness, /userDataTouched {4}= \(\$script:DataAfter -ne \$script:DataBefore\)/);
});

test('the nightly workflow runs the smoke test on Windows and uploads its report', () => {
  const source = readFileSync(path.join(WORKFLOWS, 'nightly-validation.yml'), 'utf8');
  const job = jobBlock(source, 'installer-lifecycle');
  assert.match(job, /runs-on: windows-latest/);
  assert.ok(job.includes('makensis installer\\ShavinCalendar.nsi'), 'the job compiles the installer it installs');
  assert.ok(job.includes('Invoke-InstallerSmoke.ps1'), 'the job runs the lifecycle harness');
  assert.ok(job.includes('-EvidenceDir artifacts\\installer-lifecycle'));
  assert.ok(job.includes('installer-lifecycle-report'), 'the report must be uploaded');
  assert.ok(job.includes('GITHUB_STEP_SUMMARY'), 'the job must publish its scope');
  assert.ok(job.includes('release-gate.mjs --no-write --markdown'), 'the evidence levels belong in the summary');
  assert.ok(job.includes('NOT RUN'), 'the job must name what it does not run');
  assert.ok(job.includes('file-transaction evidence'), 'the job must not claim runtime evidence');
  assert.equal(job.includes('continue-on-error'), false, 'a failing lifecycle scenario must fail the job');

  // The required PR check stays compile/test only: the installer is never
  // executed for a pull request.
  const prBuild = jobBlock(readFileSync(path.join(WORKFLOWS, 'pr-validation.yml'), 'utf8'), 'build');
  for (const forbidden of ['Invoke-InstallerSmoke', 'Invoke-InstallerScenarios', 'choco install', 'makensis']) {
    assert.equal(prBuild.includes(forbidden), false, `the PR build job must not run ${forbidden}`);
  }
});

test('the harness is documented as a separate evidence level', () => {
  assert.ok(existsSync(LIFECYCLE_DOC), 'docs/INSTALLER_LIFECYCLE_FA.md must exist');
  const doc = readFileSync(LIFECYCLE_DOC, 'utf8');
  for (const needle of ['Invoke-InstallerSmoke.ps1', 'installer-lifecycle', 'installer-lifecycle-ci', 'NOT RUN']) {
    assert.ok(doc.includes(needle), `the lifecycle documentation must mention ${needle}`);
  }
});

const pwshCommand = process.env.PWSH_PATH || 'pwsh';
const pwsh = spawnSync(pwshCommand, ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major'], {
  encoding: 'utf8',
  env: { ...process.env, DOTNET_SYSTEM_GLOBALIZATION_INVARIANT: '1' }
});
const pwshAvailable = pwsh.status === 0 && /^\d+/.test((pwsh.stdout || '').trim());

test(
  'the isolation guards refuse every path outside the disposable work root',
  { skip: pwshAvailable ? false : 'pwsh is not installed on this host' },
  () => {
    const result = spawnSync(pwshCommand, ['-NoProfile', '-File', PROBE, '-HarnessPath', HARNESS], {
      encoding: 'utf8',
      env: { ...process.env, DOTNET_SYSTEM_GLOBALIZATION_INVARIANT: '1' }
    });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    const probes = JSON.parse(result.stdout.trim());
    for (const name of [
      'inside-work-root',
      'shell-owned-start-menu',
      'shell-owned-desktop-shortcut',
      'sanitized-path'
    ]) {
      assert.equal(probes[name], 'allowed', `${name} must stay usable`);
    }
    for (const name of [
      'sibling-of-work-root',
      'user-data-directory',
      'inside-user-data-directory',
      'default-install-directory',
      'drive-of-work-root',
      'shell-foreign-folder'
    ]) {
      assert.match(probes[name], /^refused:/, `${name} must be refused`);
    }
  }
);

test('the collector reads a Windows PowerShell report that starts with a BOM', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'shavin-lifecycle-'));
  try {
    const file = path.join(dir, 'report.json');
    writeFileSync(file, `\uFEFF${JSON.stringify(fixture('pass.json'))}`, 'utf8');
    const result = spawnSync(
      process.execPath,
      [path.join(ROOT, 'scripts', 'release-gate.mjs'), '--no-write', '--json', '--installer-lifecycle', file],
      { cwd: ROOT, encoding: 'utf8' }
    );
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.installerLifecycle.present, true);
    const level = report.evidenceLevels.find((entry) => entry.id === 'installer-lifecycle-ci');
    assert.equal(level.status, 'pass');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
