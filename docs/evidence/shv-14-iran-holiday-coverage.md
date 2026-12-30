# SHV-14 — Iran holiday coverage and redistribution provenance

Date: 2026-12-30
Branch: `agent/SHV-14-iran-holiday-coverage`
Branch base: `main` at `af0c39e84006af8e547f3322324421873d388780`
Scope: `src/ShavinCalendar.App/Web/data/holidays/ir.json`, the holiday core
(`js/core/holidays.js`), the release gate, the Settings holiday section and the
holiday documentation. No schema change, no migration, no new record type.

## 1. What the audit claim actually said

The audit item states the Iran dataset "declares years 1403 and 1405". The file
declares:

```json
"effectiveYears": [1403, 1405]
```

`effectiveYears` is an **inclusive range**, not a list of years: `inRange()` in
`js/core/holidays.js` accepts every year from 1403 to 1405, so 1404 is inside the
declared coverage and its dates are produced today. The range is truthful for
*rule* coverage, because the dataset stores recurring rules (fixed Jalali dates
and Hijri month/day occasions) rather than per-year records.

The real defect behind the claim is different and confirmed: **the range was the
only statement about years, so a reader (or a release reviewer) could not tell
rule coverage from verification.** Nothing in the file, the coverage report or
the Settings surface said that no year was ever checked against the cited source.
That is what this change fixes.

## 2. Sources consulted (retrieved 2026-12-30)

The build sandbox is the Linux CI container, so reachability was measured from
there with `curl --max-time 15`:

| Source | Identity | Result |
|---|---|---|
| `https://calendar.ut.ac.ir/` | Calendar Centre, Institute of Geophysics, University of Tehran (the body that publishes the official Iranian calendar) | **no response** — connection timeout from the build sandbox |
| `https://www.time.ir/` | the dataset's declared source (unofficial compilation) | **no response** — connection timeout |
| `https://www.rrk.ir/` | Official Gazette of the Islamic Republic of Iran | **no response** — connection timeout |
| `https://cabinet.ir/` | Government Cabinet information site | **DNS resolution failure** |
| `https://en.wikipedia.org/wiki/Public_holidays_in_Iran` | Wikipedia, revision `1380962158` of `2026-10-19T02:28:56Z` | **HTTP 200**, content read |

Wikipedia's own rights metadata (`action=query&meta=siteinfo&siprop=rightsinfo`)
reports `https://creativecommons.org/licenses/by-sa/4.0/deed.en` — *Creative
Commons Attribution-Share Alike 4.0*. So that page's **text** may be redistributed
with attribution and share-alike.

## 3. What was verified, and what was not

### Verified (cross-check of the rule list, not a year announcement)

The Wikipedia table lists the statutory Jalali holidays as Farvardin 1–4, 12 and
13, Khordad 14 and 15, Bahman 22 and Esfand 29, and the religious occasions as
Muharram 9/10, Safar 20/28/(29 or 30), Rabi' al-Awwal 8/17, Jumada al-Thani 3,
Rajab 13/27, Sha'ban 15, Ramadan 21, Shawwal 1/2/25 and Dhu al-Hijjah 10/18.
That matches the bundled `official` (10 entries) and `religious` (17 entries)
lists one for one.

One entry needed a correction. The dataset hardcoded **30 Safar** for the
Martyrdom of Imam Reza, while the occasion is **29 or 30 Safar** (the last day of
the month). With the default Umm al-Qura provider, Safar 1447 has 29 days, so the
hardcoded 30 matched nothing and the occasion **did not exist at all in 1404**.
This was a real, reproducible hole in 1404 coverage:

| Jalali year | Safar length (Umm al-Qura) | Old rule (`day: 30`) | New rule (`dayRule: "last"`) |
|---|---:|---|---|
| 1403 | 30 | resolves (2024-09-03) | resolves (2024-09-03) |
| 1404 | 29 | **no date at all** | resolves (2025-08-23) |
| 1405 | 30 | resolves (2026-08-13) | resolves (2026-08-13) |

The fix is a rule, not a copied year: `dayRule: "last"` matches the last day of
the Hijri month computed by the *selected* provider, so the entry follows the
month length instead of assuming 30. It adds no date literal and no year-specific
record, and the entry keeps `category: religious` / `provenance: unofficial`.

### Not verified — and therefore not added

- **No 1404 official announcement was read.** No Iranian primary source was
  reachable from this environment, so the 1404 statutory list and the 1404 lunar
  dates are **NOT VERIFIED** against an official announcement. Nothing was copied
  from a neighbouring year and no lunar date was shifted by hand.
- **Redistribution permission was not established.** `time.ir` publishes no
  explicit redistribution licence, and no Iranian government source could be
  reached to ask. Wikipedia's CC BY-SA 4.0 does permit redistribution of its
  text, but it is a secondary, rule-based source, so it was used only as a
  cross-check of the rule list — the dataset's own provenance and
  `licenseStatus: "unconfirmed"` are unchanged.

Consequently `licenseStatus` stays `unconfirmed` and `verifiedYears` is empty.
The dataset is **not** presented as an official or verified per-year list.

## 4. Change

| Area | Change |
|---|---|
| `ir.json` | `version` `2026.1` → `2026.2`; new `verifiedYears: []`; `notesFa` states the 1404 blocker; the Imam Reza entry uses `dayRule: "last"`; new SHA-256 digest |
| `js/core/holidays.js` | `verifiedYears` validated (unique integer subset of `effectiveYears`, empty allowed); `metadata()` reports it; `coverage()` adds `verifiedYears` and `yearsVerified`; `dayRule: "last"` is validated and matched against the provider's month length |
| `js/ui/settings.js` | coverage line and every dataset row show `Source-verified years`; a row with no verified year carries an explanatory note |
| `js/core/release-gate.js` | the `holiday-licence` gate names unverified years and can never reach `pass` on a declared range with no verified year |
| `scripts/release-gate.mjs` | the collector passes `effectiveYears` and `verifiedYears` |
| `i18n.js` | `holidayVerifiedYears`, `holidayVerifiedYearsNone`, `holidayCoverageUnverifiedNote` in `fa` and `en` |

The digest was rewritten with the repository mechanism
(`node scripts/holiday-digests.mjs --write`) and re-verified with
`node scripts/holiday-digests.mjs`; `un-observances.json` was left byte-identical.

## 5. User-visible behaviour

- Settings → Holidays now reads e.g. `جزئی (داده همراه؛ مجوز تأییدنشده) ·
  سال‌های پوشش: ۱۴۰۳–۱۴۰۵ · سال‌های تأییدشده با منبع: هیچ · منطقه: سراسری`.
- Each dataset row shows `سال‌های تأییدشده با منبع: هیچ` and the note *"Dates in
  this range come from recurring rules; they are not verified against an official
  source and no redistribution licence is confirmed."*
- Holidays still render for 1404, labelled `unofficial`, and the Martyrdom of
  Imam Reza now appears in 1404 as well.
- The release gate reports `holiday-licence` as `partial` with
  `licence not cleared: ir-official=unconfirmed, un-observances=unconfirmed; no
  source-verified year: ir-official (1403–1405)`, so `stable` stays unreachable.

## 6. Test evidence

| Check | Command | Result |
|---|---|---|
| Holiday unit tests | `node --test tests-js/holiday-coverage.test.js tests-js/holidays.test.js` | 22 passed, 0 failed |
| Release-gate unit tests | `node --test tests-js/release-gate.test.js` | passed |
| Privacy audit (HOL-01) | `node --test tests-js/privacy-audit.test.js` | passed |
| Digest check | `node scripts/holiday-digests.mjs` | `ir.json: verified`, `un-observances.json: verified` |
| Chromium holiday suite | `node tests-js/browser/holidays.mjs` | 4 of 4 scenarios passed |

Windows/WPF/WebView2 rendering of the Settings section is **NOT RUN**; the
Chromium evidence above is Chromium only.

## 7. Remaining limitations (documented, not hidden)

1. **1404 is not officially verified.** No primary source was reachable. Adding
   the 1404 rows requires a reachable official source *and* a redistribution
   permission; both are open.
2. **Licence is unconfirmed** for both bundled datasets, so `stable` remains
   blocked by the `holiday-licence` gate (R-15).
3. **Lunar dates are observational.** Iran's official calendar may differ by one
   or two days from the Umm al-Qura/tabular providers; the user-facing
   `hijriAdjust` setting and the `notesFa` warning are unchanged.
4. **Other month-length assumptions.** Only the Safar 30 entry was a
   month-length rule; the other 16 lunar entries are fixed month days and are
   unaffected. No further entry was changed without evidence.
5. **A CC BY-SA re-derivation is a product/legal decision** (attribution and
   share-alike notices would have to ship), so it is not done here.
