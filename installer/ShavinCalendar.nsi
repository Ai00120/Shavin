; Shavin Calendar — per-user installer with a staged, transactional swap.
; Contract and Windows scenario matrix: docs/INSTALLER_LIFECYCLE_FA.md.
;
;  * The new version is extracted to "<InstallDir>.__stage", verified, then
;    swapped in with one atomic rename.  The installed version is renamed to
;    "<InstallDir>.__previous" first and is only deleted after the new version
;    is registered and verified, so a failed upgrade can always roll back.
;  * An interrupted run is recovered on the next start (.onInit) and when the
;    install is aborted (.onInstFailed).
;  * User data and backups (%LOCALAPPDATA%\ShavinCalendar) live outside the
;    install directory: no path in this script writes there, and uninstall
;    keeps them unless the user explicitly opts in.
;  * "/repair" re-runs the whole transaction without touching user data;
;    "Uninstall.exe /repair" (the Modify/Repair entry in Apps & features)
;    rebuilds the install state (shortcuts, registry, log).
;  * No desktop shortcut is created.
Unicode true
SetCompressor /SOLID lzma
RequestExecutionLevel user
ManifestDPIAware true

!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"
!include "x64.nsh"
; APP_VERSION and APP_FILE_VERSION are generated from VERSION.txt (SHV-12).
!include "version.nsh"

!define APP_NAME "Shavin Calendar"
!define APP_EXE "ShavinCalendar.exe"
!define APP_PUBLISHER "Shavin Calendar"
!define APP_REG "Software\ShavinCalendar"
!define UNINST_REG "Software\Microsoft\Windows\CurrentVersion\Uninstall\ShavinCalendar"
!define WEBVIEW2_GUID "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
; User data and backups.  Kept outside the install directory on purpose.
!define DATA_DIR "$LOCALAPPDATA\ShavinCalendar"
; Siblings of the install directory, so every swap step is one rename on one
; volume.  Both names are used by the recovery path as well.
!define STAGE_SUFFIX ".__stage"
!define BACKUP_SUFFIX ".__previous"
!define INSTALL_LOG "install.log"
!define RUN_REG "Software\Microsoft\Windows\CurrentVersion\Run"

; The payload and the output are overridable so the installer contract test can
; compile this script against a throwaway payload without touching artifacts/.
!ifndef PAYLOAD_DIR
  !define PAYLOAD_DIR "..\artifacts\publish\win-x64"
!endif
!ifndef SETUP_OUTFILE
  !define SETUP_OUTFILE "..\artifacts\installer\ShavinCalendar-${APP_VERSION}-Setup.exe"
!endif
; Documentation sources are overridable for the same reason as the payload: the
; contract test compiles against a throwaway allowlisted docs tree.
!ifndef DOCS_DIR
  !define DOCS_DIR "..\docs"
!endif
!ifndef LICENSES_DIR
  !define LICENSES_DIR "..\LICENSES"
!endif

Name "${APP_NAME} ${APP_VERSION}"
OutFile "${SETUP_OUTFILE}"
InstallDir "$LOCALAPPDATA\Programs\ShavinCalendar"
InstallDirRegKey HKCU "${APP_REG}" "InstallDir"
; Signing state is not asserted in the product branding: a signed release would
; otherwise ship an installer that calls itself unsigned (SHV-17).
BrandingText "${APP_NAME} ${APP_VERSION}"
ShowInstDetails show
ShowUninstDetails show

VIProductVersion "${APP_FILE_VERSION}"
VIAddVersionKey /LANG=1033 "ProductName" "${APP_NAME}"
VIAddVersionKey /LANG=1033 "ProductVersion" "${APP_VERSION}"
VIAddVersionKey /LANG=1033 "CompanyName" "${APP_PUBLISHER}"
VIAddVersionKey /LANG=1033 "FileDescription" "${APP_NAME} installer"
VIAddVersionKey /LANG=1033 "FileVersion" "${APP_VERSION}"
VIAddVersionKey /LANG=1033 "LegalCopyright" "Copyright Shavin Calendar contributors"
VIAddVersionKey /LANG=1033 "Comments" "See RELEASE_NOTES_FA.md for the release status and signing state."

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

Var /GLOBAL StageDir
Var /GLOBAL BackupDir
Var /GLOBAL InstallMode
Var /GLOBAL RepairMode
Var /GLOBAL PrevVersion
Var /GLOBAL PathStatus
Var /GLOBAL RegStatus
Var /GLOBAL StopResult
Var /GLOBAL Wv2Present
Var /GLOBAL Wv2Exit

; ---------------------------------------------------------------------------
; Shared macros.  They are inserted into both the installer and the uninstaller
; so the two halves can never drift apart.
; ---------------------------------------------------------------------------

; $R6 = "1" when ShavinCalendar.exe is running for this user, otherwise "0".
; Anything unexpected counts as running: stopping twice is harmless, touching a
; live install is not.
!macro ShavinAppRunning
  ClearErrors
  nsExec::ExecToStack 'cmd /c tasklist /FI "IMAGENAME eq ${APP_EXE}" /NH | find /I "${APP_EXE}"'
  Pop $R7
  Pop $R8
  ${If} $R7 == "1"
    StrCpy $R6 "0"
  ${Else}
    StrCpy $R6 "1"
  ${EndIf}
!macroend

; The host flushes its pending debounced save on "--quit" and answers within
; 8 s, so the graceful wait is 10 s; the forced kill is only the last resort.
!macro ShavinStopRunningApp
  StrCpy $StopResult "not-running"
  !insertmacro ShavinAppRunning
  ${If} $R6 == "1"
    StrCpy $StopResult "graceful"
    ${If} ${FileExists} "$INSTDIR\${APP_EXE}"
      DetailPrint "Asking the running instance to flush and exit."
      nsExec::Exec '"$INSTDIR\${APP_EXE}" --quit'
      Pop $R7
    ${EndIf}
    ${For} $R5 1 20
      Sleep 500
      !insertmacro ShavinAppRunning
      ${If} $R6 == "0"
        ${ExitFor}
      ${EndIf}
    ${Next}
    ${If} $R6 == "1"
      DetailPrint "The instance did not exit after 10 s; forcing it."
      nsExec::Exec 'taskkill /IM ${APP_EXE} /F'
      Pop $R7
      StrCpy $StopResult "forced"
      Sleep 1500
    ${EndIf}
  ${EndIf}
  DetailPrint "Running instance: $StopResult"
!macroend

; Drop trailing backslashes (except for a root) so path comparisons, Rename and
; RMDir all see the same string.
!macro ShavinNormalizeInstallDir
  ${GetRoot} "$INSTDIR" $R0
  StrLen $R1 $R0
  ${Do}
    StrCpy $R2 $INSTDIR 1 -1
    ${If} $R2 != "\"
      ${ExitDo}
    ${EndIf}
    StrLen $R2 $INSTDIR
    ${If} $R2 <= $R1
      ${ExitDo}
    ${EndIf}
    StrCpy $INSTDIR $INSTDIR -1
  ${Loop}
!macroend

; $PathStatus = "bad" when the install directory is empty, a drive or UNC root,
; or the data directory itself or one of its parents.  Every removal path checks
; this first, so a wrong registry value or "/D=" can never reach user data.
!macro ShavinValidateInstallDir
  StrCpy $PathStatus "ok"
  !insertmacro ShavinNormalizeInstallDir
  ${GetRoot} "$INSTDIR" $R0
  StrLen $R0 $R0
  StrLen $R1 $INSTDIR
  ${If} $INSTDIR == ""
    StrCpy $PathStatus "bad"
  ${ElseIf} $R1 <= $R0
    StrCpy $PathStatus "bad"
  ${Else}
    StrCpy $R2 "${DATA_DIR}"
    ${Do}
      ${If} $R2 == $INSTDIR
        StrCpy $PathStatus "bad"
        ${ExitDo}
      ${EndIf}
      ${GetParent} "$R2" $R3
      ${If} $R3 == ""
        ${ExitDo}
      ${EndIf}
      ${If} $R3 == $R2
        ${ExitDo}
      ${EndIf}
      StrCpy $R2 $R3
    ${Loop}
  ${EndIf}
!macroend

!macro ShavinDerivePaths
  StrCpy $StageDir "$INSTDIR${STAGE_SUFFIX}"
  StrCpy $BackupDir "$INSTDIR${BACKUP_SUFFIX}"
!macroend

; A crash between the two renames leaves "<dir>.__previous" behind.  Restore it
; when the new version never landed, drop it when the new version is in place.
!macro ShavinRecoverInterruptedInstall
  ; Never delete a directory that is the process working directory.
  SetOutPath "$TEMP"
  ${If} ${FileExists} "$BackupDir\*.*"
    ${IfNot} ${FileExists} "$INSTDIR\${APP_EXE}"
      RMDir /r "$INSTDIR"
      ClearErrors
      Rename "$BackupDir" "$INSTDIR"
      DetailPrint "Recovered the previous version from $BackupDir"
    ${Else}
      RMDir /r "$BackupDir"
      DetailPrint "Removed the leftover copy $BackupDir"
    ${EndIf}
  ${EndIf}
  ${If} ${FileExists} "$StageDir\*.*"
    RMDir /r "$StageDir"
    DetailPrint "Removed the incomplete staging directory $StageDir"
  ${EndIf}
!macroend

; Shortcuts and registration owned by this installer.  The app's own settings
; (dock position, hotkey) are kept: they are user state, not install state.
!macro ShavinRemoveRegistration
  Delete "$SMPROGRAMS\Shavin Calendar\Shavin Calendar.lnk"
  Delete "$SMPROGRAMS\Shavin Calendar\Uninstall Shavin Calendar.lnk"
  RMDir "$SMPROGRAMS\Shavin Calendar"
  DeleteRegValue HKCU "${RUN_REG}" "ShavinCalendar"
  DeleteRegKey HKCU "${UNINST_REG}"
  DeleteRegValue HKCU "${APP_REG}" "InstallDir"
  DeleteRegValue HKCU "${APP_REG}" "Version"
!macroend

; Writes the uninstall entry, the Start Menu shortcuts and the install path.
; Used by install, upgrade and repair; the caller decides what happens on
; failure.  $RegStatus = "failed" when any write reported an error.
!macro ShavinRegisterInstall
  StrCpy $RegStatus "ok"
  ClearErrors
  CreateDirectory "$SMPROGRAMS\Shavin Calendar"
  CreateShortcut "$SMPROGRAMS\Shavin Calendar\Shavin Calendar.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0
  CreateShortcut "$SMPROGRAMS\Shavin Calendar\Uninstall Shavin Calendar.lnk" "$INSTDIR\Uninstall.exe"
  ; Deliberately no "$DESKTOP" shortcut: the product has none.
  WriteRegStr HKCU "${APP_REG}" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${APP_REG}" "Version" "${APP_VERSION}"
  WriteRegStr HKCU "${UNINST_REG}" "DisplayName" "${APP_NAME}"
  WriteRegStr HKCU "${UNINST_REG}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${UNINST_REG}" "Publisher" "${APP_PUBLISHER}"
  WriteRegStr HKCU "${UNINST_REG}" "DisplayIcon" "$INSTDIR\${APP_EXE}"
  WriteRegStr HKCU "${UNINST_REG}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINST_REG}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${UNINST_REG}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  ; Apps & features calls ModifyPath for Modify/Repair.  The uninstaller repairs
  ; the install state; restoring missing files is "Setup.exe /repair".
  WriteRegStr HKCU "${UNINST_REG}" "ModifyPath" '"$INSTDIR\Uninstall.exe" /repair'
  WriteRegDWORD HKCU "${UNINST_REG}" "NoModify" 0
  WriteRegDWORD HKCU "${UNINST_REG}" "NoRepair" 0
  WriteRegDWORD HKCU "${UNINST_REG}" "EstimatedSize" 190000
  ${If} ${Errors}
    StrCpy $RegStatus "failed"
  ${EndIf}
!macroend

; ---------------------------------------------------------------------------
; Functions
; ---------------------------------------------------------------------------

; Returns $R1=1 when a supported Evergreen WebView2 Runtime is registered.
Function CheckWebView2
  StrCpy $R1 "0"
  SetRegView 64
  ReadRegStr $R0 HKLM "SOFTWARE\Microsoft\EdgeUpdate\Clients\${WEBVIEW2_GUID}" "pv"
  ${If} $R0 != ""
    StrCpy $R1 "1"
    Return
  ${EndIf}
  ReadRegStr $R0 HKCU "SOFTWARE\Microsoft\EdgeUpdate\Clients\${WEBVIEW2_GUID}" "pv"
  ${If} $R0 != ""
    StrCpy $R1 "1"
    Return
  ${EndIf}
  SetRegView 32
  ReadRegStr $R0 HKLM "SOFTWARE\Microsoft\EdgeUpdate\Clients\${WEBVIEW2_GUID}" "pv"
  ${If} $R0 != ""
    StrCpy $R1 "1"
    Return
  ${EndIf}
  ReadRegStr $R0 HKCU "SOFTWARE\Microsoft\EdgeUpdate\Clients\${WEBVIEW2_GUID}" "pv"
  ${If} $R0 != ""
    StrCpy $R1 "1"
  ${EndIf}
FunctionEnd

Function RegisterInstall
  !insertmacro ShavinRegisterInstall
  ${If} $RegStatus == "ok"
    ${GetSize} "$INSTDIR" "/S=0K" $R0 $R1 $R2
    WriteRegDWORD HKCU "${UNINST_REG}" "EstimatedSize" $R0
  ${EndIf}
FunctionEnd

; Uninstaller-side copy of the same registration.
Function un.RegisterInstall
  !insertmacro ShavinRegisterInstall
FunctionEnd

Function un.WriteRepairLog
  FileOpen $9 "$INSTDIR\${INSTALL_LOG}" a
  FileWrite $9 "Repair: install state rebuilt (shortcuts, uninstall entry, log)$\r$\n"
  FileClose $9
FunctionEnd

Function .onInit
  SetShellVarContext current
  SetRegView 64
  StrCpy $InstallMode "install"
  StrCpy $RepairMode "0"
  StrCpy $RegStatus "ok"
  StrCpy $StopResult "not-running"
  StrCpy $PathStatus "ok"
  StrCpy $PrevVersion ""
  StrCpy $Wv2Exit ""

  ; "/repair" (also accepted as "--repair") re-runs the transaction in place.
  ${GetParameters} $R0
  ${GetOptions} $R0 "/repair" $R1
  ${IfNot} ${Errors}
    StrCpy $InstallMode "repair"
  ${EndIf}
  ${GetOptions} $R0 "--repair" $R1
  ${IfNot} ${Errors}
    StrCpy $InstallMode "repair"
  ${EndIf}

  StrCpy $Wv2Present "not-needed"
  Call CheckWebView2
  ${If} $R1 == "1"
    StrCpy $Wv2Present "1"
    Goto webview_ready
  ${EndIf}

  IfSilent webview_silent webview_prompt

webview_prompt:
  MessageBox MB_YESNO|MB_ICONQUESTION \
    "Microsoft Edge WebView2 Runtime is required.$\r$\n$\r$\nInstall it now? This downloads the official Microsoft Evergreen bootstrapper and requires an internet connection." /SD IDNO \
    IDYES webview_install IDNO webview_abort

webview_install:
  InitPluginsDir
  File /oname=$PLUGINSDIR\MicrosoftEdgeWebView2Setup.exe "MicrosoftEdgeWebView2Setup.exe"
  DetailPrint "Installing Microsoft Edge WebView2 Runtime..."
  ExecWait '"$PLUGINSDIR\MicrosoftEdgeWebView2Setup.exe" /silent /install' $Wv2Exit
  DetailPrint "WebView2 bootstrapper exit code: $Wv2Exit"
  Call CheckWebView2
  ${If} $R1 == "1"
    StrCpy $Wv2Present "1"
    Goto webview_ready
  ${EndIf}
  MessageBox MB_ICONSTOP|MB_OK \
    "WebView2 Runtime installation did not complete.$\r$\nInstall it manually from https://developer.microsoft.com/microsoft-edge/webview2/ and run Setup again." /SD IDOK
  SetErrorLevel 2
  Abort

webview_silent:
  MessageBox MB_ICONSTOP|MB_OK "WebView2 Runtime is missing; silent installation aborted. Install the runtime first." /SD IDOK
  SetErrorLevel 2
  Abort

webview_abort:
  SetErrorLevel 2
  Abort

webview_ready:
  StrCpy $Wv2Present "1"
  ; Recover a run that was killed between the two renames, using the directory
  ; recorded by the previous install, before anything else touches it.
  !insertmacro ShavinDerivePaths
  !insertmacro ShavinValidateInstallDir
  ${If} $PathStatus == "ok"
    !insertmacro ShavinRecoverInterruptedInstall
  ${EndIf}
  Call KeepStartupChoice
FunctionEnd


; Runs for every directory the user picks on the Directory page.
Function .onVerifyInstDir
  !insertmacro ShavinValidateInstallDir
  ${If} $PathStatus != "ok"
    Abort
  ${EndIf}
FunctionEnd

Function .onInstFailed
  ; An Abort leaves the staging directory (and possibly a pending swap) behind.
  !insertmacro ShavinDerivePaths
  !insertmacro ShavinValidateInstallDir
  ${If} $PathStatus == "ok"
    !insertmacro ShavinRecoverInterruptedInstall
  ${EndIf}
FunctionEnd

; ---------------------------------------------------------------------------
; Install
; ---------------------------------------------------------------------------

Section "Shavin Calendar" SecApp
  SectionIn RO
  SetShellVarContext current
  SetRegView 64

  ; Re-validate: the Directory page may have changed $INSTDIR after .onInit.
  !insertmacro ShavinDerivePaths
  !insertmacro ShavinValidateInstallDir
  ${If} $PathStatus != "ok"
    MessageBox MB_ICONSTOP|MB_OK \
      "Shavin Calendar refuses to install into:$\r$\n$INSTDIR$\r$\n$\r$\nChoose a dedicated folder; user data lives in $LOCALAPPDATA\ShavinCalendar and must stay outside it." /SD IDOK
    SetErrorLevel 3
    Abort
  ${EndIf}

  ; Recover here as well: .onInit may have run before the Directory page set
  ; the final path, so the swap left behind by a killed run is checked twice.
  !insertmacro ShavinRecoverInterruptedInstall

  ReadRegStr $PrevVersion HKCU "${APP_REG}" "Version"
  ${If} $PrevVersion == ""
    StrCpy $PrevVersion "none"
  ${EndIf}
  DetailPrint "Mode: $InstallMode; previous version: $PrevVersion"

  ; 1. A running instance must exit on its own so its pending save is flushed.
  !insertmacro ShavinStopRunningApp

  ; 2. Extract the new version next to the installed one.
  RMDir /r "$StageDir"
  ClearErrors
  CreateDirectory "$StageDir"
  ${If} ${Errors}
    MessageBox MB_ICONSTOP|MB_OK \
      "The new version could not be staged in:$\r$\n$StageDir$\r$\n$\r$\nThe installed version was not touched." /SD IDOK
    SetErrorLevel 4
    Abort
  ${EndIf}

  SetOutPath "$StageDir"
  File /r "${PAYLOAD_DIR}\*.*"
  ; Installed user documentation is an explicit allowlist (SHV-13).  The
  ; repository docs tree is ~62 MB and mostly engineering evidence, so it is
  ; never copied recursively into the product.  A new user-facing document is
  ; added here on purpose, and installer-contract.test.js asserts this list.
  SetOutPath "$StageDir\docs"
  File "${DOCS_DIR}\README_FA.md"
  File "${DOCS_DIR}\INSTALL_FA.md"
  File "${DOCS_DIR}\INSTALLATION_TROUBLESHOOTING_FA.md"
  File "${DOCS_DIR}\USER_GUIDE_FA.md"
  File "${DOCS_DIR}\PRIVACY_FA.md"
  File "${DOCS_DIR}\THIRD_PARTY_NOTICES_FA.md"
  File "${DOCS_DIR}\RELEASE_NOTES_FA.md"
  File "${DOCS_DIR}\KNOWN_LIMITATIONS_FA.md"
  SetOutPath "$StageDir\docs\LICENSES"
  File /r "${LICENSES_DIR}\*.*"
  SetOutPath "$StageDir\docs"
  File "..\VERSION.txt"
  SetOutPath "$StageDir"
  WriteUninstaller "$StageDir\Uninstall.exe"
  ; A working directory inside a tree blocks its rename or removal.
  SetOutPath "$TEMP"

  ; 3. Refuse to swap an incomplete staging tree.
  ${IfNot} ${FileExists} "$StageDir\${APP_EXE}"
    RMDir /r "$StageDir"
    MessageBox MB_ICONSTOP|MB_OK \
      "The staged files are incomplete; nothing was changed.$\r$\n$\r$\nThe installed version was not touched." /SD IDOK
    SetErrorLevel 5
    Abort
  ${EndIf}

  FileOpen $9 "$StageDir\${INSTALL_LOG}" w
  FileWrite $9 "Shavin Calendar ${APP_VERSION}$\r$\n"
  FileWrite $9 "Mode: $InstallMode$\r$\n"
  FileWrite $9 "Previous version: $PrevVersion$\r$\n"
  FileWrite $9 "InstallDir: $INSTDIR$\r$\n"
  FileWrite $9 "Staging: $StageDir$\r$\n"
  FileWrite $9 "WebView2 runtime detected: $Wv2Present$\r$\n"
  FileWrite $9 "WebView2 bootstrapper exit code: $Wv2Exit$\r$\n"
  FileWrite $9 "Running instance: $StopResult$\r$\n"
  FileClose $9

  ; 4. Move the installed version aside.  A failure here leaves it untouched.
  ${If} ${FileExists} "$INSTDIR\*.*"
    ClearErrors
    Rename "$INSTDIR" "$BackupDir"
    ${If} ${Errors}
      RMDir /r "$StageDir"
      DetailPrint "The installed version could not be moved aside: $INSTDIR"
      MessageBox MB_ICONSTOP|MB_OK \
        "The installed version could not be moved aside:$\r$\n$INSTDIR$\r$\n$\r$\nClose every program that uses those files and run Setup again. The installed version is unchanged." /SD IDOK
      SetErrorLevel 6
      Abort
    ${EndIf}
  ${ElseIf} ${FileExists} "$INSTDIR"
    RMDir "$INSTDIR"
  ${EndIf}

  ; 5. Publish the staged version with one rename.
  ClearErrors
  Rename "$StageDir" "$INSTDIR"
  ${If} ${Errors}
    RMDir /r "$StageDir"
    ${If} ${FileExists} "$BackupDir\*.*"
      Rename "$BackupDir" "$INSTDIR"
    ${EndIf}
    DetailPrint "The new version could not be put in place; the previous version was restored."
    MessageBox MB_ICONSTOP|MB_OK \
      "The new version could not be put in place; the previous version was restored.$\r$\n$\r$\nClose every program that uses $INSTDIR and run Setup again." /SD IDOK
    SetErrorLevel 7
    Abort
  ${EndIf}

  ; 6. Register, then verify what the swap produced.
  Call RegisterInstall
  ${If} $RegStatus != "ok"
    DetailPrint "Registration failed; rolling back."
    RMDir /r "$INSTDIR"
    ${If} ${FileExists} "$BackupDir\*.*"
      Rename "$BackupDir" "$INSTDIR"
      ${If} $PrevVersion != "none"
        WriteRegStr HKCU "${APP_REG}" "Version" "$PrevVersion"
      ${EndIf}
      MessageBox MB_ICONSTOP|MB_OK \
        "Registration failed; the previous version was restored.$\r$\n$\r$\nRun Setup again or install as a different user." /SD IDOK
    ${Else}
      !insertmacro ShavinRemoveRegistration
      MessageBox MB_ICONSTOP|MB_OK \
        "Registration failed and nothing was installed.$\r$\n$\r$\nRun Setup again or install as a different user." /SD IDOK
    ${EndIf}
    SetErrorLevel 8
    Abort
  ${EndIf}

  ${IfNot} ${FileExists} "$INSTDIR\${APP_EXE}"
    DetailPrint "The installed files did not verify; rolling back."
    RMDir /r "$INSTDIR"
    ${If} ${FileExists} "$BackupDir\*.*"
      Rename "$BackupDir" "$INSTDIR"
      ${If} $PrevVersion != "none"
        WriteRegStr HKCU "${APP_REG}" "Version" "$PrevVersion"
      ${EndIf}
    ${EndIf}
    MessageBox MB_ICONSTOP|MB_OK \
      "The installed files did not verify; the previous version was restored." /SD IDOK
    SetErrorLevel 9
    Abort
  ${EndIf}

  ; 7. Commit: the previous version is no longer needed.
  ${If} ${FileExists} "$BackupDir\*.*"
    RMDir /r "$BackupDir"
  ${EndIf}

  FileOpen $9 "$INSTDIR\${INSTALL_LOG}" a
  FileWrite $9 "Swap: ok$\r$\n"
  FileWrite $9 "Result: success$\r$\n"
  FileClose $9

  DetailPrint "Installed ${APP_VERSION} into $INSTDIR"
SectionEnd

Section "Start with Windows" SecStartup
  WriteRegStr HKCU "${RUN_REG}" "ShavinCalendar" '"$INSTDIR\${APP_EXE}"'
SectionEnd

; An upgrade or repair must not re-enable a startup entry the user turned off
; in the app.  A fresh install keeps the section's default (selected).
Function KeepStartupChoice
  ReadRegStr $R0 HKCU "${RUN_REG}" "ShavinCalendar"
  ${If} $R0 != ""
    Return
  ${EndIf}
  ReadRegStr $R0 HKCU "${APP_REG}" "Version"
  ${If} $R0 != ""
    SectionSetFlags ${SecStartup} 0
  ${EndIf}
FunctionEnd

!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${SecApp} $(DESC_SecApp)
  !insertmacro MUI_DESCRIPTION_TEXT ${SecStartup} $(DESC_SecStartup)
!insertmacro MUI_FUNCTION_DESCRIPTION_END

; ---------------------------------------------------------------------------
; Uninstall / repair
; ---------------------------------------------------------------------------

Function un.onInit
  SetShellVarContext current
  SetRegView 64
  StrCpy $RepairMode "0"
  StrCpy $PathStatus "ok"
  StrCpy $StopResult "not-running"

  ${GetParameters} $R0
  ${GetOptions} $R0 "/repair" $R1
  ${IfNot} ${Errors}
    StrCpy $RepairMode "1"
  ${EndIf}
  ${GetOptions} $R0 "--repair" $R1
  ${IfNot} ${Errors}
    StrCpy $RepairMode "1"
  ${EndIf}
FunctionEnd

Section "Uninstall"
  SetShellVarContext current
  SetRegView 64
  SetOutPath "$TEMP"

  ; Never touch a running install: the host flushes its save on "--quit".
  !insertmacro ShavinStopRunningApp

  !insertmacro ShavinDerivePaths
  !insertmacro ShavinValidateInstallDir
  ${If} $PathStatus == "ok"
    ; A killed upgrade leaves the previous version parked next to a missing
    ; install directory; restore it so repair and uninstall act on real files.
    !insertmacro ShavinRecoverInterruptedInstall
  ${EndIf}
  ${If} $PathStatus != "ok"
    MessageBox MB_ICONSTOP|MB_OK \
      "The recorded install directory is not a valid application folder:$\r$\n$INSTDIR$\r$\n$\r$\nNothing was removed. User data in $LOCALAPPDATA\ShavinCalendar was not touched." /SD IDOK
    SetErrorLevel 10
  ${ElseIf} $RepairMode == "1"
    ; Modify/Repair in Apps & features: rebuild the install state without
    ; touching the installed files or the user's data.  Missing files are
    ; restored by "Setup.exe /repair".
    ${IfNot} ${FileExists} "$INSTDIR\${APP_EXE}"
      MessageBox MB_ICONSTOP|MB_OK \
        "Repair could not find $INSTDIR\${APP_EXE}.$\r$\n$\r$\nRun the Setup file again with /repair to restore the installed files. User data was not touched." /SD IDOK
      SetErrorLevel 11
    ${Else}
      Call un.RegisterInstall
      Call un.WriteRepairLog
      DetailPrint "Install state repaired in $INSTDIR"
      MessageBox MB_OK|MB_ICONINFORMATION \
        "Shavin Calendar repair finished.$\r$\n$\r$\nStart Menu shortcuts and the uninstall entry were rebuilt; installed files and user data were not changed." /SD IDOK
    ${EndIf}
  ${Else}
    ; Clean up a shortcut created by older preview installers; never create one.
    Delete "$DESKTOP\Shavin Calendar.lnk"

    ; User data is preserved by default.  The explicit prompt is the only path
    ; that removes %LOCALAPPDATA%\ShavinCalendar, and /SD IDNO keeps a silent
    ; uninstall data-preserving too.
    StrCpy $R4 "0"
    ${IfNot} ${Silent}
      MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON2 \
        "User data (calendar, notes, backups and settings) is stored in:$\r$\n${DATA_DIR}$\r$\n$\r$\nDelete this data as well?$\r$\nChoose No to keep it for a future reinstall." /SD IDNO \
        IDNO un_keep_data
      StrCpy $R4 "1"
    ${EndIf}

un_keep_data:
    ; Remove the program files first: when they are locked the registration
    ; stays, so the user can retry instead of facing a half-unregistered app.
    ${If} ${FileExists} "$INSTDIR\*.*"
      ClearErrors
      RMDir /r "$INSTDIR"
      ${If} ${Errors}
        DetailPrint "Some program files could not be removed from $INSTDIR"
        MessageBox MB_ICONSTOP|MB_OK \
          "Some program files could not be removed from:$\r$\n$INSTDIR$\r$\n$\r$\nClose every program that uses them and run the uninstaller again. Nothing else was changed." /SD IDOK
        SetErrorLevel 12
        Goto un_done
      ${EndIf}
    ${EndIf}
    RMDir /r "$StageDir"
    RMDir /r "$BackupDir"

    !insertmacro ShavinRemoveRegistration
    ${If} $R4 == "1"
      ; The user explicitly asked to remove their data as well.
      RMDir /r "${DATA_DIR}"
      DeleteRegKey HKCU "${APP_REG}"
      DetailPrint "Removed the user data directory on request."
    ${Else}
      DetailPrint "User data kept in ${DATA_DIR}"
    ${EndIf}
  ${EndIf}

un_done:
SectionEnd
