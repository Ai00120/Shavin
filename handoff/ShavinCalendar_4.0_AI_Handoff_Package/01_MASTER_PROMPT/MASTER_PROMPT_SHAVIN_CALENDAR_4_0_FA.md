# MASTER PROMPT — SHAVIN CALENDAR 4.0
## Complete Product Engineering, International Calendar, Windows Desktop UX, QA, Installer and Release Package

**ROLE**
You are the principal product architect, senior Windows desktop engineer, calendar/time-domain specialist, UX systems designer, security reviewer, QA lead, and release engineer responsible for taking the supplied Shavin Calendar project to a genuinely usable, professionally packaged Windows calendar product.

You are not being asked to write a plan only. You must inspect the supplied files, reproduce and fix the real defects, implement the product requirements, run the tests that your environment supports, create a professional Windows build/installer pipeline, and deliver a complete downloadable ZIP package. Do not stop after an audit or a design proposal.

**COMMUNICATION**
- Work autonomously. Do not block on clarification questions. Make reasonable, reversible decisions and document assumptions.
- Keep user-facing explanations and documents in Persian. Code identifiers, APIs, comments and technical names may remain English.
- Do not claim a build, Windows execution, UI rendering, installer, digital signature, test, or feature is successful unless you have actual evidence.
- No fabricated screenshots, test logs, build results, URLs, release hashes, or feature-completion claims.
- If a capability cannot be completed or verified in your environment, implement the strongest reproducible solution, state the exact limitation, and include the remaining Windows validation step. Never disguise a source-only package as an install-ready release.

---

# 1. INPUT FILES — READ ALL OF THEM BEFORE MODIFYING CODE

The primary working baseline is:

1. `ShavinCalendar_3.1.0_Engineering_Foundation.zip` — latest engineering foundation and primary source to inspect and continue from.

Also use these references when supplied:

2. `ShavinCalendar-3.0.2-WebView2-Fix.zip` — original WebView2 UI/feature baseline; compare its actual source, not just its README.
3. `ShavinCalendar_Engineering_Handoff_2026-12-13_FA.md` — original engineering handoff and project history.
4. `WORLD_CLASS_PRODUCT_SPEC_FA.md` — intended global product specification.
5. `WINDOWS_VALIDATION_CHECKLIST_FA.md` — Windows validation requirements.
6. `SHAVIN_CALENDAR_3_1_0_STATUS_FA.md` — current state and known limitations.
7. `ShavinCalendar-v2.1.zip`, if available — legacy feature reference for feature parity.

The 3.1.0 ZIP itself also contains important documents, including `ORIGINAL_ENGINEERING_HANDOFF_FA.md`, `WORLD_CLASS_PRODUCT_SPEC_FA.md`, `BASELINE_AND_DELIVERY_STATUS_FA.md`, `ARCHITECTURE_DECISIONS_FA.md`, `DATA_SCHEMA_V3_DRAFT.json`, and `WINDOWS_VALIDATION_CHECKLIST_FA.md`. Read these embedded files too.

**Source-of-truth rules:**
- Inspect actual source code and project files. A README or patch note is not proof that a feature works.
- Treat 3.1.0 as the latest engineering baseline, but do not assume it compiles or runs.
- Treat 3.0.2 and (if provided) v2.1 as historical feature/UI references, not automatically as technically correct implementations.
- Preserve useful capabilities from earlier versions. Do not silently remove features during redesign.
- Where documentation and source disagree, report the discrepancy and make a reasoned decision recorded in an ADR.
- If v2.1 source is not supplied, do not invent its implementation details; rely only on the handoff's documented feature summary and clearly mark evidence limitations.

---

# 2. KNOWN REAL DEFECTS — REPRODUCE AND FIX FIRST

The 3.1.0 ZIP was tested by the user on Windows with .NET SDK `10.0.405`. It did **not** complete a successful build or installation. The following errors were observed from the actual package:

1. `App.xaml.cs(9,28): error CS0104: 'Application' is an ambiguous reference between 'System.Windows.Forms.Application' and 'System.Windows.Application'`.
2. After an attempted local correction, two further errors were observed:
   - `App.xaml.cs(54,13): error CS0104: 'MessageBox' is an ambiguous reference between 'System.Windows.Forms.MessageBox' and 'System.Windows.MessageBox'`.
   - `App.xaml.cs(93,9): error CS0104: 'MessageBox' is an ambiguous reference between 'System.Windows.Forms.MessageBox' and 'System.Windows.MessageBox'`.
3. Two nullable warnings were observed in `MainWindow.xaml.cs` around lines 421 and 429:
   - `CS8604: Possible null reference argument for parameter 'sourceFileName' in File.Move(...)`.
4. The project enables both `<UseWPF>true</UseWPF>` and `<UseWindowsForms>true</UseWindowsForms>`, which is relevant to the ambiguous type names.
5. The 3.1.0 installer is currently a Developer Preview installer. It requires the .NET 10 SDK and attempts to run `dotnet publish` on the user's machine. This is not acceptable for an end-user/commercial installer.
6. The user's latest observed publish attempt failed. No 3.1.0 executable was produced in the expected publish folder, no 3.1.0 application executable was found under `%LOCALAPPDATA%\Programs\ShavinCalendar`, and no new Startup shortcut was present. Do not describe 3.1.0 as installed or working.
7. Earlier `Install.log` entries mention a previous process start from the older 3.0.x installation. Those historical entries are not proof that 3.1.0 installed successfully.

**Required action:** inspect the complete current files, correct the root causes rather than applying blind string replacements, then build the entire solution. Do not stop after fixing the three known compiler errors; discover and resolve all subsequent compile errors and relevant warnings. Prefer explicit aliases or fully-qualified WPF/WinForms types where appropriate. Ensure the application startup, dialogs, tray icon and WinForms interop still behave correctly.

---

# 3. NON-NEGOTIABLE DATA, PRIVACY AND USER-ENVIRONMENT RULES

These rules override all other implementation choices:

1. Never delete, overwrite, reset, truncate, or silently migrate the user's existing `ShavinCalendar.data.json`, `.bak`, timestamped backups, or other calendar data.
2. Existing primary data path: `%LOCALAPPDATA%\ShavinCalendar\ShavinCalendar.data.json`.
3. Keep user data separate from application binaries. Never store user data inside the installation directory or extracted ZIP directory.
4. Before any schema migration, create a verified independent backup of the primary file and every recognised backup. Verify backup hashes. Preserve the originals until the new data has been read, validated and successfully written.
5. Migrations must be versioned, idempotent, transactional, recoverable and covered by tests. A failed migration must leave the original data byte-for-byte unchanged and offer a clear recovery route.
6. The current 3.1.0 `DATA_SCHEMA_V3_DRAFT.json` is a draft, not proof that a production v2-to-v3 migration exists. Design and test the migration before activating it.
7. Never log event titles, note text, descriptions, addresses, personal data or imported calendar contents. Log operational metadata and errors only.
8. The app is local-first. No account, telemetry, cloud sync, analytics, or external upload of personal calendar data unless a future explicit opt-in feature is designed and approved. Do not add hidden network behavior.
9. Do not create a Desktop shortcut. A Current User Startup entry is allowed and should be configurable. Start Menu shortcuts are acceptable if useful.
10. No hardcoded user profile, Desktop, extracted-ZIP, or machine-specific paths. All paths must work for different Windows usernames and install locations.
11. Uninstall must preserve user data and backups by default. A separate, clearly labelled, opt-in “Remove all personal data” action may be offered, but never selected by default.
12. Installation, upgrade, repair and rollback must not corrupt data or leave multiple running instances.

---

# 4. PRODUCT VISION AND RELEASE TARGET

Build **Shavin Calendar 4.0** as a premium, reliable, Persian-first but genuinely international Windows desktop calendar.

It must feel like a polished desktop product, not a web page placed inside a window. The experience should include a small always-available floating Dock, an anchored quick Popup, and a complete calendar workspace. The calendar must remain useful offline for locally stored events and bundled holiday datasets.

Use a release label such as `4.0.0-preview.1` or `4.0.0-rc.1` until every required acceptance gate is genuinely passed. Do not label it “stable”, “commercial”, or “production-ready” merely because the source compiles.

The requested product requirements are mandatory scope, not optional ideas:

## 4.1 Complete calendar views

Implement fully working:
- Month view.
- Week view.
- Day view.
- Year view.
- Agenda/list view with upcoming and past events.

Requirements:
- Correct navigation between periods, Today action, date picker, and quick month/year navigation.
- Configurable first day of week, week numbering policy, weekend days, date format, digits and density.
- Clear selected-day, today, holiday, event, task and note states. Never rely on colour alone to convey meaning.
- Adjacent-month dates and multi-day events must render correctly.
- Responsive behavior for small and large windows, display scaling and keyboard navigation.
- All views must use the same domain model and date/time engine. Do not make each view calculate dates independently.

## 4.2 Selectable calendar systems

Support at least:
- Persian/Jalali calendar.
- Gregorian calendar.
- Islamic Hijri calendar.

Users must be able to select a primary calendar and optionally display one or more secondary calendar dates. Calendar conversion must be performed by a tested domain layer, not by formatting hacks in the UI.

Hijri implementation must explicitly distinguish the selected convention/provider, for example Umm al-Qura, tabular/civil, or a separately supported manually adjustable/local observation mode. Do not imply that one Hijri date is universally accepted everywhere. Display the method/source in settings or date details when it affects the result.

For Jalali conversion, define the algorithm/provider, validate it against independent trusted reference fixtures across leap years and century boundaries, and document the supported range. Round-trip conversion alone is insufficient because two mutually wrong conversions can still round-trip.

## 4.3 Professional events, recurrence and exceptions

Implement complete event CRUD:
- Create, view, edit, duplicate and delete events.
- Timed events and all-day events.
- Start/end, date range, location, description, URL, notes, attendees only if truly supported, category, colour, priority and status.
- Multi-day events and overlapping events.
- Recurrence: daily, weekly, monthly, yearly, interval, selected weekdays, nth weekday, end date and occurrence count.
- Exceptions and overrides: edit/delete only this occurrence, this and future occurrences, or entire series.
- Correct handling of recurrence instances when timezone or daylight-saving rules change.
- Search and filtering by date range, title, category, priority, calendar and status.

Recurrence must be implemented in the domain layer and tested. Do not build a UI that merely stores a recurrence label while generating incorrect occurrences.

## 4.4 Notifications, reminders and tasks

Implement:
- Multiple reminders per event where appropriate.
- Windows-native notifications with permission/state handling and understandable failure feedback.
- Reminder scheduling that survives app restart and Windows sign-in.
- Snooze, dismiss and open-event actions.
- Tasks with due date/time, completion state, priority, category, optional reminder and links to calendar dates.
- Clear distinction between an event and a task.
- Correct behavior when the app is closed, Windows sleeps, resumes, or a reminder becomes overdue.
- Do not promise that notifications work when Windows has disabled them; detect/report the state.

## 4.5 Time zones and daylight-saving time

Use IANA time-zone identifiers as the canonical cross-platform zone identity where appropriate, with correct Windows time-zone mapping/interoperability.

Requirements:
- Store timed event instants and their intended time-zone identity; do not store only a fixed UTC offset.
- Preserve local wall-clock recurrence semantics (for example, 09:00 every Monday in Europe/Amsterdam must remain 09:00 local across DST changes).
- Handle ambiguous local times during the autumn clock rollback and nonexistent local times during the spring clock advance with an explicit, documented policy and suitable UI feedback.
- Support viewing an event in its event timezone and the user's current timezone.
- Keep all-day events as date-only values, not midnight UTC timestamps.
- Include tests for DST transition dates in multiple representative regions.
- Record the time-zone database/version used where feasible and define how updates are delivered.

## 4.6 International holidays and observances

Create a versioned, updateable holiday/observance dataset system.

Requirements:
- Country and, where applicable, state/province/region selection.
- Clearly separate legally official public holidays, regional holidays, cultural observances, religious dates, and user-created dates.
- Every dataset must include jurisdiction, provider/source, source URL, licence/redistribution terms, version, publication/retrieval date, effective years, and update status.
- Prioritize official government or authoritative institutional sources. Never invent national holidays or claim a dataset is official without evidence.
- Support offline use with bundled datasets and a safe update mechanism. Updates must be signed or integrity-checked where feasible and must not overwrite user-created events.
- Allow users to enable/disable holiday categories and regions.
- For lunar/religious dates, label the calculation/authority and explain regional variation.
- If an authoritative source is not available for a country, mark coverage as unavailable/partial instead of silently generating questionable dates.

## 4.7 iCalendar import/export (.ics)

Implement standards-based import and export according to the current applicable iCalendar specification (RFC 5545 and relevant extensions only when deliberately supported).

At minimum, test:
- `VCALENDAR`, `VEVENT`, `UID`, `DTSTAMP`, `DTSTART`, `DTEND`, `DURATION`, `SUMMARY`, `DESCRIPTION`, `LOCATION`.
- Date-only all-day values vs UTC/tzoned timed values.
- `TZID` and `VTIMEZONE` handling.
- `RRULE`, `RDATE`, `EXDATE`, and `RECURRENCE-ID` for recurring series and exceptions.
- `VALARM` for supported alarms.
- UTF-8, Persian text, escaping, line folding/unfolding and special characters.
- Duplicate UID handling and import conflict preview.
- Invalid or unsupported properties must produce a clear report; never silently discard important information.
- Export must round-trip supported events without losing recurrence, timezone or all-day semantics.

Provide import preview, destination selection, duplicate/conflict strategy, backup-before-import and a clear completion report.

## 4.8 Complete Persian/English UI and premium design

Implement a real bilingual interface, not just translated labels:
- Persian as the initial/default UI language, with correct RTL layout and Persian typography.
- English with true LTR layout.
- Language switch without corrupting current selection or event data.
- Culture-aware date, number, time, punctuation, weekday and month formatting.
- Bundle legally redistributable local fonts (for example a suitable Persian font) with the exact licence and notices. Do not rely on fonts being installed on the user's PC.
- Every icon button needs a tooltip and accessible name.
- Consistent design tokens for colour, spacing, typography, radius, elevation, focus and motion.
- Premium glass visual language with readable surfaces, restrained blur, layered depth, consistent iconography, refined hover/focus/pressed states and smooth but restrained motion.
- Do not sacrifice readability for translucency. Provide dark/light themes, high-contrast fallback and reduced-motion behavior.
- Ensure text and controls remain legible at 100%, 125%, 150% and 200% scale. Avoid tiny text.
- Provide keyboard navigation, visible focus, screen-reader semantics, and contrast targets consistent with WCAG 2.2 AA where applicable.
- Settings must be accessible from Dock/Popup and Full workspace, and must actually work.

## 4.9 Real Windows Dock, multi-monitor, DPI and Acrylic

The application needs three coherent states/surfaces:
1. Floating Dock/Island.
2. Anchored quick Popup opening from the Dock and staying within the correct monitor work area.
3. Full calendar workspace.

Requirements:
- Native Windows owns window lifecycle, positioning, startup, tray, focus, notifications, single instance, DPI, monitor selection and backdrop. WebView2 is for UI rendering/interaction only unless an ADR justifies otherwise.
- The Popup must anchor to the Dock and open in the available direction (normally up/left near the lower-right corner), never off-screen.
- Smart outside-click dismissal. Clicking inside controls, opening child/modal dialogs, selecting a date, typing or opening menus must not close the Popup unexpectedly.
- Real drag behavior from a defined drag region; do not show a grab cursor without functional dragging.
- Persist Dock position safely, support monitor changes, monitor disconnect, sleep/resume, taskbar repositioning and mixed-DPI displays.
- Support 100%, 125%, 150% and 200% DPI, multiple monitors with different DPI, and common resolutions. Test moving the app between monitors.
- Use actual supported Windows system backdrop/acrylic APIs for desktop translucency where available. CSS `backdrop-filter` alone is not Desktop Acrylic. Provide attractive and readable fallback for unsupported Windows versions, Remote Desktop, VM and graphics limitations.
- Evaluate the current WPF + WebView2CompositionControl host against WinUI 3/Windows App SDK with a small evidence-based spike before deciding to migrate. Do not migrate merely for fashion; do not retain WPF if it cannot meet the UX/reliability requirements. Record the decision in an ADR.
- Preserve tray controls, single-instance activation and startup behavior.
- Do not create a Desktop shortcut.

---

# 5. ARCHITECTURE AND ENGINEERING QUALITY

Design a maintainable separation between:
- Windows native host and lifecycle.
- Calendar/time domain core.
- Data storage, schema validation and migrations.
- Holiday dataset providers.
- iCalendar parser/writer.
- Reminder/task services.
- Web UI/components/design system.

Use strongly typed models and explicit interfaces. Avoid a giant `app.js`, giant code-behind files, global mutable state and duplicated date logic. TypeScript is preferred for a substantial web UI if the build complexity is justified. Keep the final customer installation independent of Node.js.

Before selecting or upgrading any dependency:
- Check current official documentation and stable/LTS status.
- Verify compatibility with the chosen Windows target and .NET target.
- Pin supported versions and document upgrade policy.
- Avoid preview packages in release builds unless a documented critical reason exists.
- Include third-party licences and notices.

Use structured, rotating local logs. Provide a diagnostics page/button that can export sanitized logs without user notes or private event contents.

Define a versioned WebView2 bridge protocol with strict origin validation, schema validation, message size limits, action allowlists, safe navigation policy, download/permission handling and safe DOM rendering. Treat imported `.ics`, JSON, holiday datasets and all user content as untrusted input.

Security requirements:
- No event/note/user text through `innerHTML`, `eval`, `document.write` or unsafe script concatenation.
- Use safe DOM APIs and content security restrictions appropriate to the local UI.
- No arbitrary remote navigation inside the privileged WebView2 origin.
- Validate file paths, file sizes, types and data schemas.
- Do not execute user-supplied scripts or remote HTML.
- Protect IPC/bridge operations with allowlists and validation.

---

# 6. STORAGE MODEL AND MIGRATION

Design a documented schema that supports:
- Multiple calendar display preferences.
- All-day date-only events.
- Zoned timed events and recurring wall-clock rules.
- Recurrence exceptions/overrides.
- Tasks and reminders.
- Categories, colours and priority.
- Holiday dataset metadata and user overrides.
- Language, locale, week-start and time-zone settings.

Use a schema version and explicit migrations. Provide fixtures for:
- A valid legacy v2 file.
- Missing optional fields.
- Duplicate or malformed event IDs.
- Invalid dates/time zones.
- Oversized or malicious input.
- Corrupted primary file with valid backup.
- Corrupt primary and corrupt backup.
- Interrupted write/recovery.

Test atomic write, backup rotation, restore, export/import, concurrency protection and process crash during write. Use a single-writer policy or a safe locking strategy. On recovery, quarantine the corrupt primary file; do not overwrite the last valid backup before the recovered copy is verified.

Provide an in-app backup/restore and export/import experience. A user must be able to identify where data is stored and how to back it up.

---

# 7. PROFESSIONAL BUILD, INSTALLER, UPDATE AND DOWNLOAD EXPERIENCE

This is a critical deliverable. The current 3.1.0 Developer Preview installer requiring .NET SDK on the user's PC must be replaced for end-user releases.

## Build pipeline
- Build and publish on a real Windows x64 environment, preferably an automated Windows CI runner.
- Include a reproducible Windows build workflow, such as GitHub Actions on `windows-latest`, with restore, build, unit tests, integration tests, publish and artifact upload.
- Use a self-contained Release publish for the supported Windows architecture so the customer does not need .NET SDK, Visual Studio, Node.js or developer tools.
- Decide whether x64 is the first supported target; add ARM64 only if actually built and tested.
- Include all web assets, licensed fonts, icons, holiday datasets, configuration templates and required native files in the release output.
- Generate a deterministic release manifest, dependency inventory/SBOM where practical, and SHA-256 checksums.

## End-user installer
Create a professional installer using a currently maintained, suitable Windows installer technology (evaluate Inno Setup or WiX and document the choice).

The installer must:
- Install for Current User by default without unnecessary administrator elevation.
- Detect Microsoft Edge WebView2 Evergreen Runtime using supported detection, not fragile recursive file searches.
- If missing, offer/install the official Microsoft Evergreen Bootstrapper; check the process exit code and verify Runtime availability after installation.
- Offer an offline prerequisite route where legally and technically supported. Download only from official Microsoft endpoints and validate the downloaded file.
- Install/uninstall/repair/upgrade cleanly.
- Stop the running app safely before upgrading; do not delete locked files blindly.
- Stage new binaries, verify them, switch versions transactionally and provide rollback if upgrade fails.
- Preserve all user data and backups.
- Create/maintain exactly one Current User Startup entry if selected/enabled.
- Never create a Desktop shortcut.
- Create a Start Menu entry and proper Apps & Features registration where appropriate.
- Show a clear success/failure summary and installer log location.
- Provide a proper uninstaller that removes app files and Startup entries but preserves user data by default.
- Support silent install/uninstall only with documented parameters and reliable exit codes.
- Be robust with paths containing spaces, non-English Windows usernames and standard-user permissions.

## Signing and distribution
- Sign EXE, DLL and installer with Authenticode only if a real signing certificate is available.
- Never claim the build is signed without verifying the actual signature.
- If no certificate is available, mark the package as unsigned Developer Preview/Release Candidate and provide the exact signing procedure needed for a future public release.
- Do not bypass Windows SmartScreen or instruct users to disable Defender/security controls.
- Provide a professional release README in Persian with prerequisites, installation, upgrade, uninstall, data backup, troubleshooting and checksum verification.
- Provide a simple versioned download manifest and release notes. Do not invent a public download URL or pretend a release is hosted.

## Required package outputs
Deliver one master ZIP containing all material needed to build, inspect, test, install and safely maintain the product. The package should contain, where the environment permits:

```text
ShavinCalendar-4.0.0-preview.1-Complete/
  README_FA.md
  RELEASE_NOTES_FA.md
  VERSION.txt
  SHA256SUMS.txt
  RELEASE_MANIFEST.json
  LICENSES/
  Installer/
    ShavinCalendar-Setup-x64.exe
    install/uninstall/repair scripts and installer source
    WebView2 prerequisite instructions or legally redistributable package
  Portable/
    ShavinCalendar-Portable-win-x64.zip
  Source/
    complete source tree
    project/solution files
    build scripts
    Windows CI workflow
  Tests/
    test source
    test reports
    calendar reference fixtures
  Docs/
    ARCHITECTURE_FA.md
    DATA_SCHEMA_FA.md
    MIGRATION_GUIDE_FA.md
    HOLIDAY_DATA_SOURCES_FA.md
    ICALENDAR_COMPATIBILITY_FA.md
    WINDOWS_VALIDATION_CHECKLIST_FA.md
    PRIVACY_SECURITY_FA.md
    INSTALLATION_TROUBLESHOOTING_FA.md
  Evidence/
    actual build logs
    actual test logs
    Windows CI run reference/artifacts when available
    screenshots only from a real running Windows build
```

The exact file layout may vary, but the master ZIP must be complete and understandable. Also provide the standalone Setup executable and Portable ZIP as separate downloads when they were actually built.

If you cannot execute a Windows build in your own environment, do not fake `Setup.exe` or an installation-ready package. Instead, create and validate the Windows CI workflow, include all installer sources and reproducible scripts, run it if a connected CI service is available, and label the resulting ZIP honestly as `SOURCE_AND_WINDOWS_BUILD_PIPELINE` until a successful Windows artifact exists. State exactly what is still required. Do not silently omit this limitation.

---

# 8. TEST STRATEGY AND ACCEPTANCE GATES

A successful JavaScript unit test alone is not a successful Windows desktop product. Build a test pyramid with domain unit tests, integration tests, UI tests and Windows system validation.

## Calendar correctness
- Golden fixtures from independent trusted references for Jalali, Gregorian and the selected Hijri convention.
- Leap years, month boundaries, Nowruz, Esfand, century boundaries and supported range limits.
- Full-day round-trip tests plus independent expected-date assertions.
- Month/week/day/year view alignment and weekday correctness.
- Locale-specific first day of week and week numbering.

## Time and recurrence
- DST spring-forward and fall-back in several IANA zones.
- Recurrence across month/year boundaries and leap day.
- Exceptions for one occurrence and future series.
- All-day vs timed event serialization.
- Recurrence expansion performance with long-running series.

## iCalendar
- Import/export round-trip fixtures from more than one independent calendar implementation.
- Persian Unicode, escaping, line folding, time zones, recurrence exceptions and alarms.
- Invalid file and duplicate-event handling.

## Data safety and security
- v2-to-new-schema migration, repeated migration idempotency, backup restore and corrupted data.
- Malicious event titles, JSON and `.ics` input.
- WebView2 origin/bridge policy tests.
- No user-content leakage in logs.

## Windows application
- Actual WPF/WinUI compilation on Windows.
- Actual WebView2 Runtime initialization and JavaScript Ready handshake.
- Dock visible, popup anchored, outside-click logic, settings, drag, tray, single instance and clean shutdown.
- Startup after fresh Windows sign-in.
- Windows 10/11 support only where actually validated and still appropriate under current Microsoft support policy.
- 100%, 125%, 150%, 200% DPI; single and multiple monitors; different monitor DPI; taskbar on different edges; resolution changes; monitor disconnect; sleep/resume; lock/unlock; Remote Desktop/fallback.
- Accessibility, keyboard-only navigation, focus, screen reader basics, high contrast and reduced motion.
- Idle CPU/RAM and startup/open-popup performance measurements. Record measured values, not guesses.

## Installer
- Fresh install on a clean standard-user Windows profile.
- WebView2 present and absent cases.
- Upgrade from 3.0.2/3.1.0 where supported.
- Repair, uninstall, reinstall and rollback.
- Data and backup preservation through all flows.
- Startup entry idempotency and no Desktop shortcut.
- Path-with-spaces and non-English username.

## Release gates
Do not mark a stable release unless:
- All required product features are implemented and backed by tests.
- No P0/P1 defect remains open.
- Windows build and installer succeed on a real Windows runner.
- The app visibly works on supported Windows systems.
- Data migration and rollback are tested.
- Installer works without developer SDKs/tools.
- All bundled third-party licences are included.
- SHA-256 hashes are generated from the actual delivered artifacts.
- Signing status is truthful.

---

# 9. IMPLEMENTATION WORKFLOW — DO NOT STOP AFTER PLANNING

Execute these phases in sequence. You may adjust the sequence if there is a documented technical reason, but do not omit a phase.

**Phase 0 — Forensic baseline**
- Inventory all supplied ZIPs and documents.
- Extract source into a clean workspace.
- Record hashes and versions.
- Inspect all source, installer, schemas, tests and docs.
- Reproduce known C# compile errors.
- Produce a concise defect/feature-parity matrix.

**Phase 1 — Build and native lifecycle foundation**
- Fix all compile errors and material warnings.
- Make early logging, exception handling, single-instance activation, WebView2 initialization, navigation policy and JS Ready handshake reliable.
- Build on Windows CI and capture actual logs.

**Phase 2 — Calendar domain and data model**
- Implement the calendar adapters, date/time model, locale/time-zone layer, recurrence engine and versioned storage/migration.
- Test before connecting the new UI.

**Phase 3 — Complete calendar UX**
- Implement month/week/day/year/Agenda views.
- Implement event/task CRUD, reminders, categories, colours and priorities.
- Implement full Persian/English localization and premium visual system.

**Phase 4 — International data and interchange**
- Implement Hijri provider conventions, versioned holiday data, sources/licences, `.ics` import/export and compatibility tests.

**Phase 5 — Windows-native experience**
- Finish Dock/Popup/Full behavior, real Acrylic/fallback, monitor/DPI behavior, tray, startup, notifications and accessibility.

**Phase 6 — Release engineering**
- Build self-contained release outputs on Windows CI.
- Create professional installer, portable package, uninstall/repair/upgrade/rollback flows, checksums and manifest.

**Phase 7 — Final QA and delivery**
- Run all available tests and Windows validation.
- Fix issues found, rerun affected tests, and package the final result.
- Open the master ZIP after creation and verify its contents and SHA-256.
- Confirm that the final Setup executable actually exists and is a valid Windows executable before linking it as an installer.

Do not send progress-only replies in place of completing the work. If the task is too large for one execution environment, complete as much as possible, produce the best coherent package, and clearly distinguish implemented, tested, untested and blocked items.

---

# 10. REQUIRED FINAL RESPONSE TO THE USER

Respond in Persian and provide:
1. A direct download link to the master ZIP.
2. Separate links to Setup.exe and Portable ZIP if and only if they were actually built.
3. The exact product version and release status (Preview/RC/Stable).
4. A concise feature matrix: implemented, tested, partially implemented, not implemented.
5. Actual build/test evidence and the environment where it ran.
6. Exact installation steps for a non-technical Windows user.
7. Exact data-backup and rollback information.
8. SHA-256 of every delivered archive/executable.
9. Known limitations and any remaining Windows validation required.
10. A clear statement about code-signing status.

**Final quality rule:** The deliverable is not complete because the source code looks comprehensive or the UI screenshot is attractive. It is complete only to the extent that the features are implemented, the data is safe, the Windows app builds and runs, and the installer/package is real and tested. Be exact and honest.
