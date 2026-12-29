# Trash, restore, permanent delete and retention (SHV-05)

This document is written in English because the Persian documentation set is
authored by the repository owner; the behaviour described here is language
neutral and the UI strings ship in both `fa` and `en`.

---

## 1. Summary

SHV-04 turned a delete into a state change with a 15-second Undo. SHV-05 makes
the same records recoverable **after** that window and **across restarts**: a
Trash lists every deleted event, task, trade plan and Inbox capture, restores it
with its stored identity, removes one item or the whole Trash permanently behind
an explicit confirmation, and ages records out after 30 days by default.

The Trash is a **derived view** over the same schema-v4 document. Nothing is
copied, nothing is stored twice, `schemaVersion` stays 4 and no migration runs.
The only write a Trash action performs is the one normal validated save.

**Where it lives:** the Trash is a section of the **History page**
(`viewMode = 'history'`), the surface that already answers "what happened and
what was removed". It is not a new tab and not a separate Settings page, so the
product navigation is unchanged; Settings shows the same count and bytes next to
the storage meter and links to the section.

---

## 2. Data contract

| Section | Field | Meaning |
|---|---|---|
| `events[]` | `deletedAt?` | ISO instant; absent means active (SHV-04) |
| `tasks[]` | `deletedAt?` | ISO instant; absent means active (SHV-04) |
| `trades[]` | `deletedAt?` | ISO instant; absent means active (SHV-04) |
| `inbox[]` | `state` + `deletedAt` | the Inbox keeps its own deleted state (SHV-05 restore) |
| `preferences` | `trashRetentionEnabled` | boolean, default `true`; the 30-day cleanup opt-out |

`trashRetentionEnabled` is an additive preference key: `normalizePreferences`
validates it on its own, an unknown or damaged value falls back to `true`, and a
document without the key keeps the documented default. No schema change.

Nothing about the Trash is stored: there is no trash list, no trash index, no
second file. The view is rebuilt from `deletedAt` on demand and cached per
document version.

---

## 3. What the Trash shows

`buildTrashModel({ events, tasks, trades, inbox, timeZoneId, now })` in
`js/core/trash.js` is pure and returns:

- `items[]`: `{ kind, id, title, preview, deletedAt, deletedDay, recurring,
  attachmentCount, attachmentBytes }`, newest deletion first, ties broken by kind
  then id so the order is stable across reloads;
- `counts`: `{ total, event, task, trade, inbox }`;
- `bytes`: `{ records, attachments, total }` — `records` is
  `measureDocumentBytes` of the trashed slice, `attachments` is the sum of the
  `sizeBytes` of the stored files **only** a trashed record still references;
- `retentionDays` (30).

Titles are short: the event/task title, the trade setup, or the first line of a
capture, clipped to 120 characters. The preview is the description, the next
action, the rationale or the rest of the capture, clipped to 160. A row never
renders a whole record, and **no title, preview, note or file name is written to
the diagnostic log** — only counts and result codes.

An Inbox item counts as trashed only when its `state` **and** its `deletedAt`
agree; a damaged marker never makes an active record look deleted.

---

## 4. Restore

`planTrashRestore(data, { kind, id })` returns `{ ok, section, records, record }`
or a reason (`missing`, `not-trashed`, `invalid-target`, `damaged`). The
controller assigns only that one section, then the normal save path runs.

A restore changes exactly one thing — the deletion state:

- the id is the stored id;
- an event keeps its recurrence rule, `overrides`, `exdates`, `rdates` and
  `unsupportedProperties`;
- a task keeps `dependsOn`, `waitingReason`, `dueHistory`, `status` and its
  `completedAt`;
- a trade keeps its plan content, `links` and `postTrade`;
- an Inbox capture keeps its raw text, its confirmed `kind` and its
  `convertedTo` trace — a capture that was converted before it was deleted
  returns as `converted`, never as a duplicate draft; an unconfirmed capture
  returns to `draft` and an open one to `open`;
- every attachment reference is the stored one; no file is copied or moved.

A restore of an active record is refused (`not-trashed`), so a double click or a
stale row can never rewrite a live record.

---

## 5. Permanent delete

`planTrashPurge(data, targets)` is the only planner behind both "Delete
permanently" and "Empty Trash". It returns the changed sections, the removed
counts, `skipped` entries (an **active** record named in the request is never
removed), and the attachment decision:

```
freedStoredIds      files that may be deleted
retainedStoredIds   files kept because a record still references them
orphanCandidates    files kept because the reference scan was incomplete
integrity           { complete, reasons }
```

Rules:

1. Only a trashed record can be removed.
2. A stored file is deleted only when **every** reference in the document is
   gone. `attachmentReferences` counts `active` and `trashed` references per
   stored id across events, tasks, trades and Inbox captures; a file an active
   record shares with a trashed one is never freed.
3. When the scan cannot be complete — an unknown top-level key (a schema-v4
   document may carry one verbatim), a damaged section, a damaged record, or an
   attachment entry without a resolvable store id — **no file is deleted**. The
   file is reported as an orphan candidate instead.

The order is: write the document, and only after the save answered `ok` ask the
host to remove the files. The host does not trust that request: it re-reads the
persisted document, scans every string value for an `att_` id and keeps every
candidate that still appears there (and keeps everything when the document
cannot be read or parsed). `AttachmentStore.PurgeUnreferenced` then validates
each id against the fixed store alphabet, skips a staging `*.tmp` file and
reports a file the file system refuses to delete instead of dropping it.

Confirmations:

- one item: one dialog naming the record, `Delete permanently`;
- empty the Trash: **two** dialogs. The first states the scope ("all N items"),
  the second states that the action cannot be undone and that unreferenced
  attachment files are removed too. Cancelling either one writes nothing.

---

## 6. Retention

- Window: `TRASH_RETENTION_DAYS` = 30, measured from `deletedAt`.
- Default: enabled (`preferences.trashRetentionEnabled`).
- Opt-out: the switch in the Trash section and in Settings → storage. Turning it
  off removes nothing automatically and keeps every record until the user acts.
- Maintenance point: `runTrashRetention()` runs once at startup, after the first
  paint. It is idempotent — a second run on the cleaned document finds nothing
  due — and it writes through the same validated save path, so a cleanup never
  bypasses document validation or the backup service.
- Determinism: `planTrashRetention(data, { now, retentionDays, enabled })` takes
  the instant as an argument, so the tests move the clock instead of waiting. A
  record deleted exactly 30 days ago is due; one minute younger is not.
- Logging: counts only.

---

## 7. Export, import and backups

The Trash is part of the document, so the full-document export, the verified
backups and an import keep deleted records by default. There is **no** "exclude
Trash" switch: adding one would need an explicit, opt-in control and a second
code path, and the default that keeps a user's deleted record is the safe one.

A permanent delete is an ordinary document change: the next scheduled backup
captures the smaller document, and a restore of an older backup brings the
record back.

---

## 8. Accessibility

- Every row action is a real `<button>` with a localized `aria-label` and
  `title` that name the record, e.g. "Restore: Meeting".
- The section is a `<section aria-labelledby>`; the heading is focusable and is
  the fallback focus target.
- After a row action the focus moves to the next row's Restore button, or to the
  section heading when the Trash is empty — never to the top of the document.
- The count is a `role="status"` live region.
- The retention switch is a labelled checkbox inside a `check-row`, the empty
  action is disabled while the Trash is empty, and both the dialog and the rows
  work with the keyboard only.

---

## 9. Limitations

- A hard-deleted record leaves no tombstone: after a permanent delete or the
  30-day cleanup the record cannot be restored. The History page states this.
- The Trash estimate is a measurement of the records plus the referenced file
  sizes; it is not a byte-exact accounting of the whole data folder.
- Attachments removed by a purge are not covered by the backup service's
  `attachments` copy; a restore of an older backup restores the document
  reference, and the file may then be missing (reported as `missing` by the
  attachment section). This is unchanged from SHV-04/P8-03.
- Windows runtime behaviour — a real file deletion, a read-only data folder, a
  restart in the middle of a cleanup — is **NOT RUN** on Linux/Chromium.

---

## 10. Tests

| Layer | File | What it pins |
|---|---|---|
| Node unit | `tests-js/trash.test.js` | the model, per-kind restore, purge safety, the reference scan, retention boundaries, export default, i18n parity |
| Chromium | `tests-js/browser/trash.mjs` | the section, the rows, Enter-to-restore, focus, reload persistence, both confirmations, the stored opt-out, the storage panel |
| Core (.NET) | `src/ShavinCalendar.Core.Tests/AttachmentPurgeTests.cs` | the file purge, referenced/shared files, invalid ids, staging files, the document scan |
| Static | `tests-js/bridge-contract.test.js` | the `purgeAttachments` action exists on both sides |
