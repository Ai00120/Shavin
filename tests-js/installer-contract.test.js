// Installer lifecycle contract (P8-07 / REL-01).
//
// The installer is an NSIS script, so the only executable evidence a Linux host
// can produce is (a) the static contract below and (b) a real NSIS compile.
// Windows execution (fresh/upgrade/repair/rollback/uninstall) is covered by
// installer/tests/Invoke-InstallerScenarios.ps1 on a clean Windows VM and is
// documented as NOT RUN in docs/INSTALLER_LIFECYCLE_FA.md until that runs.
//
// Every assertion here guards a property the release notes promise:
// staged swap, rollback, repair, data-preserving uninstall, no desktop
// shortcut, graceful shutdown, silent-safe prompts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(ROOT, 'installer', 'ShavinCalendar.nsi');
const raw = readFileSync(SCRIPT, 'utf8');

// SHV-13: the installed product carries this exact user-facing documentation
// allowlist.  Everything else under docs/ (screenshots, evidence, history,
// engineering audits) stays in the repository and release artifacts only.
const INSTALLED_USER_DOCS = [
  'README_FA.md',
  'INSTALL_FA.md',
  'INSTALLATION_TROUBLESHOOTING_FA.md',
  'USER_GUIDE_FA.md',
  'PRIVACY_FA.md',
  'THIRD_PARTY_NOTICES_FA.md',
  'RELEASE_NOTES_FA.md',
  'KNOWN_LIMITATIONS_FA.md',
];

// Repository-only documentation trees that must never reach the install dir.
const INSTALL_EXCLUDED_DOC_TREES = ['screenshots', 'evidence', 'history'];

// NSIS comments start with ';'.  Dropping whole comment lines keeps the
// assertions about real instructions honest: prose may name "$DESKTOP" or
// "/SD IDNO" without being a shortcut or a prompt.
const source = raw
  .split('\n')
  .filter((line) => !line.trimStart().startsWith(';'))
  .join('\n');

function slice(startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.notEqual(start, -1, `missing ${startMarker}`);
  const end = source.indexOf(endMarker, start + startMarker.length);
  assert.notEqual(end, -1, `missing ${endMarker} after ${startMarker}`);
  return source.slice(start, end);
}

const installSection = slice('Section "Shavin Calendar" SecApp', '\nSectionEnd');
const uninstallSection = slice('Section "Uninstall"', '\nSectionEnd');
const onInit = slice('Function .onInit', '\nFunctionEnd');
const unOnInit = slice('Function un.onInit', '\nFunctionEnd');
const onInstFailed = slice('Function .onInstFailed', '\nFunctionEnd');
const stopMacro = slice('!macro ShavinStopRunningApp', '\n!macroend');
const validateMacro = slice('!macro ShavinValidateInstallDir', '\n!macroend');
const registerMacro = slice('!macro ShavinRegisterInstall', '\n!macroend');
const removeMacro = slice('!macro ShavinRemoveRegistration', '\n!macroend');
const recoverMacro = slice('!macro ShavinRecoverInterruptedInstall', '\n!macroend');
const deriveMacro = slice('!macro ShavinDerivePaths', '\n!macroend');

const count = (text, needle) => text.split(needle).length - 1;

// Joins NSIS line continuations so one statement is one string.
function statements(text) {
  return text.replace(/\\\r?\n\s*/g, ' ').split('\n').map((line) => line.trim()).filter(Boolean);
}

test('the installer stays per-user, Unicode and elevation-free', () => {
  assert.match(source, /^Unicode true$/m);
  assert.match(source, /^RequestExecutionLevel user$/m);
  assert.doesNotMatch(source, /RequestExecutionLevel admin/i);
  assert.match(source, /^InstallDir "\$LOCALAPPDATA\\Programs\\ShavinCalendar"$/m);
  for (const [name, block] of [['.onInit', onInit], ['install', installSection], ['uninstall', uninstallSection]]) {
    assert.match(block, /SetShellVarContext current/, `${name} must target the current user's shell folders`);
  }
  // A non-English Windows profile keeps working: every path is built from
  // shell variables, never from a hard-coded English folder name.
  assert.doesNotMatch(source, /C:\\Users\\/i);
  assert.doesNotMatch(source, /C:\\Program Files/i);
});

test('user data and backups stay outside the install directory', () => {
  assert.match(source, /^!define DATA_DIR "\$LOCALAPPDATA\\ShavinCalendar"$/m);
  const installDir = source.match(/^InstallDir "(.+)"$/m)[1];
  assert.ok(!installDir.includes('ShavinCalendar\\ShavinCalendar'), 'install dir must not nest the data dir');
  assert.ok(!installDir.includes('${DATA_DIR}'), 'install dir must not be the data dir');

  // The installer writes nothing into the data directory: it only reads it for
  // the removal prompt and the one explicit opt-in delete.
  assert.equal(count(installSection, 'DATA_DIR'), 0, 'install must never touch user data');
  assert.equal(count(source, 'RMDir /r "${DATA_DIR}"'), 1, 'exactly one path may remove user data');

  const deleteIndex = uninstallSection.indexOf('RMDir /r "${DATA_DIR}"');
  const optInIndex = uninstallSection.indexOf('${If} $R4 == "1"');
  assert.ok(optInIndex !== -1 && optInIndex < deleteIndex, 'the delete must sit inside the explicit opt-in branch');

  // Default answer is "keep", and a silent uninstall keeps it too.
  const prompt = uninstallSection.match(/MessageBox MB_YESNO[^]*?un_keep_data/)[0];
  assert.match(prompt, /MB_DEFBUTTON2/, 'the data prompt must default to "keep"');
  assert.match(prompt, /\/SD IDNO/, 'a silent uninstall must answer "keep"');
  assert.match(uninstallSection, /\$\{IfNot\} \$\{Silent\}/, 'silent uninstall must skip the prompt');
  assert.ok(
    uninstallSection.indexOf('${IfNot} ${Silent}') < uninstallSection.indexOf('StrCpy $R4 "1"'),
    'the delete decision is only taken through the prompt',
  );
});

test('no desktop shortcut is created and only Start Menu entries are managed', () => {
  assert.equal(count(source, 'CreateShortcut "$DESKTOP'), 0, 'the installer must never create a desktop shortcut');
  assert.ok(count(source, 'CreateShortcut "$SMPROGRAMS') >= 2, 'Start Menu shortcuts are the supported surface');
  assert.match(uninstallSection, /Delete "\$DESKTOP\\Shavin Calendar\.lnk"/, 'legacy desktop shortcuts are only cleaned up');
  assert.equal(count(source, 'CreateShortcut'), 2, 'both shortcuts live in the shared registration macro');
});

test('an upgrade is staged, swapped with renames and committed last', () => {
  assert.match(source, /^!define STAGE_SUFFIX "\.__stage"$/m);
  assert.match(source, /^!define BACKUP_SUFFIX "\.__previous"$/m);
  assert.match(deriveMacro, /StrCpy \$StageDir "\$INSTDIR\$\{STAGE_SUFFIX\}"/);
  assert.match(deriveMacro, /StrCpy \$BackupDir "\$INSTDIR\$\{BACKUP_SUFFIX\}"/);

  const order = [
    'CreateDirectory "$StageDir"',
    'WriteUninstaller "$StageDir\\Uninstall.exe"',
    '${IfNot} ${FileExists} "$StageDir\\${APP_EXE}"',
    'Rename "$INSTDIR" "$BackupDir"',
    'Rename "$StageDir" "$INSTDIR"',
    'Call RegisterInstall',
    '${IfNot} ${FileExists} "$INSTDIR\\${APP_EXE}"',
  ].map((needle) => {
    const index = installSection.indexOf(needle);
    assert.notEqual(index, -1, `missing step: ${needle}`);
    return index;
  });
  for (let i = 1; i < order.length; i += 1) {
    assert.ok(order[i - 1] < order[i], 'the swap steps must keep their order');
  }

  // The previous version is only deleted after the new one is registered and
  // verified, so a failure at any earlier step can still restore it.
  const commit = installSection.lastIndexOf('RMDir /r "$BackupDir"');
  assert.ok(commit > order[5], 'the backup is removed after registration');
  assert.equal(count(installSection.slice(0, order[3]), 'RMDir /r "$BackupDir"'), 0, 'nothing deletes the backup before the swap');
});

test('every failure after the swap restores the previous version', () => {
  // swap failure, registration failure and verification failure each roll back.
  assert.ok(
    count(installSection, 'Rename "$BackupDir" "$INSTDIR"') >= 3,
    'each post-swap failure path must restore the previous version',
  );
  // A killed run is recovered on the next start and when the install aborts.
  assert.match(recoverMacro, /Rename "\$BackupDir" "\$INSTDIR"/, 'the recovery must restore an interrupted swap');
  assert.match(recoverMacro, /RMDir \/r "\$StageDir"/, 'the recovery must drop an incomplete staging tree');
  assert.match(onInit, /!insertmacro ShavinRecoverInterruptedInstall/, '.onInit recovers a killed run');
  assert.match(onInstFailed, /!insertmacro ShavinRecoverInterruptedInstall/, '.onInstFailed recovers an aborted run');
  assert.match(installSection, /!insertmacro ShavinRecoverInterruptedInstall/, 'the install re-checks with the final path');
  assert.match(uninstallSection, /!insertmacro ShavinRecoverInterruptedInstall/, 'repair/uninstall restore a parked version first');

  // Every abort carries a non-zero exit code so /S callers can see the failure.
  const aborts = count(installSection, 'Abort');
  const errorLevels = count(installSection, 'SetErrorLevel');
  assert.ok(aborts > 0, 'the section has failure paths');
  assert.equal(aborts, errorLevels, 'every Abort sets a distinct error level');

  // Every failure is also printed, so /LOG= carries the failing step and not
  // only a message box the silent path never shows.
  for (const line of [
    'DetailPrint "The installed version could not be moved aside',
    'DetailPrint "The new version could not be put in place',
    'DetailPrint "Registration failed; rolling back.',
    'DetailPrint "The installed files did not verify; rolling back.',
  ]) {
    assert.ok(installSection.includes(line), `missing diagnostic: ${line}`);
  }

  // A failed fresh install leaves no phantom entry behind.
  assert.match(installSection, /!insertmacro ShavinRemoveRegistration/);
  assert.match(removeMacro, /DeleteRegKey HKCU "\$\{UNINST_REG\}"/);
});

test('repair is reachable, transaction-safe and never touches user data', () => {
  assert.match(onInit, /\$\{GetOptions\} \$R0 "\/repair"/, 'Setup accepts /repair');
  assert.match(onInit, /\$\{GetOptions\} \$R0 "--repair"/, 'Setup accepts --repair');
  assert.match(unOnInit, /\$\{GetOptions\} \$R0 "\/repair"/, 'the uninstaller accepts /repair');
  assert.match(registerMacro, /WriteRegDWORD HKCU "\$\{UNINST_REG\}" "NoRepair" 0/);
  assert.match(registerMacro, /WriteRegDWORD HKCU "\$\{UNINST_REG\}" "NoModify" 0/);
  assert.match(registerMacro, /WriteRegStr HKCU "\$\{UNINST_REG\}" "ModifyPath" '"\$INSTDIR\\Uninstall\.exe" \/repair'/);

  const repairStart = uninstallSection.indexOf('${ElseIf} $RepairMode == "1"');
  const repairBranch = uninstallSection.slice(
    repairStart,
    uninstallSection.indexOf('Delete "$DESKTOP\\Shavin Calendar.lnk"', repairStart),
  );
  assert.ok(repairBranch.length > 0, 'the repair branch exists');
  assert.equal(count(repairBranch, 'DATA_DIR'), 0, 'repair must not reference user data');
  assert.doesNotMatch(repairBranch, /RMDir \/r "\$INSTDIR"/, 'repair must not remove the installed files');
  assert.match(repairBranch, /Call un\.RegisterInstall/);
  assert.match(repairBranch, /Call un\.WriteRepairLog/);
  assert.match(source, /Function un\.WriteRepairLog[\s\S]*?\$INSTDIR\\\$\{INSTALL_LOG\}[\s\S]*?FunctionEnd/);

  // A full repair re-runs the same transaction, so it inherits the rollback.
  assert.match(installSection, /DetailPrint "Mode: \$InstallMode; previous version: \$PrevVersion"/);
});

test('a running instance is asked to flush before any forced kill', () => {
  const quit = stopMacro.indexOf('--quit');
  const forced = stopMacro.indexOf('taskkill /IM ${APP_EXE} /F');
  assert.ok(quit !== -1, 'the installer signals --quit');
  assert.ok(forced !== -1, 'a forced kill is the last resort');
  assert.ok(quit < forced, '--quit must come before taskkill /F');

  // The graceful wait covers the host's 8 s shutdown flush.
  assert.match(stopMacro, /\$\{For\} \$R5 1 20/);
  assert.match(stopMacro, /Sleep 500/);
  assert.ok(stopMacro.indexOf('${For} $R5 1 20') < forced, 'the wait loop runs before the forced kill');
  assert.match(stopMacro, /\$\{If\} \$R6 == "0"[\s\S]*?\$\{ExitFor\}/, 'the wait ends as soon as the process exits');

  // The uninstaller stops the app the same way.
  assert.match(uninstallSection, /!insertmacro ShavinStopRunningApp/);
  assert.equal(count(source, '!macro ShavinStopRunningApp'), 1, 'one shutdown implementation for both halves');
});

test('silent installs and uninstalls never block on a prompt', () => {
  const boxes = statements(source).filter((line) => line.startsWith('MessageBox'));
  assert.ok(boxes.length >= 8, 'the script has failure prompts');
  for (const box of boxes) {
    assert.match(box, /\/SD ID(OK|NO|YES|CANCEL|RETRY|IGNORE|ABORT)/, `prompt without /SD: ${box.slice(0, 80)}`);
  }
  // The WebView2 prompt is answered "No" in silent mode, which aborts instead
  // of silently installing without a runtime.
  assert.match(source, /WebView2 Runtime is missing; silent installation aborted/);
});

test('an upgrade keeps the startup choice the user already made', () => {
  const keepStartup = slice('Function KeepStartupChoice', '\nFunctionEnd');
  assert.match(keepStartup, /ReadRegStr \$R0 HKCU "\$\{RUN_REG\}" "ShavinCalendar"/);
  assert.match(keepStartup, /SectionSetFlags \$\{SecStartup\} 0/, 'a disabled startup entry stays disabled on upgrade');
  assert.match(onInit, /Call KeepStartupChoice/, 'the choice is applied before the component page');
  assert.match(source, /^Section "Start with Windows" SecStartup$/m, 'a fresh install still offers the component');
});

test('the uninstall entry exposes every field Windows needs', () => {
  for (const value of [
    'DisplayName',
    'DisplayVersion',
    'Publisher',
    'DisplayIcon',
    'InstallLocation',
    'UninstallString',
    'QuietUninstallString',
    'EstimatedSize',
  ]) {
    assert.match(registerMacro, new RegExp(`"${value}"`), `missing ${value}`);
  }
  assert.match(registerMacro, /DeleteRegValue|WriteRegStr HKCU "\$\{APP_REG\}" "InstallDir"/);
  // The app's own settings survive an uninstall that keeps the data.
  assert.doesNotMatch(removeMacro, /DeleteRegKey HKCU "\$\{APP_REG\}"/, 'uninstall must keep dock/hotkey settings');
  assert.match(uninstallSection, /DeleteRegKey HKCU "\$\{APP_REG\}"/, 'only the data-deleting path drops them');
});

test('the install log records the mode and the outcome', () => {
  assert.match(source, /^!define INSTALL_LOG "install\.log"$/m);
  assert.match(installSection, /FileWrite \$9 "Mode: \$InstallMode/);
  assert.match(installSection, /FileWrite \$9 "Previous version: \$PrevVersion/);
  assert.match(installSection, /FileWrite \$9 "Running instance: \$StopResult/);
  assert.match(installSection, /FileWrite \$9 "Result: success/);
  // The documented diagnostic switch is NSIS's own /LOG=, not a private one.
  assert.match(readFileSync(path.join(ROOT, 'docs', 'INSTALLER_LIFECYCLE_FA.md'), 'utf8'), /\/LOG=/);
});

test('the install directory is validated before anything is removed', () => {
  assert.match(validateMacro, /\$\{GetParent\}/, 'the data directory parents are walked');
  assert.match(validateMacro, /StrCpy \$PathStatus "bad"/);
  assert.match(source, /^Function \.onVerifyInstDir$/m, 'the Directory page is validated while typing');
  assert.match(installSection, /!insertmacro ShavinValidateInstallDir/, 'the install re-validates the final path');
  assert.match(uninstallSection, /!insertmacro ShavinValidateInstallDir/, 'the uninstaller validates before removing');
  // A trailing backslash is normalised so a comparison cannot miss.
  assert.match(source, /!macro ShavinNormalizeInstallDir[\s\S]*?StrCpy \$INSTDIR \$INSTDIR -1/);
});

test('the installer version matches the product version', () => {
  const include = readFileSync(path.join(ROOT, 'installer', 'version.nsh'), 'utf8');
  const nsiVersion = include.match(/^!define APP_VERSION "(.+)"$/m)[1];
  const versionTxt = readFileSync(path.join(ROOT, 'VERSION.txt'), 'utf8');
  const packageJson = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(nsiVersion, packageJson.version);
  assert.match(versionTxt, new RegExp(`^Version: ${nsiVersion}$`, 'm'));
  assert.ok(source.includes('!include "version.nsh"'), 'the script consumes the generated version include');
  assert.doesNotMatch(source, /^!define APP_VERSION /m, 'the script keeps no hand-maintained version literal');
  assert.match(source, /OutFile .*ShavinCalendar-\$\{APP_VERSION\}-Setup\.exe|SETUP_OUTFILE/);
});

test('the lifecycle documentation matches the script', () => {
  const doc = readFileSync(path.join(ROOT, 'docs', 'INSTALLER_LIFECYCLE_FA.md'), 'utf8');
  for (const needle of ['.__stage', '.__previous', '/repair', 'rollback', 'Apps & features', '/S ', '/LOG=']) {
    assert.ok(doc.includes(needle), `docs/INSTALLER_LIFECYCLE_FA.md must mention ${needle}`);
  }
  assert.ok(existsSync(path.join(ROOT, 'installer', 'tests', 'Invoke-InstallerScenarios.ps1')), 'the Windows scenario harness is shipped');
});

test('the installed documentation is an allowlist, not the repository docs tree', () => {
  // The recursive copy that shipped ~62 MB of screenshots and evidence is gone.
  assert.equal(count(source, 'File /r "..\\docs\\*.*"'), 0, 'docs must not be copied recursively');
  assert.doesNotMatch(installSection, /File \/r "[^"]*docs/i, 'no wildcard docs include may remain');

  const docsBlock = slice('SetOutPath "$StageDir\\docs"', 'SetOutPath "$StageDir\\docs\\LICENSES"');
  assert.doesNotMatch(docsBlock, /\*\.\*/, 'each installed document is named explicitly');
  const included = [...docsBlock.matchAll(/^\s*File "\$\{DOCS_DIR\}\\([^"]+)";?$/gm)]
    .map((match) => match[1])
    .sort();
  assert.deepEqual(included, [...INSTALLED_USER_DOCS].sort(), 'the installed docs allowlist changed without updating this contract');

  let totalBytes = 0;
  for (const name of INSTALLED_USER_DOCS) {
    const file = path.join(ROOT, 'docs', name);
    assert.ok(existsSync(file), `required user document is missing: docs/${name}`);
    totalBytes += statSync(file).size;
  }
  assert.ok(totalBytes < 512 * 1024, `installed user documentation is ${totalBytes} bytes; keep the payload compact`);

  // Required notices, font licence and product version metadata stay.
  assert.match(source, /SetOutPath "\$StageDir\\docs\\LICENSES"\s*\n\s*File \/r "\$\{LICENSES_DIR\}\\?\*\.\*"/);
  assert.match(installSection, /File "\.\.\\VERSION\.txt"/);
  assert.match(source, /^\s*!define DOCS_DIR "\.\.\\docs"$/m);
  assert.match(source, /^\s*!define LICENSES_DIR "\.\.\\LICENSES"$/m);

  // Repository-only trees are excluded from the install payload and untouched.
  for (const tree of INSTALL_EXCLUDED_DOC_TREES) {
    assert.doesNotMatch(installSection, new RegExp(`docs\\\\${tree}`, 'i'), `docs/${tree} must not be packaged`);
    assert.ok(existsSync(path.join(ROOT, 'docs', tree)), `docs/${tree} must remain in the repository`);
  }
  assert.doesNotMatch(installSection, /handoff/i, 'handoff archives must not be packaged');
  assert.ok(existsSync(path.join(ROOT, 'handoff')), 'handoff/ must remain in the repository');
  assert.doesNotMatch(installSection, /\.png/i, 'screenshots must not be packaged');
});

function writeStubDocs(docsDir) {
  for (const name of INSTALLED_USER_DOCS) {
    writeFileSync(path.join(docsDir, name), `stub ${name} for the compile check\n`);
  }
}

function compileInstaller({ payload, docsDir, licensesDir, outfile }) {
  return spawnSync(
    'makensis',
    [
      '-V3',
      `-DPAYLOAD_DIR=${payload}`,
      `-DSETUP_OUTFILE=${outfile}`,
      `-DDOCS_DIR=${docsDir}`,
      `-DLICENSES_DIR=${licensesDir}`,
      SCRIPT,
    ],
    { encoding: 'utf8' },
  );
}

const makensis = spawnSync('makensis', ['-VERSION'], { encoding: 'utf8' });

test(
  'the script compiles with NSIS',
  { skip: makensis.status === 0 ? false : 'makensis is not installed on this host' },
  () => {
    const work = mkdtempSync(path.join(tmpdir(), 'shavin-nsi-'));
    try {
      const payload = path.join(work, 'payload');
      mkdirSync(payload);
      writeFileSync(path.join(payload, 'ShavinCalendar.exe'), 'stub payload for the compile check\n');
      const docsDir = path.join(work, 'docs');
      mkdirSync(docsDir);
      writeStubDocs(docsDir);
      const licensesDir = path.join(work, 'licenses');
      mkdirSync(licensesDir);
      writeFileSync(path.join(licensesDir, 'THIRD_PARTY_NOTICES_FA.md'), 'stub notices\n');
      const outfile = path.join(work, 'ShavinCalendar-verify-Setup.exe');
      const result = compileInstaller({ payload, docsDir, licensesDir, outfile });
      const log = `${result.stdout}${result.stderr}`;
      assert.equal(result.status, 0, `makensis failed:\n${log}`);
      assert.doesNotMatch(log, /\d+ warnings?:/, `makensis reported warnings:\n${log}`);
      assert.ok(existsSync(outfile), 'the installer was produced');
      // The default artifact name tracks the generated product version instead
      // of a version literal that breaks every future release bump.
      const defaultOutput = source.match(/^ *!define SETUP_OUTFILE "([^"]+)"$/m);
      assert.ok(defaultOutput, 'the installer must declare a default SETUP_OUTFILE');
      assert.match(
        defaultOutput[1],
        /ShavinCalendar-\$\{APP_VERSION\}-Setup\.exe$/,
        'the default output name must be derived from ${APP_VERSION}',
      );

      // A large unreferenced documentation tree must not change the package:
      // this is the executable proof that the recursive copy is gone.  The
      // second compile is the same build configuration plus one extra file.
      const screenshots = path.join(docsDir, 'screenshots');
      mkdirSync(screenshots);
      writeFileSync(path.join(screenshots, 'reference.png'), Buffer.alloc(2 * 1024 * 1024, 0x7a));
      const outfileWithExtra = path.join(work, 'ShavinCalendar-verify-extra-Setup.exe');
      const second = compileInstaller({ payload, docsDir, licensesDir, outfile: outfileWithExtra });
      const secondLog = `${second.stdout}${second.stderr}`;
      assert.equal(second.status, 0, `makensis failed with the extra docs:\n${secondLog}`);
      const growth = statSync(outfileWithExtra).size - statSync(outfile).size;
      assert.ok(growth < 64 * 1024, `a 2 MB screenshot grew the installer by ${growth} bytes; it was packaged`);

      // Every allowlisted document is a hard compile requirement.
      const incomplete = path.join(work, 'docs-incomplete');
      mkdirSync(incomplete);
      writeStubDocs(incomplete);
      rmSync(path.join(incomplete, 'README_FA.md'));
      const missing = compileInstaller({
        payload,
        docsDir: incomplete,
        licensesDir,
        outfile: path.join(work, 'ShavinCalendar-verify-missing-Setup.exe'),
      });
      assert.notEqual(missing.status, 0, 'a missing required user document must fail the compile');
      assert.match(`${missing.stdout}${missing.stderr}`, /README_FA\.md/, 'the failure names the missing document');
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  },
);
