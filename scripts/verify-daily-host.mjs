#!/usr/bin/env node
// Static verification of the WPF host's daily-storage handlers (P2).
//
// The WPF/WebView2 project cannot be compiled or run in a Linux environment, so
// this script does the next best thing: it checks that every property the host
// serialises in an anonymous payload actually exists on the Core record it
// projects, that the page reads the same names, that every bridge action is
// registered in all three places, and that the host code keeps the safety
// invariants (no elevation, no plain-text note in the log, no implicit folder
// creation, one dialog at a time).  It is evidence, not a substitute for a
// Windows run: see docs/WINDOWS_VALIDATION_CHECKLIST_FA.md.
import { readFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => readFileSync(path.join(ROOT, relative), 'utf8');

const failures = [];
const check = (condition, message) => {
  if (!condition) failures.push(message);
};

const mainWindow = read('src/ShavinCalendar.App/MainWindow.xaml.cs');
const service = read('src/ShavinCalendar.Core/DailyStorageService.cs');
const policy = read('src/ShavinCalendar.Core/DailyStoragePolicy.cs');
const validator = read('src/ShavinCalendar.Core/BridgeMessageValidator.cs');
const bridgeJs = read('src/ShavinCalendar.App/Web/js/ui/bridge.js');

const ACTIONS = [
  'dailyStatus', 'dailyPickRoot', 'dailySetRoot', 'dailyResetRoot', 'dailyReadNote',
  'dailySaveNote', 'dailyAttachFile', 'dailyListDays', 'dailyMigrateNotes'
];

// 1. Three-way registration of every action.
for (const action of ACTIONS) {
  check(mainWindow.includes(`case "${action}":`), `MainWindow.xaml.cs does not dispatch ${action}`);
  check(validator.includes(`"${action}"`), `BridgeMessageValidator does not allow ${action}`);
  check(bridgeJs.includes(`request('${action}'`), `bridge.js does not post ${action}`);
  check(action.length <= 32, `${action} is longer than the action length cap`);
  check(!action.includes('_'), `${action} must not contain an underscore`);
}

// 2. Every handler exists and is awaited from its switch case.
for (const action of ACTIONS) {
  const handler = `HandleDaily${action.slice('daily'.length)}Async`;
  const caseBlock = mainWindow.match(new RegExp(`case "${action}":[\\s\\S]{0,200}?break;`));
  check(Boolean(caseBlock), `no switch case block for ${action}`);
  check(caseBlock?.[0].includes(`await ${handler}(`), `${action} does not await ${handler}`);
  check(new RegExp(`private async Task ${handler}\\(`).test(mainWindow), `missing ${handler}`);
}

// 3. Payload property names exist on the Core record they project.
// A few protocol payloads rename a record field on purpose; each rename is
// listed here so a new, unmapped name can never slip through unnoticed.
const RENAMES = new Map([
  ['date', 'iso'],            // the wire name the page uses for the day
  ['conflicts', 'preservedAsConflict']
]);

function recordProperties(name) {
  const match = service.match(new RegExp(`public sealed record ${name}\\(([\\s\\S]*?)\\);`));
  check(Boolean(match), `DailyStorageService.${name} record not found`);
  if (!match) return [];
  return match[1]
    .split(',')
    .map((line) => line.trim().replace(/^.*\s(\w+)$/, '$1'))
    .filter((name) => /^\w+$/.test(name));
}
const pascalToCamel = (name) => name.charAt(0).toLowerCase() + name.slice(1);

function handlerBody(handlerName) {
  const match = mainWindow.match(new RegExp(`private async Task ${handlerName}\\([\\s\\S]*?\\n    }`));
  check(Boolean(match), `${handlerName} body not found`);
  return match?.[0] ?? '';
}

// Only the anonymous object handed to RespondAsync is a wire payload; dialog
// initialisers and local variables in the same method are not.
function payloadBlock(handlerName) {
  const body = handlerBody(handlerName);
  const blocks = [...body.matchAll(/RespondAsync\(requestId, new\s*\{([\s\S]*?)\}\)/g)]
    .map((match) => match[1]);
  check(blocks.length > 0, `${handlerName} answers nothing`);
  return blocks.join('\n');
}

const projections = [
  ['HandleDailyReadNoteAsync', 'DailyNoteRecord'],
  ['HandleDailySaveNoteAsync', 'DailyNoteSaveResult'],
  ['HandleDailyAttachFileAsync', 'DailyAttachmentResult'],
  ['HandleDailyMigrateNotesAsync', 'DailyMigrationResult'],
  ['HandleDailyPickRootAsync', 'DailyRootValidation'],
  ['HandleDailySetRootAsync', 'DailyRootValidation']
];
for (const [handler, record] of projections) {
  const body = payloadBlock(handler);
  const properties = new Set(recordProperties(record).map(pascalToCamel));
  // `ok`, `error`, `status` and `cancelled` are protocol-level fields, not record fields.
  const protocol = new Set(['ok', 'error', 'status', 'cancelled', 'requestId']);
  const serialised = [...body.matchAll(/^\s*(\w+)\s*=/gm)].map((match) => match[1]);
  check(serialised.length > 0, `${handler} serialises no field`);
  for (const field of serialised) {
    if (protocol.has(field)) continue;
    const mapped = RENAMES.get(field) ?? field;
    check(properties.has(mapped), `${handler} serialises "${field}" which is not a ${record} property`);
  }
}

// 4. Status payload projects DailyStorageStatus one-to-one.
// DailyStorageStatus is declared with a body (it computes `State`), so the
// parameter list ends at the opening brace rather than a semicolon.
const statusRecord = service.match(/public sealed record DailyStorageStatus\(([\s\S]*?)\)\r?\n\s*\{/);
check(Boolean(statusRecord), 'DailyStorageStatus record not found');
const statusFields = new Set(
  (statusRecord?.[1] ?? '').split(',')
    .map((line) => line.trim().replace(/^.*\s(\w+)$/, '$1'))
    .filter((name) => /^\w+$/.test(name))
);
statusFields.add('State');   // computed by the record body
check(statusFields.size >= 8, `DailyStorageStatus parsed only ${statusFields.size} fields`);
const statusPayload = mainWindow.match(/private object DailyStatusPayload\(\)[\s\S]*?\n    }/)?.[0] ?? '';
check(Boolean(statusPayload), 'DailyStatusPayload not found');
const statusCamel = new Set([...statusFields].map(pascalToCamel));
for (const field of ['root', 'isCustom', 'volume', 'volumeAvailable', 'rootExists', 'writable', 'problem', 'state']) {
  check(statusCamel.has(field), `status field ${field} not on DailyStorageStatus`);
  check(new RegExp(`\\b${field} = status\\.`).test(statusPayload), `DailyStatusPayload misses ${field}`);
}
// The page reads the same names.
for (const field of ['root', 'isCustom', 'volumeAvailable', 'rootExists', 'writable', 'problem']) {
  check(bridgeJs.includes(field) || read('src/ShavinCalendar.App/Web/js/core/daily-storage.js').includes(field),
    `the page does not read the status field ${field}`);
}

// 5. Safety invariants in the host code.
const handlersBlock = mainWindow.slice(mainWindow.indexOf('// ---------- user-selectable daily storage (P2) ----------'),
  mainWindow.indexOf('private async Task HandleSaveFileAsync'));
check(handlersBlock.length > 1000, 'the daily handlers block is missing');
check((handlersBlock.match(/_dialogOpen = true;/g) ?? []).length === 2,
  'only the two native dialogs take the modal guard');
check((handlersBlock.match(/_dialogOpen = false;/g) ?? []).length === 2,
  'both dialogs release the modal guard in a finally block');
check(handlersBlock.includes('ShowNewFolderButton = true'), 'the folder picker cannot create a folder');
check(handlersBlock.includes('Directory.Exists(_daily.Root)'), 'the picker does not open on the current root');
check(!/runas|Verb\s*=\s*"runas"|ViewAccessControl|SetAccessControl/.test(handlersBlock),
  'no elevation or ACL rewriting is allowed');
check(!/AppLog\.\w+\([^)]*\btext\b/.test(handlersBlock.slice(handlersBlock.indexOf('HandleDailySaveNoteAsync'))),
  'the note text must never be logged');
// A read never creates a folder: the only Directory.CreateDirectory call is inside
// DailyStorageService, and the read path is checked there.
const serviceReadBody = service.match(/public async Task<DailyNoteRecord\?> ReadNoteAsync[\s\S]*?\n    }/)?.[0] ?? '';
check(serviceReadBody.length > 200, 'ReadNoteAsync body not found');
check(!serviceReadBody.includes('CreateDirectory'), 'ReadNoteAsync must not create a folder');

// 6. The picker path validates before it accepts.
for (const handler of ['HandleDailyPickRootAsync', 'HandleDailySetRootAsync']) {
  const body = handlerBody(handler);
  check(/SetRootAsync\(/.test(body), `${handler} does not validate the chosen path`);
  check(!/Directory\.CreateDirectory/.test(body), `${handler} must not create folders itself`);
}
check(policy.includes('Environment.SpecialFolder.MyDocuments'), 'the default root is not the user Documents folder');
check(policy.includes('IsInsideInstallDirectory'), 'the install-directory refusal is missing');

if (failures.length) {
  console.error(`FAIL (${failures.length})`);
  for (const failure of failures) console.error(` - ${failure}`);
  process.exit(1);
}
console.log(`OK — ${ACTIONS.length} actions dispatched, validated and answered in all three layers.`);
console.log('OK — payload fields match the Core records; dialog guard, no elevation, no note text in the log.');
