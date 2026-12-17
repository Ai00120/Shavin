// Attachments contract (P4-06 / CAP-06 / DAT-09, ADR-009).
//
// The document keeps metadata only, a file attachment points at a copy in the
// native store, and a link is never fetched.  These tests pin the policy the UI
// and the host share: safe names, the size cap, allowed link schemes, no path in
// a reference, a removable reference that never deletes data, and an additive
// document change that needs no schema change of its own and keeps old documents loading.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  ATTACHMENT_TYPES, ATTACHMENT_MAX_PER_RECORD, ATTACHMENT_MAX_BYTES, ATTACHMENT_NAME_MAX,
  ATTACHMENT_URL_MAX, ATTACHMENT_STORE_ID, ATTACHMENT_BLOCKED_EXTENSIONS,
  sanitizeAttachmentName, attachmentExtension, attachmentTypeForName, isBlockedAttachmentName,
  normalizeAttachmentUrl, validateAttachmentLink, createLinkAttachment, attachmentFromStore,
  normalizeAttachment, normalizeAttachments, attachmentsOf, addAttachment, removeAttachment,
  replaceAttachment, attachmentStateMap, attachmentState, attachmentListErrors,
  formatAttachmentSize
} from '../src/ShavinCalendar.App/Web/js/core/attachments.js';
import {
  SCHEMA_VERSION, createDefaultData, upgradeData, validateData, serializeData
} from '../src/ShavinCalendar.App/Web/js/core/storage.js';
import { normalizeEvent, normalizeTask, buildEventEditPayload } from '../src/ShavinCalendar.App/Web/js/core/model.js';
import { normalizeInboxItem } from '../src/ShavinCalendar.App/Web/js/core/inbox.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (relative) => fs.readFileSync(path.join(ROOT, relative), 'utf8');

const STORE_ID = 'att_0123456789abcdef0123456789abcdef';
const OTHER_STORE_ID = 'att_fedcba9876543210fedcba9876543210';
const SHA = 'a'.repeat(64);

const hostRecord = (overrides = {}) => ({
  storedId: STORE_ID,
  name: 'نمودار.png',
  extension: '.png',
  mime: 'image/png',
  sizeBytes: 2048,
  sha256: SHA,
  ...overrides
});

const fileEntry = (overrides = {}) => normalizeAttachment({
  id: 'att_ref_1',
  type: 'file',
  name: 'گزارش.pdf',
  storedId: STORE_ID,
  extension: '.pdf',
  mime: 'application/pdf',
  sizeBytes: 4096,
  sha256: SHA,
  addedAt: '2026-12-16T09:00:00.000Z',
  ...overrides
});

test('the size and count caps match the host policy', () => {
  // The host refuses a file the UI would accept (or the reverse) unless both
  // declarations move together, so they are compared here.
  const policy = read('src/ShavinCalendar.Core/AttachmentPolicy.cs');
  const hostBytes = Number(policy.match(/MaxAttachmentBytes = (\d+) \* 1024 \* 1024/)[1]) * 1024 * 1024;
  const hostCount = Number(policy.match(/MaxAttachmentsPerRecord = (\d+)/)[1]);
  const hostName = Number(policy.match(/MaxDisplayNameLength = (\d+)/)[1]);
  assert.equal(ATTACHMENT_MAX_BYTES, hostBytes);
  assert.equal(ATTACHMENT_MAX_PER_RECORD, hostCount);
  assert.equal(ATTACHMENT_NAME_MAX, hostName);
  assert.equal(ATTACHMENT_MAX_BYTES, 25 * 1024 * 1024);
  assert.equal(ATTACHMENT_TYPES.join(','), 'file,image,link');
});

test('the blocked extension list matches the host', () => {
  const policy = read('src/ShavinCalendar.Core/AttachmentPolicy.cs');
  const start = policy.indexOf('BlockedExtensions = new');
  const end = policy.indexOf('};', start);
  const hostList = [...policy.slice(start, end).matchAll(/"([a-z0-9]+)"/g)].map((match) => match[1]);
  assert.deepEqual([...ATTACHMENT_BLOCKED_EXTENSIONS].sort(), hostList.sort());
});

test('active content the shell or a browser would execute is refused', () => {
  // P8-04 / R-13: opening a stored copy goes through the Windows shell, so a
  // type a browser would run (HTML, SVG, MHTML, Office macros) or that installs
  // or mounts (MSIX, ISO, VHD) never enters the store.
  for (const name of ['page.html', 'page.HTM', 'page.xhtml', 'drawing.svg', 'mail.mht', 'mail.mhtml',
    'movie.swf', 'help.chm', 'macro.docm', 'sheet.xlsm', 'slides.pptm', 'bundle.msix', 'pkg.appx',
    'image.iso', 'disk.vhd', 'disk.vhdx']) {
    assert.equal(isBlockedAttachmentName(name), true, name);
  }
  // Ordinary documents and images stay accepted.
  for (const name of ['report.pdf', 'photo.png', 'notes.txt', 'letter.docx', 'sheet.xlsx', 'archive.zip']) {
    assert.equal(isBlockedAttachmentName(name), false, name);
  }
  // A blocked extension is never classified as an accepted image type either.
  assert.equal(attachmentTypeForName('drawing.svg'), 'file');
});

test('display names drop separators, control characters and excess length', () => {
  assert.equal(sanitizeAttachmentName('C:\\Users\\me\\گزارش.pdf'), 'گزارش.pdf');
  assert.equal(sanitizeAttachmentName('/home/me/../../etc/passwd'), 'passwd');
  assert.equal(sanitizeAttachmentName('a\u0000b\u001fc.txt'), 'abc.txt');
  assert.equal(sanitizeAttachmentName('   '), '');
  assert.equal(sanitizeAttachmentName('x'.repeat(500)).length, ATTACHMENT_NAME_MAX);
  assert.equal(attachmentExtension('a.tar.gz'), '.gz');
  assert.equal(attachmentExtension('photo.JPG'), '.jpg');
  assert.equal(attachmentExtension('noextension'), '');
  assert.equal(attachmentTypeForName('chart.PNG'), 'image');
  assert.equal(attachmentTypeForName('notes.txt'), 'file');
  assert.equal(isBlockedAttachmentName('setup.exe'), true);
  assert.equal(isBlockedAttachmentName('notes.txt'), false);
});

test('a link accepts only http, https and mailto without credentials', () => {
  for (const url of ['https://example.com/a?b=1', 'http://example.com', 'mailto:me@example.com']) {
    assert.equal(normalizeAttachmentUrl(url).ok, true, url);
  }
  const rejected = [
    'javascript:alert(1)',
    'JavaScript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'file:///C:/Windows/win.ini',
    'vbscript:msgbox(1)',
    '//example.com/x',
    'https://user:pass@example.com/x',
    'https://example.com/a b',
    'not a url',
    '',
    `https://example.com/${'a'.repeat(ATTACHMENT_URL_MAX)}`
  ];
  for (const url of rejected) {
    assert.equal(normalizeAttachmentUrl(url).ok, false, url);
  }
  assert.equal(normalizeAttachmentUrl('javascript:alert(1)').error, 'scheme');
  assert.equal(normalizeAttachmentUrl('https://user:pass@example.com/x').error, 'credentials');
});

test('a link attachment keeps its url as metadata and a display name', () => {
  const entry = createLinkAttachment({ name: '  مستند  ', url: 'https://example.com/doc' }, { now: '2026-12-16T09:00:00.000Z' });
  assert.equal(entry.type, 'link');
  assert.equal(entry.name, 'مستند');
  assert.equal(entry.url, 'https://example.com/doc');
  assert.equal(entry.storedId, null);
  assert.equal(entry.sizeBytes, 0);
  assert.equal(entry.addedAt, '2026-12-16T09:00:00.000Z');
  assert.match(entry.id, /^att_/);

  const nameless = createLinkAttachment({ url: 'https://example.com/doc' });
  assert.equal(nameless.name, 'example.com');

  assert.throws(() => createLinkAttachment({ url: 'javascript:alert(1)' }), /Invalid attachment link/);
  assert.equal(validateAttachmentLink({ name: 'x', url: 'file:///etc/passwd' }).ok, false);
});

test('a stored file entry needs a host id, a hash and a bounded size', () => {
  const entry = fileEntry();
  assert.equal(entry.type, 'file');
  assert.equal(entry.storedId, STORE_ID);
  assert.equal(entry.sha256, SHA);

  // AC-2: a reference that carries a path is not a store id and is dropped.
  assert.equal(fileEntry({ storedId: '../../etc/passwd' }), null);
  assert.equal(fileEntry({ storedId: 'att_0123' }), null);
  assert.equal(fileEntry({ storedId: STORE_ID.toUpperCase() }), null);
  assert.equal(fileEntry({ storedId: `${STORE_ID}.exe` }), null);
  assert.equal(fileEntry({ sha256: 'not-a-hash' }), null);
  assert.equal(fileEntry({ sizeBytes: 0 }), null);
  assert.equal(fileEntry({ sizeBytes: ATTACHMENT_MAX_BYTES + 1 }), null);
  assert.equal(fileEntry({ sizeBytes: ATTACHMENT_MAX_BYTES }).sizeBytes, ATTACHMENT_MAX_BYTES);
  assert.equal(ATTACHMENT_STORE_ID.test(STORE_ID), true);
});

test('the host import result is validated before it becomes a reference', () => {
  const entry = attachmentFromStore(hostRecord(), { now: '2026-12-16T09:00:00.000Z' });
  assert.equal(entry.type, 'image');
  assert.equal(entry.name, 'نمودار.png');
  assert.equal(entry.extension, '.png');
  assert.equal(entry.storedId, STORE_ID);
  assert.equal(entry.addedAt, '2026-12-16T09:00:00.000Z');

  assert.equal(attachmentFromStore(hostRecord({ storedId: '../evil' })), null);
  assert.equal(attachmentFromStore(hostRecord({ sizeBytes: ATTACHMENT_MAX_BYTES + 1 })), null);
  assert.equal(attachmentFromStore(hostRecord({ sha256: '' })), null);
  assert.equal(attachmentFromStore(hostRecord({ name: '' })), null);
  assert.equal(attachmentFromStore(null), null);
});

test('normalisation drops damaged and duplicate entries and keeps the cap', () => {
  assert.deepEqual(normalizeAttachments(undefined), []);
  assert.deepEqual(normalizeAttachments('nope'), []);
  assert.deepEqual(normalizeAttachments([null, 5, {}, { type: 'link', url: 'javascript:1' }]), []);

  const duplicateStored = normalizeAttachments([
    fileEntry({ id: 'a', storedId: STORE_ID }),
    fileEntry({ id: 'b', storedId: STORE_ID })
  ]);
  assert.equal(duplicateStored.length, 1, 'one stored file cannot be referenced twice in a record');

  const many = Array.from({ length: 30 }, (_, index) => createLinkAttachment({ name: `l${index}`, url: `https://example.com/${index}` }));
  assert.equal(normalizeAttachments(many).length, ATTACHMENT_MAX_PER_RECORD);
});

test('adding is bounded and removing only drops the reference', () => {
  let record = { id: 'evt_1', attachments: [] };
  record = addAttachment(record, createLinkAttachment({ name: 'a', url: 'https://example.com/a' }));
  assert.equal(record.attachments.length, 1);
  assert.equal(record.id, 'evt_1');

  const full = { attachments: Array.from({ length: ATTACHMENT_MAX_PER_RECORD }, (_, index) => createLinkAttachment({ url: `https://example.com/${index}` })) };
  assert.throws(() => addAttachment(full, createLinkAttachment({ url: 'https://example.com/extra' })), /attachment-limit/);
  assert.throws(() => addAttachment({ attachments: [] }, { type: 'file' }), /attachment-invalid/);

  const two = { attachments: [fileEntry({ id: 'keep' }), fileEntry({ id: 'drop', storedId: OTHER_STORE_ID })] };
  const removed = removeAttachment(two, 'drop');
  assert.equal(removed.attachments.length, 1);
  assert.equal(removed.attachments[0].id, 'keep');
  // AC-3: the entry that stayed is untouched, and nothing describes deleting a file.
  assert.equal(removed.attachments[0].storedId, STORE_ID);
  assert.deepEqual(removeAttachment(removed, 'missing').attachments, removed.attachments);
  assert.equal(typeof removeAttachment, 'function');
  assert.equal(Object.keys(removed).includes('deletedFiles'), false);
});

test('a missing or changed copy is a recoverable state, not a silent ok', () => {
  const map = attachmentStateMap([
    { storedId: STORE_ID, state: 'missing' },
    { storedId: OTHER_STORE_ID, state: 'changed' },
    { storedId: 'not-a-store-id', state: 'ok' },
    { storedId: 'att_' + '1'.repeat(32), state: 'weird' }
  ]);
  assert.equal(attachmentState(fileEntry(), map), 'missing');
  assert.equal(attachmentState(fileEntry({ storedId: OTHER_STORE_ID }), map), 'changed');
  // No answer from the host is "unknown", never "ok".
  assert.equal(attachmentState(fileEntry(), new Map()), 'unknown');
  assert.equal(attachmentState(createLinkAttachment({ url: 'https://example.com' }), map), 'unknown');

  // AC-4: re-picking a file replaces the store reference and keeps the record.
  const record = { id: 'task_1', attachments: [fileEntry({ id: 'lost', storedId: STORE_ID })] };
  const recovered = replaceAttachment(record, 'lost', { storedId: OTHER_STORE_ID, sizeBytes: 10, sha256: 'b'.repeat(64) });
  assert.equal(recovered.attachments[0].storedId, OTHER_STORE_ID);
  assert.equal(recovered.attachments[0].sizeBytes, 10);
  assert.equal(recovered.attachments[0].name, 'گزارش.pdf');
});

test('an invalid attachment list is refused before the document is written', () => {
  assert.deepEqual(attachmentListErrors(undefined), []);
  assert.deepEqual(attachmentListErrors([]), []);
  assert.deepEqual(attachmentListErrors('x'), ['attachments']);
  assert.deepEqual(attachmentListErrors([fileEntry()]), []);
  assert.deepEqual(attachmentListErrors([createLinkAttachment({ url: 'https://example.com' })]), []);

  const broken = attachmentListErrors([
    { type: 'file', storedId: '../../evil', sha256: SHA, sizeBytes: 10 },
    { type: 'link', url: 'javascript:alert(1)' }
  ], 'events[0].attachments');
  assert.ok(broken.includes('events[0].attachments[0].storedId'));
  assert.ok(broken.includes('events[0].attachments[1].url'));
});

test('attachments are additive on events, tasks and inbox items without a change of their own', () => {
  const document = createDefaultData();
  document.events.push(normalizeEvent({ title: 'جلسه', start: { date: '2026-12-16', time: '09:00', tz: 'Asia/Tehran' } }));
  document.tasks.push(normalizeTask({ title: 'کار' }));
  document.inbox.push(normalizeInboxItem({ rawText: 'ثبت خام' }));

  // A document written before P4-06 has no key at all and loads with [].
  assert.deepEqual(document.events[0].attachments, []);
  assert.deepEqual(document.tasks[0].attachments, []);
  assert.deepEqual(document.inbox[0].attachments, []);
  assert.equal(document.schemaVersion, SCHEMA_VERSION);
  assert.equal(SCHEMA_VERSION, 4, 'attachments stayed additive inside the current schema contract');

  const upgraded = upgradeData({
    schemaVersion: 3,
    preferences: {},
    notes: {},
    events: [{
      id: 'e1', title: 'x', allDay: false,
      start: { date: '2026-12-16', time: '09:00', tz: 'Asia/Tehran' },
      attachments: [
        { type: 'link', id: 'att_1', name: 'سند', url: 'https://example.com/doc' },
        { type: 'file', id: 'att_2', name: 'bad', storedId: '../evil', sha256: SHA, sizeBytes: 1 }
      ]
    }],
    tasks: [{ id: 't1', title: 'y', attachments: [fileEntry({ id: 'att_3' })] }],
    inbox: [{ id: 'inbox_1', rawText: 'z', attachments: [createLinkAttachment({ url: 'https://example.com/z' })] }]
  });
  assert.equal(upgraded.schemaVersion, SCHEMA_VERSION);
  assert.equal(upgraded.events[0].attachments.length, 1, 'the unsafe reference is dropped, the link stays');
  assert.equal(upgraded.events[0].attachments[0].type, 'link');
  assert.equal(upgraded.tasks[0].attachments.length, 1);
  assert.equal(upgraded.inbox[0].attachments.length, 1);
  assert.equal(validateData(upgraded).ok, true);

  const json = serializeData(upgraded);
  assert.match(json, /"attachments"/);
  assert.equal(JSON.parse(json).schemaVersion, SCHEMA_VERSION);
});

test('validateData refuses a stored record with a broken attachment list', () => {
  const document = createDefaultData();
  document.events.push(normalizeEvent({ title: 'x', start: { date: '2026-12-16', time: '09:00', tz: 'Asia/Tehran' } }));
  document.events[0].attachments = [{ type: 'file', storedId: '../../etc/passwd', sha256: SHA, sizeBytes: 5 }];
  const result = validateData(document);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((error) => error.startsWith('events[0].attachments')));

  document.events[0].attachments = 'not-a-list';
  assert.equal(validateData(document).ok, false);
});

test('an event edit keeps the attachments the editor did not touch', () => {
  const source = normalizeEvent({
    title: 'قرارداد',
    start: { date: '2026-12-16', time: '09:00', tz: 'Asia/Tehran' },
    durationMinutes: 60,
    attachments: [fileEntry({ id: 'att_keep' }), createLinkAttachment({ url: 'https://example.com/x' })]
  });
  const payload = buildEventEditPayload({
    source,
    scope: 'series',
    values: {
      title: 'قرارداد ویرایش‌شده', allDay: false, startDate: '2026-12-16', startTime: '10:00',
      tz: 'Asia/Tehran', durationMinutes: 60, recurrence: null, reminder: { value: '', edited: false },
      category: null, priority: 'none', status: 'confirmed', description: '', location: '', url: ''
    }
  });
  assert.equal(payload.attachments.length, 2);
  assert.equal(payload.attachments[0].storedId, STORE_ID);
  assert.equal(payload.title, 'قرارداد ویرایش‌شده');
});

test('a display size is stable and readable', () => {
  assert.equal(formatAttachmentSize(0), '0 B');
  assert.equal(formatAttachmentSize(512), '512 B');
  assert.equal(formatAttachmentSize(2048), '2 KB');
  assert.equal(formatAttachmentSize(1536), '1.5 KB');
  assert.equal(formatAttachmentSize(25 * 1024 * 1024), '25 MB');
  assert.equal(formatAttachmentSize(Number.NaN), '0 B');
});

test('the attachment module never reaches the network or the file system', () => {
  const source = read('src/ShavinCalendar.App/Web/js/core/attachments.js');
  for (const forbidden of ['fetch(', 'XMLHttpRequest', 'innerHTML', 'eval(', 'document.', 'localStorage', 'require(']) {
    assert.equal(source.includes(forbidden), false, `attachments.js must not use ${forbidden}`);
  }
  // The UI section renders names with textContent through `h`, never as markup.
  const ui = read('src/ShavinCalendar.App/Web/js/ui/attachments.js');
  assert.equal(ui.includes('innerHTML'), false);
  assert.equal(ui.includes('insertAdjacentHTML'), false);
});
