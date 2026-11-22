; Windows Harness — Inno Setup installer definition.
;
; Produces a real Windows installer for the self-contained portable build,
; where the app carries its own Node runtime and .NET launcher, so no system
; Node or system .NET is required on the target machine.
;
; Build (requires Inno Setup 6):
;   1. First build the portable package:
;        powershell -File scripts/package-portable.ps1
;   2. Then compile this script with ISCC:
;        ISCC installer/WindowsHarness.iss
;
; Output: dist/WindowsHarness-setup.exe

#ifndef AppVersion
  #define AppVersion "1.1.0"
#endif
#ifndef SourceDir
  #define SourceDir "..\dist\windows-harness"
#endif

[Setup]
AppId={{B6E7C9D2-6F5A-4C3B-9E1D-8A2F4B5C6D7E}
AppName=Windows Harness
AppVersion={#AppVersion}
AppPublisher=Windows Harness Contributors
DefaultDirName={autopf}\Windows Harness
DefaultGroupName=Windows Harness
OutputDir=..\dist
OutputBaseFilename=WindowsHarness-setup
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
ArchitecturesInstallIn64BitMode=x64com64
PrivilegesRequired=admin
SetupLogging=yes

[Tasks]
Name: "desktopicon"; Description: "Create a &desktop icon"; GroupDescription: "Additional icons:"; Flags: checkedonce
Name: "autostart"; Description: "Start Windows Harness automatically at &logon"; GroupDescription: "Startup:"; Flags: unchecked

[Files]
; Ship the whole self-contained portable tree (Node runtime, launcher, app).
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: recursesubdirs createallsubdirs ignoreversion

[Icons]
Name: "{group}\Windows Harness"; Filename: "{app}\WindowsHarness.exe"; WorkingDir: "{app}"
Name: "{autodesktop}\Windows Harness"; Filename: "{app}\WindowsHarness.exe"; WorkingDir: "{app}"; Tasks: desktopicon

[Run]
Filename: "{app}\WindowsHarness.exe"; Description: "Launch Windows Harness now"; Flags: nowait postinstall skipifsilent

[Registry]
; Autostart (option): run the launcher (which resolves the bundled Node).
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; \
  ValueName: "WindowsHarness"; ValueData: """{app}\WindowsHarness.exe"""; Flags: uninsdeletevalue; Tasks: autostart

[Code]
const
  DefaultPort = 38888;
function InitializeSetup(): Boolean;
begin
  Result := True;
end;
