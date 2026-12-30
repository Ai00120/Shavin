// Release gate evaluation (P8-08 / REL-02, REL-01, HOL-01, A11Y-01, PERF-01).
//
// The release label is a decision about evidence, not text an author types.
// Every gate below is derived from a record that has to exist, so a gate with
// no record is `not-run` and a gate with a bad record is `fail`; neither can be
// rounded up to `pass`.  The module is pure (no filesystem, clock, network or
// DOM), which lets the release status be tested without a Windows machine and
// makes the collector (`scripts/release-gate.mjs`) the only thing that reads the
// disk.
import { AUTHORITATIVE_LICENSE_STATUSES } from './holidays.js';

export const RELEASE_STATUSES = Object.freeze(['stable', 'release-candidate', 'developer-preview']);
export const GATE_STATES = Object.freeze(['pass', 'fail', 'not-run', 'partial']);
export const SUITE_KEYS = Object.freeze([
  'javascriptUnit', 'dotnetCore', 'browserIntegration', 'hostBridge'
]);

// One record per executed Windows scenario.  The field list is the minimum a
// reviewer needs to reproduce the run; a record that omits any of it is invalid
// and never counts towards a gate.
export const WINDOWS_EVIDENCE_FIELDS = Object.freeze([
  'os', 'build', 'architecture', 'webView2', 'dpiScales', 'scenario',
  'result', 'evidence', 'testedAt', 'commit'
]);
export const WINDOWS_EVIDENCE_SCENARIOS = Object.freeze([
  'runtime', 'dpi', 'multi-monitor', 'reminders', 'installer',
  'accessibility', 'backup-restore', 'performance'
]);
export const DEFAULT_CLAIMED_WINDOWS_VERSIONS = Object.freeze(['Windows 10', 'Windows 11']);

// `level` is what a gate blocks: `release` gates are required before the build
// may leave developer preview (that is what ADR-012 calls an unsigned RC),
// `stable` gates are additionally required before Stable is claimed.
export const GATE_DEFINITIONS = Object.freeze([
  { id: 'automated-suites', title: 'Automated suites', requirement: 'REL-02', level: 'release' },
  { id: 'windows-runtime', title: 'WPF/WebView2 runtime on Windows', requirement: 'REL-02', level: 'release' },
  { id: 'windows-installer', title: 'Installer lifecycle on Windows', requirement: 'REL-01', level: 'release' },
  { id: 'artifacts-checksums', title: 'Artifact checksums', requirement: 'REL-02', level: 'release' },
  { id: 'open-blockers', title: 'Open P0/P1 blockers', requirement: 'GOV-02', level: 'release' },
  { id: 'windows-accessibility', title: 'Assistive technology on Windows', requirement: 'A11Y-01', level: 'stable' },
  { id: 'windows-backup-restore', title: 'Backup and restore on Windows', requirement: 'DAT-01', level: 'stable' },
  { id: 'windows-performance', title: 'Performance budget on Windows', requirement: 'PERF-01', level: 'stable' },
  { id: 'signing', title: 'Authenticode signature', requirement: 'R-18', level: 'stable' },
  { id: 'holiday-licence', title: 'Holiday dataset licence and integrity', requirement: 'HOL-01', level: 'stable' }
]);

const SCENARIO_GATES = Object.freeze({
  'windows-runtime': ['runtime', 'dpi', 'multi-monitor', 'reminders'],
  'windows-installer': ['installer'],
  'windows-accessibility': ['accessibility'],
  'windows-backup-restore': ['backup-restore'],
  'windows-performance': ['performance']
});

const SHA256_PATTERN = /^[a-f0-9]{64}$/;
const COMMIT_PATTERN = /^[0-9a-f]{7,40}$/;

const isPlainObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const text = (value) => (typeof value === 'string' ? value.trim() : '');
const count = (value) => (Number.isFinite(value) && value >= 0 ? Math.floor(value) : null);

/**
 * A Windows evidence record is only usable when every field a reviewer needs to
 * reproduce the run is present and plausible.  `evidence` is a repository path
 * (screenshot, log or video) that the collector must find on disk.
 */
export function validateWindowsEvidenceRecord(record) {
  if (!isPlainObject(record)) return { ok: false, errors: ['record'] };
  const errors = [];
  for (const field of WINDOWS_EVIDENCE_FIELDS) {
    if (field === 'dpiScales') {
      const scales = record.dpiScales;
      if (!Array.isArray(scales) || scales.length === 0 ||
          !scales.every((value) => Number.isInteger(value) && value >= 100 && value <= 400)) {
        errors.push('dpiScales');
      }
      continue;
    }
    if (!text(record[field])) errors.push(field);
  }
  const os = text(record.os);
  if (os && !DEFAULT_CLAIMED_WINDOWS_VERSIONS.some((family) => os.startsWith(family))) errors.push('os');
  if (text(record.architecture) && text(record.architecture) !== 'x64') errors.push('architecture');
  if (text(record.webView2) && !/\d+\.\d+/.test(text(record.webView2))) errors.push('webView2');
  if (text(record.scenario) && !WINDOWS_EVIDENCE_SCENARIOS.includes(text(record.scenario))) errors.push('scenario');
  if (text(record.result) && !['pass', 'fail'].includes(text(record.result))) errors.push('result');
  if (text(record.testedAt) && Number.isNaN(Date.parse(text(record.testedAt)))) errors.push('testedAt');
  if (text(record.commit) && !COMMIT_PATTERN.test(text(record.commit))) errors.push('commit');
  return { ok: errors.length === 0, errors: [...new Set(errors)] };
}

export function normalizeWindowsEvidence(raw) {
  const records = [];
  const invalid = [];
  for (const item of Array.isArray(raw) ? raw : []) {
    const check = validateWindowsEvidenceRecord(item);
    if (check.ok) {
      records.push({
        os: text(item.os),
        build: text(item.build),
        architecture: text(item.architecture),
        webView2: text(item.webView2),
        dpiScales: [...item.dpiScales],
        scenario: text(item.scenario),
        result: text(item.result),
        evidence: text(item.evidence),
        testedAt: text(item.testedAt),
        commit: text(item.commit)
      });
    } else {
      invalid.push({ errors: check.errors });
    }
  }
  return { records, invalid };
}

function suiteState(entry) {
  if (!isPlainObject(entry)) return 'not-run';
  if (entry.status === 'pass' || entry.status === 'fail') return entry.status;
  if (entry.status === 'not-run' || entry.status === 'skipped') return 'not-run';
  const failed = count(entry.failed);
  const passed = count(entry.passed);
  if (failed !== null && failed > 0) return 'fail';
  if (passed !== null && passed > 0) return 'pass';
  return 'not-run';
}

/**
 * Suite evidence is tied to a commit.  A result recorded for another commit is
 * not evidence for this build, so it is reported as not-run instead of being
 * carried forward.
 */
export function normalizeSuites(raw, commit) {
  const source = isPlainObject(raw) ? raw : {};
  const recordedCommit = text(source.commit);
  const stale = Boolean(recordedCommit && text(commit) && recordedCommit !== text(commit));
  const entries = {};
  for (const key of SUITE_KEYS) {
    const entry = isPlainObject(source.suites) ? source.suites[key] : null;
    entries[key] = stale ? { status: 'not-run', note: 'stale-evidence' } : { ...(isPlainObject(entry) ? entry : {}) };
    entries[key].state = suiteState(entries[key]);
  }
  return { recordedCommit: recordedCommit || null, stale, entries };
}

export function verifyChecksumInventory(declared = [], actual = []) {
  const actualByName = new Map(
    (Array.isArray(actual) ? actual : [])
      .filter((entry) => isPlainObject(entry) && text(entry.name))
      .map((entry) => [text(entry.name), entry])
  );
  return (Array.isArray(declared) ? declared : []).map((entry) => {
    const name = text(entry?.name);
    const declaredSha256 = text(entry?.sha256).toLowerCase();
    const found = actualByName.get(name) || null;
    const actualSha256 = found ? text(found.sha256).toLowerCase() : '';
    let state;
    if (!SHA256_PATTERN.test(declaredSha256) || !SHA256_PATTERN.test(actualSha256)) state = 'missing';
    else if (declaredSha256 !== actualSha256) state = 'mismatch';
    else if (Number.isFinite(entry?.bytes) && Number.isFinite(found?.bytes) && entry.bytes !== found.bytes) state = 'mismatch';
    else state = 'match';
    return { name, state, declaredSha256: declaredSha256 || null, actualSha256: actualSha256 || null };
  });
}

function gate(id, status, detail) {
  const definition = GATE_DEFINITIONS.find((item) => item.id === id);
  return {
    id,
    title: definition.title,
    requirement: definition.requirement,
    level: definition.level,
    status,
    detail
  };
}

function scenarioGate(evidence, scenarios, claimedVersions) {
  const failed = [];
  const uncovered = [];
  for (const scenario of scenarios) {
    const records = evidence.records.filter((record) => record.scenario === scenario);
    if (records.some((record) => record.result === 'fail')) {
      failed.push(scenario);
      continue;
    }
    const missing = claimedVersions.filter(
      (family) => !records.some((record) => record.result === 'pass' && record.os.startsWith(family))
    );
    if (missing.length) uncovered.push(`${scenario} (${missing.join(' + ')})`);
  }
  if (failed.length) return { status: 'fail', detail: `failed on ${failed.join(', ')}` };
  if (uncovered.length) return { status: 'not-run', detail: `no passing record for ${uncovered.join(', ')}` };
  return { status: 'pass', detail: `${scenarios.length} scenario(s) passed on ${claimedVersions.join(', ')}` };
}

function artifactGate(artifacts) {
  const list = (Array.isArray(artifacts) ? artifacts : []).filter((item) => isPlainObject(item));
  if (!list.length) return { status: 'not-run', detail: 'no declared artifact' };
  const missing = list.filter((item) => !SHA256_PATTERN.test(text(item.actualSha256).toLowerCase()));
  const mismatched = list.filter(
    (item) => !missing.includes(item) && text(item.declaredSha256).toLowerCase() !== text(item.actualSha256).toLowerCase()
  );
  if (mismatched.length) return { status: 'fail', detail: `checksum mismatch: ${mismatched.map((item) => item.name).join(', ')}` };
  if (missing.length) return { status: 'fail', detail: `artifact not verifiable: ${missing.map((item) => item.name).join(', ')}` };
  return { status: 'pass', detail: `${list.length} artifact(s) match their declared SHA-256` };
}

function holidayGate(datasets) {
  const list = (Array.isArray(datasets) ? datasets : []).filter((item) => isPlainObject(item));
  if (!list.length) return { status: 'not-run', detail: 'no holiday dataset' };
  const broken = list.filter((item) => text(item.integrity) !== 'verified');
  if (broken.length) return { status: 'fail', detail: `integrity not verified: ${broken.map((item) => item.id).join(', ')}` };
  const unclear = list.filter((item) => !AUTHORITATIVE_LICENSE_STATUSES.includes(text(item.licenseStatus)));
  // A declared year range is rule coverage.  Only a year the dataset lists in
  // `verifiedYears` was checked against its source, so a dataset that declares
  // the field and lists no year cannot satisfy the gate however wide its range.
  const unverified = list.filter((item) => Array.isArray(item.verifiedYears) && item.verifiedYears.length === 0);
  const unverifiedDetail = unverified
    .map((item) => `${item.id} (${Array.isArray(item.effectiveYears) ? item.effectiveYears.join('–') : 'years'})`)
    .join(', ');
  if (unclear.length) {
    const licenceDetail = `licence not cleared: ${unclear.map((item) => `${item.id}=${item.licenseStatus || 'unknown'}`).join(', ')}`;
    return {
      status: 'partial',
      detail: unverified.length ? `${licenceDetail}; no source-verified year: ${unverifiedDetail}` : licenceDetail
    };
  }
  if (unverified.length) {
    return { status: 'partial', detail: `no source-verified year: ${unverifiedDetail}` };
  }
  return { status: 'pass', detail: `${list.length} dataset(s) verified with a cleared licence` };
}

function blockerGate(blockers, supplied) {
  if (!supplied) return { status: 'not-run', detail: 'no blocker list supplied' };
  const open = blockers.filter((item) => !item.acceptedBy);
  if (open.length) {
    return { status: 'fail', detail: `open ${open.map((item) => `${item.id}/${item.severity}`).join(', ')}` };
  }
  return { status: 'pass', detail: blockers.length ? `${blockers.length} accepted blocker(s)` : 'no open P0/P1' };
}

export function normalizeBlockers(raw) {
  return (Array.isArray(raw) ? raw : [])
    .filter((item) => isPlainObject(item) && ['P0', 'P1'].includes(text(item.severity)))
    .map((item) => ({
      id: text(item.id) || 'unnamed',
      severity: text(item.severity),
      title: text(item.title),
      acceptedBy: text(item.acceptedBy)
    }));
}

export function releaseStatusLabel(status, signed) {
  return signed ? status : `${status}-unsigned`;
}

/**
 * Turns a release snapshot into the gate matrix and the honest release status.
 *
 * `stable` requires every gate, `release-candidate` requires every `release`
 * gate (so an unsigned build with an unconfirmed holiday licence can still be an
 * RC, per ADR-012), and anything else stays `developer-preview`.
 */
export function evaluateReleaseGates(snapshot = {}) {
  const source = isPlainObject(snapshot) ? snapshot : {};
  const commit = text(source.commit);
  const claimedVersions = (Array.isArray(source.claimedWindowsVersions) ? source.claimedWindowsVersions : [])
    .map(text)
    .filter(Boolean);
  const claimed = claimedVersions.length ? claimedVersions : [...DEFAULT_CLAIMED_WINDOWS_VERSIONS];

  const signing = isPlainObject(source.signing) ? source.signing : {};
  const signed = signing.signed === true;
  const signatureVerified = signed && signing.verified === true;
  const evidence = normalizeWindowsEvidence(source.windowsEvidence);
  const suites = normalizeSuites(source.suites, commit);
  const blockers = normalizeBlockers(source.blockers);

  const suiteStates = SUITE_KEYS.map((key) => suites.entries[key].state);
  const suiteStatus = suiteStates.includes('fail') ? 'fail' : suiteStates.every((state) => state === 'pass') ? 'pass' : 'not-run';

  const gates = [];
  gates.push(gate(
    'automated-suites',
    suiteStatus,
    suites.stale
      ? `evidence recorded for ${suites.recordedCommit}, this build is ${commit || 'unknown'}`
      : SUITE_KEYS.map((key) => `${key}=${suites.entries[key].state}`).join(', ')
  ));
  for (const id of ['windows-runtime', 'windows-installer', 'windows-accessibility', 'windows-backup-restore', 'windows-performance']) {
    const result = scenarioGate(evidence, SCENARIO_GATES[id], claimed);
    gates.push(gate(id, result.status, result.detail));
  }
  const artifacts = artifactGate(source.artifacts);
  gates.push(gate('artifacts-checksums', artifacts.status, artifacts.detail));
  const openBlockers = blockerGate(blockers, source.blockersSupplied !== false);
  gates.push(gate('open-blockers', openBlockers.status, openBlockers.detail));
  gates.push(gate('signing', signatureVerified ? 'pass' : 'not-run', signatureVerified
    ? `signed by ${text(signing.certificate) || 'unknown certificate'}`
    : signed ? 'signature present but not verified' : 'no Authenticode signature'));
  const holidays = holidayGate(source.holidayDatasets);
  gates.push(gate('holiday-licence', holidays.status, holidays.detail));

  const releaseGates = gates.filter((item) => item.level === 'release');
  const ordered = GATE_DEFINITIONS.map((definition) => gates.find((item) => item.id === definition.id));
  const status = ordered.every((item) => item.status === 'pass')
    ? 'stable'
    : releaseGates.every((item) => item.status === 'pass') ? 'release-candidate' : 'developer-preview';
  const label = releaseStatusLabel(status, signatureVerified);

  const tally = { pass: 0, fail: 0, 'not-run': 0, partial: 0 };
  for (const item of ordered) tally[item.status] += 1;

  return {
    version: text(source.version) || null,
    commit: commit || null,
    schemaVersion: Number.isInteger(source.schemaVersion) ? source.schemaVersion : null,
    status,
    statusLabel: label,
    signed: signatureVerified,
    gates: ordered,
    tally,
    reasons: ordered
      .filter((item) => item.status !== 'pass')
      .map((item) => ({ id: item.id, status: item.status, level: item.level, detail: item.detail })),
    blockers,
    invalidWindowsEvidence: evidence.invalid,
    suiteEvidence: { recordedCommit: suites.recordedCommit, stale: suites.stale, entries: suites.entries }
  };
}
