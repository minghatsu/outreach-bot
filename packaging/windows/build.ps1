# Baut den Windows-Installer: build\win (Programmordner) und out\OutreachBot-Setup-<Version>.exe
# Läuft in GitHub Actions (windows-2022), geht aber auch lokal mit Node 22, Inno Setup 6 und PowerShell.
#   powershell -ExecutionPolicy Bypass -File packaging\windows\build.ps1 -Version 0.2.0
param(
  [Parameter(Mandatory = $true)][string]$Version
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

if ($Version -notmatch '^\d+\.\d+\.\d+([-.][0-9A-Za-z.-]+)?$') { throw "Ungültige Version: $Version" }

$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$win = Join-Path $root 'build\win'
$app = Join-Path $win 'app'
$cache = Join-Path $root 'build\cache'

function Run($file, [string[]]$argList) {
  & $file @argList
  if ($LASTEXITCODE -ne 0) { throw "$file $($argList -join ' ') ist fehlgeschlagen ($LASTEXITCODE)" }
}

Write-Host '== Aufräumen'
if (Test-Path $win) { Remove-Item -Recurse -Force $win }
New-Item -ItemType Directory -Force -Path (Join-Path $app 'dist'), (Join-Path $win 'node'), $cache | Out-Null

Write-Host '== Server bündeln'
Push-Location $root
try { Run 'npm' @('run', 'bundle') } finally { Pop-Location }
Copy-Item (Join-Path $root 'dist\server.mjs') (Join-Path $app 'dist')
Copy-Item -Recurse (Join-Path $root 'public') $app
Copy-Item -Recurse (Join-Path $root 'docs') $app
Copy-Item -Recurse (Join-Path $root 'extension') $app
foreach ($f in 'package.json', 'package-lock.json', '.env.example', 'README.md') {
  Copy-Item (Join-Path $root $f) $app
}

Write-Host '== Laufzeit-Module installieren'
Push-Location $app
try { Run 'npm' @('ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund') } finally { Pop-Location }

Write-Host '== Node.js für Windows holen'
$nodeVersion = (& node -v).Trim()
if ($nodeVersion -notmatch '^v22\.') { throw "Erwartet Node 22, gefunden $nodeVersion" }
$zipName = "node-$nodeVersion-win-x64.zip"
$zip = Join-Path $cache $zipName
$sums = Join-Path $cache "SHASUMS256-$nodeVersion.txt"
Invoke-WebRequest "https://nodejs.org/dist/$nodeVersion/SHASUMS256.txt" -OutFile $sums
if (-not (Test-Path $zip)) { Invoke-WebRequest "https://nodejs.org/dist/$nodeVersion/$zipName" -OutFile $zip }
$expected = (Select-String -Path $sums -Pattern ([regex]::Escape($zipName) + '$')).Line.Split(' ')[0]
$actual = (Get-FileHash -Algorithm SHA256 $zip).Hash.ToLower()
if (-not $expected -or $expected -ne $actual) { throw "Prüfsumme von $zipName stimmt nicht" }
$unz = Join-Path $cache 'node-unz'
if (Test-Path $unz) { Remove-Item -Recurse -Force $unz }
Expand-Archive $zip -DestinationPath $unz
$nodeDir = Join-Path $unz "node-$nodeVersion-win-x64"
Copy-Item (Join-Path $nodeDir 'node.exe') (Join-Path $win 'node')
Copy-Item (Join-Path $nodeDir 'LICENSE') (Join-Path $win 'node\LICENSE.txt')

Set-Content -Path (Join-Path $win 'version.txt') -Value $Version -NoNewline -Encoding ascii

Write-Host '== Programmstarter kompilieren'
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
Run $csc @(
  '/nologo', '/optimize+', '/target:winexe',
  "/win32icon:$(Join-Path $PSScriptRoot 'outreach-bot.ico')",
  '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll',
  "/out:$(Join-Path $win 'OutreachBot.exe')",
  (Join-Path $PSScriptRoot 'OutreachBot.cs'),
  (Join-Path $PSScriptRoot 'UpdateGuard.cs')
)

Write-Host '== Installer bauen'
$iscc = @(
  (Join-Path ${env:ProgramFiles(x86)} 'Inno Setup 6\ISCC.exe'),
  (Join-Path $env:ProgramFiles 'Inno Setup 6\ISCC.exe')
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $iscc) { throw 'Inno Setup 6 (ISCC.exe) nicht gefunden' }
Run $iscc @("/DAppVersion=$Version", (Join-Path $PSScriptRoot 'installer.iss'))

# Prüfsumme für das automatische Update
Get-ChildItem (Join-Path $root 'out') -Filter '*.exe' | ForEach-Object {
  $h = (Get-FileHash -Algorithm SHA256 $_.FullName).Hash.ToLower()
  Set-Content -Path "$($_.FullName).sha256" -Value "$h  $($_.Name)" -NoNewline -Encoding ascii
}

Get-ChildItem (Join-Path $root 'out') | Format-Table Name, Length
