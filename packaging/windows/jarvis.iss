[Setup]
AppId={{7D2765E4-3D71-4D8D-8D61-9D652A47D71A}
AppName=NekoSune Jarvis
AppVersion={#AppVersion}
AppPublisher=NekoSuneProjects
PrivilegesRequired=lowest
DefaultDirName={localappdata}\Programs\NekoSune Jarvis
DefaultGroupName=NekoSune Jarvis
DisableProgramGroupPage=yes
OutputDir=installer
OutputBaseFilename=NekoSune-Jarvis-Setup
Compression=lzma2/fast
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
SetupIconFile=packaging\windows\installer-icon.ico
UninstallDisplayIcon={app}\NekoSune Jarvis.exe

[Files]
Source: "package\*"; Excludes: "*.pdb,*.iobj,*.ipdb,*.lib,*.exp,*.obj,*.log,.env"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\NekoSune Jarvis"; Filename: "{app}\NekoSune Jarvis.exe"; WorkingDir: "{app}"; IconFilename: "{app}\NekoSune Jarvis.exe"
Name: "{autodesktop}\NekoSune Jarvis"; Filename: "{app}\NekoSune Jarvis.exe"; WorkingDir: "{app}"; IconFilename: "{app}\NekoSune Jarvis.exe"; Tasks: desktopicon
Name: "{autoprograms}\NekoSune Jarvis Logs"; Filename: "explorer.exe"; Parameters: """{app}\logs"""
Name: "{autoprograms}\NekoSune Jarvis Settings"; Filename: "notepad.exe"; Parameters: """{app}\core\.env"""

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; GroupDescription: "Additional icons:"
Name: "cleanupmodels"; Description: "Remove downloaded voice and speech models during uninstall"; GroupDescription: "Uninstall cleanup:"; Flags: unchecked

[UninstallDelete]
Type: filesandordirs; Name: "{app}\core\data\models"; Tasks: cleanupmodels
Type: filesandordirs; Name: "{app}\core\data\voice-satellite"; Tasks: cleanupmodels

[Run]
Filename: "{app}\NekoSune Jarvis.exe"; Description: "Launch NekoSune Jarvis"; Flags: nowait postinstall skipifsilent
