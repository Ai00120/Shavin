#!/usr/bin/env node
// Release gate collector (P8-08 / REL-02, HOL-01).
//
// Reads what the checkout can actually prove — artifact bytes, the declared
// manifest, holiday dataset metadata, Windows evidence records, suite results
// and the open blocker list — and hands the snapshot to the pure evaluator in
// js/core/release-gate.js.  It writes docs/evidence/release-gate.json and never
// upgrades a missing record to a pass: a checkout without artifacts, without
// Windows evidence and without a signature reports developer-preview-unsigned.
//
// Usage:
//   node scripts/release-gate.mjs [--json] [--strict] [--no-write] [--markdown]
//     [--require-signing]
//     [--manifest <path>] [--sums <path>] [--windows-dir <path>]
//     [--installer-lifecycle <path>] [--suites <path>] [--blockers <path>]
//     [--signature <path>] [--out <path>]
//
// `--strict` is the packaging check: it exits non-zero when a declared artifact
// is missing or its SHA-256 does not match, when a release label disagrees with
// the evaluated status, or when signing was requested for this packaging run
// (--require-signing, SHV_REQUIRE_SIGNING=1 or `Signing required: yes` in
// VERSION.txt) and the signature did not verify.  Without it the script only
// reports.  A signature is never taken from a claim: the value comes from the
// `signtool verify` record in artifacts/signing/signature-verification.json,
// matched against the SHA-256 of the bytes on disk (SHV-17).
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  evaluateReleaseGates,
  evaluateEvidenceLevels,
  normalizeInstallerLifecycleReport,
  verifyChecksumInventory,
  normalizeBlockers
} from '../src/ShavinCalendar.App/Web/js/core/release-gate.js';
import { integrityState } from '../src/ShavinCalendar.App/Web/js/core/holidays.js';
import { SCHEMA_VERSION } from '../src/ShavinCalendar.App/Web/js/core/storage.js';
import {
  REQUIRED_ROLES,
  SIGNATURE_EVIDENCE_FORMAT,
  SIGNATURE_EVIDENCE_PATH,
  planSigning
} from '../src/ShavinCalendar.App/Web/js/core/signing.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_OUT = path.join(ROOT, 'docs', 'evidence', 'release-gate.json');

function parseArgs(argv) {
  const options = {
    json: false,
    strict: false,
    write: true,
    markdown: false,
    requireSigning: process.env.SHV_REQUIRE_SIGNING === '1',
    manifest: path.join(ROOT, 'docs', 'RELEASE_MANIFEST.json'),
    sums: path.join(ROOT, 'SHA256SUMS.txt'),
    windowsDir: path.join(ROOT, 'docs', 'evidence', 'windows'),
    installerLifecycle: path.join(ROOT, 'artifacts', 'installer-lifecycle', 'report.json'),
    suites: path.join(ROOT, 'docs', 'evidence', 'suites.json'),
    blockers: path.join(ROOT, 'docs', 'RELEASE_BLOCKERS.json'),
    signature: path.join(ROOT, ...SIGNATURE_EVIDENCE_PATH.split('/')),
    out: DEFAULT_OUT
  };
  const valued = new Set([
    'manifest', 'sums', 'windows-dir', 'installer-lifecycle', 'suites', 'blockers', 'signature', 'out'
  ]);
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--json') options.json = true;
    else if (argument === '--strict') options.strict = true;
    else if (argument === '--no-write') options.write = false;
    else if (argument === '--markdown') options.markdown = true;
    else if (argument === '--require-signing') options.requireSigning = true;
    else if (argument === '--help' || argument === '-h') options.help = true;
    else if (argument.startsWith('--') && valued.has(argument.slice(2))) {
      const value = argv[index + 1];
      if (!value) throw new Error(`missing value for ${argument}`);
      const key = argument.slice(2).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
      options[key] = path.resolve(process.cwd(), value);
      index += 1;
    } else {
      throw new Error(`unknown argument: ${argument}`);
    }
  }
  return options;
}

function readJson(file) {
  try {
    // Windows PowerShell 5.1 writes UTF-8 with a BOM; JSON.parse rejects it.
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

function sha256(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function toolVersion(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8' });
  return result.status === 0 ? result.stdout.trim() : null;
}

function currentCommit() {
  const result = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' });
  if (result.status === 0 && result.stdout.trim()) return result.stdout.trim();
  return process.env.GITHUB_SHA || null;
}

function readVersionFile() {
  try {
    const raw = fs.readFileSync(path.join(ROOT, 'VERSION.txt'), 'utf8');
    const field = (name) => {
      const match = raw.match(new RegExp(`^${name}:\\s*(.+)$`, 'm'));
      return match ? match[1].trim() : null;
    };
    return {
      version: field('Version'),
      status: field('Status'),
      signed: field('Authenticode signed'),
      signingRequired: field('Signing required')
    };
  } catch {
    return { version: null, status: null, signed: null, signingRequired: null };
  }
}

function resolveArtifact(name, manifestDir) {
  const candidates = [
    path.join(ROOT, 'artifacts', 'installer', name),
    path.join(ROOT, 'artifacts', name),
    path.join(ROOT, 'dist', name),
    path.join(manifestDir, name),
    path.join(ROOT, name)
  ];
  return candidates.find((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile()) || null;
}

function collectArtifacts(manifest, manifestDir) {
  const declared = manifest?.artifacts && typeof manifest.artifacts === 'object' ? manifest.artifacts : {};
  return Object.entries(declared)
    .filter(([, value]) => value && typeof value === 'object' && typeof value.name === 'string')
    .map(([key, value]) => {
      const file = resolveArtifact(value.name, manifestDir);
      return {
        key,
        name: value.name,
        path: file ? path.relative(ROOT, file) : null,
        exists: Boolean(file),
        bytes: file ? fs.statSync(file).size : null,
        declaredBytes: Number.isFinite(value.bytes) ? value.bytes : null,
        declaredSha256: typeof value.sha256 === 'string' ? value.sha256 : null,
        actualSha256: file ? sha256(file) : null
      };
    });
}

function parseChecksumFile(file) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => {
      const match = line.match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/);
      return match ? { sha256: match[1].toLowerCase(), name: path.basename(match[2].trim()) } : null;
    })
    .filter(Boolean);
}

function collectWindowsEvidence(directory) {
  if (!fs.existsSync(directory)) return { records: [], files: [], problems: [] };
  const files = fs.readdirSync(directory)
    .filter((name) => name.toLowerCase().endsWith('.json'))
    .filter((name) => name.toUpperCase() !== 'TEMPLATE.JSON')
    .sort();
  const records = [];
  const problems = [];
  for (const name of files) {
    const parsed = readJson(path.join(directory, name));
    if (!parsed) {
      problems.push({ file: name, errors: ['unreadable'] });
      continue;
    }
    const items = Array.isArray(parsed) ? parsed : [parsed];
    for (const item of items) {
      const record = { ...item, file: name };
      // The referenced screenshot/log/video must exist, otherwise the record is
      // a claim without evidence and the evaluator drops it.
      const reference = typeof item?.evidence === 'string' ? item.evidence.trim() : '';
      if (reference) {
        const candidates = [path.resolve(ROOT, reference), path.resolve(directory, reference)];
        if (!candidates.some((candidate) => fs.existsSync(candidate))) {
          problems.push({ file: name, errors: ['evidence-file-missing'] });
          continue;
        }
      }
      records.push(record);
    }
  }
  return { records, files, problems };
}

function collectHolidayDatasets() {
  const directory = path.join(ROOT, 'src', 'ShavinCalendar.App', 'Web', 'data', 'holidays');
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory)
    .filter((name) => name.toLowerCase().endsWith('.json'))
    .sort()
    .map((name) => {
      const dataset = readJson(path.join(directory, name));
      return {
        file: name,
        id: dataset?.id || name.replace(/\.json$/i, ''),
        licenseStatus: dataset?.licenseStatus || 'unknown',
        version: dataset?.version || null,
        effectiveYears: Array.isArray(dataset?.effectiveYears) ? dataset.effectiveYears : null,
        verifiedYears: Array.isArray(dataset?.verifiedYears) ? dataset.verifiedYears : null,
        integrity: dataset ? integrityState(dataset) : 'missing'
      };
    });
}

function consistencyChecks({ evaluated, versionFile, manifest, checksumLines, artifacts }) {
  const checks = [];
  const add = (id, ok, detail) => checks.push({ id, ok, detail });
  add(
    'version-file-label',
    versionFile.status === evaluated.statusLabel,
    `VERSION.txt says ${versionFile.status || 'nothing'}, the gates say ${evaluated.statusLabel}`
  );
  add(
    'manifest-label',
    manifest?.status === evaluated.statusLabel,
    `manifest says ${manifest?.status || 'nothing'}, the gates say ${evaluated.statusLabel}`
  );
  add(
    'manifest-signature',
    (manifest?.signed === true) === evaluated.signed,
    `manifest signed=${manifest?.signed}, the gates see signed=${evaluated.signed}`
  );
  add(
    'version-file-signature',
    (versionFile.signed === 'yes') === evaluated.signed,
    `VERSION.txt says Authenticode signed: ${versionFile.signed || 'nothing'}, the gates see signed=${evaluated.signed}`
  );
  const manifestByName = new Map(artifacts.map((item) => [item.name, item.declaredSha256]));
  const disagreements = checksumLines
    .filter((line) => manifestByName.has(line.name))
    .filter((line) => manifestByName.get(line.name)?.toLowerCase() !== line.sha256);
  add(
    'checksum-inventory',
    disagreements.length === 0,
    disagreements.length
      ? `SHA256SUMS disagrees with the manifest for ${disagreements.map((line) => line.name).join(', ')}`
      : `${checksumLines.length} declared checksum line(s) agree with the manifest`
  );
  return checks;
}

function collectSuites(file, commit) {
  const raw = readJson(file);
  if (!raw) return null;
  return { ...raw, commit: raw.commit || commit || null };
}

function readBlockers(file) {
  const raw = readJson(file);
  if (!raw || !Array.isArray(raw.blockers)) return { supplied: false, declaredAt: null, blockers: [] };
  return {
    supplied: true,
    declaredAt: typeof raw.declaredAt === 'string' ? raw.declaredAt : null,
    declaredBy: typeof raw.declaredBy === 'string' ? raw.declaredBy : null,
    blockers: normalizeBlockers(raw.blockers)
  };
}

function formatReport(report) {
  const lines = [];
  lines.push(`Shavin Calendar release gate — ${report.version || 'unknown version'}`);
  lines.push(`commit ${report.commit || 'unknown'} · generated ${report.generatedAt} · schema v${report.schemaVersion ?? '?'}`);
  lines.push('');
  for (const gate of report.gates) {
    lines.push(`  [${gate.status.padEnd(7)}] ${gate.id.padEnd(24)} ${gate.detail}`);
  }
  lines.push('');
  lines.push('Evidence levels (each from its own record):');
  for (const level of report.evidenceLevels) {
    lines.push(`  [${level.status.padEnd(7)}] ${level.id.padEnd(24)} ${level.detail}`);
  }
  lines.push('');
  lines.push(`Signature: ${report.signing.verified
    ? `verified${report.signing.identity?.subject ? ` by ${report.signing.identity.subject}` : ''}`
    : report.signing.present ? `NOT verified (${report.signing.problems.join(', ')})` : 'none (unsigned build)'}`);
  lines.push(`Signing request: ${report.signing.request.action} (${report.signing.request.reason})`);
  lines.push('');
  lines.push(`Status: ${report.statusLabel}`);
  if (report.reasons.length) {
    lines.push('Not stable because:');
    for (const reason of report.reasons) lines.push(`  - ${reason.id} (${reason.status}, ${reason.level})`);
  }
  if (report.consistency.some((check) => !check.ok)) {
    lines.push('Consistency:');
    for (const check of report.consistency.filter((item) => !item.ok)) lines.push(`  - ${check.id}: ${check.detail}`);
  }
  return lines.join('\n');
}

function formatMarkdown(report) {
  const lines = [];
  lines.push('### Evidence levels');
  lines.push('');
  lines.push('| Level | Status | What it proves | Measured |');
  lines.push('|---|---|---|---|');
  for (const level of report.evidenceLevels) {
    lines.push(`| \`${level.id}\` | ${level.status.toUpperCase()} | ${level.proves} | ${level.detail} |`);
  }
  lines.push('');
  lines.push(`Release status: \`${report.statusLabel}\` (schema v${report.schemaVersion ?? '?'}, commit \`${report.commit || 'unknown'}\`).`);
  lines.push('');
  lines.push('A passing installer lifecycle level is file-transaction evidence only: it does not');
  lines.push('include a launched WPF/WebView2 window, an interactive UI review, a signature or the');
  lines.push('manual Windows 10/11 matrix, which stay `NOT RUN` until their own records exist.');
  return lines.join('\n');
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1, 25).join('\n'));
    return 0;
  }

  const commit = currentCommit();
  const versionFile = readVersionFile();
  const manifest = readJson(options.manifest);
  const manifestDir = path.dirname(options.manifest);
  const artifacts = collectArtifacts(manifest, manifestDir);
  const checksumLines = parseChecksumFile(options.sums);
  const declared = checksumLines.length
    ? checksumLines
    : artifacts.map((item) => ({ name: item.name, sha256: item.declaredSha256 }));
  const inventory = verifyChecksumInventory(
    declared,
    artifacts.map((item) => ({ name: item.name, sha256: item.actualSha256, bytes: item.bytes }))
  );
  const windows = collectWindowsEvidence(options.windowsDir);
  const holidayDatasets = collectHolidayDatasets();
  const suites = collectSuites(options.suites, commit);
  const blockers = readBlockers(options.blockers);
  const installerLifecycleRaw = readJson(options.installerLifecycle);
  const installerLifecycle = normalizeInstallerLifecycleReport(installerLifecycleRaw);
  const signatureEvidence = collectSignatureEvidence(options.signature);
  const signing = collectSigning(signatureEvidence);

  const evaluated = evaluateReleaseGates({
    version: versionFile.version || manifest?.version || null,
    commit,
    schemaVersion: SCHEMA_VERSION,
    artifacts,
    signing,
    windowsEvidence: windows.records,
    holidayDatasets,
    suites,
    blockers: blockers.blockers,
    blockersSupplied: blockers.supplied
  });
  const evidenceLevels = evaluateEvidenceLevels({
    installerLifecycle: installerLifecycleRaw,
    windowsEvidence: windows.records,
    signing
  });

  const signingRequired = options.requireSigning || /^yes$/i.test(versionFile.signingRequired || '');
  const signingPlan = planSigning({
    pfxBase64: process.env.AUTHENTICODE_PFX_BASE64 ? 'present' : '',
    pfxPassword: process.env.AUTHENTICODE_PFX_PASSWORD ? 'present' : '',
    required: signingRequired,
    environment: process.env.SHV_SIGNING_ENVIRONMENT || ''
  });
  const consistency = consistencyChecks({ evaluated, versionFile, manifest, checksumLines, artifacts });
  const report = {
    product: 'Shavin Calendar',
    version: evaluated.version,
    generatedAt: new Date().toISOString(),
    commit,
    schemaVersion: evaluated.schemaVersion,
    status: evaluated.status,
    statusLabel: evaluated.statusLabel,
    signed: evaluated.signed,
    environment: {
      os: `${process.platform} ${process.arch}`,
      node: process.version,
      dotnetSdk: toolVersion('dotnet', ['--version']),
      windowsRuntime: windows.records.length > 0,
      installerLifecycleReport: fs.existsSync(options.installerLifecycle)
    },
    gates: evaluated.gates,
    evidenceLevels,
    installerLifecycle: {
      path: path.relative(ROOT, options.installerLifecycle),
      present: Boolean(installerLifecycleRaw),
      result: installerLifecycle.result,
      problems: installerLifecycle.problems,
      scenarios: installerLifecycle.scenarios,
      tally: installerLifecycle.tally,
      isolation: installerLifecycle.isolation
    },
    tally: evaluated.tally,
    reasons: evaluated.reasons,
    blockers: { supplied: blockers.supplied, declaredAt: blockers.declaredAt, declaredBy: blockers.declaredBy, entries: evaluated.blockers },
    artifacts,
    checksumInventory: inventory,
    windowsEvidence: {
      files: windows.files,
      records: windows.records.length,
      invalid: [...windows.problems, ...evaluated.invalidWindowsEvidence]
    },
    signing: {
      evidencePath: signatureEvidence.file,
      present: Boolean(signatureEvidence.raw),
      required: signingRequired,
      request: { action: signingPlan.action, reason: signingPlan.reason, detail: signingPlan.detail },
      verified: evaluated.signed,
      identity: evaluated.signature?.identity || null,
      artifacts: (signatureEvidence.raw?.artifacts || []).map((item) => ({
        role: typeof item?.role === 'string' ? item.role : null,
        name: typeof item?.name === 'string' ? item.name : null,
        path: typeof item?.path === 'string' ? item.path : null,
        status: typeof item?.status === 'string' ? item.status : null,
        measured: (signatureEvidence.measured.find((entry) => entry.path === item?.path)?.sha256 ?? null) !== null
      })),
      problems: evaluated.signature?.problems || []
    },
    holidayDatasets,
    suiteEvidence: evaluated.suiteEvidence,
    consistency
  };

  if (options.write) {
    fs.mkdirSync(path.dirname(options.out), { recursive: true });
    fs.writeFileSync(options.out, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  }

  if (options.json) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  else if (options.markdown) process.stdout.write(`${formatMarkdown(report)}\n`);
  else process.stdout.write(`${formatReport(report)}\n`);

  const labelBroken = consistency.some((check) => !check.ok);
  if (options.strict) {
    const artifactGate = evaluated.gates.find((gate) => gate.id === 'artifacts-checksums');
    const signingGate = evaluated.gates.find((gate) => gate.id === 'signing');
    const problems = [];
    if (artifactGate.status !== 'pass') problems.push(`artifacts-checksums is ${artifactGate.status}: ${artifactGate.detail}`);
    if (labelBroken) problems.push('release labels disagree with the evaluated status');
    // Fail closed: a release that declares a signature must not be produced
    // without a verified one, whatever the reason (missing secret, incomplete
    // secret, wrong passphrase, expired certificate, failed verification).
    if (signingRequired && signingGate.status !== 'pass') {
      problems.push(`signing is required but the signature gate is ${signingGate.status}: ${signingGate.detail}`);
    }
    if (problems.length) {
      for (const problem of problems) process.stderr.write(`strict: ${problem}\n`);
      return 1;
    }
  }
  return 0;
}

// The signature is read from the verification record, never from the manifest.
// Every recorded path is re-hashed here, so a record that was written for other
// bytes cannot describe the artifacts this run would ship.
function collectSignatureEvidence(file) {
  const raw = readJson(file);
  const declared = raw && raw.format === SIGNATURE_EVIDENCE_FORMAT && Array.isArray(raw.artifacts)
    ? raw.artifacts
    : [];
  const measured = [...new Set(
    declared
      .map((item) => (typeof item?.path === 'string' ? item.path.trim() : ''))
      .filter(Boolean)
  )].map((relative) => {
    const absolute = path.resolve(ROOT, relative);
    const inside = absolute.startsWith(`${ROOT}${path.sep}`);
    const sha256Value = inside && fs.existsSync(absolute) && fs.statSync(absolute).isFile()
      ? sha256(absolute)
      : null;
    return { path: relative, sha256: sha256Value };
  });
  return { raw, measured, file: path.relative(ROOT, file) };
}

function collectSigning(evidenceFile) {
  return {
    signed: false,
    evidence: evidenceFile.raw,
    measuredArtifacts: evidenceFile.measured,
    requiredRoles: [...REQUIRED_ROLES]
  };
}

process.exitCode = main();
