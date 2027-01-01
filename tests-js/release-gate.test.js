// Release gate contract (P8-08 / REL-02, HOL-01, ADR-012).
//
// These tests guard the honesty of the release label: a gate without a record
// can never become a pass, an unsigned build can never claim Stable, a checksum
// mismatch blocks packaging, and the committed status documents must agree with
// the evaluator.  The CLI is exercised for real against a temporary manifest, so
// the collector (not only the pure module) is covered.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  evaluateReleaseGates,
  validateWindowsEvidenceRecord,
  normalizeWindowsEvidence,
  normalizeSuites,
  verifyChecksumInventory,
  releaseStatusLabel,
  GATE_DEFINITIONS,
  SUITE_KEYS,
  WINDOWS_EVIDENCE_SCENARIOS,
  DEFAULT_CLAIMED_WINDOWS_VERSIONS
} from '../src/ShavinCalendar.App/Web/js/core/release-gate.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const THUMBPRINT = 'c'.repeat(64);

// A verified signature is a record for the shipped bytes, not a boolean the
// caller can set (SHV-17), so every snapshot that expects a signed build needs
// one record per required artifact plus the digests the collector measured.
function signatureRecord(role, name) {
  return {
    format: 'shavin-signature-verification',
    version: 1,
    role,
    name,
    path: `artifacts/signing-test/${name}`,
    sha256: GOOD,
    status: 'valid',
    digestAlgorithm: 'SHA256',
    signer: {
      subject: 'CN=Shavin Calendar',
      issuer: 'CN=Test Code Signing CA',
      thumbprintSha256: THUMBPRINT,
      notAfter: '2027-12-01T00:00:00Z'
    },
    timestamp: { status: 'valid', authority: 'http://timestamp.digicert.com', time: '2026-12-30T10:00:00Z' }
  };
}

function signingSnapshot() {
  const records = [
    signatureRecord('app', 'ShavinCalendar.exe'),
    signatureRecord('app-assembly', 'ShavinCalendar.dll'),
    signatureRecord('core-assembly', 'ShavinCalendar.Core.dll'),
    signatureRecord('setup', 'Setup.exe')
  ];
  return {
    evidence: {
      format: 'shavin-signature-verification',
      version: 1,
      generatedAt: '2026-12-30T10:00:00Z',
      commit: COMMIT,
      certificateConfigured: true,
      digestAlgorithm: 'SHA256',
      timestampAuthority: 'http://timestamp.digicert.com',
      artifacts: records
    },
    measuredArtifacts: records.map((item) => ({ path: item.path, sha256: item.sha256 })),
    requiredRoles: records.map((item) => item.role)
  };
}
const CORE = path.join(ROOT, 'src', 'ShavinCalendar.App', 'Web', 'js', 'core', 'release-gate.js');
const CLI = path.join(ROOT, 'scripts', 'release-gate.mjs');
const DOC = path.join(ROOT, 'docs', 'RELEASE_QA_GATES_FA.md');
const COMMIT = 'a561818';
const GOOD = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);

function record(overrides = {}) {
  return {
    os: 'Windows 11 Pro 24H2',
    build: '26100.2314',
    architecture: 'x64',
    webView2: '141.0.3537.57',
    dpiScales: [100, 125, 150, 200],
    scenario: 'runtime',
    result: 'pass',
    evidence: 'docs/evidence/windows/2026-12-18-runtime.png',
    testedAt: '2026-12-18T09:00:00Z',
    commit: COMMIT,
    ...overrides
  };
}

function evidenceForBothVersions(scenario) {
  return DEFAULT_CLAIMED_WINDOWS_VERSIONS.map((os) => record({ os, scenario }));
}

function fullSnapshot(overrides = {}) {
  const suites = {};
  for (const key of SUITE_KEYS) suites[key] = { status: 'pass', passed: 10, failed: 0 };
  return {
    version: '4.0.0',
    commit: COMMIT,
    schemaVersion: 4,
    suites: { commit: COMMIT, suites },
    artifacts: [{ name: 'Setup.exe', declaredSha256: GOOD, actualSha256: GOOD, bytes: 10 }],
    signing: signingSnapshot(),
    windowsEvidence: WINDOWS_EVIDENCE_SCENARIOS.flatMap(evidenceForBothVersions),
    holidayDatasets: [{ id: 'ir-official', licenseStatus: 'verified', integrity: 'verified' }],
    blockers: [],
    blockersSupplied: true,
    ...overrides
  };
}

const gateOf = (report, id) => report.gates.find((gate) => gate.id === id);

test('every declared gate is emitted once, in a stable order', () => {
  const report = evaluateReleaseGates(fullSnapshot());
  assert.deepEqual(report.gates.map((gate) => gate.id), GATE_DEFINITIONS.map((gate) => gate.id));
  assert.equal(new Set(report.gates.map((gate) => gate.id)).size, GATE_DEFINITIONS.length);
});

test('a complete evidence set is the only way to reach stable', () => {
  const report = evaluateReleaseGates(fullSnapshot());
  assert.equal(report.status, 'stable');
  assert.equal(report.statusLabel, 'stable');
  assert.deepEqual(report.reasons, []);
  assert.equal(report.tally.pass, GATE_DEFINITIONS.length);
});

test('an unsigned build can never claim stable', () => {
  const report = evaluateReleaseGates(fullSnapshot({ signing: { evidence: null } }));
  assert.equal(gateOf(report, 'signing').status, 'not-run');
  assert.equal(report.status, 'release-candidate');
  assert.equal(report.statusLabel, 'release-candidate-unsigned');
  assert.equal(report.signed, false);
});

test('a claimed but unverified signature is not a signature', () => {
  const snapshot = signingSnapshot();
  snapshot.measuredArtifacts = snapshot.measuredArtifacts.map((item) => ({ ...item, sha256: OTHER }));
  const report = evaluateReleaseGates(fullSnapshot({ signing: snapshot }));
  assert.equal(gateOf(report, 'signing').status, 'fail');
  assert.equal(report.signed, false);
  assert.notEqual(report.status, 'stable');

  const claimOnly = evaluateReleaseGates(fullSnapshot({ signing: { signed: true, verified: true } }));
  assert.equal(gateOf(claimOnly, 'signing').status, 'not-run', 'a boolean claim is not evidence');
  assert.equal(claimOnly.status, 'release-candidate');
});

test('an empty snapshot stays developer-preview-unsigned and explains why', () => {
  const report = evaluateReleaseGates({});
  assert.equal(report.status, 'developer-preview');
  assert.equal(report.statusLabel, 'developer-preview-unsigned');
  assert.ok(report.reasons.length >= 6);
  assert.ok(report.reasons.some((reason) => reason.id === 'windows-runtime' && reason.status === 'not-run'));
});

test('a Windows record is rejected when a reproducible field is missing', () => {
  assert.equal(validateWindowsEvidenceRecord(record()).ok, true);
  for (const field of ['os', 'build', 'architecture', 'webView2', 'scenario', 'result', 'evidence', 'testedAt', 'commit']) {
    const broken = record({ [field]: '' });
    const check = validateWindowsEvidenceRecord(broken);
    assert.equal(check.ok, false, `${field} must be required`);
    assert.ok(check.errors.includes(field));
  }
  assert.equal(validateWindowsEvidenceRecord(record({ dpiScales: [] })).ok, false);
  assert.equal(validateWindowsEvidenceRecord(record({ os: 'Linux 6.8' })).ok, false);
  assert.equal(validateWindowsEvidenceRecord(record({ architecture: 'arm64' })).ok, false);
  assert.equal(validateWindowsEvidenceRecord(record({ webView2: 'unknown' })).ok, false);
  assert.equal(validateWindowsEvidenceRecord(record({ scenario: 'vibes' })).ok, false);
  assert.equal(validateWindowsEvidenceRecord(record({ result: 'probably' })).ok, false);
  assert.equal(validateWindowsEvidenceRecord(record({ testedAt: 'yesterday' })).ok, false);
  assert.equal(validateWindowsEvidenceRecord(record({ commit: 'not-a-sha' })).ok, false);
  assert.equal(validateWindowsEvidenceRecord(null).ok, false);
});

test('an invalid record cannot pass a gate', () => {
  const evidence = WINDOWS_EVIDENCE_SCENARIOS.flatMap(evidenceForBothVersions);
  evidence[0] = record({ scenario: 'runtime', webView2: '' });
  const report = evaluateReleaseGates(fullSnapshot({ windowsEvidence: evidence }));
  assert.equal(report.invalidWindowsEvidence.length, 1);
  assert.equal(gateOf(report, 'windows-runtime').status, 'not-run');
  assert.notEqual(report.status, 'stable');
});

test('one failing scenario record rejects the gate even next to a pass', () => {
  const evidence = [
    ...WINDOWS_EVIDENCE_SCENARIOS.flatMap(evidenceForBothVersions),
    record({ scenario: 'reminders', os: 'Windows 10 22H2', result: 'fail' })
  ];
  const report = evaluateReleaseGates(fullSnapshot({ windowsEvidence: evidence }));
  assert.equal(gateOf(report, 'windows-runtime').status, 'fail');
  assert.match(gateOf(report, 'windows-runtime').detail, /reminders/);
});

test('every claimed Windows version needs its own record', () => {
  const onlyWindows11 = WINDOWS_EVIDENCE_SCENARIOS
    .flatMap((scenario) => evidenceForBothVersions(scenario))
    .filter((item) => item.os.startsWith('Windows 11'));
  const report = evaluateReleaseGates(fullSnapshot({ windowsEvidence: onlyWindows11 }));
  assert.equal(gateOf(report, 'windows-runtime').status, 'not-run');
  assert.match(gateOf(report, 'windows-runtime').detail, /Windows 10/);
  assert.equal(report.status, 'developer-preview');
});

test('the claimed Windows versions are the ones that must be covered', () => {
  const onlyWindows11 = WINDOWS_EVIDENCE_SCENARIOS
    .flatMap((scenario) => evidenceForBothVersions(scenario))
    .filter((item) => item.os.startsWith('Windows 11'));
  const report = evaluateReleaseGates(fullSnapshot({
    windowsEvidence: onlyWindows11,
    claimedWindowsVersions: ['Windows 11']
  }));
  assert.equal(gateOf(report, 'windows-runtime').status, 'pass');
  assert.equal(report.status, 'stable');
});

test('checksum inventory reports match, mismatch and missing separately', () => {
  const inventory = verifyChecksumInventory(
    [{ name: 'a.exe', sha256: GOOD, bytes: 1 }, { name: 'b.zip', sha256: GOOD }, { name: 'c.zip', sha256: GOOD }],
    [{ name: 'a.exe', sha256: GOOD, bytes: 1 }, { name: 'b.zip', sha256: OTHER }, { name: 'c.zip', sha256: 'nope' }]
  );
  assert.deepEqual(inventory.map((entry) => entry.state), ['match', 'mismatch', 'missing']);
});

test('a checksum mismatch blocks packaging and the release', () => {
  const report = evaluateReleaseGates(fullSnapshot({
    artifacts: [{ name: 'Setup.exe', declaredSha256: GOOD, actualSha256: OTHER, bytes: 10 }]
  }));
  assert.equal(gateOf(report, 'artifacts-checksums').status, 'fail');
  assert.equal(report.status, 'developer-preview');
  assert.match(gateOf(report, 'artifacts-checksums').detail, /Setup\.exe/);
});

test('an absent artifact is a failure, never a pass', () => {
  const report = evaluateReleaseGates(fullSnapshot({
    artifacts: [{ name: 'Setup.exe', declaredSha256: GOOD, actualSha256: null }]
  }));
  assert.equal(gateOf(report, 'artifacts-checksums').status, 'fail');
});

test('open P0/P1 blocks the release, an accepted one is reported but waived', () => {
  const open = evaluateReleaseGates(fullSnapshot({
    blockers: [{ id: 'BUG-1', severity: 'P0', title: 'crash on start' }]
  }));
  assert.equal(gateOf(open, 'open-blockers').status, 'fail');
  assert.equal(open.status, 'developer-preview');

  const accepted = evaluateReleaseGates(fullSnapshot({
    blockers: [{ id: 'BUG-1', severity: 'P1', title: 'known', acceptedBy: 'product owner' }]
  }));
  assert.equal(gateOf(accepted, 'open-blockers').status, 'pass');
  assert.equal(accepted.status, 'stable');
});

test('a missing blocker list is unknown, not zero', () => {
  const report = evaluateReleaseGates(fullSnapshot({ blockersSupplied: false }));
  assert.equal(gateOf(report, 'open-blockers').status, 'not-run');
  assert.equal(report.status, 'developer-preview');
});

test('suite evidence from another commit is stale, not inherited', () => {
  const suites = {};
  for (const key of SUITE_KEYS) suites[key] = { status: 'pass', passed: 5, failed: 0 };
  const report = evaluateReleaseGates(fullSnapshot({ suites: { commit: 'deadbee', suites } }));
  assert.equal(report.suiteEvidence.stale, true);
  assert.equal(gateOf(report, 'automated-suites').status, 'not-run');
  assert.match(gateOf(report, 'automated-suites').detail, /deadbee/);
  assert.equal(normalizeSuites({ commit: 'deadbee', suites }, COMMIT).entries.javascriptUnit.note, 'stale-evidence');
});

test('a failing or missing suite keeps the gate open', () => {
  const suites = {};
  for (const key of SUITE_KEYS) suites[key] = { status: 'pass', passed: 5, failed: 0 };
  suites.hostBridge = { status: 'fail', passed: 1, failed: 2 };
  const failed = evaluateReleaseGates(fullSnapshot({ suites: { commit: COMMIT, suites } }));
  assert.equal(gateOf(failed, 'automated-suites').status, 'fail');

  const partial = evaluateReleaseGates(fullSnapshot({ suites: { commit: COMMIT, suites: { javascriptUnit: { status: 'pass' } } } }));
  assert.equal(gateOf(partial, 'automated-suites').status, 'not-run');
});

test('an unconfirmed holiday licence is partial and blocks stable only', () => {
  const report = evaluateReleaseGates(fullSnapshot({
    holidayDatasets: [{ id: 'ir-official', licenseStatus: 'unconfirmed', integrity: 'verified' }]
  }));
  assert.equal(gateOf(report, 'holiday-licence').status, 'partial');
  assert.equal(report.status, 'release-candidate');
  assert.match(gateOf(report, 'holiday-licence').detail, /ir-official/);
});

test('a declared year range with no source-verified year keeps the gate partial', () => {
  const report = evaluateReleaseGates(fullSnapshot({
    holidayDatasets: [{
      id: 'ir-official',
      licenseStatus: 'verified',
      effectiveYears: [1403, 1405],
      verifiedYears: [],
      integrity: 'verified'
    }]
  }));
  const gate = gateOf(report, 'holiday-licence');
  assert.equal(gate.status, 'partial', 'a recurring rule is not a verified year');
  assert.match(gate.detail, /no source-verified year: ir-official \(1403–1405\)/);
  assert.notEqual(report.status, 'stable');

  const verified = evaluateReleaseGates(fullSnapshot({
    holidayDatasets: [{
      id: 'ir-official',
      licenseStatus: 'verified',
      effectiveYears: [1403, 1405],
      verifiedYears: [1403, 1404, 1405],
      integrity: 'verified'
    }]
  }));
  assert.equal(gateOf(verified, 'holiday-licence').status, 'pass');
});

test('a holiday dataset with a broken digest fails the gate', () => {
  const report = evaluateReleaseGates(fullSnapshot({
    holidayDatasets: [{ id: 'ir-official', licenseStatus: 'verified', integrity: 'mismatch' }]
  }));
  assert.equal(gateOf(report, 'holiday-licence').status, 'fail');
  assert.notEqual(report.status, 'stable');
});

test('the status label never invents a signature', () => {
  assert.equal(releaseStatusLabel('developer-preview', false), 'developer-preview-unsigned');
  assert.equal(releaseStatusLabel('release-candidate', true), 'release-candidate');
  assert.equal(releaseStatusLabel('stable', true), 'stable');
});

test('the module stays pure: no filesystem, network, DOM, clock or logging', () => {
  const source = readFileSync(CORE, 'utf8');
  for (const token of ['fetch(', 'XMLHttpRequest', 'localStorage', 'sessionStorage', 'document.', 'window.',
    'console.', 'node:', 'Date.now(', 'new Date(', 'Math.random(', 'process.']) {
    assert.equal(source.includes(token), false, `release-gate.js must not use ${token}`);
  }
});

test('the committed labels agree with the evaluator', () => {
  const versionFile = readFileSync(path.join(ROOT, 'VERSION.txt'), 'utf8');
  const status = versionFile.match(/^Status:\s*(.+)$/m)?.[1].trim();
  const signed = versionFile.match(/^Authenticode signed:\s*(.+)$/m)?.[1].trim();
  const manifest = JSON.parse(readFileSync(path.join(ROOT, 'docs', 'RELEASE_MANIFEST.json'), 'utf8'));
  assert.equal(status, 'developer-preview-unsigned');
  assert.equal(manifest.status, status);
  assert.equal(manifest.signed, false);
  assert.equal(signed, 'no');
});

test('the release QA document carries the same gates and no Stable claim', () => {
  assert.equal(existsSync(DOC), true, 'docs/RELEASE_QA_GATES_FA.md must exist');
  const doc = readFileSync(DOC, 'utf8');
  for (const gate of GATE_DEFINITIONS) assert.ok(doc.includes(gate.id), `document must list ${gate.id}`);
  assert.ok(doc.includes('developer-preview-unsigned'));
  assert.ok(doc.includes('NOT RUN'));
  assert.ok(/Stable/.test(doc) && /BLOCKED/.test(doc));
  assert.equal(/Stable[^\n]*[:=][^\n]*\b(pass|PASS|بله|آماده)\b/.test(doc), false, 'document must not claim Stable');
});

test('the CLI reports the real checkout as developer preview', () => {
  const result = spawnSync(process.execPath, [CLI, '--json', '--no-write'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.statusLabel, 'developer-preview-unsigned');
  assert.equal(report.gates.length, GATE_DEFINITIONS.length);
  assert.equal(report.windowsEvidence.records, 0);
  assert.equal(report.windowsEvidence.invalid.length, 0);
  assert.equal(report.schemaVersion, 5);
  assert.equal(report.consistency.every((check) => check.ok), true, JSON.stringify(report.consistency));
  // This PR updates version metadata only; it does not produce 4.12 binaries.
  // The manifest must not advertise stale 4.0 artifacts as 4.12 outputs.
  const manifest = JSON.parse(readFileSync(path.join(ROOT, 'docs', 'RELEASE_MANIFEST.json'), 'utf8'));
  assert.deepEqual(manifest.artifacts, {});
  assert.equal(report.artifacts.length, 0);
  assert.ok(report.holidayDatasets.length >= 1);
});

test('the CLI --strict check fails on a mismatched artifact and passes on a match', () => {
  const work = mkdtempSync(path.join(tmpdir(), 'shavin-gate-'));
  try {
    const artifact = path.join(work, 'Setup.exe');
    writeFileSync(artifact, 'artifact bytes');
    const digest = createHash('sha256').update(readFileSync(artifact)).digest('hex');
    assert.equal(digest.length, 64);

    const manifest = (sha256) => ({
      product: 'Shavin Calendar',
      version: '4.0.0-preview.1',
      status: 'developer-preview-unsigned',
      signed: false,
      artifacts: { setup: { name: 'Setup.exe', bytes: 14, sha256 } }
    });
    const badManifest = path.join(work, 'bad.json');
    const goodManifest = path.join(work, 'good.json');
    writeFileSync(badManifest, JSON.stringify(manifest(OTHER)));
    writeFileSync(goodManifest, JSON.stringify(manifest(digest)));

    const common = [
      '--no-write',
      '--sums', path.join(work, 'absent.txt'),
      '--windows-dir', path.join(work, 'windows'),
      '--suites', path.join(work, 'absent-suites.json'),
      '--blockers', path.join(work, 'absent-blockers.json')
    ];

    const bad = spawnSync(process.execPath, [CLI, '--strict', '--json', '--manifest', badManifest, ...common], { cwd: ROOT, encoding: 'utf8' });
    assert.equal(bad.status, 1, 'a wrong checksum must fail the strict gate');
    assert.equal(JSON.parse(bad.stdout).checksumInventory[0].state, 'mismatch');

    const good = spawnSync(process.execPath, [CLI, '--strict', '--json', '--manifest', goodManifest, ...common], { cwd: ROOT, encoding: 'utf8' });
    assert.equal(good.status, 0, good.stdout + good.stderr);
    const report = JSON.parse(good.stdout);
    assert.equal(report.checksumInventory[0].state, 'match');
    assert.equal(report.gates.find((gate) => gate.id === 'artifacts-checksums').status, 'pass');
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test('the CLI writes the report where CI uploads it', () => {
  const work = mkdtempSync(path.join(tmpdir(), 'shavin-gate-out-'));
  try {
    const out = path.join(work, 'release-gate.json');
    const result = spawnSync(process.execPath, [CLI, '--out', out], { cwd: ROOT, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(readFileSync(out, 'utf8'));
    assert.equal(report.product, 'Shavin Calendar');
    assert.equal(report.statusLabel, 'developer-preview-unsigned');
    assert.match(result.stdout, /Status: developer-preview-unsigned/);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

// A fresh clone has no `artifacts/` folder (it is gitignored), so the collector
// must read that as "no record" and never fail or create the input folders.
test('the CLI runs on a checkout that has no artifacts folder yet', () => {
  const work = mkdtempSync(path.join(tmpdir(), 'shavin-gate-fresh-'));
  try {
    const absent = path.join(work, 'artifacts');
    const out = path.join(work, 'evidence', 'release-gate.json');
    const result = spawnSync(process.execPath, [
      CLI, '--json',
      '--installer-lifecycle', path.join(absent, 'installer-lifecycle', 'report.json'),
      '--signature', path.join(absent, 'signing', 'signature-verification.json'),
      '--windows-dir', path.join(absent, 'windows'),
      '--suites', path.join(absent, 'suites.json'),
      '--out', out
    ], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, AUTHENTICODE_PFX_BASE64: '', AUTHENTICODE_PFX_PASSWORD: '' } });
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.evidenceLevels.find((level) => level.id === 'installer-lifecycle-ci').status, 'not-run');
    assert.equal(report.signing.present, false);
    assert.equal(report.artifacts.length, 0);
    // Reading a missing record is not a write: only the output parent is created.
    assert.equal(existsSync(absent), false, 'the collector must not create its input folders');
    assert.equal(existsSync(out), true, 'the collector creates its own output parent');
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
