; Shavin Calendar 4.0 — per-user installer (no elevation).
; Built with NSIS 3.x.  The installer is unsigned in this environment; see
; docs/RELEASE_NOTES_FA.md for the Authenticode signing procedure.
Unicode true
SetCompressor /SOLID lzma
RequestExecutionLevel user
ManifestDPIAware true

!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"
!include "x64.nsh"

!define APP_NAME "Shavin Calendar"
!define APP_VERSION "4.0.0-preview.1"
!define APP_EXE "ShavinCalendar.exe"
!define APP_PUBLISHER "Shavin Calendar"
!define APP_REG "Software\ShavinCalendar"
!define UNINST_REG "Software\Microsoft\Windows\CurrentVersion\Uninstall\ShavinCalendar"
!define WEBVIEW2_GUID "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"

Name "${APP_NAME} ${APP_VERSION}"
OutFile "..\artifacts\installer\ShavinCalendar-4.0.0-preview.1-Setup.exe"
InstallDir "$LOCALAPPDATA\Programs\ShavinCalendar"
InstallDirRegKey HKCU "${APP_REG}" "InstallDir"
BrandingText "${APP_NAME} ${APP_VERSION} — unsigned preview"
ShowInstDetails show
ShowUninstDetails show

VIProductVersion "4.0.0.0"
VIAddVersionKey /LANG=1033 "ProductName" "${APP_NAME}"
VIAddVersionKey /LANG=1033 "ProductVersion" "${APP_VERSION}"
VIAddVersionKey /LANG=1033 "CompanyName" "${APP_PUBLISHER}"
VIAddVersionKey /LANG=1033 "FileDescription" "${APP_NAME} installer"
VIAddVersionKey /LANG=1033 "FileVersion" "${APP_VERSION}"
VIAddVersionKey /LANG=1033 "LegalCopyright" "Copyright Shavin Calendar contributors"
VIAddVersionKey /LANG=1033 "Comments" "Unsigned developer preview. See RELEASE_NOTES_FA.md."

!define MUI_ICON "..\src\ShavinCalendar.App\Web\assets\app.ico"
!define MUI_UNICON "..\src\ShavinCalendar.App\Web\assets\app.ico"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APP_EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Run Shavin Calendar"
!define MUI_FINISHPAGE_SHOWREADME "$INSTDIR\docs\README_FA.md"
!define MUI_FINISHPAGE_SHOWREADME_TEXT "Open the Persian README"
!define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "Farsi"
!insertmacro MUI_LANGUAGE "English"

LangString DESC_SecApp ${LANG_FARSI} "برنامه اصلی، فونت مجاز، داده‌های تعطیلات و مستندات."
LangString DESC_SecApp ${LANG_ENGLISH} "Application, licensed font, holiday datasets and documentation."
LangString DESC_SecStartup ${LANG_FARSI} "اجرای تقویم شاوین هنگام ورود به ویندوز (قابل تغییر در تنظیمات برنامه)."
LangString DESC_SecStartup ${LANG_ENGLISH} "Start Shavin Calendar when you sign in (also configurable in the app)."

; Returns $1=1 when a supported Evergreen WebView2 Runtime is registered.
Function CheckWebView2
  StrCpy $1 "0"
  SetRegView 64
  ReadRegStr $0 HKLM "SOFTWARE\Microsoft\EdgeUpdate\Clients\${WEBVIEW2_GUID}" "pv"
  ${If} $0 != ""
    StrCpy $1 "1"
    Return
  ${EndIf}
  ReadRegStr $0 HKCU "SOFTWARE\Microsoft\EdgeUpdate\Clients\${WEBVIEW2_GUID}" "pv"
  ${If} $0 != ""
    StrCpy $1 "1"
    Return
  ${EndIf}
  SetRegView 32
  ReadRegStr $0 HKLM "SOFTWARE\Microsoft\EdgeUpdate\Clients\${WEBVIEW2_GUID}" "pv"
  ${If} $0 != ""
    StrCpy $1 "1"
    Return
  ${EndIf}
  ReadRegStr $0 HKCU "SOFTWARE\Microsoft\EdgeUpdate\Clients\${WEBVIEW2_GUID}" "pv"
  ${If} $0 != ""
    StrCpy $1 "1"
  ${EndIf}
FunctionEnd

Function .onInit
  SetShellVarContext current
  SetRegView 64
  StrCpy $2 "not-needed"
  Call CheckWebView2
  ${If} $1 == "1"
    Goto webview_ready
  ${EndIf}

  IfSilent webview_silent webview_prompt

webview_prompt:
  MessageBox MB_YESNO|MB_ICONQUESTION \
    "Microsoft Edge WebView2 Runtime is required.$\r$\n$\r$\nInstall it now? This downloads the official Microsoft Evergreen bootstrapper and requires an internet connection." \
    IDYES webview_install IDNO webview_abort

webview_install:
  InitPluginsDir
  File /oname=$PLUGINSDIR\MicrosoftEdgeWebView2Setup.exe "MicrosoftEdgeWebView2Setup.exe"
  DetailPrint "Installing Microsoft Edge WebView2 Runtime..."
  ExecWait '"$PLUGINSDIR\MicrosoftEdgeWebView2Setup.exe" /silent /install' $0
  StrCpy $2 $0
  DetailPrint "WebView2 bootstrapper exit code: $2"
  Call CheckWebView2
  ${If} $1 == "1"
    Goto webview_ready
  ${EndIf}
  MessageBox MB_ICONSTOP \
    "WebView2 Runtime installation did not complete.$\r$\nInstall it manually from https://developer.microsoft.com/microsoft-edge/webview2/ and run Setup again."
  Abort

webview_silent:
  MessageBox MB_ICONSTOP "WebView2 Runtime is missing; silent installation aborted. Install the runtime first."
  Abort

webview_abort:
  Abort

webview_ready:
  ; Upgrade path: ask the running app to exit, then force only as a fallback.
  nsExec::Exec '"$INSTDIR\${APP_EXE}" --quit'
  Sleep 1200
  nsExec::Exec 'taskkill /IM ${APP_EXE} /F'
FunctionEnd

Section "Shavin Calendar" SecApp
  SectionIn RO
  SetOutPath "$INSTDIR"
  FileOpen $9 "$INSTDIR\install.log" w
  FileWrite $9 "Shavin Calendar ${APP_VERSION} install log$\r$\n"
  FileWrite $9 "InstallDir: $INSTDIR$\r$\n"
  FileWrite $9 "WebView2 registry check: $1$\r$\n"
  FileWrite $9 "WebView2 bootstrapper exit code: $2$\r$\n"
  FileClose $9
  SetOverwrite on
  File /r "..\artifacts\publish\win-x64\*.*"
  SetOutPath "$INSTDIR\docs"
  File /r "..\docs\*.*"
  SetOutPath "$INSTDIR\docs\LICENSES"
  File /r "..\LICENSES\*.*"
  SetOutPath "$INSTDIR\docs"
  File "..\VERSION.txt"
  SetOutPath "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall.exe"

  CreateDirectory "$SMPROGRAMS\Shavin Calendar"
  CreateShortcut "$SMPROGRAMS\Shavin Calendar\Shavin Calendar.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0
  CreateShortcut "$SMPROGRAMS\Shavin Calendar\Uninstall Shavin Calendar.lnk" "$INSTDIR\Uninstall.exe"

  WriteRegStr HKCU "${APP_REG}" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${APP_REG}" "Version" "${APP_VERSION}"
  WriteRegStr HKCU "${UNINST_REG}" "DisplayName" "${APP_NAME}"
  WriteRegStr HKCU "${UNINST_REG}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${UNINST_REG}" "Publisher" "${APP_PUBLISHER}"
  WriteRegStr HKCU "${UNINST_REG}" "DisplayIcon" "$INSTDIR\${APP_EXE}"
  WriteRegStr HKCU "${UNINST_REG}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINST_REG}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${UNINST_REG}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${UNINST_REG}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINST_REG}" "NoRepair" 1
  WriteRegDWORD HKCU "${UNINST_REG}" "EstimatedSize" 190000

  ; Copy the installer log next to the user's data so diagnostics can find it
  ; without touching the user's calendar content.
  CreateDirectory "$LOCALAPPDATA\ShavinCalendar"
  CopyFiles /SILENT "$INSTDIR\install.log" "$LOCALAPPDATA\ShavinCalendar\install.log"
SectionEnd

Section "Start with Windows" SecStartup
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "ShavinCalendar" '"$INSTDIR\${APP_EXE}"'
SectionEnd

!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${SecApp} $(DESC_SecApp)
  !insertmacro MUI_DESCRIPTION_TEXT ${SecStartup} $(DESC_SecStartup)
!insertmacro MUI_FUNCTION_DESCRIPTION_END

Section "Uninstall"
  SetShellVarContext current
  SetRegView 64
  nsExec::Exec '"$INSTDIR\${APP_EXE}" --quit'
  Sleep 1200
  nsExec::Exec 'taskkill /IM ${APP_EXE} /F'

  Delete "$SMPROGRAMS\Shavin Calendar\Shavin Calendar.lnk"
  Delete "$SMPROGRAMS\Shavin Calendar\Uninstall Shavin Calendar.lnk"
  RMDir "$SMPROGRAMS\Shavin Calendar"
  ; Clean up a shortcut created by older preview installers; never create one.
  Delete "$DESKTOP\Shavin Calendar.lnk"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "ShavinCalendar"
  DeleteRegKey HKCU "${UNINST_REG}"
  DeleteRegKey HKCU "${APP_REG}"

  ; Preserve user data by default.  The explicit prompt is the only path that
  ; removes LocalAppData\ShavinCalendar.
  IfSilent keep_data
  MessageBox MB_YESNO|MB_ICONQUESTION \
    "User data (calendar, notes, backups and settings) is stored in:$\r$\n$LOCALAPPDATA\ShavinCalendar$\r$\n$\r$\nDelete this data as well?$\r$\nChoose No to keep it for a future reinstall." \
    IDNO keep_data
  RMDir /r "$LOCALAPPDATA\ShavinCalendar"
keep_data:

  Delete "$INSTDIR\install.log"
  RMDir /r "$INSTDIR"
SectionEnd
