# Reversible deletion and immediate Undo (SHV-04)

This document is written in English because the Persian documentation set is
authored by the repository owner; the behaviour described here is language
neutral and the UI strings ship in both `fa` and `en`.

---

## 1. Summary

Before SHV-04, deleting an event, task or trade plan removed the record from the
stored document. Deleting is now a **state change**: the record stays in the
document and only gains a `deletedAt` ISO marker. A toast offers **Undo** for
15 seconds and restores the exact record. `schemaVersion` stays 4 and no
migration runs; a document without `deletedAt` (every document written before
this change) loads with every record active.

The Inbox keeps its own `state: 'deleted'` + `deletedAt` machine. It is not
replaced by a second flag; only the shared recovery affordance (the Undo toast)
was added around it.

---

## 2. Data contract

| Section | Field | Meaning |
|---|---|---|
| `events[]` | `deletedAt?` | ISO instant; absent means active |
| `tasks[]` | `deletedAt?` | ISO instant; absent means active |
| `trades[]` | `deletedAt?` | ISO instant; absent means active |
| `inbox[]` | `state: 'deleted'` + `deletedAt` | unchanged Inbox machine |

Rules:

- `normalizeEvent` / `normalizeTask` / `normalizeTradeEntry` keep only a valid
  ISO timestamp and drop anything else.
- `validateData` reports an invalid `deletedAt` (the document is refused by the
  normal write path), and `normalizeEvent` drops it on load.
- `markRecordDeleted(record)` returns a **copy**; a second delete keeps the
  first timestamp (idempotent).
- `restoreRecord(record)` only removes the marker.
- Deleting one occurrence (`exdates`) and "this and future" (truncating
  `until`) are not trash operations and never set `deletedAt`.

---

## 3. One predicate for every consumer

`js/core/record-lifecycle.js` is pure, has no imports and owns:

```
UNDO_WINDOW_MS = 15000
normalizeDeletedAt(value) -> string | null
isRecordDeleted(record) -> boolean
activeRecords(list) -> record[]
markRecordDeleted(record, { now }) -> record
restoreRecord(record) -> record
```

`model.js` re-exports all of them. Consumers:

| Consumer | Behaviour |
|---|---|
| Month / week / day / year / agenda | `expandOccurrences` returns `[]` for a deleted event |
| `dayInfo`, day timeline, day capacity | deleted tasks are not in the day list or the metric |
| Search | `upsertSearchRecord` never indexes a deleted record |
| Personal report, trade report | `isRecordDeleted` filters the aggregation |
| Now & Next | a deleted task is not a candidate and not counted |
| Daily/weekly review | `buildReview` skips deleted tasks |
| Activity history | a deleted event/task contributes no rows |
| Reminders | deleted events expand to nothing; deleted tasks are skipped |
| Footer counts | `activeRecords` |
| Task dependency graph | a deleted dependency is reported as `trashed`, not `missing` |

`isTaskOpen` itself returns `false` for a deleted task, so every query built on
it (review, Now & Next, reminders) is correct without a second check.

---

## 4. User experience

- Deleting an event, a task or a trade plan shows a message plus an **Undo**
  button for 15 seconds.
- The button is a real `<button class="toast-action">` with `title` and
  `aria-label`; it is reachable with Tab and runs on Enter/Space. The toast
  itself keeps `pointer-events: none`, so it can never swallow a click meant for
  a dialog underneath; only the button is hittable.
- An ordinary notice (for example "Task saved", or an error toast) does not
  replace an open Undo toast. It waits in the existing bounded queue, which
  still ranks an error above a success; the persistent storage-failure banner
  is a separate surface and is never delayed. A queued entry that carries an
  action is never the evicted entry, and if its 15 s window closes while it is
  still queued the action is dropped instead of appearing late.
- Deleting one occurrence or "this and future" shows
  `eventOccurrenceRemoved` / `eventFutureRemoved` and no Undo button, because
  the series itself was not deleted.
- Deleting is refused on a read-only document (`futureSchemaReadOnly`).

---

## 5. What a soft delete never touches

- **Attachments**: no file is removed from `AttachmentStore`; attachments are
  references and stay as they are.
- **Task dependencies**: `detachTaskDependencies` is not called, so the graph
  comes back exactly and another task shows the dependency as trashed.
- **Inbox conversion undo**: reverting a conversion now marks the created
  record instead of splicing it out; a later conversion revives the same
  derived id, so no duplicate record is created.
- **Export/import and backups**: the full-document export keeps soft-deleted
  records, the trade journal export does too, and the backup service copies the
  document as it is.

---

## 6. Limitations

- A Trash page (browse, restore, delete permanently) is SHV-05. In this build a
  soft-deleted record is preserved in the document but hidden from the active
  UI.
- Two deletes in a row: the Undo button belongs to the most recent delete. The
  previous record is still in the document but has no immediate button until
  SHV-05.
- The 15 second window is fixed and not user-configurable.
- Real WPF/WebView2 behaviour (focus, click routing, Windows notifications) is
  **NOT RUN** on Windows. The automated evidence is Chromium only.

---

## 7. Tests

- `tests-js/soft-delete.test.js` — lifecycle, validators, export/import,
  search, Now & Next, reports, activity, attachments, the 15 s bound.
- `tests-js/browser/soft-delete.mjs` — delete/Undo for an event, a task, an
  inbox item and a trade plan in Chromium; search filtering; `exdates` for one
  occurrence; the keyboard-reachable button; the toast queue.
- `tests-js/inbox-convert.test.js` — conversion undo keeps the record.
- `tests-js/overlay-fit.test.js` — an action entry is never evicted from the
  queue.
- `ShavinCalendar.Core.Tests` (`DataFileStoreTests`) — the `deletedAt` marker
  survives the real save/load path.
