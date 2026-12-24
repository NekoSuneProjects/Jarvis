; The installer's own icon and artwork. CI compiles from the repository root; build.ps1 passes full paths.
#ifndef IconFile
  #define IconFile "packaging\windows\installer-icon.ico"
#endif
#ifndef ArtDir
  #define ArtDir "packaging\windows\art"
#endif

[Setup]
AppId={{7D2765E4-3D71-4D8D-8D61-9D652A47D71A}
AppName=NekoSune Jarvis
AppVersion={#AppVersion}
AppPublisher=NekoSuneProjects
PrivilegesRequired=lowest
DefaultDirName={localappdata}\Programs\NekoSune Jarvis
DefaultGroupName=NekoSune Jarvis
DisableProgramGroupPage=yes
DisableWelcomePage=no
OutputDir=installer
OutputBaseFilename=NekoSune-Jarvis-Setup
Compression=lzma2/fast
SolidCompression=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
SetupIconFile={#IconFile}
UninstallDisplayIcon={app}\NekoSune Jarvis.exe
; The Jarvis HUD look: dark, with the reactor artwork on the welcome and finish pages.
WizardStyle=modern dark hidebevels
WizardBackColor=#020814
WizardBackColorDynamicDark=#020814
WizardImageFile={#ArtDir}\wizard-100.bmp,{#ArtDir}\wizard-150.bmp,{#ArtDir}\wizard-200.bmp
WizardSmallImageFile={#ArtDir}\header-100.bmp,{#ArtDir}\header-150.bmp,{#ArtDir}\header-200.bmp

[Messages]
WelcomeLabel1=Welcome to NekoSune Jarvis
WelcomeLabel2=This will install Jarvis {#AppVersion}, your own AI assistant, on this computer.%n%nYour settings, memory and downloaded models are kept in your AppData folder, so they stay safe when you update or reinstall.
FinishedHeadingLabel=Jarvis is ready
FinishedLabel=NekoSune Jarvis is installed. Start it from the Start menu or the desktop shortcut.

[Files]
Source: "package\*"; Excludes: "*.pdb,*.iobj,*.ipdb,*.lib,*.exp,*.obj,*.log,.env,portable.txt"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
Source: "package\core\default-sounds\startup.mp3"; DestDir: "{userappdata}\NekoSune Jarvis\data\sounds"; Flags: onlyifdoesntexist uninsneveruninstall skipifsourcedoesntexist; Check: NeedsIntro
; Artwork for the custom uninstall window.
Source: "{#ArtDir}\uninstall-*.bmp"; DestDir: "{app}\installer"; Flags: ignoreversion

[Icons]
Name: "{autoprograms}\NekoSune Jarvis"; Filename: "{app}\NekoSune Jarvis.exe"; WorkingDir: "{app}"; IconFilename: "{app}\NekoSune Jarvis.exe"
Name: "{autodesktop}\NekoSune Jarvis"; Filename: "{app}\NekoSune Jarvis.exe"; WorkingDir: "{app}"; IconFilename: "{app}\NekoSune Jarvis.exe"; Tasks: desktopicon
Name: "{autoprograms}\NekoSune Jarvis Data Folder"; Filename: "explorer.exe"; Parameters: """{userappdata}\NekoSune Jarvis"""
Name: "{autoprograms}\NekoSune Jarvis Settings"; Filename: "notepad.exe"; Parameters: """{userappdata}\NekoSune Jarvis\.env"""

[Dirs]
; Settings (.env), memory, models and logs live here, not in the app folder.
Name: "{userappdata}\NekoSune Jarvis"; Flags: uninsneveruninstall

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; GroupDescription: "Additional icons:"

[Run]
Filename: "{app}\NekoSune Jarvis.exe"; Description: "Launch NekoSune Jarvis"; Flags: nowait postinstall skipifsilent

[Code]
const
  { Hud colours as Windows BGR values: #020814, #08162A, #1ED6FF, #8FF0FF, #D8E6F2, #7A93AD, #FF5A6E. }
  HudBg = $140802;
  HudPanel = $2A1608;
  HudCyan = $FFD61E;
  HudBright = $FFF08F;
  HudText = $F2E6D8;
  HudDim = $AD937A;
  HudRed = $6E5AFF;
  UninstallKey = 'Software\Microsoft\Windows\CurrentVersion\Uninstall\{7D2765E4-3D71-4D8D-8D61-9D652A47D71A}_is1';

var
  RemoveData: Boolean;
  RemoveModels: Boolean;

function DataDir(): String;
begin
  Result := ExpandConstant('{userappdata}\NekoSune Jarvis');
end;

function NeedsIntro(): Boolean;
var
  Base: String;
begin
  { Leave legacy data migration to the launcher before it seeds the intro. }
  Base := DataDir() + '\data\sounds\startup';
  Result := (DirExists(DataDir() + '\data') or not DirExists(ExpandConstant('{app}\core\data')))
    and not FileExists(Base + '.mp3') and not FileExists(Base + '.wav')
    and not FileExists(Base + '.ogg') and not FileExists(Base + '.m4a')
    and not FileExists(Base + '.flac');
end;

function HasParam(const Name: String): Boolean;
var
  I: Integer;
begin
  Result := False;
  for I := 1 to ParamCount do
    if CompareText(ParamStr(I), Name) = 0 then
      Result := True;
end;

{ Windows starts the uninstaller from this entry: /SILENT skips Inno's stock "Are you sure?" box
  (the progress bar still shows) and /JARVISUI shows Jarvis's own window instead. }
procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssDone then
    RegWriteStringValue(HKCU, UninstallKey, 'UninstallString',
      '"' + ExpandConstant('{uninstallexe}') + '" /SILENT /JARVISUI');
end;

function NewLabel(Form: TSetupForm; const Text: String; Left, Top, Width, Size: Integer; Color: TColor; Bold: Boolean): TNewStaticText;
begin
  Result := TNewStaticText.Create(Form);
  Result.Parent := Form;
  Result.AutoSize := False;
  Result.WordWrap := True;
  Result.Left := Left;
  Result.Top := Top;
  Result.Width := Width;
  Result.Caption := Text;
  Result.Font.Size := Size;
  Result.Font.Color := Color;
  if Bold then
    Result.Font.Style := [fsBold];
  Result.Height := ScaleY(Size * 2 + 6);
  Result.AdjustHeight();
end;

function ArtFile(): String;
begin
  if ScaleX(100) >= 175 then
    Result := ExpandConstant('{app}\installer\uninstall-200.bmp')
  else if ScaleX(100) >= 125 then
    Result := ExpandConstant('{app}\installer\uninstall-150.bmp')
  else
    Result := ExpandConstant('{app}\installer\uninstall-100.bmp');
end;

function AddArt(Form: TSetupForm): Integer;
var
  Art: TBitmapImage;
begin
  Result := 0;
  if not FileExists(ArtFile()) then
    Exit;
  Art := TBitmapImage.Create(Form);
  Art.Parent := Form;
  Art.Left := 0;
  Art.Top := 0;
  Art.Height := Form.ClientHeight;
  Art.Width := Form.ClientHeight * 164 div 314;
  Art.Stretch := True;
  Art.Bitmap.LoadFromFile(ArtFile());
  Result := Art.Width;
end;

function NewButton(Form: TSetupForm; const Caption: String; Result_: Integer; Right: Integer): TNewButton;
begin
  Result := TNewButton.Create(Form);
  Result.Parent := Form;
  Result.Caption := Caption;
  Result.Width := ScaleX(120);
  Result.Height := ScaleY(30);
  Result.Left := Form.ClientWidth - Right - Result.Width;
  Result.Top := Form.ClientHeight - ScaleY(46);
  Result.ModalResult := Result_;
end;

{ Jarvis's own uninstall window: what goes, what stays, and two choices about the data. }
function ConfirmUninstall(): Boolean;
var
  Form: TSetupForm;
  X, W, Y: Integer;
  Heading, Text: TNewStaticText;
  DataBox, ModelsBox: TNewCheckBox;
  Go, Keep: TNewButton;
begin
  Form := CreateCustomForm(ScaleX(640), ScaleY(380), False, False);
  try
    Form.Caption := 'Uninstall NekoSune Jarvis';
    Form.Color := HudBg;
    Form.Font.Color := HudText;
    Form.Position := poScreenCenter;
    X := AddArt(Form) + ScaleX(24);
    W := Form.ClientWidth - X - ScaleX(24);

    Heading := NewLabel(Form, 'Remove Jarvis from this PC?', X, ScaleY(24), W, 15, HudBright, True);
    Y := Heading.Top + Heading.Height + ScaleY(10);
    Text := NewLabel(Form, 'The Jarvis app and the Core are removed. Your settings, memory, saved accounts and downloaded models are kept, so a reinstall picks up where you left off.', X, Y, W, 9, HudText, False);
    Y := Text.Top + Text.Height + ScaleY(8);
    Text := NewLabel(Form, 'Kept in: ' + DataDir(), X, Y, W, 8, HudDim, False);
    Y := Text.Top + Text.Height + ScaleY(18);

    ModelsBox := TNewCheckBox.Create(Form);
    ModelsBox.Parent := Form;
    ModelsBox.Left := X;
    ModelsBox.Top := Y;
    ModelsBox.Width := W;
    ModelsBox.Height := ScaleY(22);
    ModelsBox.Caption := 'Also remove downloaded voice and speech models (frees the most space)';
    ModelsBox.Font.Color := HudCyan;
    Y := Y + ScaleY(30);

    DataBox := TNewCheckBox.Create(Form);
    DataBox.Parent := Form;
    DataBox.Left := X;
    DataBox.Top := Y;
    DataBox.Width := W;
    DataBox.Height := ScaleY(22);
    DataBox.Caption := 'Also remove ALL my Jarvis data: settings, API keys, memory, accounts';
    DataBox.Font.Color := HudRed;
    Y := Y + ScaleY(26);
    NewLabel(Form, 'This cannot be undone. Leave it unticked to keep everything.', X + ScaleX(20), Y, W - ScaleX(20), 8, HudDim, False);

    Keep := NewButton(Form, 'Keep Jarvis', mrCancel, ScaleX(24));
    Keep.Cancel := True;
    Keep.Default := True;
    Go := NewButton(Form, 'Uninstall', mrOk, ScaleX(24) + Keep.Width + ScaleX(10));
    Form.ActiveControl := Keep;

    Result := Form.ShowModal() = mrOk;
    RemoveModels := ModelsBox.Checked or DataBox.Checked;
    RemoveData := DataBox.Checked;
  finally
    Form.Free();
  end;
end;

procedure ShowDone();
var
  Form: TSetupForm;
  X, W, Y: Integer;
  Heading, Text: TNewStaticText;
  Close: TNewButton;
  Kept: String;
begin
  Form := CreateCustomForm(ScaleX(560), ScaleY(300), False, False);
  try
    Form.Caption := 'NekoSune Jarvis';
    Form.Color := HudBg;
    Form.Font.Color := HudText;
    Form.Position := poScreenCenter;
    X := AddArt(Form) + ScaleX(24);
    W := Form.ClientWidth - X - ScaleX(24);
    Heading := NewLabel(Form, 'Jarvis has been removed', X, ScaleY(28), W, 15, HudBright, True);
    Y := Heading.Top + Heading.Height + ScaleY(12);
    if RemoveData then
      Kept := 'Your Jarvis data was removed too.'
    else if RemoveModels then
      Kept := 'The downloaded models were removed. Your settings and memory are still in ' + DataDir() + '.'
    else
      Kept := 'Your settings, memory and models are still in ' + DataDir() + ', ready for a reinstall.';
    Text := NewLabel(Form, Kept, X, Y, W, 9, HudText, False);
    NewLabel(Form, 'Goodbye for now, and thank you for using Jarvis.', X, Text.Top + Text.Height + ScaleY(14), W, 9, HudCyan, False);
    Close := NewButton(Form, 'Close', mrOk, ScaleX(24));
    Close.Default := True;
    Close.Cancel := True;
    Form.ShowModal();
  finally
    Form.Free();
  end;
end;

function InitializeUninstall(): Boolean;
begin
  Result := True;
  RemoveData := False;
  RemoveModels := False;
  { A truly silent uninstall (scripts, /VERYSILENT) keeps all data and shows nothing. }
  if HasParam('/JARVISUI') or not UninstallSilent() then
    Result := ConfirmUninstall();
end;

procedure StopJarvisIn(const Folder: String);
var
  Code: Integer;
begin
  { Only programs started from that install folder. }
  Exec('powershell.exe', '-NoProfile -NonInteractive -Command "Get-Process | Where-Object { $_.Path -like ''' +
    RemoveBackslashUnlessRoot(Folder) + '\*'' } | Stop-Process -Force"', '', SW_HIDE, ewWaitUntilTerminated, Code);
end;

procedure StopJarvis();
begin
  StopJarvisIn(ExpandConstant('{app}'));
end;

{ Updating: stop Jarvis, then remove the old version with its own uninstaller, silently.
  A silent uninstall keeps everything in %APPDATA%\NekoSune Jarvis, so settings, memory
  and models carry over; only a manual uninstall with the box ticked removes them. }
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Previous, Folder: String;
  Code: Integer;
begin
  Result := '';
  if RegQueryStringValue(HKCU, UninstallKey, 'InstallLocation', Folder) then
    StopJarvisIn(Folder);
  StopJarvis();
  if RegQueryStringValue(HKCU, UninstallKey, 'UninstallString', Previous) then
  begin
    { The entry reads "...\unins000.exe" /SILENT /JARVISUI: keep just the program. }
    if Copy(Previous, 1, 1) = '"' then
    begin
      Delete(Previous, 1, 1);
      Previous := Copy(Previous, 1, Pos('"', Previous) - 1);
    end;
    if FileExists(Previous) then
    begin
      WizardForm.StatusLabel.Caption := 'Removing the previous version (your settings stay)...';
      Exec(Previous, '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART', '', SW_HIDE, ewWaitUntilTerminated, Code);
      Sleep(1500);
    end;
  end;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usUninstall then
    StopJarvis();
  if CurUninstallStep = usPostUninstall then
  begin
    if RemoveData then
    begin
      DelTree(DataDir(), True, True, True);
      { Settings an older version kept in the app folder. }
      DelTree(ExpandConstant('{app}'), True, True, True);
    end
    else if RemoveModels then
    begin
      DelTree(DataDir() + '\data\models', True, True, True);
      DelTree(DataDir() + '\data\voice-satellite', True, True, True);
    end;
  end;
  if (CurUninstallStep = usDone) and HasParam('/JARVISUI') then
    ShowDone();
end;
