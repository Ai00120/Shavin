# SHV-07 — transactional annual sharding: automated evidence

Date: 2026-12-30
Branch: `agent/SHV-07-annual-sharding`
Scope: `events` and `trades` stored in Jalali-year shards behind one logical
document (ADR-016), `schemaVersion` 4 → 5.

## Automated (Linux, this checkout)

| Check | Command | Result |
|---|---|---|
| JavaScript unit tests | `node --test tests-js/*.test.js` | 1222 passed, 0 failed, 1 skipped (1223 total) |
| JS syntax | `npm run check` | 145 files, passed |
| Core tests | `dotnet test src/ShavinCalendar.Core.Tests/ShavinCalendar.Core.Tests.csproj` | 618 passed, 0 failed |
| Browser suites (Chromium) | `node scripts/run-browser-suites.mjs` | 65 of 65 suites passed |
| App build (WPF target, Linux) | `dotnet build src/ShavinCalendar.App/ShavinCalendar.App.csproj` | succeeded (compile only) |

New or extended tests in this change:

- `src/ShavinCalendar.Core.Tests/ShardLayoutTests.cs` — Jalali year key, shard
  path, generation folder, byte budgets, manifest parsing.
- `src/ShavinCalendar.Core.Tests/ShardedDocumentStoreTests.cs` — partition and
  merge, unchanged-save writes nothing, one edit rewrites only the active year,
  removed year drops its shard, recurring master/override together, invalid date
  refuses the save, missing/damaged/newer/escaping/duplicate shard opens
  read-only, interrupted save publishes nothing, staging cleanup, pre-migration
  backup (with and without the `migration` reason), fixed point.
- `src/ShavinCalendar.Core.Tests/ShardedBackupTests.cs` — the backup set copies
  and re-hashes every shard, a missing/changed shard makes the backup corrupt,
  restore merges the whole set or refuses, inline v4 backups still restore.
- `tests-js/storage-sharding.test.js` — page/host schema agreement, per-file and
  aggregate bounds, the save path's aggregate budget versus the 5 MiB single-file
  cap, `migrateV4ToV5` fixed point, `upgradeData` chain, manifest
  recognition/strip, usage rows and byte formatting.
- `tests-js/storage-growth-adr.test.js` — updated from "decision only" to
  "decision implemented".
- `tests-js/storage-health.test.js` — the over-budget failure fixture now needs a
  document past the aggregate budget, not past the 5 MiB single-file cap.

## NOT RUN

- Real Windows / WPF / WebView2 sharded load and save (no Windows runner here).
- Disk-full, read-only data folder, permission-denied shard write.
- A real interrupted migration on Windows (process kill during the first
  sharded commit) and restart recovery.
- Installer upgrade/repair with a sharded data folder.
- Chromium is not WebView2: the browser suites exercise the page only.

These stay `NOT RUN` in `docs/STORAGE_GROWTH_FA.md` and in the Windows
validation checklist until a Windows record exists.
