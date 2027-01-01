#!/usr/bin/env node
// Runs the WPF host's daily-storage handlers for real, on a platform where the
// WPF project itself cannot be built (P2).
//
// The App project targets net10.0-windows with WinForms/WebView2 and has no
// Windows Desktop reference assemblies on Linux, so `dotnet build
// src/ShavinCalendar.App` cannot be used here.  That leaves the host half of P2
// unverified — the half that owns the native folder picker, the bridge payloads
// and the call into DailyStorageService.
//
// This script closes as much of that gap as a non-Windows machine can:
//   1. It extracts the daily-storage handler block VERBATIM from
//      MainWindow.xaml.cs (between the "user-selectable daily storage (P2)"
//      marker and HandleSaveFileAsync).  It edits nothing: it only changes
//      `private async Task HandleDaily…` to `internal async Task HandleDaily…`
//      so the harness can call it, and it records that one change.
//   2. It writes a throwaway net10.0 console project that references the real
//      ShavinCalendar.Core project and supplies minimal stand-ins for the two
//      WinForms dialogs and for RespondAsync/AppLog.
//   3. It drives 20 round trips through the real handler methods — status,
//      cancelled picker, chosen root, empty listing, read, Persian save, re-save,
//      second day, delete, attachment, duplicate attachment, cancelled file
//      picker, migration with a preserved conflict, second migration, invalid
//      dates, refused root, reset — and checks the JSON the host would send back
//      plus the files on disk.
//
// What this still does NOT prove: the real WinForms FolderBrowserDialog UI, the
// real WebView2 postMessage channel, and Windows filesystem semantics.  Those
// stay on docs/WINDOWS_VALIDATION_CHECKLIST_FA.md.  Usage:
//   node scripts/verify-daily-handlers.mjs [--keep]
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MARKER = '// ---------- user-selectable daily storage (P2) ----------';
const END = 'private async Task HandleSaveFileAsync';
const keep = process.argv.includes('--keep');

function dotnet() {
  const candidates = [
    process.env.DOTNET,
    path.join(os.homedir(), 'dotnet', 'dotnet'),
    'dotnet'
  ].filter(Boolean);
  for (const candidate of candidates) {
    const probe = spawnSync(candidate, ['--version'], { encoding: 'utf8' });
    if (probe.status === 0) return candidate;
  }
  throw new Error('no dotnet SDK found (set DOTNET or put dotnet on PATH)');
}

function extractBlock() {
  const source = fs.readFileSync(path.join(ROOT, 'src/ShavinCalendar.App/MainWindow.xaml.cs'), 'utf8');
  const start = source.indexOf(MARKER);
  const end = source.indexOf(END);
  if (start < 0 || end < 0 || end <= start) {
    throw new Error('the daily-storage handler block is no longer where this script expects it');
  }
  const original = source.slice(start, end);
  // The only edit: the harness calls these methods, so they cannot stay private.
  const exposed = original.replace(/private async Task HandleDaily/g, 'internal async Task HandleDaily');
  return { original, exposed };
}

const STUBS = `// WinForms stand-ins (the real project uses the real dialog types).
namespace System.Windows.Forms
{
    public enum DialogResult { None, OK, Cancel }

    public class FolderBrowserDialog : IDisposable
    {
        public static DialogResult NextResult { get; set; } = DialogResult.Cancel;
        public static string NextPath { get; set; } = string.Empty;
        public string Description { get; set; } = string.Empty;
        public bool UseDescriptionForTitle { get; set; }
        public bool ShowNewFolderButton { get; set; }
        public string SelectedPath { get; set; } = string.Empty;
        public DialogResult ShowDialog() { SelectedPath = NextPath; return NextResult; }
        public void Dispose() { }
    }

    public class OpenFileDialog : IDisposable
    {
        public static DialogResult NextResult { get; set; } = DialogResult.Cancel;
        public static string NextFileName { get; set; } = string.Empty;
        public string Title { get; set; } = string.Empty;
        public bool CheckFileExists { get; set; }
        public bool Multiselect { get; set; }
        public string Filter { get; set; } = string.Empty;
        public string FileName { get; set; } = string.Empty;
        public DialogResult ShowDialog() { FileName = NextFileName; return NextResult; }
        public void Dispose() { }
    }
}
`;

function hostFile(exposed) {
  return `// VERBATIM copy of the WPF host's daily-storage handlers (MainWindow.xaml.cs),
// extracted by scripts/verify-daily-handlers.mjs.  The block below is unchanged
// apart from \`private\` -> \`internal\` on the handler signatures.
using System.Diagnostics;
using System.Text.Json;
using ShavinCalendar.Core;
using Forms = System.Windows.Forms;

namespace HostCheck;

public sealed class MainWindowProbe
{
    internal DailyStorageService _daily = new();
    private bool _dialogOpen;
    internal readonly List<object> Answers = new();

    private static string? GetString(JsonElement root, string name) =>
        root.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;

    private static bool GetBool(JsonElement root, string name, bool fallback = false) =>
        root.TryGetProperty(name, out var value) && value.ValueKind is JsonValueKind.True or JsonValueKind.False
            ? value.GetBoolean()
            : fallback;

    private Task RespondAsync(string? requestId, object payload)
    {
        Answers.Add(payload);
        return Task.CompletedTask;
    }

    internal static class AppLog
    {
        public static void Info(string message) { }
        public static void Warning(string message) { }
        public static void Exception(string message, Exception error) { }
    }

${exposed}
}
`;
}

const PROGRAM = `// Drives every daily-storage bridge action through the verbatim host handlers.
using System.Text.Json;
using HostCheck;
using ShavinCalendar.Core;
using Forms = System.Windows.Forms;

var failures = new List<string>();
void Check(bool condition, string message) { if (!condition) failures.Add(message); }

string Json(object payload) => JsonSerializer.Serialize(payload);
JsonElement Root(string json) => JsonDocument.Parse(json).RootElement;
BridgeMessage Message(string json) => new("daily", Root(json), null);

var sandbox = Path.Combine(Path.GetTempPath(), "shavin-host-" + Guid.NewGuid().ToString("n"));
Directory.CreateDirectory(sandbox);
var target = Path.Combine(sandbox, "Shavin-Daily");
try
{
    var host = new MainWindowProbe();

    // dailyStatus reports the default location and creates nothing.
    await host.HandleDailyStatusAsync("r1");
    var status = Root(Json(host.Answers[^1]));
    Check(status.GetProperty("ok").GetBoolean(), "dailyStatus answers ok");
    Check(status.TryGetProperty("root", out var defaultRoot) && defaultRoot.GetString()!.Length > 0, "dailyStatus reports a root");
    Check(!Directory.Exists(target), "asking for the status creates no folder");

    // A cancelled folder picker answers cancelled and changes nothing.
    Forms.FolderBrowserDialog.NextResult = Forms.DialogResult.Cancel;
    await host.HandleDailyPickRootAsync("r2");
    var cancelled = Root(Json(host.Answers[^1]));
    Check(!cancelled.GetProperty("ok").GetBoolean() && cancelled.GetProperty("cancelled").GetBoolean(), "a cancelled picker answers cancelled");

    // A chosen new folder is created and reported.
    Forms.FolderBrowserDialog.NextResult = Forms.DialogResult.OK;
    Forms.FolderBrowserDialog.NextPath = target;
    await host.HandleDailyPickRootAsync("r3");
    var picked = Root(Json(host.Answers[^1]));
    Check(picked.GetProperty("ok").GetBoolean(), "picking a root answers ok");
    Check(picked.GetProperty("root").GetString() == target, "the picked root is echoed");
    Check(picked.GetProperty("created").GetBoolean(), "the picker creates the folder the user chose");
    Check(Directory.Exists(target), "the chosen folder exists on disk");
    Check(Directory.GetDirectories(target).Length == 0, "the picker creates no day folder");

    // An empty root lists no day.
    await host.HandleDailyListDaysAsync("r4");
    var listed = Root(Json(host.Answers[^1]));
    Check(listed.GetProperty("ok").GetBoolean() && listed.GetProperty("days").GetArrayLength() == 0, "an empty root lists no day");

    // An unwritten day reads as an empty note and creates nothing.
    await host.HandleDailyReadNoteAsync(Message("{\\"date\\":\\"2027-01-01\\"}"), "r5");
    var read = Root(Json(host.Answers[^1]));
    Check(read.GetProperty("ok").GetBoolean(), "reading an empty day answers ok");
    Check(read.GetProperty("text").GetString() == string.Empty, "an unwritten day reads as empty");
    Check(!Directory.Exists(Path.Combine(target, "2027-01-01")), "reading a day creates no folder");

    // Persian text round-trips, with one folder and no staging file left over.
    const string persian = "یادداشت فارسی ۱۴۰۵ — 2027-01-01";
    await host.HandleDailySaveNoteAsync(Message(JsonSerializer.Serialize(new { date = "2027-01-01", text = persian })), "r6");
    var saved = Root(Json(host.Answers[^1]));
    Check(saved.GetProperty("ok").GetBoolean(), "a note write answers ok");
    Check(saved.GetProperty("createdFolder").GetBoolean(), "the first write reports the folder it created");
    Check(saved.GetProperty("bytes").GetInt64() > 0, "the write reports the byte count");
    var day = Path.Combine(target, "2027-01-01");
    Check(Directory.Exists(day), "the day folder exists");
    Check(File.ReadAllText(Path.Combine(day, "DailyNote.txt")) == persian, "the Persian text round-trips");
    Check(File.Exists(Path.Combine(day, "meta.json")), "the day metadata exists");
    Check(!File.Exists(Path.Combine(day, "DailyNote.txt.tmp")), "no staging file is left behind");

    // A second write reuses the folder; another day is another folder.
    await host.HandleDailySaveNoteAsync(Message(JsonSerializer.Serialize(new { date = "2027-01-01", text = persian + "!" })), "r7");
    var again = Root(Json(host.Answers[^1]));
    Check(again.GetProperty("ok").GetBoolean() && !again.GetProperty("createdFolder").GetBoolean(), "a second write reuses the folder");
    await host.HandleDailySaveNoteAsync(Message(JsonSerializer.Serialize(new { date = "2027-01-02", text = "روز دوم" })), "r8");
    Check(Directory.Exists(Path.Combine(target, "2027-01-02")), "a different day gets its own folder");

    // The handler reads back what it wrote.
    await host.HandleDailyReadNoteAsync(Message("{\\"date\\":\\"2027-01-01\\"}"), "r9");
    Check(Root(Json(host.Answers[^1])).GetProperty("text").GetString() == persian + "!", "the handler reads the note it wrote");

    // Invalid dates are refused, in both spellings.
    await host.HandleDailySaveNoteAsync(Message("{\\"date\\":\\"1405/10/11\\",\\"text\\":\\"x\\"}"), "r10");
    var badDate = Root(Json(host.Answers[^1]));
    Check(!badDate.GetProperty("ok").GetBoolean() && badDate.GetProperty("error").GetString() == "invalid-date", "a Jalali key is not a day folder");
    await host.HandleDailyReadNoteAsync(Message("{\\"date\\":\\"../etc\\"}"), "r11");
    Check(!Root(Json(host.Answers[^1])).GetProperty("ok").GetBoolean(), "a traversal date is refused");

    // Clearing the last saved item applies the documented empty-folder policy.
    await host.HandleDailySaveNoteAsync(Message("{\\"date\\":\\"2027-01-02\\",\\"text\\":\\"   \\"}"), "r12");
    var cleared = Root(Json(host.Answers[^1]));
    Check(cleared.GetProperty("ok").GetBoolean() && cleared.GetProperty("deleted").GetBoolean(), "clearing a note reports the delete");
    Check(!Directory.Exists(Path.Combine(target, "2027-01-02")), "the emptied day folder is removed");

    // An attachment lands in the right day folder and the user's file is untouched.
    var source = Path.Combine(sandbox, "گزارش.txt");
    File.WriteAllText(source, "attachment body", new System.Text.UTF8Encoding(false));
    Forms.OpenFileDialog.NextResult = Forms.DialogResult.OK;
    Forms.OpenFileDialog.NextFileName = source;
    await host.HandleDailyAttachFileAsync(Message("{\\"date\\":\\"2027-01-01\\"}"), "r13");
    var attached = Root(Json(host.Answers[^1]));
    Check(attached.GetProperty("ok").GetBoolean(), "the attachment is stored");
    var storedName = attached.GetProperty("fileName").GetString() ?? string.Empty;
    Check(File.Exists(Path.Combine(day, storedName)), "the attachment sits in the day folder");
    Check(File.Exists(source), "the user's own file is never moved");
    await host.HandleDailyAttachFileAsync(Message("{\\"date\\":\\"2027-01-01\\"}"), "r14");
    var second = Root(Json(host.Answers[^1]));
    Check(second.GetProperty("ok").GetBoolean(), "a second attachment is stored");
    Check(second.GetProperty("fileName").GetString() != storedName, "a duplicate name is never overwritten");
    Check(File.ReadAllText(Path.Combine(day, storedName)) == "attachment body", "the first copy is intact");
    Forms.OpenFileDialog.NextResult = Forms.DialogResult.Cancel;
    await host.HandleDailyAttachFileAsync(Message("{\\"date\\":\\"2027-01-01\\"}"), "r15");
    Check(Root(Json(host.Answers[^1])).GetProperty("cancelled").GetBoolean(), "a cancelled file picker answers cancelled");

    // The legacy notes move once; a day that already has a note keeps it.
    var legacy = JsonSerializer.Serialize(new
    {
        notes = new Dictionary<string, string>
        {
            ["1405/10/11"] = "یادداشت قدیمی نوروز",
            ["1405/10/12"] = "یادداشت قدیمی دوم"
        }
    });
    await host.HandleDailyMigrateNotesAsync(Message(legacy), "r16");
    var migrated = Root(Json(host.Answers[^1]));
    Check(migrated.GetProperty("ok").GetBoolean(), "the migration answers ok");
    Check(migrated.GetProperty("migrated").GetArrayLength() == 1, "the legacy note with a free day is moved");
    Check(migrated.GetProperty("conflicts").GetArrayLength() == 1, "the legacy note with an existing note is preserved");
    Check(migrated.GetProperty("migrated").GetArrayLength() + migrated.GetProperty("conflicts").GetArrayLength() == 2,
        "every legacy key is accounted for exactly once");
    Check(migrated.GetProperty("failed").GetArrayLength() == 0, "nothing failed");
    Check(File.Exists(Path.Combine(target, "2027-01-01", "DailyNote.legacy-import.txt")), "the conflicting legacy note is preserved beside the note");
    Check(File.ReadAllText(Path.Combine(target, "2027-01-01", "DailyNote.txt")) == persian + "!", "the existing note is untouched by the migration");
    Check(File.ReadAllText(Path.Combine(target, "2027-01-02", "DailyNote.txt")) == "یادداشت قدیمی دوم", "a day with no note receives the legacy text");
    await host.HandleDailyMigrateNotesAsync(Message(legacy), "r17");
    var secondMigrate = Root(Json(host.Answers[^1]));
    Check(secondMigrate.GetProperty("migrated").GetArrayLength() == 0, "a second migration imports nothing twice");
    Check(secondMigrate.GetProperty("conflicts").GetArrayLength() == 1, "the preserved legacy note is still reported, not lost");

    // The store still reports the chosen root as healthy.
    await host.HandleDailyStatusAsync("r18");
    var finalStatus = Root(Json(host.Answers[^1]));
    Check(finalStatus.GetProperty("root").GetString() == target, "the status reports the chosen root");
    Check(finalStatus.GetProperty("isCustom").GetBoolean(), "the chosen root is marked custom");
    Check(finalStatus.GetProperty("state").GetString() == "ok", "the store reports a healthy state");

    // An invalid root is refused and the previous root stays.
    await host.HandleDailySetRootAsync(Message("{\\"path\\":\\"relative\\\\\\\\path\\",\\"create\\":false}"), "r19");
    var refused = Root(Json(host.Answers[^1]));
    Check(!refused.GetProperty("ok").GetBoolean(), "an invalid root is refused");
    Check(refused.GetProperty("error").GetString() is { Length: > 0 }, "the refusal carries a code");
    Check(refused.GetProperty("status").GetProperty("root").GetString() == target, "the previous root stays");

    // Reset returns to the default and never deletes the user's notes.
    await host.HandleDailyResetRootAsync("r20");
    var reset = Root(Json(host.Answers[^1]));
    Check(reset.GetProperty("ok").GetBoolean() && !reset.GetProperty("isCustom").GetBoolean(), "reset returns to the default");
    Check(Directory.Exists(target), "the reset does not delete the user's notes folder");
}
finally
{
    try { Directory.Delete(sandbox, recursive: true); } catch { }
}

if (failures.Count > 0)
{
    Console.WriteLine($"FAIL ({failures.Count})");
    foreach (var failure in failures) Console.WriteLine(" - " + failure);
    return 1;
}
Console.WriteLine("OK — " + "host round trips through the verbatim handler block: status, picker (cancel + choose), set/reset root, read, save, delete, attach (stored + duplicate + cancel), list, migrate (moved + preserved conflict + idempotent), invalid dates and a refused root.");
return 0;
`;

const PROJECT = (coreProject) => `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net10.0</TargetFramework>
    <Nullable>enable</Nullable>
    <ImplicitUsings>enable</ImplicitUsings>
    <LangVersion>preview</LangVersion>
    <AssemblyName>HostCheck</AssemblyName>
    <NoWarn>CS0168;CS8602;CS8604;CS0414</NoWarn>
  </PropertyGroup>
  <ItemGroup>
    <ProjectReference Include="${coreProject}" />
  </ItemGroup>
</Project>
`;

const { original, exposed } = extractBlock();
const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'shavin-daily-handlers-'));
try {
  const coreProject = path.join(ROOT, 'src', 'ShavinCalendar.Core', 'ShavinCalendar.Core.csproj');
  fs.writeFileSync(path.join(workspace, 'HostCheck.csproj'), PROJECT(coreProject));
  fs.writeFileSync(path.join(workspace, 'FormsStubs.cs'), STUBS);
  fs.writeFileSync(path.join(workspace, 'DailyHandlersVerbatim.cs'), hostFile(exposed));
  fs.writeFileSync(path.join(workspace, 'Program.cs'), PROGRAM);
  fs.writeFileSync(path.join(workspace, 'EXTRACTED.txt'), original);

  const cli = dotnet();
  const configArgs = fs.existsSync('/tmp/nuget.offline.config') ? ['--configfile', '/tmp/nuget.offline.config'] : [];
  const run = spawnSync(cli, ['run', '--project', path.join(workspace, 'HostCheck.csproj'), '-v', 'quiet', ...configArgs], {
    encoding: 'utf8',
    timeout: 300_000
  });
  process.stdout.write(run.stdout ?? '');
  process.stderr.write(run.stderr ?? '');
  if (run.status !== 0) {
    console.error(`verify-daily-handlers: the harness failed (exit ${run.status}).`);
    console.error(`The extracted block is at ${path.join(workspace, 'EXTRACTED.txt')} (pass --keep to leave the workspace).`);
    process.exit(run.status ?? 1);
  }
  console.log(`Extracted ${original.split('\n').length} lines from MainWindow.xaml.cs verbatim (one change: private -> internal on the nine handler signatures).`);
  console.log('Not proven here: the real WinForms folder dialog UI, the WebView2 postMessage channel, Windows filesystem semantics.');
} finally {
  if (!keep) {
    try { fs.rmSync(workspace, { recursive: true, force: true }); } catch { /* best effort */ }
  } else {
    console.log(`Kept the harness at ${workspace}`);
  }
}
