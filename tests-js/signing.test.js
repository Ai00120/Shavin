// Authenticode release signing contract (SHV-17, R-18).
//
// The honest parts of signing are testable without a certificate: which
// artifacts the release policy requires, that a claim is never read as a
// signature, that a record for other bytes is rejected, that a preview build
// stays unsigned without failing, and that a required signature fails closed.
// The Windows step (signtool, PFX import, timestamp) is asserted statically and
// is NOT RUN on this platform; nothing here claims a real signature exists.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  REQUIRED_ROLES,
  SIGNATURE_DIGEST_ALGORITHM,
  SIGNATURE_EVIDENCE_FORMAT,
  SIGNATURE_EVIDENCE_PATH,
  SIGNATURE_EVIDENCE_VERSION,
  SIGNING_SECRETS,
  TIMESTAMP_AUTHORITY,
  evaluateSignatureEvidence,
  planSigning,
  signatureGateState,
  signatureIdentity,
  signingStatusLabel,
  validateSignatureRecord
} from '../src/ShavinCalendar.App/Web/js/core/signing.js';
import { evaluateReleaseGates, evaluateEvidenceLevels, SUITE_KEYS } from '../src/ShavinCalendar.App/Web/js/core/release-gate.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// The collector only re-hashes a recorded path that resolves inside the
// checkout, so the two staging tests below publish their bytes under
// `artifacts/`. That folder is gitignored and a fresh clone does not contain it,
// so the parent is created here: the suite must not depend on another step (CI
// used to create it only as a side effect of `dotnet test`) having run first.
const ARTIFACTS_ROOT = path.join(ROOT, 'artifacts');
function stagedWorkDir(prefix) {
  mkdirSync(ARTIFACTS_ROOT, { recursive: true });
  return mkdtempSync(path.join(ARTIFACTS_ROOT, prefix));
}
// A checkout on Windows keeps CRLF, so every contract read is normalised first
// and the anchored patterns below describe line structure, not platform endings.
const readText = (file) => readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const CLI = path.join(ROOT, 'scripts', 'release-gate.mjs');
const WORKFLOW = path.join(ROOT, '.github', 'workflows', 'release-windows.yml');
const PR_WORKFLOW = path.join(ROOT, '.github', 'workflows', 'pr-validation.yml');
const NIGHTLY_WORKFLOW = path.join(ROOT, '.github', 'workflows', 'nightly-validation.yml');
const SIGNING_SCRIPT = path.join(ROOT, 'scripts', 'windows', 'Invoke-AuthenticodeSigning.ps1');
const MANIFEST_SCRIPT = path.join(ROOT, 'scripts', 'make_manifest.py');
const RELEASE_SIGNING_PY = path.join(ROOT, 'scripts', 'release_signing.py');
const DOC = path.join(ROOT, 'docs', 'SIGNING_FA.md');
const THUMBPRINT = 'c'.repeat(64);
const ARTIFACT_SHA = 'a'.repeat(64);
const COMMIT = 'a561818';

function record(overrides = {}) {
  return {
    format: SIGNATURE_EVIDENCE_FORMAT,
    version: SIGNATURE_EVIDENCE_VERSION,
    role: 'app',
    name: 'ShavinCalendar.exe',
    path: 'artifacts/publish/win-x64/ShavinCalendar.exe',
    sha256: ARTIFACT_SHA,
    status: 'valid',
    digestAlgorithm: SIGNATURE_DIGEST_ALGORITHM,
    signer: {
      subject: 'CN=Shavin Calendar, O=Shavin',
      issuer: 'CN=Test Code Signing CA',
      thumbprintSha256: THUMBPRINT,
      notAfter: '2027-12-01T00:00:00Z'
    },
    timestamp: { status: 'valid', authority: TIMESTAMP_AUTHORITY, time: '2026-12-30T10:00:00Z' },
    ...overrides
  };
}

const PATHS = {
  app: 'artifacts/publish/win-x64/ShavinCalendar.exe',
  'app-assembly': 'artifacts/publish/win-x64/ShavinCalendar.dll',
  'core-assembly': 'artifacts/publish/win-x64/ShavinCalendar.Core.dll',
  setup: 'artifacts/installer/ShavinCalendar-4.12.0-preview.1-Setup.exe'
};
const NAMES = {
  app: 'ShavinCalendar.exe',
  'app-assembly': 'ShavinCalendar.dll',
  'core-assembly': 'ShavinCalendar.Core.dll',
  setup: 'ShavinCalendar-4.12.0-preview.1-Setup.exe'
};

function evidence(overrides = {}) {
  return {
    format: SIGNATURE_EVIDENCE_FORMAT,
    version: SIGNATURE_EVIDENCE_VERSION,
    generatedAt: '2026-12-30T10:00:00Z',
    commit: COMMIT,
    certificateConfigured: true,
    reason: 'secrets-present',
    digestAlgorithm: SIGNATURE_DIGEST_ALGORITHM,
    timestampAuthority: TIMESTAMP_AUTHORITY,
    artifacts: REQUIRED_ROLES.map((role) => record({ role, name: NAMES[role], path: PATHS[role] })),
    ...overrides
  };
}

const measuredFor = (entries) => entries.map((item) => ({ path: item.path, sha256: item.sha256 }));

function evaluate(recordOverridesList, evidenceOverrides = {}) {
  const source = evidence(evidenceOverrides);
  if (recordOverridesList) source.artifacts = recordOverridesList;
  return evaluateSignatureEvidence(source, measuredFor(source.artifacts));
}

// ---------------------------------------------------------------------------
// The plan: a preview run never fails for a missing certificate, a release that
// declares a signature can never be produced without one.
// ---------------------------------------------------------------------------

test('a run without both secrets is an unsigned preview, not a failure', () => {
  const plan = planSigning({ required: false, environment: 'release-signing' });
  assert.equal(plan.action, 'skip');
  assert.equal(plan.reason, 'secrets-missing');
  assert.equal(plan.protectedEnvironment, true);
});

test('a required signature without a certificate fails closed', () => {
  const plan = planSigning({ required: true, environment: 'release-signing' });
  assert.equal(plan.action, 'fail');
  assert.equal(plan.reason, 'secrets-missing');
});

test('half a secret is never enough to sign', () => {
  const onlyPfx = planSigning({ pfxBase64: 'MIIK', required: false });
  assert.equal(onlyPfx.action, 'skip');
  assert.equal(onlyPfx.reason, 'secrets-incomplete');
  assert.equal(planSigning({ pfxBase64: 'MIIK', required: true }).action, 'fail');
  assert.equal(planSigning({ pfxPassword: 'x', required: true }).action, 'fail');
});

test('both secrets mean sign, whatever the label', () => {
  const plan = planSigning({ pfxBase64: 'MIIK', pfxPassword: 'x', required: true, environment: 'release-signing' });
  assert.equal(plan.action, 'sign');
  assert.equal(plan.reason, 'secrets-present');
});

// ---------------------------------------------------------------------------
// A record is a signature only when it is complete, covers the shipped bytes and
// carries a timestamp.
// ---------------------------------------------------------------------------

test('a complete record for every required artifact is a verified signature', () => {
  const evaluation = evaluate();
  assert.equal(evaluation.verified, true);
  assert.deepEqual(evaluation.problems, []);
  assert.equal(evaluation.verifiedArtifacts.length, REQUIRED_ROLES.length);
  assert.equal(signatureGateState(evaluation).status, 'pass');
});

test('a record for the wrong bytes is rejected instead of trusted', () => {
  const source = evidence();
  const measured = measuredFor(source.artifacts).map((item, index) => (
    index === 0 ? { ...item, sha256: 'd'.repeat(64) } : item
  ));
  const evaluation = evaluateSignatureEvidence(source, measured);
  assert.equal(evaluation.verified, false);
  assert.deepEqual(evaluation.staleArtifacts, ['ShavinCalendar.exe']);
  assert.ok(evaluation.problems.includes('stale-evidence'));
  assert.equal(signatureGateState(evaluation).status, 'fail');
  assert.match(signatureGateState(evaluation).detail, /does not match the shipped bytes/);
});

test('an unsigned artifact keeps the release unsigned', () => {
  const evaluation = evaluate(REQUIRED_ROLES.map((role) => record({
    role,
    name: NAMES[role],
    path: PATHS[role],
    status: role === 'setup' ? 'unsigned' : 'valid'
  })));
  assert.equal(evaluation.verified, false);
  assert.deepEqual(evaluation.failedArtifacts, [NAMES.setup]);
  assert.equal(signatureGateState(evaluation).status, 'fail');
});

test('a missing required artifact is a failure, not an omission', () => {
  const evaluation = evaluate(REQUIRED_ROLES.slice(0, 2).map((role) => record({ role, name: NAMES[role], path: PATHS[role] })));
  assert.equal(evaluation.verified, false);
  assert.deepEqual(evaluation.missingArtifacts.sort(), ['core-assembly', 'setup']);
  assert.equal(signatureGateState(evaluation).status, 'fail');
});

test('an expired certificate never verifies', () => {
  const evaluation = evaluate(REQUIRED_ROLES.map((role) => record({ role, name: NAMES[role], path: PATHS[role], status: 'expired' })));
  assert.equal(evaluation.verified, false);
  assert.equal(signatureGateState(evaluation).status, 'fail');
});

test('a record the signing step wrote without a certificate is a preview, not a failure', () => {
  // Invoke-AuthenticodeSigning.ps1 writes the evidence even when it skips, so the
  // packaging run can show what it did.  That record must not turn a preview build
  // into a failed gate - and must never read as signed.
  const evaluation = evaluate(REQUIRED_ROLES.map((role) => record({
    role,
    name: NAMES[role],
    path: PATHS[role],
    status: 'unsigned',
    signer: undefined,
    timestamp: undefined
  })), { certificateConfigured: false, reason: 'secrets-missing' });
  assert.equal(evaluation.present, true);
  assert.equal(evaluation.verified, false);
  assert.equal(evaluation.signed, false);
  assert.deepEqual(evaluation.problems, ['unsigned-build']);
  const gate = signatureGateState(evaluation);
  assert.equal(gate.status, 'not-run');
  assert.match(gate.detail, /unsigned developer preview/);
});

test('a record claiming a certificate but reporting no signature still fails', () => {
  const evaluation = evaluate(REQUIRED_ROLES.map((role) => record({
    role, name: NAMES[role], path: PATHS[role], status: 'unsigned'
  })));
  assert.equal(signatureGateState(evaluation).status, 'fail');
});

test('a signature without a timestamp is not a signature for release purposes', () => {
  const check = validateSignatureRecord(record({ timestamp: { status: 'missing', authority: TIMESTAMP_AUTHORITY, time: null } }));
  assert.equal(check.ok, false);
  assert.ok(check.errors.includes('timestamp'));
});

test('a record that omits the signer identity cannot be read as valid', () => {
  const check = validateSignatureRecord(record({ signer: null }));
  assert.equal(check.ok, false);
  assert.ok(check.errors.includes('signer'));
  for (const field of ['name', 'path', 'role', 'sha256', 'status', 'digestAlgorithm', 'format']) {
    assert.equal(validateSignatureRecord(record({ [field]: '' })).ok, false, `${field} must be required`);
  }
  assert.equal(validateSignatureRecord(record({ digestAlgorithm: 'SHA1' })).ok, false, 'SHA-1 is not accepted');
  assert.equal(validateSignatureRecord(null).ok, false);
});

test('no record at all is not-run, never a pass and never a fail', () => {
  const evaluation = evaluateSignatureEvidence(null, []);
  assert.equal(evaluation.present, false);
  assert.equal(evaluation.verified, false);
  assert.equal(signatureGateState(evaluation).status, 'not-run');
  assert.equal(signatureGateState(evaluation).detail, 'no Authenticode verification record in this checkout');
});

test('the signer identity comes from the verified record, not from the caller', () => {
  const identity = signatureIdentity(evaluate());
  assert.equal(identity.subject, 'CN=Shavin Calendar, O=Shavin');
  assert.equal(identity.thumbprintSha256, THUMBPRINT);
  assert.equal(identity.timestamp, '2026-12-30T10:00:00Z');
  assert.equal(signatureIdentity(evaluateSignatureEvidence(null, [])), null);
});

test('the -unsigned suffix follows verification only', () => {
  assert.equal(signingStatusLabel('developer-preview', false), 'developer-preview-unsigned');
  assert.equal(signingStatusLabel('developer-preview-unsigned', false), 'developer-preview-unsigned');
  assert.equal(signingStatusLabel('developer-preview-unsigned', true), 'developer-preview');
  assert.equal(signingStatusLabel('stable', true), 'stable');
});

test('the signing module stays pure: no filesystem, network, DOM, clock or logging', () => {
  const source = readText(path.join(ROOT, 'src', 'ShavinCalendar.App', 'Web', 'js', 'core', 'signing.js'));
  for (const token of ['fetch(', 'XMLHttpRequest', 'localStorage', 'document.', 'window.',
    'console.', 'node:', 'Date.now(', 'new Date(', 'Math.random(', 'process.', 'child_process']) {
    assert.equal(source.includes(token), false, `signing.js must not use ${token}`);
  }
});

// ---------------------------------------------------------------------------
// Release gate integration: a claim is not a signature, and adding a signing
// step does not make a build Stable.
// ---------------------------------------------------------------------------

function fullSnapshot(signing) {
  const suites = {};
  for (const key of SUITE_KEYS) suites[key] = { status: 'pass', passed: 10, failed: 0 };
  const windows = [];
  for (const scenario of ['runtime', 'dpi', 'multi-monitor', 'reminders', 'installer', 'accessibility', 'backup-restore', 'performance']) {
    for (const os of ['Windows 10 22H2', 'Windows 11 Pro 24H2']) {
      windows.push({
        os, build: '26100.2314', architecture: 'x64', webView2: '141.0.3537.57',
        dpiScales: [100, 125], scenario, result: 'pass',
        evidence: 'docs/evidence/windows/README_FA.md', testedAt: '2026-12-18T09:00:00Z', commit: COMMIT
      });
    }
  }
  return {
    version: '4.12.0-preview.1',
    commit: COMMIT,
    schemaVersion: 5,
    suites: { commit: COMMIT, suites },
    artifacts: [{ name: 'Setup.exe', declaredSha256: ARTIFACT_SHA, actualSha256: ARTIFACT_SHA, bytes: 10 }],
    signing,
    windowsEvidence: windows,
    holidayDatasets: [{ id: 'ir-official', licenseStatus: 'verified', integrity: 'verified', verifiedYears: [1404] }],
    blockers: [],
    blockersSupplied: true
  };
}

function signingSnapshot(source) {
  return {
    evidence: source,
    measuredArtifacts: measuredFor(source.artifacts),
    requiredRoles: [...REQUIRED_ROLES]
  };
}

test('a hand-written signed claim no longer satisfies the signing gate', () => {
  const report = evaluateReleaseGates(fullSnapshot({ signed: true, verified: true, certificate: 'CN=Shavin Calendar' }));
  const gate = report.gates.find((item) => item.id === 'signing');
  assert.equal(gate.status, 'not-run');
  assert.equal(report.signed, false);
  assert.equal(report.statusLabel, 'release-candidate-unsigned');
});

test('a verified record is the only thing that completes a Stable release', () => {
  const report = evaluateReleaseGates(fullSnapshot(signingSnapshot(evidence())));
  assert.equal(report.gates.find((item) => item.id === 'signing').status, 'pass');
  assert.equal(report.signed, true);
  assert.equal(report.status, 'stable');
  assert.equal(report.statusLabel, 'stable');
  assert.deepEqual(report.reasons, []);
  assert.equal(report.signature.identity.subject, 'CN=Shavin Calendar, O=Shavin');
});

test('a signing step alone never turns a developer preview into Stable', () => {
  const snapshot = fullSnapshot(signingSnapshot(evidence()));
  snapshot.windowsEvidence = [];
  const report = evaluateReleaseGates(snapshot);
  assert.equal(report.gates.find((item) => item.id === 'signing').status, 'pass');
  assert.equal(report.status, 'developer-preview');
  assert.notEqual(report.statusLabel, 'stable');
});

test('the evidence level reports the verified signer and stays NOT RUN without one', () => {
  const signed = evaluateEvidenceLevels({ signing: signingSnapshot(evidence()) });
  const level = signed.find((item) => item.id === 'signing');
  assert.equal(level.status, 'pass');
  assert.match(level.detail, /CN=Shavin Calendar/);
  assert.match(level.detail, /2026-12-30T10:00:00Z/);

  const unsigned = evaluateEvidenceLevels({ signing: { evidence: null } });
  const unsignedLevel = unsigned.find((item) => item.id === 'signing');
  assert.equal(unsignedLevel.status, 'not-run');
  assert.match(unsignedLevel.detail, /no Authenticode verification record/);
});

// ---------------------------------------------------------------------------
// The Python mirror used by the packaging scripts must agree with the JS core.
// ---------------------------------------------------------------------------

function runPython(args) {
  const result = spawnSync('python3', args, { cwd: ROOT, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout.trim());
}

function runPythonText(args) {
  const result = spawnSync('python3', args, { cwd: ROOT, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

test('the Python packaging mirror agrees with the JS rules', () => {
  const work = mkdtempSync(path.join(tmpdir(), 'shavin-signing-'));
  try {
    const paths = {};
    for (const role of REQUIRED_ROLES) {
      const relative = PATHS[role];
      const absolute = path.join(work, relative);
      mkdirSync(path.dirname(absolute), { recursive: true });
      writeFileSync(absolute, `bytes for ${role}`);
      paths[relative] = createHash('sha256').update(readFileSync(absolute)).digest('hex');
    }
    const source = evidence();
    source.artifacts = REQUIRED_ROLES.map((role) => record({
      role, name: NAMES[role], path: PATHS[role], sha256: paths[PATHS[role]]
    }));
    const evidenceFile = path.join(work, 'signature-verification.json');
    writeFileSync(evidenceFile, JSON.stringify(source, null, 2));

    const script = `import json, sys; sys.path.insert(0, "scripts"); import release_signing as rs; from pathlib import Path; print(json.dumps(rs.signature_state(Path(sys.argv[1]), "developer-preview", Path(sys.argv[2]))))`;
    const good = runPython(['-c', script, evidenceFile, work]);
    assert.equal(good.verified, true);
    assert.equal(good.status, 'developer-preview');
    assert.equal(good.signature.verified, true);
    assert.equal(good.signature.certificate.subject, 'CN=Shavin Calendar, O=Shavin');
    assert.equal(good.signature.artifacts.length, REQUIRED_ROLES.length);

    // A record whose bytes changed is unsigned in Python as well.
    writeFileSync(path.join(work, PATHS.app), 'different bytes');
    const stale = runPython(['-c', script, evidenceFile, work]);
    assert.equal(stale.verified, false);
    assert.equal(stale.status, 'developer-preview-unsigned');
    assert.equal(stale.signature.verified, false);

    // No record at all keeps the label honest.
    const absent = runPython(['-c', script, path.join(work, 'absent.json'), work]);
    assert.equal(absent.present, false);
    assert.equal(absent.verified, false);
    assert.equal(absent.status, 'developer-preview-unsigned');

    // Both implementations must agree on the suffix rule.
    for (const [base, verified] of [['developer-preview', false], ['developer-preview-unsigned', true], ['stable', true], ['release-candidate', true]]) {
      const mirrored = runPythonText([
        '-c',
        'import sys; sys.path.insert(0, "scripts"); import release_signing as rs; print(rs.signature_labels(sys.argv[1], sys.argv[2] == "true")["status"])',
        base,
        String(verified)
      ]);
      assert.equal(mirrored, signingStatusLabel(base, verified), `${base}/${verified} must agree`);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Fail-closed strict gating through the real CLI.
// ---------------------------------------------------------------------------

function cliEnvironment(env) {
  const entries = Object.entries({ ...process.env, ...env });
  return Object.fromEntries(entries.filter(([, value]) => value !== undefined));
}

test('strict packaging fails when signing is required and no record exists', () => {
  const result = spawnSync(process.execPath, [CLI, '--strict', '--require-signing', '--json', '--no-write'], {
    cwd: ROOT, encoding: 'utf8', env: cliEnvironment({ AUTHENTICODE_PFX_BASE64: '', AUTHENTICODE_PFX_PASSWORD: '' })
  });
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /signing is required/);
  const report = JSON.parse(result.stdout);
  assert.equal(report.signing.required, true);
  assert.equal(report.signing.verified, false);
  assert.equal(report.gates.find((gate) => gate.id === 'signing').status, 'not-run');
  assert.equal(report.statusLabel, 'developer-preview-unsigned');
});

test('the current checkout is reported as an unsigned developer preview', () => {
  const result = spawnSync(process.execPath, [CLI, '--json', '--no-write'], {
    cwd: ROOT, encoding: 'utf8', env: cliEnvironment({ AUTHENTICODE_PFX_BASE64: '', AUTHENTICODE_PFX_PASSWORD: '' })
  });
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.signing.present, false);
  assert.equal(report.signing.required, false);
  assert.equal(report.signing.request.action, 'skip');
  assert.equal(report.signing.request.reason, 'secrets-missing');
  assert.equal(report.gates.find((gate) => gate.id === 'signing').status, 'not-run');
  assert.equal(report.consistency.every((check) => check.ok), true, JSON.stringify(report.consistency));
  assert.equal(report.statusLabel, 'developer-preview-unsigned');
});

test('a packaging run without a certificate still passes the unsigned preview gate', () => {
  const work = stagedWorkDir('.signing-preview-');
  try {
    const publishDir = path.join(work, 'publish');
    mkdirSync(publishDir, { recursive: true });
    const names = {
      app: 'ShavinCalendar.exe',
      'app-assembly': 'ShavinCalendar.dll',
      'core-assembly': 'ShavinCalendar.Core.dll',
      setup: 'ShavinCalendar-Setup.exe'
    };
    const records = REQUIRED_ROLES.map((role) => {
      const file = path.join(publishDir, names[role]);
      writeFileSync(file, `published ${role}`);
      return {
        format: SIGNATURE_EVIDENCE_FORMAT,
        version: SIGNATURE_EVIDENCE_VERSION,
        role,
        name: names[role],
        path: path.relative(ROOT, file).split(path.sep).join('/'),
        sha256: createHash('sha256').update(readFileSync(file)).digest('hex'),
        status: 'unsigned',
        digestAlgorithm: SIGNATURE_DIGEST_ALGORITHM
      };
    });
    const evidenceFile = path.join(work, 'signature-verification.json');
    writeFileSync(evidenceFile, JSON.stringify(evidence({
      certificateConfigured: false,
      reason: 'secrets-missing',
      artifacts: records
    }), null, 2));

    const result = spawnSync(process.execPath, [
      CLI, '--json', '--no-write', '--signature', evidenceFile
    ], { cwd: ROOT, encoding: 'utf8', env: cliEnvironment({ AUTHENTICODE_PFX_BASE64: '', AUTHENTICODE_PFX_PASSWORD: '' }) });
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.signing.present, true);
    assert.equal(report.signing.verified, false);
    assert.equal(report.gates.find((gate) => gate.id === 'signing').status, 'not-run');
    assert.equal(report.statusLabel, 'developer-preview-unsigned');

    // The same record is still refused when the release declares signing as required.
    const required = spawnSync(process.execPath, [
      CLI, '--strict', '--require-signing', '--json', '--no-write', '--signature', evidenceFile
    ], { cwd: ROOT, encoding: 'utf8', env: cliEnvironment({ AUTHENTICODE_PFX_BASE64: '', AUTHENTICODE_PFX_PASSWORD: '' }) });
    assert.equal(required.status, 1);
    assert.match(required.stderr, /signing is required/);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test('the collector verifies the record against the bytes on disk', () => {
  const work = stagedWorkDir('.signing-test-');
  try {
    const publishDir = path.join(work, 'publish');
    mkdirSync(publishDir, { recursive: true });
    const files = {
      'app': path.join(publishDir, 'ShavinCalendar.exe'),
      'app-assembly': path.join(publishDir, 'ShavinCalendar.dll'),
      'core-assembly': path.join(publishDir, 'ShavinCalendar.Core.dll'),
      'setup': path.join(publishDir, 'ShavinCalendar-Setup.exe')
    };
    const records = [];
    for (const role of REQUIRED_ROLES) {
      writeFileSync(files[role], `published ${role}`);
      records.push(record({
        role,
        name: path.basename(files[role]),
        path: path.relative(ROOT, files[role]).split(path.sep).join('/'),
        sha256: createHash('sha256').update(readFileSync(files[role])).digest('hex')
      }));
    }
    const evidenceFile = path.join(work, 'signature-verification.json');
    writeFileSync(evidenceFile, JSON.stringify(evidence({ artifacts: records }), null, 2));

    const result = spawnSync(process.execPath, [
      CLI, '--json', '--no-write', '--signature', evidenceFile
    ], { cwd: ROOT, encoding: 'utf8', env: cliEnvironment({ AUTHENTICODE_PFX_BASE64: '', AUTHENTICODE_PFX_PASSWORD: '' }) });
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.signing.present, true);
    assert.equal(report.signing.verified, true);
    assert.equal(report.signed, true);
    assert.equal(report.gates.find((gate) => gate.id === 'signing').status, 'pass');
    assert.equal(report.signing.identity.subject, 'CN=Shavin Calendar, O=Shavin');
    assert.equal(report.signing.artifacts.every((item) => item.measured), true);

    // New bytes without a new record are not a signed build any more.
    writeFileSync(files.app, 'tampered');
    const stale = spawnSync(process.execPath, [
      CLI, '--json', '--no-write', '--signature', evidenceFile
    ], { cwd: ROOT, encoding: 'utf8', env: cliEnvironment({ AUTHENTICODE_PFX_BASE64: '', AUTHENTICODE_PFX_PASSWORD: '' }) });
    assert.equal(stale.status, 0, stale.stderr);
    const staleReport = JSON.parse(stale.stdout);
    assert.equal(staleReport.signing.verified, false);
    assert.equal(staleReport.gates.find((gate) => gate.id === 'signing').status, 'fail');
    assert.equal(staleReport.signed, false);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Static contract: the Windows step and the workflow wiring (NOT RUN here).
// ---------------------------------------------------------------------------

test('the signing step is part of the release policy and nothing else', () => {
  const source = readText(SIGNING_SCRIPT);
  for (const expected of [
    'signtool', 'sign', '/fd', '/tr', '/td',
    'verify /pa /all',
    SIGNING_SECRETS.pfxBase64, SIGNING_SECRETS.pfxPassword,
    'RUNNER_TEMP', 'finally', 'Remove-Item', 'RequireSigning',
    SIGNATURE_EVIDENCE_FORMAT, 'Get-AuthenticodeSignature', 'Get-FileHash'
  ]) {
    assert.ok(source.includes(expected), `the signing script must use ${expected}`);
  }
  // The skip path writes an honest unsigned record instead of a failure.
  assert.ok(source.includes('certificateConfigured = $Configured'));
  assert.ok(source.includes("status = 'unsigned'"));
  // The passphrase never becomes a child-process argument.
  assert.equal(/\/f \$pfxPath \/p \$pfxPassword/.test(source), false);
  assert.ok(source.includes('/sha1 $importedThumbprint'));
  // The passphrase is never written to a file or printed.
  assert.equal(/Write-(Output|Host).*\$pfxPassword/.test(source), false);
  assert.equal(/Set-Content.*\$pfxPassword/.test(source), false);
  assert.equal(/\$pfxPassword\s*\|\s*Out-File/.test(source), false);
  assert.match(source, /Remove-Item -Path \$pfxPath -Force/);
  assert.match(source, /exit 1/);
});

test('only the protected release packaging job can read the signing secrets', () => {
  const release = readText(WORKFLOW);
  assert.match(release, /^permissions:\n  contents: read$/m, 'the workflow keeps read-only contents permission');
  assert.match(release, /environment: release-signing/, 'the package job must run in the protected environment');
  assert.equal((release.match(/\$\{\{\s*secrets\./g) || []).length, 2, 'exactly the two signing secrets are read');
  assert.ok(release.includes(`secrets.${SIGNING_SECRETS.pfxBase64}`));
  assert.ok(release.includes(`secrets.${SIGNING_SECRETS.pfxPassword}`));
  assert.ok(release.includes('Invoke-AuthenticodeSigning.ps1'));

  for (const file of [PR_WORKFLOW, NIGHTLY_WORKFLOW]) {
    const source = readFileSync(file, 'utf8');
    assert.equal(/\$\{\{\s*secrets\./.test(source), false, `${path.basename(file)} must not read secrets`);
    assert.equal(source.includes('Invoke-AuthenticodeSigning'), false, `${path.basename(file)} must not sign`);
    assert.equal(source.includes('AUTHENTICODE_PFX'), false, `${path.basename(file)} must not mention the certificate`);
  }
});

test('signing runs after validation and before the checksums are finalised', () => {
  const release = readText(WORKFLOW);
  const index = (needle) => {
    const position = release.indexOf(needle);
    assert.notEqual(position, -1, `the workflow must contain ${needle}`);
    return position;
  };
  const validate = index('uses: ./.github/workflows/nightly-validation.yml');
  const installer = index('makensis.exe');
  const signing = index('Invoke-AuthenticodeSigning.ps1');
  const portable = index('scripts/make_portable.py');
  const manifest = index('scripts/make_manifest.py');
  const gate = index('release-gate.mjs --strict');
  assert.ok(validate < installer && installer < signing, 'signing must follow the validated installer build');
  assert.ok(signing < portable && signing < manifest && signing < gate,
    'the manifest and the checksums must be written from the signed bytes');
  assert.equal(release.includes('continue-on-error'), false, 'a signing failure must fail the job');
  assert.ok(release.includes('artifacts/signing/signature-verification.json'), 'the verification record is uploaded');
  assert.ok(release.includes('NOT SIGNED'), 'the packaging summary must state the signing result');
});

test('the manifest derives the signature instead of asserting it', () => {
  const source = readText(MANIFEST_SCRIPT);
  assert.ok(source.includes('release_signing'), 'make_manifest.py reads the verification record');
  assert.ok(source.includes('SIGNED'), 'the manifest writes a derived signed value');
  assert.equal(/"signed":\s*False/.test(source), false, 'the manifest must not hard-code signed: false');
  const mirror = readText(RELEASE_SIGNING_PY);
  assert.ok(mirror.includes(SIGNATURE_EVIDENCE_FORMAT));
  assert.ok(mirror.includes('artifacts') && mirror.includes('signature-verification.json'),
    'the mirror reads the documented evidence path');
  assert.equal(SIGNATURE_EVIDENCE_PATH, 'artifacts/signing/signature-verification.json');
});

test('the signing document names the secrets, the policy and the NOT RUN state', () => {
  const doc = readText(DOC);
  for (const expected of [
    SIGNING_SECRETS.pfxBase64, SIGNING_SECRETS.pfxPassword, 'release-signing',
    'signtool verify', TIMESTAMP_AUTHORITY, SIGNATURE_EVIDENCE_PATH, 'NOT RUN', 'developer-preview-unsigned'
  ]) {
    assert.ok(doc.includes(expected), `docs/SIGNING_FA.md must name ${expected}`);
  }
  assert.equal(/BEGIN (RSA |EC |)PRIVATE KEY/.test(doc), false, 'no key material belongs in the repository');
});
