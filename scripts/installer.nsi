Unicode true
!include "MUI2.nsh"
!include "x64.nsh"
Name "Portal"
OutFile "../dist/Portal-0.6.13-win-x64-setup.exe"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\Portal"
SetCompressor /SOLID lzma
!define MUI_ICON "../apps/desktop/assets/Portal.ico"
!define MUI_UNICON "../apps/desktop/assets/Portal.ico"
!define MUI_FINISHPAGE_RUN "$INSTDIR\Portal.exe"
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "SimpChinese"
!insertmacro MUI_LANGUAGE "TradChinese"
!insertmacro MUI_LANGUAGE "Japanese"
!insertmacro MUI_LANGUAGE "Korean"
!insertmacro MUI_LANGUAGE "German"
!insertmacro MUI_LANGUAGE "French"
!insertmacro MUI_LANGUAGE "Russian"
Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_OK "Portal requires 64-bit Windows."
    Abort
  ${EndIf}
  !insertmacro MUI_LANGDLL_DISPLAY
FunctionEnd
Section
  SetOutPath "$INSTDIR"
  File "../target/x86_64-pc-windows-msvc/release/Portal.exe"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\Portal.lnk" "$INSTDIR\Portal.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Portal" "DisplayName" "Portal"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Portal" "DisplayVersion" "0.6.13"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Portal" "DisplayIcon" "$INSTDIR\Portal.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Portal" "UninstallString" '"$INSTDIR\Uninstall.exe"'
SectionEnd
Section "Uninstall"
  Delete "$SMPROGRAMS\Portal.lnk"
  Delete "$INSTDIR\Portal.exe"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Portal"
SectionEnd
