; Windows-Installer für Tria (Inno Setup 6)
; Gebaut von packaging/windows/build.ps1, Eingabe ist der Ordner build\win.
; Installiert ohne Administratorrechte nach %LOCALAPPDATA%\Programs\Outreach-Bot.
; Deine Daten (.env, Datenbank, LinkedIn-Anmeldung) liegen getrennt in %LOCALAPPDATA%\OutreachBot
; und bleiben bei Updates und beim Deinstallieren erhalten.

#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif

[Setup]
AppId={{3C5DAAB0-9C29-4F64-B34B-FE57110F11A5}
AppName=Tria
AppVersion={#AppVersion}
AppVerName=Tria {#AppVersion}
AppPublisher=Tria (privat)
DefaultDirName={localappdata}\Programs\Outreach-Bot
DefaultGroupName=Tria
DisableProgramGroupPage=yes
DisableDirPage=auto
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
OutputDir=..\..\out
OutputBaseFilename=OutreachBot-Setup-{#AppVersion}
SetupIconFile=outreach-bot.ico
UninstallDisplayIcon={app}\OutreachBot.exe
UninstallDisplayName=Tria
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
ShowLanguageDialog=no
CloseApplications=no
; Nie zwei Installer gleichzeitig (z. B. automatisches Update und Handstart)
SetupMutex=OutreachBotSetup

[Languages]
Name: "de"; MessagesFile: "compiler:Languages\German.isl"

[Tasks]
Name: "desktopicon"; Description: "Symbol auf dem Desktop anlegen"
Name: "autostart"; Description: "Beim Anmelden an Windows automatisch starten (empfohlen, damit Kampagnen weiterlaufen)"

[InstallDelete]
; Alte Programmdateien vor einem Update entfernen, damit keine veralteten Module liegen bleiben.
; Deine Daten liegen woanders und sind davon nicht betroffen.
Type: filesandordirs; Name: "{app}\app"
Type: filesandordirs; Name: "{app}\node"
; Verknüpfungen mit dem alten Namen entfernen, die neuen heißen Tria (nur .lnk-Dateien, keine Daten)
Type: files; Name: "{autoprograms}\Outreach-Bot.lnk"
Type: files; Name: "{autoprograms}\Outreach-Bot beenden.lnk"
Type: files; Name: "{autodesktop}\Outreach-Bot.lnk"
Type: files; Name: "{userstartup}\Outreach-Bot.lnk"

[Files]
Source: "..\..\build\win\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\Tria"; Filename: "{app}\OutreachBot.exe"
Name: "{autoprograms}\Tria beenden"; Filename: "{app}\OutreachBot.exe"; Parameters: "--quit"
Name: "{autodesktop}\Tria"; Filename: "{app}\OutreachBot.exe"; Tasks: desktopicon
Name: "{userstartup}\Tria"; Filename: "{app}\OutreachBot.exe"; Parameters: "--autostart"; Tasks: autostart

[Registry]
; Als Mailprogramm in Windows eintragen (Standard-App wählt man danach in den Windows-Einstellungen, Tray-Menü „Als Standard-Mailprogramm festlegen“)
Root: HKCU; Subkey: "Software\Classes\OutreachBot.mailto"; ValueType: string; ValueData: "URL:MailTo Protocol"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\OutreachBot.mailto"; ValueType: string; ValueName: "URL Protocol"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\OutreachBot.mailto\shell\open\command"; ValueType: string; ValueData: """{app}\OutreachBot.exe"" ""%1"""
Root: HKCU; Subkey: "Software\Clients\Mail\Outreach-Bot"; ValueType: string; ValueData: "Tria"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Clients\Mail\Outreach-Bot\Capabilities"; ValueType: string; ValueName: "ApplicationName"; ValueData: "Tria"
Root: HKCU; Subkey: "Software\Clients\Mail\Outreach-Bot\Capabilities"; ValueType: string; ValueName: "ApplicationDescription"; ValueData: "E-Mail, LinkedIn und Kampagnen"
Root: HKCU; Subkey: "Software\Clients\Mail\Outreach-Bot\Capabilities\URLAssociations"; ValueType: string; ValueName: "mailto"; ValueData: "OutreachBot.mailto"
Root: HKCU; Subkey: "Software\Classes\OutreachBot.mailto\DefaultIcon"; ValueType: string; ValueData: "{app}\OutreachBot.exe,0"
Root: HKCU; Subkey: "Software\Clients\Mail\Outreach-Bot\DefaultIcon"; ValueType: string; ValueData: "{app}\OutreachBot.exe,0"
Root: HKCU; Subkey: "Software\Clients\Mail\Outreach-Bot\shell\open\command"; ValueType: string; ValueData: """{app}\OutreachBot.exe"""
Root: HKCU; Subkey: "Software\Clients\Mail\Outreach-Bot\Protocols\mailto"; ValueType: string; ValueData: "URL:MailTo Protocol"
Root: HKCU; Subkey: "Software\Clients\Mail\Outreach-Bot\Protocols\mailto"; ValueType: string; ValueName: "URL Protocol"; ValueData: ""
Root: HKCU; Subkey: "Software\Clients\Mail\Outreach-Bot\Protocols\mailto\shell\open\command"; ValueType: string; ValueData: """{app}\OutreachBot.exe"" ""%1"""
Root: HKCU; Subkey: "Software\Clients\Mail\Outreach-Bot\Capabilities"; ValueType: string; ValueName: "ApplicationIcon"; ValueData: "{app}\OutreachBot.exe,0"
Root: HKCU; Subkey: "Software\RegisteredApplications"; ValueType: string; ValueName: "Outreach-Bot"; ValueData: "Software\Clients\Mail\Outreach-Bot\Capabilities"; Flags: uninsdeletevalue

[Run]
Filename: "{app}\OutreachBot.exe"; Description: "Tria jetzt starten"; Flags: nowait postinstall skipifsilent
; Nach einem automatischen Update (still installiert) ohne Fenster wieder starten
Filename: "{app}\OutreachBot.exe"; Parameters: "--autostart"; Flags: nowait; Check: WizardSilent

[UninstallRun]
Filename: "{sys}\schtasks.exe"; Parameters: "/Delete /TN ""Tria Waechter"" /F"; Flags: runhidden; RunOnceId: "DelTriaWaechter"
Filename: "{app}\OutreachBot.exe"; Parameters: "--quit"; Flags: runhidden waituntilterminated; RunOnceId: "QuitOutreachBot"

[Code]
function ChromeInstalled(): Boolean;
begin
  Result :=
    RegKeyExists(HKCU, 'SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe') or
    RegKeyExists(HKLM, 'SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe') or
    FileExists(ExpandConstant('{localappdata}\Google\Chrome\Application\chrome.exe')) or
    FileExists(ExpandConstant('{commonpf64}\Google\Chrome\Application\chrome.exe')) or
    FileExists(ExpandConstant('{commonpf32}\Google\Chrome\Application\chrome.exe'));
end;

function InitializeSetup(): Boolean;
begin
  Result := True;
  // Beim stillen Update keine Rückfrage, sonst bliebe der Installer unsichtbar hängen
  if not ChromeInstalled() and not WizardSilent() then
    MsgBox('Google Chrome wurde nicht gefunden.' #13#10#13#10 +
      'Tria steuert LinkedIn über dein Google Chrome. ' +
      'Bitte installiere Chrome von https://www.google.com/chrome, bevor du Kampagnen startest.' #13#10#13#10 +
      'Die Installation von Tria läuft trotzdem weiter.', mbInformation, MB_OK);
end;

// Übrig gebliebene Server beenden: node.exe aus dem Programmordner und node.exe, die server.mjs
// ausführen (z. B. nach hartem Beenden des Starters). Andere node-Programme bleiben unberührt.
procedure KillStrayNode(AppDir: String);
var
  Code: Integer;
  Script: String;
begin
  StringChangeEx(AppDir, '''', '''''', True);
  Script :=
    'Get-CimInstance Win32_Process -Filter ''Name=''''node.exe'''''' -ErrorAction SilentlyContinue | ' +
    'Where-Object { ($_.CommandLine -like ''*dist\server.mjs*'') -or ($_.ExecutablePath -and $_.ExecutablePath.StartsWith(''' + AppDir + '\'', [StringComparison]::OrdinalIgnoreCase)) } | ' +
    'ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }';
  Exec('powershell.exe', '-NoProfile -NonInteractive -Command "' + Script + '"',
    '', SW_HIDE, ewWaitUntilTerminated, Code);
end;

// Läuft Tria noch, wird es vor dem Update sauber beendet
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Exe: String;
  Code: Integer;
begin
  Result := '';
  Exe := ExpandConstant('{app}\OutreachBot.exe');
  // Wächter vorher anhalten, sonst startet er Tria mitten im Update wieder und sperrt die Dateien
  Exec(ExpandConstant('{sys}\schtasks.exe'), '/Change /TN "Tria Waechter" /DISABLE', '', SW_HIDE, ewWaitUntilTerminated, Code);
  if FileExists(Exe) then
    Exec(Exe, '--quit', '', SW_HIDE, ewWaitUntilTerminated, Code);
  KillStrayNode(ExpandConstant('{app}'));
end;

// Beim Deinstallieren: [UninstallRun] beendet den Bot, hier noch übrig gebliebene Prozesse
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usUninstall then
    KillStrayNode(ExpandConstant('{app}'));
end;

// Nach einem stillen Update den Bot auch dann wieder starten, wenn die Installation abbricht
var
  InstallDone: Boolean;

// Wächter: alle 5 Minuten Tria starten, falls es nicht läuft (z. B. nach dem Schließen durch ein anderes Programm-Update).
// Läuft es schon, passiert nichts. Eigene Aufgaben-Datei, damit sie auch am Akku startet und nie nach 72 Stunden beendet wird.
procedure CreateWatcher();
var
  Xml, Path: String;
  Code: Integer;
begin
  Path := ExpandConstant('{tmp}\waechter.xml');
  Xml := '<?xml version="1.0" encoding="UTF-8"?><Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">' +
    '<Triggers><TimeTrigger><Repetition><Interval>PT5M</Interval></Repetition><StartBoundary>2020-01-01T00:00:00</StartBoundary></TimeTrigger></Triggers>' +
    '<Settings><MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy><DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>' +
    '<StopIfGoingOnBatteries>false</StopIfGoingOnBatteries><ExecutionTimeLimit>PT0S</ExecutionTimeLimit><StartWhenAvailable>true</StartWhenAvailable></Settings>' +
    '<Actions Context="Author"><Exec><Command>' + ExpandConstant('{app}\OutreachBot.exe') + '</Command><Arguments>--autostart</Arguments></Exec></Actions></Task>';
  SaveStringToFile(Path, Xml, False);
  if not Exec(ExpandConstant('{sys}\schtasks.exe'), '/Create /TN "Tria Waechter" /XML "' + Path + '" /F', '', SW_HIDE, ewWaitUntilTerminated, Code) or (Code <> 0) then
  begin
    Log('Waechter per Datei fehlgeschlagen, Code ' + IntToStr(Code) + ', einfacher Weg');
    // Rückfall ohne Datei (dann gelten Windows-Standardwerte für Akku und Zeitlimit, besser als gar kein Wächter)
    if not Exec(ExpandConstant('{sys}\schtasks.exe'), '/Create /TN "Tria Waechter" /SC MINUTE /MO 5 /TR "\"' + ExpandConstant('{app}\OutreachBot.exe') + '\" --autostart" /F', '', SW_HIDE, ewWaitUntilTerminated, Code) or (Code <> 0) then
      Log('Waechter einfacher Weg fehlgeschlagen, Code ' + IntToStr(Code));
  end;
  DeleteFile(Path);
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  // Auch bei stillen Updates: der Wächter gehört dazu, sobald der Autostart-Eintrag da ist
  if (CurStep = ssPostInstall) and (WizardIsTaskSelected('autostart') or FileExists(ExpandConstant('{userstartup}\Tria.lnk'))) then
    CreateWatcher();
  if CurStep = ssDone then
    InstallDone := True;
end;

procedure DeinitializeSetup();
var
  Exe: String;
  Code: Integer;
begin
  if WizardSilent() and not InstallDone then
  begin
    try
      Exe := ExpandConstant('{app}\OutreachBot.exe');
      // Wächter wieder einschalten (wurde fürs Update angehalten)
      Exec(ExpandConstant('{sys}\schtasks.exe'), '/Change /TN "Tria Waechter" /ENABLE', '', SW_HIDE, ewWaitUntilTerminated, Code);
      if FileExists(Exe) then
        Exec(Exe, '--autostart', '', SW_SHOWNORMAL, ewNoWait, Code);
    except
      // {app} ist noch nicht bekannt, wenn sehr früh abgebrochen wurde
    end;
  end;
end;
