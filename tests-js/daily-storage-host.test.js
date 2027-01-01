// P2: static contract of the WPF host's daily-storage handlers.
//
// The WPF/WebView2 project cannot be compiled or run on Linux, so the host side
// of P2 is checked statically: every bridge action is dispatched, allowed and
// posted; every property the host serialises exists on the Core record it
// projects; the native dialogs keep the one-dialog guard; no elevation, ACL
// rewriting or plain-text note logging is introduced; and a read never creates a
// folder.  This is evidence, not a substitute for a Windows run — see
// docs/WINDOWS_VALIDATION_CHECKLIST_FA.md.  The same checks run as a standalone
// report with `node scripts/verify-daily-host.mjs`.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => readFileSync(path.join(ROOT, relative), 'utf8');

const mainWindow = read('src/ShavinCalendar.App/MainWindow.xaml.cs');
const service = read('src/ShavinCalendar.Core/DailyStorageService.cs');
const policy = read('src/ShavinCalendar.Core/DailyStoragePolicy.cs');
const validator = read('src/ShavinCalendar.Core/BridgeMessageValidator.cs');
const bridgeJs = read('src/ShavinCalendar.App/Web/js/ui/bridge.js');

const ACTIONS = [
  'dailyStatus', 'dailyPickRoot', 'dailySetRoot', 'dailyResetRoot', 'dailyReadNote',
  'dailySaveNote', 'dailyAttachFile', 'dailyListDays', 'dailyMigrateNotes'
];
// A few protocol payloads rename a record field on purpose; each rename is
// listed so a new, unmapped name can never slip through unnoticed.
const RENAMES = new Map([
  ['date', 'iso'],                       // the wire name the page uses for the day
  ['conflicts', 'preservedAsConflict']   // the preserved legacy copy, named for the page
]);

const pascalToCamel = (name) => name.charAt(0).toLowerCase() + name.slice(1);

function recordFields(name, { withBody = false } = {}) {
  const pattern = withBody
    ? new RegExp(`public sealed record ${name}\\(([\\s\\S]*?)\\)\\r?\\n\\s*\\{`)
    : new RegExp(`public sealed record ${name}\\(([\\s\\S]*?)\\);`);
  const match = service.match(pattern);
  assert.ok(match, `DailyStorageService.${name} record not found`);
  return new Set(
    match[1].split(',')
      .map((line) => line.trim().replace(/^.*\s(\w+)$/, '$1'))
      .filter((field) => /^\w+$/.test(field))
  );
}

function handlerBody(handlerName) {
  const match = mainWindow.match(new RegExp(`private async Task ${handlerName}\\([\\s\\S]*?\\n    }`));
  assert.ok(match, `${handlerName} body not found in MainWindow.xaml.cs`);
  return match[0];
}

// Only the anonymous object handed to RespondAsync is a wire payload; dialog
// initialisers and local variables in the same method are not.
function payloadText(handlerName) {
  const blocks = [...handlerBody(handlerName).matchAll(/RespondAsync\(requestId, new\s*\{([\s\S]*?)\}\)/g)]
    .map((match) => match[1]);
  assert.ok(blocks.length > 0, `${handlerName} answers nothing`);
  return blocks.join('\n');
}

test('every daily storage action is dispatched, allowed and posted', () => {
  for (const action of ACTIONS) {
    assert.ok(mainWindow.includes(`case "${action}":`), `MainWindow.xaml.cs does not dispatch ${action}`);
    assert.ok(validator.includes(`"${action}"`), `BridgeMessageValidator does not allow ${action}`);
    assert.ok(bridgeJs.includes(`request('${action}'`), `bridge.js does not post ${action}`);
    assert.ok(action.length <= 32, `${action} exceeds the action length cap`);
    assert.ok(!action.includes('_'), `${action} must not contain an underscore`);
  }
});

test('each action has one awaited handler', () => {
  for (const action of ACTIONS) {
    const handler = `HandleDaily${action.slice('daily'.length)}Async`;
    const caseBlock = mainWindow.match(new RegExp(`case "${action}":[\\s\\S]{0,200}?break;`));
    assert.ok(caseBlock, `no switch case block for ${action}`);
    assert.ok(caseBlock[0].includes(`await ${handler}(`), `${action} does not await ${handler}`);
    assert.match(mainWindow, new RegExp(`private async Task ${handler}\\(`), `missing ${handler}`);
  }
});

test('the host answers exactly the fields its Core record carries', () => {
  const protocol = new Set(['ok', 'error', 'status', 'cancelled', 'requestId']);
  const projections = [
    ['HandleDailyReadNoteAsync', 'DailyNoteRecord'],
    ['HandleDailySaveNoteAsync', 'DailyNoteSaveResult'],
    ['HandleDailyAttachFileAsync', 'DailyAttachmentResult'],
    ['HandleDailyMigrateNotesAsync', 'DailyMigrationResult'],
    ['HandleDailyPickRootAsync', 'DailyRootValidation'],
    ['HandleDailySetRootAsync', 'DailyRootValidation']
  ];
  for (const [handler, record] of projections) {
    const allowed = new Set([...recordFields(record)].map(pascalToCamel));
    const serialised = [...payloadText(handler).matchAll(/^\s*(\w+)\s*=/gm)].map((match) => match[1]);
    assert.ok(serialised.length > 0, `${handler} serialises no field`);
    for (const field of serialised) {
      if (protocol.has(field)) continue;
      const mapped = RENAMES.get(field) ?? field;
      assert.ok(allowed.has(mapped), `${handler} serialises "${field}" which is not a ${record} property`);
    }
  }
});

test('the store status the host sends matches the status the page reads', () => {
  const fields = new Set([...recordFields('DailyStorageStatus', { withBody: true })].map(pascalToCamel));
  fields.add('state');   // computed by the record body
  const payload = mainWindow.match(/private object DailyStatusPayload\(\)[\s\S]*?\n    }/);
  assert.ok(payload, 'DailyStatusPayload not found');
  const dayModel = read('src/ShavinCalendar.App/Web/js/core/daily-storage.js');
  for (const field of ['root', 'isCustom', 'volume', 'volumeAvailable', 'rootExists', 'writable', 'problem', 'state']) {
    assert.ok(fields.has(field), `status field ${field} is not on DailyStorageStatus`);
    assert.match(payload[0], new RegExp(`\\b${field} = status\\.`), `DailyStatusPayload misses ${field}`);
  }
  for (const field of ['root', 'isCustom', 'volumeAvailable', 'rootExists', 'writable', 'problem']) {
    assert.ok(dayModel.includes(field), `the page never reads the status field ${field}`);
  }
});

test('the native dialogs keep their safety invariants', () => {
  const start = mainWindow.indexOf('// ---------- user-selectable daily storage (P2) ----------');
  const end = mainWindow.indexOf('private async Task HandleSaveFileAsync');
  const block = mainWindow.slice(start, end);
  assert.ok(block.length > 1000, 'the daily handlers block is missing');
  assert.equal((block.match(/_dialogOpen = true;/g) ?? []).length, 2,
    'only the two native dialogs take the modal guard');
  assert.equal((block.match(/_dialogOpen = false;/g) ?? []).length, 2,
    'both dialogs release the modal guard in a finally block');
  assert.ok(block.includes('ShowNewFolderButton = true'), 'the folder picker cannot create a folder');
  assert.ok(block.includes('Directory.Exists(_daily.Root)'), 'the picker does not open on the current root');
  assert.doesNotMatch(block, /runas|ViewAccessControl|SetAccessControl/,
    'no elevation or ACL rewriting is allowed');
  // The note text never reaches the log: only lengths, counts and codes do.
  const save = block.slice(block.indexOf('HandleDailySaveNoteAsync'));
  assert.doesNotMatch(save, /AppLog\.\w+\([^)]*\btext\b/, 'the note text must never be logged');
  for (const handler of ['HandleDailyPickRootAsync', 'HandleDailySetRootAsync']) {
    const body = handlerBody(handler);
    assert.match(body, /SetRootAsync\(/, `${handler} does not validate the chosen path`);
    assert.doesNotMatch(body, /Directory\.CreateDirectory/, `${handler} must not create folders itself`);
  }
  const readBody = service.match(/public async Task<DailyNoteRecord\?> ReadNoteAsync[\s\S]*?\n    }/);
  assert.ok(readBody, 'ReadNoteAsync body not found');
  assert.doesNotMatch(readBody[0], /CreateDirectory/, 'reading a day must never create a folder');
  assert.ok(policy.includes('Environment.SpecialFolder.MyDocuments'),
    'the default root is not the user Documents folder');
  assert.ok(policy.includes('IsInsideInstallDirectory'),
    'the install-directory refusal is missing');
});
