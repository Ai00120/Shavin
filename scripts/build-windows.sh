#!/usr/bin/env bash
# Cross-builds the self-contained Windows x64 application and the NSIS installer.
# This does NOT prove Windows runtime execution; see docs/WINDOWS_VALIDATION_CHECKLIST_FA.md.
set -u
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
export DOTNET_CLI_TELEMETRY_OPTOUT=1
if [ -x /workspace/dotnet/dotnet ]; then
  export DOTNET_ROOT=/workspace/dotnet
  export PATH="/workspace/dotnet:$PATH"
fi
mkdir -p artifacts/publish/win-x64 artifacts/installer docs/evidence

echo "== sync product version from VERSION.txt =="
node scripts/generate-version.mjs

echo "== publish self-contained win-x64 =="
dotnet publish src/ShavinCalendar.App/ShavinCalendar.App.csproj \
  -c Release -r win-x64 --self-contained true \
  -p:DebugType=None -p:DebugSymbols=false \
  -o artifacts/publish/win-x64 | tee docs/evidence/publish.log
PUBLISH=${PIPESTATUS[0]}
if [ "$PUBLISH" -ne 0 ]; then echo "publish failed"; exit 1; fi

echo "== build NSIS installer =="
makensis -V4 installer/ShavinCalendar.nsi | tee docs/evidence/installer-build.log
NSIS=${PIPESTATUS[0]}
if [ "$NSIS" -ne 0 ]; then echo "installer build failed"; exit 1; fi

echo "== portable package =="
python3 scripts/make_portable.py | tee docs/evidence/portable-build.log

echo "== manifest and checksums =="
python3 scripts/make_manifest.py
echo "Windows cross-build complete. Runtime/installer execution must be validated on Windows."
