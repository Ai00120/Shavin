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
import {
  evaluateSignatureEvidence,
  signatureGateState,
  signatureIdentity,
  signingStatusLabel
} from './signing.js';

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

// ---------------------------------------------------------------------------
// Evidence levels (SHV-16)
//
// Compiling a Setup.exe, running its file transaction in a disposable folder,
// launching the WPF/WebView2 window, reviewing the UI by hand, completing the
// Windows 10/11 matrix on a user machine and signing the binary prove different
// things.  Each level below is derived from its own record, so a green installer
// smoke test can never be read as runtime or interactive evidence.
// ---------------------------------------------------------------------------

export const INSTALLER_LIFECYCLE_FORMAT = 'shavin-installer-lifecycle';
export const INSTALLER_LIFECYCLE_VERSION = 1;
export const INSTALLER_LIFECYCLE_SCENARIOS = Object.freeze([
  'fresh-install', 'upgrade', 'repair-state', 'full-repair', 'rollback', 'uninstall'
]);
export const INSTALLER_SCENARIO_STATES = Object.freeze(['pass', 'fail', 'not-run']);

export const EVIDENCE_LEVELS = Object.freeze([
  {
    id: 'nsis-compile',
    title: 'NSIS compile',
    proves: 'a Setup.exe was produced from installer/ShavinCalendar.nsi'
  },
  {
    id: 'installer-lifecycle-ci',
    title: 'Installer lifecycle (CI smoke, disposable folder)',
    proves: 'the install/upgrade/repair/rollback/uninstall file transaction and its registry state'
  },
  {
    id: 'wpf-webview2-runtime',
    title: 'WPF/WebView2 runtime',
    proves: 'a launched application window, tray, reminders and clock on a user machine'
  },
  {
    id: 'interactive-ui',
    title: 'Interactive UI review',
    proves: 'a hand-run visual and interaction review of the Dock, Popup and Full surfaces'
  },
  {
    id: 'manual-user-machine',
    title: 'Manual user-machine validation',
    proves: 'the documented Windows 10/11 scenario matrix on real hardware'
  },
  {
    id: 'signing',
    title: 'Authenticode signature',
    proves: 'a verified code-signing signature on the shipped binaries'
  }
]);

/**
 * Reads the report of installer/tests/Invoke-InstallerSmoke.ps1.  The harness is
 * the only writer; this function decides whether the report may stand as
 * lifecycle evidence at all.  A report that admits touching the real install
 * directory or the user data directory is a failure, never a pass.
 */
export function normalizeInstallerLifecycleReport(raw) {
  const problems = [];
  const tally = { pass: 0, fail: 0, 'not-run': 0 };
  const empty = { valid: false, ok: false, problems, scenarios: [], tally, result: 'not-run', compile: null, isolation: null };
  if (!isPlainObject(raw)) {
    problems.push('report');
    return empty;
  }
  const validFormat = text(raw.format) === INSTALLER_LIFECYCLE_FORMAT;
  const validVersion = raw.version === INSTALLER_LIFECYCLE_VERSION;
  if (!validFormat) problems.push('format');
  if (!validVersion) problems.push('version');
  const valid = validFormat && validVersion;

  const scenarios = [];
  const seen = new Set();
  for (const item of Array.isArray(raw.scenarios) ? raw.scenarios : []) {
    const id = text(item?.id);
    const status = text(item?.status);
    if (!INSTALLER_LIFECYCLE_SCENARIOS.includes(id)) {
      problems.push(`unknown-scenario:${id || 'unnamed'}`);
      continue;
    }
    if (!INSTALLER_SCENARIO_STATES.includes(status)) {
      problems.push(`invalid-status:${id}`);
      continue;
    }
    if (seen.has(id)) {
      problems.push(`duplicate-scenario:${id}`);
      continue;
    }
    seen.add(id);
    scenarios.push({ id, status, detail: text(item.detail) });
  }
  for (const id of INSTALLER_LIFECYCLE_SCENARIOS) {
    if (!seen.has(id)) problems.push(`missing-scenario:${id}`);
  }
  for (const scenario of scenarios) tally[scenario.status] += 1;

  const isolation = isPlainObject(raw.isolation) ? raw.isolation : null;
  let unsafe = false;
  if (!isolation) {
    problems.push('isolation');
    unsafe = true;
  } else {
    if (isolation.sandboxed !== true) problems.push('isolation-not-sandboxed');
    if (isolation.realInstallTouched === true) problems.push('isolation-real-install-touched');
    if (isolation.userDataTouched === true) problems.push('isolation-user-data-touched');
    unsafe = problems.some((problem) => problem.startsWith('isolation'));
  }

  const setup = isPlainObject(raw.setup) ? raw.setup : null;
  const compile = setup && SHA256_PATTERN.test(text(setup.sha256).toLowerCase()) && count(setup.bytes) > 0
    ? { tool: text(setup.tool) || 'makensis', version: text(setup.version) || null, sha256: text(setup.sha256).toLowerCase(), bytes: count(setup.bytes) }
    : null;
  if (!compile) problems.push('setup');

  const failed = tally.fail > 0;
  const incomplete = tally['not-run'] > 0 || problems.some((problem) => problem.startsWith('missing-scenario'));
  const result = !valid
    ? 'not-run'
    : unsafe || failed
      ? 'fail'
      : incomplete
        ? (tally.pass > 0 ? 'partial' : 'not-run')
        : 'pass';

  return {
    valid,
    ok: valid && problems.length === 0 && result === 'pass',
    problems,
    scenarios,
    tally,
    result,
    compile,
    isolation: isolation
      ? {
        sandboxed: isolation.sandboxed === true,
        realInstallTouched: isolation.realInstallTouched === true,
        userDataTouched: isolation.userDataTouched === true
      }
      : null
  };
}

function levelStatusForScenarios(evidence, scenarios, claimed, passDetail) {
  const result = scenarioGate(evidence, scenarios, claimed);
  return { status: result.status, detail: result.status === 'pass' ? passDetail : result.detail };
}

function signingFacts(snapshot) {
  const signing = isPlainObject(snapshot.signing) ? snapshot.signing : {};
  const signature = evaluateSignatureEvidence(
    signing.evidence,
    signing.measuredArtifacts,
    { required: signing.requiredRoles }
  );
  return { signature, gate: signatureGateState(signature), identity: signatureIdentity(signature) };
}

/**
 * The six evidence levels, each from its own record.  `installer-lifecycle-ci`
 * is satisfied by the lifecycle report alone; `wpf-webview2-runtime`,
 * `interactive-ui` and `manual-user-machine` need records from a user machine
 * and stay `not-run` while only CI evidence exists.  `signing` is satisfied only
 * by verification records for the shipped bytes (SHV-17).
 */
export function evaluateEvidenceLevels(snapshot = {}) {
  const source = isPlainObject(snapshot) ? snapshot : {};
  const claimedVersions = (Array.isArray(source.claimedWindowsVersions) ? source.claimedWindowsVersions : [])
    .map(text)
    .filter(Boolean);
  const claimed = claimedVersions.length ? claimedVersions : [...DEFAULT_CLAIMED_WINDOWS_VERSIONS];
  const evidence = normalizeWindowsEvidence(source.windowsEvidence);
  const { signature, gate: signingGate, identity } = signingFacts(source);
  const lifecycle = normalizeInstallerLifecycleReport(source.installerLifecycle);

  const runtime = levelStatusForScenarios(
    evidence,
    ['runtime', 'dpi', 'multi-monitor', 'reminders'],
    claimed,
    `runtime, DPI, multi-monitor and reminder records exist for ${claimed.join(', ')}`
  );
  const interactive = levelStatusForScenarios(
    evidence,
    ['runtime'],
    claimed,
    `a manual UI review record exists for ${claimed.join(', ')}`
  );
  const manual = levelStatusForScenarios(
    evidence,
    [...WINDOWS_EVIDENCE_SCENARIOS],
    claimed,
    `every Windows scenario has a record for ${claimed.join(', ')}`
  );

  const levels = [
    {
      id: 'nsis-compile',
      status: lifecycle.compile ? 'pass' : 'not-run',
      detail: lifecycle.compile
        ? `${lifecycle.compile.tool}${lifecycle.compile.version ? ` ${lifecycle.compile.version}` : ''} produced ${lifecycle.compile.bytes} bytes (sha256 ${lifecycle.compile.sha256.slice(0, 12)}…)`
        : 'no compiled Setup is recorded; a passing JS compile check alone is not recorded here'
    },
    {
      id: 'installer-lifecycle-ci',
      status: lifecycle.result === 'pass' ? 'pass' : lifecycle.result === 'fail' ? 'fail' : lifecycle.result,
      detail: lifecycle.scenarios.length
        ? lifecycle.scenarios.map((scenario) => `${scenario.id}=${scenario.status}`).join(', ')
        : source.installerLifecycle == null
          ? 'no installer lifecycle report in this checkout (artifacts/installer-lifecycle/report.json)'
          : `installer lifecycle report unusable: ${lifecycle.problems.join(', ')}`
    },
    {
      id: 'wpf-webview2-runtime',
      status: runtime.status,
      detail: runtime.status === 'pass'
        ? runtime.detail
        : `${runtime.detail}; the CI lifecycle job only runs Setup/Uninstall in a disposable folder and never launches the app`
    },
    { id: 'interactive-ui', status: interactive.status, detail: interactive.detail },
    { id: 'manual-user-machine', status: manual.status, detail: manual.detail },
    {
      id: 'signing',
      status: signature.verified ? 'pass' : signingGate.status === 'fail' ? 'fail' : 'not-run',
      detail: signature.verified
        ? `signed by ${identity?.subject || 'unknown certificate'}${identity?.timestamp ? `, timestamped ${identity.timestamp}` : ''}`
        : signingGate.detail
    }
  ];

  return EVIDENCE_LEVELS.map((definition) => {
    const measured = levels.find((item) => item.id === definition.id);
    return { ...definition, status: measured.status, detail: measured.detail };
  });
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
  return signingStatusLabel(status, signed === true);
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

  const { signature, gate: signingGate, identity } = signingFacts(source);
  const signatureVerified = signature.verified === true;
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
  gates.push(gate('signing', signingGate.status, signatureVerified
    ? `signed by ${identity?.subject || 'unknown certificate'}`
    : signingGate.detail));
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
    signature: signatureVerified
      ? {
        verified: true,
        identity,
        artifacts: signature.verifiedArtifacts
      }
      : { verified: false, identity: null, artifacts: [], problems: signature.problems },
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
