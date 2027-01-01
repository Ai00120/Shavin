#!/usr/bin/env bash
# Runs every automated check that is possible in this Linux environment.
# Windows-only WPF/WebView2/installer execution is intentionally NOT claimed.
set -u
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
export DOTNET_CLI_TELEMETRY_OPTOUT=1
if [ -x /workspace/dotnet/dotnet ]; then
  export DOTNET_ROOT=/workspace/dotnet
  export PATH="/workspace/dotnet:$PATH"
fi
mkdir -p docs/evidence

echo "== product version check =="
node scripts/generate-version.mjs --check
VERSIONCHECK=$?

echo "== JavaScript unit tests =="
node --test tests-js/*.test.js | tee docs/evidence/js-tests.log
JS=${PIPESTATUS[0]}

echo "== .NET Core tests =="
dotnet test src/ShavinCalendar.Core.Tests/ShavinCalendar.Core.Tests.csproj -v minimal | tee docs/evidence/dotnet-tests.log
DOTNET=${PIPESTATUS[0]}

echo "== Browser integration (Chromium) =="
HTTP_PID=""
if ! curl -sf -o /dev/null http://127.0.0.1:8099/index.html; then
  python3 -m http.server 8099 --bind 127.0.0.1 --directory src/ShavinCalendar.App/Web >/tmp/shavin-http.log 2>&1 &
  HTTP_PID=$!
  sleep 1
fi
node tests-js/browser/integration.mjs | tee docs/evidence/browser-integration.log
BROWSER=${PIPESTATUS[0]}
node tests-js/browser/edit-preservation.mjs | tee docs/evidence/edit-preservation.log
EDIT=${PIPESTATUS[0]}
node tests-js/browser/host-bridge.mjs | tee docs/evidence/host-bridge.log
HOST=${PIPESTATUS[0]}
node tests-js/browser/handshake.mjs | tee docs/evidence/handshake.log
HANDSHAKE=${PIPESTATUS[0]}
node tests-js/browser/shutdown-flush.mjs | tee docs/evidence/shutdown-flush.log
SHUTDOWN=${PIPESTATUS[0]}
node tests-js/browser/preferences-recovery.mjs | tee docs/evidence/preferences-recovery.log
PREFERENCES=${PIPESTATUS[0]}
node tests-js/browser/dock-readability.mjs | tee docs/evidence/dock-readability.log
DOCK=${PIPESTATUS[0]}
node tests-js/browser/dock-idle-dim.mjs | tee docs/evidence/dock-idle-dim.log
DOCKIDLE=${PIPESTATUS[0]}
node tests-js/browser/appearance.mjs | tee docs/evidence/appearance.log
APPEARANCE=${PIPESTATUS[0]}
node tests-js/browser/settings-preview.mjs | tee docs/evidence/settings-preview.log
SETTINGSPREVIEW=${PIPESTATUS[0]}
node tests-js/browser/profiles.mjs | tee docs/evidence/profiles.log
PROFILES=${PIPESTATUS[0]}
node tests-js/browser/dock-hover.mjs | tee docs/evidence/dock-hover.log
HOVER=${PIPESTATUS[0]}
node tests-js/browser/popup-dismiss.mjs | tee docs/evidence/popup-dismiss.log
DISMISS=${PIPESTATUS[0]}
node tests-js/browser/dock-drag.mjs | tee docs/evidence/dock-drag.log
DRAG=${PIPESTATUS[0]}
node tests-js/browser/dock-tooltip.mjs | tee docs/evidence/dock-tooltip.log
TOOLTIP=${PIPESTATUS[0]}
node tests-js/browser/panel-drag.mjs | tee docs/evidence/panel-drag.log
PANELDRAG=${PIPESTATUS[0]}
node tests-js/browser/window-drag.mjs | tee docs/evidence/window-drag.log
WINDOWDRAG=${PIPESTATUS[0]}
node tests-js/browser/window-state.mjs | tee docs/evidence/window-state.log
WINDOWSTATE=${PIPESTATUS[0]}
node tests-js/browser/motion.mjs | tee docs/evidence/motion.log
MOTION=${PIPESTATUS[0]}
node tests-js/browser/high-contrast.mjs | tee docs/evidence/high-contrast.log
HIGHCONTRAST=${PIPESTATUS[0]}
node tests-js/browser/quick-menu.mjs | tee docs/evidence/quick-menu.log
QUICKMENU=${PIPESTATUS[0]}
node tests-js/browser/now-next.mjs | tee docs/evidence/now-next.log
NOWNEXT=${PIPESTATUS[0]}
node tests-js/browser/day-timeline.mjs | tee docs/evidence/day-timeline.log
DAYTIMELINE=${PIPESTATUS[0]}
node tests-js/browser/day-capacity.mjs | tee docs/evidence/day-capacity.log
CAPACITY=${PIPESTATUS[0]}
node tests-js/browser/companion-clocks.mjs | tee docs/evidence/companion-clocks.log
COMPANION=${PIPESTATUS[0]}
node tests-js/browser/trading-sessions.mjs | tee docs/evidence/trading-sessions.log
TRADING=${PIPESTATUS[0]}
node tests-js/browser/inbox.mjs | tee docs/evidence/inbox.log
INBOX=${PIPESTATUS[0]}
node tests-js/browser/inbox-convert.mjs | tee docs/evidence/inbox-convert.log
INBOXCONVERT=${PIPESTATUS[0]}
node tests-js/browser/quick-capture.mjs | tee docs/evidence/quick-capture.log
CAPTURE=${PIPESTATUS[0]}
node tests-js/browser/capture-review.mjs | tee docs/evidence/capture-review.log
REVIEW=${PIPESTATUS[0]}
node tests-js/browser/activity.mjs | tee docs/evidence/activity.log
ACTIVITY=${PIPESTATUS[0]}
node tests-js/browser/task-lifecycle.mjs | tee docs/evidence/task-lifecycle.log
TASK=${PIPESTATUS[0]}
node tests-js/browser/task-graph.mjs | tee docs/evidence/task-graph.log
TASKGRAPH=${PIPESTATUS[0]}
node tests-js/browser/attachments.mjs | tee docs/evidence/attachments.log
ATTACH=${PIPESTATUS[0]}
node tests-js/browser/reminders.mjs | tee docs/evidence/reminders.log
REMINDERS=${PIPESTATUS[0]}
node tests-js/browser/reminder-scheduler.mjs | tee docs/evidence/reminder-scheduler.log
REMINDERSCHEDULER=${PIPESTATUS[0]}
node tests-js/browser/holidays.mjs | tee docs/evidence/holidays.log
HOLIDAYS=${PIPESTATUS[0]}
node tests-js/browser/focus.mjs | tee docs/evidence/focus.log
FOCUS=${PIPESTATUS[0]}
node tests-js/browser/accessibility.mjs | tee docs/evidence/accessibility.log
ACCESSIBILITY=${PIPESTATUS[0]}
node tests-js/browser/review.mjs | tee docs/evidence/review.log
DAYREVIEW=${PIPESTATUS[0]}
node tests-js/browser/trades.mjs | tee docs/evidence/trades.log
TRADES=${PIPESTATUS[0]}
node tests-js/browser/trade-outcome.mjs | tee docs/evidence/trade-outcome.log
TRADEOUTCOME=${PIPESTATUS[0]}
node tests-js/browser/strategy-rules.mjs | tee docs/evidence/strategy-rules.log
RULES=${PIPESTATUS[0]}
node tests-js/browser/trade-report.mjs | tee docs/evidence/trade-report.log
TRADEREPORT=${PIPESTATUS[0]}
node tests-js/browser/trade-interchange.mjs | tee docs/evidence/trade-interchange.log
TRADEINTERCHANGE=${PIPESTATUS[0]}
node tests-js/browser/search.mjs | tee docs/evidence/search.log
SEARCH=${PIPESTATUS[0]}
node tests-js/browser/reports.mjs | tee docs/evidence/reports.log
REPORTS=${PIPESTATUS[0]}
node tests-js/browser/ics-import.mjs | tee docs/evidence/ics-import.log
ICS=${PIPESTATUS[0]}
node tests-js/browser/backup-health.mjs | tee docs/evidence/backup-health.log
BACKUPHEALTH=${PIPESTATUS[0]}
node tests-js/browser/backup-encryption.mjs | tee docs/evidence/backup-encryption.log
BACKUPENC=${PIPESTATUS[0]}
node tests-js/browser/storage-safety.mjs | tee docs/evidence/storage-safety.log
STORAGESAFETY=${PIPESTATUS[0]}
node tests-js/browser/trash.mjs | tee docs/evidence/trash.log
TRASH=${PIPESTATUS[0]}
node tests-js/browser/perf-profile.mjs | tee docs/evidence/perf-profile.log
PERFPROFILE=${PIPESTATUS[0]}
node tests-js/browser/visual-redesign.mjs | tee docs/evidence/visual-redesign.log
VISUALREDESIGN=${PIPESTATUS[0]}
node tests-js/browser/updates.mjs | tee docs/evidence/updates.log
UPDATES=${PIPESTATUS[0]}
if [ -n "$HTTP_PID" ]; then kill "$HTTP_PID" 2>/dev/null || true; fi
mkdir -p docs/screenshots
cp -f evidence/screenshots/*.png docs/screenshots/ 2>/dev/null || true

echo
echo "JS=$JS DOTNET=$DOTNET BROWSER=$BROWSER EDIT=$EDIT HOST=$HOST HANDSHAKE=$HANDSHAKE SHUTDOWN=$SHUTDOWN PREFERENCES=$PREFERENCES DOCK=$DOCK DOCKIDLE=$DOCKIDLE APPEARANCE=$APPEARANCE SETTINGSPREVIEW=$SETTINGSPREVIEW PROFILES=$PROFILES HOVER=$HOVER DISMISS=$DISMISS DRAG=$DRAG TOOLTIP=$TOOLTIP PANELDRAG=$PANELDRAG WINDOWDRAG=$WINDOWDRAG WINDOWSTATE=$WINDOWSTATE HIGHCONTRAST=$HIGHCONTRAST QUICKMENU=$QUICKMENU NOWNEXT=$NOWNEXT DAYTIMELINE=$DAYTIMELINE CAPACITY=$CAPACITY COMPANION=$COMPANION TRADING=$TRADING INBOX=$INBOX INBOXCONVERT=$INBOXCONVERT CAPTURE=$CAPTURE REVIEW=$REVIEW ACTIVITY=$ACTIVITY TASK=$TASK TASKGRAPH=$TASKGRAPH ATTACH=$ATTACH REMINDERS=$REMINDERS REMINDERSCHEDULER=$REMINDERSCHEDULER HOLIDAYS=$HOLIDAYS FOCUS=$FOCUS ACCESSIBILITY=$ACCESSIBILITY DAYREVIEW=$DAYREVIEW TRADES=$TRADES TRADEOUTCOME=$TRADEOUTCOME RULES=$RULES TRADEREPORT=$TRADEREPORT TRADEINTERCHANGE=$TRADEINTERCHANGE SEARCH=$SEARCH REPORTS=$REPORTS ICS=$ICS BACKUPHEALTH=$BACKUPHEALTH BACKUPENC=$BACKUPENC STORAGESAFETY=$STORAGESAFETY TRASH=$TRASH PERFPROFILE=$PERFPROFILE VISUALREDESIGN=$VISUALREDESIGN UPDATES=$UPDATES"
echo "== release gate suite evidence =="
python3 - "$JS" "$DOTNET" "$BROWSER" "$HOST" "$(git rev-parse HEAD 2>/dev/null || true)" <<'PY'
import json, os, re, sys
from datetime import datetime, timezone

js, dotnet, browser, host, commit = sys.argv[1:6]

def read(name):
    try:
        with open(os.path.join('docs', 'evidence', name), encoding='utf-8', errors='replace') as handle:
            return handle.read()
    except OSError:
        return ''

def node_counts(text):
    def value(key):
        match = re.search(r'^\u2139 ' + key + r' (\d+)$', text, re.M)
        return int(match.group(1)) if match else None
    return {'passed': value('pass'), 'failed': value('fail'), 'skipped': value('skipped')}

def dotnet_counts(text):
    match = re.search(r'Failed:\s*(\d+),\s*Passed:\s*(\d+),\s*Skipped:\s*(\d+)', text)
    if not match:
        return {}
    return {'failed': int(match.group(1)), 'passed': int(match.group(2)), 'skipped': int(match.group(3))}

def entry(code, counts, command):
    # A missing tool (127) or an unknown exit leaves the suite not-run; its log
    # is stale from an earlier run, so no counts are attached to it.
    if not code.isdigit() or int(code) == 127:
        return {'status': 'not-run', 'exitCode': int(code) if code.isdigit() else None, 'command': command}
    data = {'status': 'pass' if int(code) == 0 else 'fail', 'exitCode': int(code), 'command': command}
    data.update({key: value for key, value in counts.items() if value is not None})
    return data

report = {
    'generatedAt': datetime.now(timezone.utc).isoformat(),
    'commit': commit or None,
    'environment': {
        'os': ' '.join(part for part in (os.uname().sysname, os.uname().machine) if part),
        'node': os.popen('node --version').read().strip() or None,
        'dotnet': os.popen('dotnet --version 2>/dev/null').read().strip() or None,
        'windowsRuntime': False,
    },
    'suites': {
        'javascriptUnit': entry(js, node_counts(read('js-tests.log')), 'node --test tests-js/*.test.js'),
        'dotnetCore': entry(dotnet, dotnet_counts(read('dotnet-tests.log')), 'dotnet test src/ShavinCalendar.Core.Tests/ShavinCalendar.Core.Tests.csproj'),
        'browserIntegration': entry(browser, {}, 'node tests-js/browser/integration.mjs'),
        'hostBridge': entry(host, {}, 'node tests-js/browser/host-bridge.mjs'),
    },
}
os.makedirs(os.path.join('docs', 'evidence'), exist_ok=True)
with open(os.path.join('docs', 'evidence', 'suites.json'), 'w', encoding='utf-8') as handle:
    json.dump(report, handle, ensure_ascii=False, indent=2)
    handle.write('\n')
print(json.dumps({key: value['status'] for key, value in report['suites'].items()}))
PY
if [ "$JS" -ne 0 ] || [ "$DOTNET" -ne 0 ] || [ "$VERSIONCHECK" -ne 0 ] || [ "$BROWSER" -ne 0 ] || [ "$EDIT" -ne 0 ] || [ "$HOST" -ne 0 ] || [ "$HANDSHAKE" -ne 0 ] || [ "$SHUTDOWN" -ne 0 ] || [ "$PREFERENCES" -ne 0 ] || [ "$DOCK" -ne 0 ] || [ "$DOCKIDLE" -ne 0 ] || [ "$APPEARANCE" -ne 0 ] || [ "$SETTINGSPREVIEW" -ne 0 ] || [ "$PROFILES" -ne 0 ] || [ "$HOVER" -ne 0 ] || [ "$DISMISS" -ne 0 ] || [ "$DRAG" -ne 0 ] || [ "$TOOLTIP" -ne 0 ] || [ "$PANELDRAG" -ne 0 ] || [ "$WINDOWDRAG" -ne 0 ] || [ "$WINDOWSTATE" -ne 0 ] || [ "$MOTION" -ne 0 ] || [ "$HIGHCONTRAST" -ne 0 ] || [ "$QUICKMENU" -ne 0 ] || [ "$NOWNEXT" -ne 0 ] || [ "$DAYTIMELINE" -ne 0 ] || [ "$CAPACITY" -ne 0 ] || [ "$COMPANION" -ne 0 ] || [ "$TRADING" -ne 0 ] || [ "$INBOX" -ne 0 ] || [ "$INBOXCONVERT" -ne 0 ] || [ "$CAPTURE" -ne 0 ] || [ "$REVIEW" -ne 0 ] || [ "$ACTIVITY" -ne 0 ] || [ "$TASK" -ne 0 ] || [ "$TASKGRAPH" -ne 0 ] || [ "$ATTACH" -ne 0 ] || [ "$REMINDERS" -ne 0 ] || [ "$REMINDERSCHEDULER" -ne 0 ] || [ "$HOLIDAYS" -ne 0 ] || [ "$FOCUS" -ne 0 ] || [ "$ACCESSIBILITY" -ne 0 ] || [ "$DAYREVIEW" -ne 0 ] || [ "$TRADES" -ne 0 ] || [ "$TRADEOUTCOME" -ne 0 ] || [ "$RULES" -ne 0 ] || [ "$TRADEREPORT" -ne 0 ] || [ "$TRADEINTERCHANGE" -ne 0 ] || [ "$SEARCH" -ne 0 ] || [ "$REPORTS" -ne 0 ] || [ "$ICS" -ne 0 ] || [ "$BACKUPHEALTH" -ne 0 ] || [ "$BACKUPENC" -ne 0 ] || [ "$STORAGESAFETY" -ne 0 ] || [ "$TRASH" -ne 0 ] || [ "$PERFPROFILE" -ne 0 ] || [ "$VISUALREDESIGN" -ne 0 ] || [ "$UPDATES" -ne 0 ]; then
  echo "One or more automated suites failed."
  exit 1
fi
echo "All automated suites passed. Windows runtime validation is still required."
