param([string]$Package = "package", [ValidateSet("debug","release")] [string]$Configuration = "release")
$ErrorActionPreference = 'Stop'
$ui = "apps/jarvis_ui/build/windows/x64/runner/$Configuration"
if (!(Test-Path "$ui/nekosune_jarvis_ui.exe")) { throw 'Build the Flutter Windows app first.' }
if (Test-Path "$Package/core/.env") { throw 'Use a clean staging directory to avoid including private settings.' }
foreach ($folder in 'ui','runtime','logs','core') {
    New-Item -ItemType Directory -Force "$Package/$folder" | Out-Null
}
Copy-Item "$ui/*" "$Package/ui/" -Recurse -Force
Copy-Item 'apps/jarvis_ui/windows/runner/resources/app_icon.ico' "$Package/ui/jarvis.ico" -Force
Copy-Item 'dist' "$Package/core/" -Recurse -Force
Copy-Item package.json,.env.example,packaging/desktop.mjs "$Package/core/" -Force
# Folders the Core loads beside dist/ at run time.
Copy-Item 'games' "$Package/core/" -Recurse -Force
# Require the project intro in both local and CI builds.
New-Item -ItemType Directory -Force "$Package/core/default-sounds" | Out-Null
Copy-Item 'packaging/local-sounds/startup.mp3' "$Package/core/default-sounds/" -Force
New-Item -ItemType Directory -Force "$Package/core/web" | Out-Null
Copy-Item 'web/world' "$Package/core/web/" -Recurse -Force
# The voice satellite (Python): sources and sounds only, never a venv, models or caches.
$satellite = "$Package/core/services/voice_satellite"
New-Item -ItemType Directory -Force $satellite | Out-Null
Get-ChildItem 'services/voice_satellite' -Exclude 'models','.venv','venv','__pycache__','*.pyc' | Copy-Item -Destination $satellite -Recurse -Force
# Jarvis for Spotify (Spicetify): the built extension, so no build tools are needed.
if (!(Test-Path 'extensions/spicetify-jarvis/dist/jarvis.js')) { throw 'Run npm run build:spicetify first.' }
$extension = "$Package/core/extensions/spicetify-jarvis"
New-Item -ItemType Directory -Force "$extension/dist" | Out-Null
Copy-Item 'extensions/spicetify-jarvis/dist/jarvis.js' "$extension/dist/" -Force
Copy-Item 'extensions/spicetify-jarvis/package.json' "$extension/" -Force
Copy-Item (Get-Command node.exe).Source "$Package/runtime/node.exe" -Force
$vswhere = Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Microsoft Visual Studio\Installer\vswhere.exe'
# The newest C++ runtime: the UI may be built with the newest Visual Studio, and the runtime works for older builds too.
$crt = & $vswhere -products '*' -find 'VC\Redist\MSVC\*\x64\Microsoft.VC*.CRT\msvcp140.dll' |
    Sort-Object { [version](Get-Item $_).VersionInfo.FileVersionRaw } -Descending | Select-Object -First 1
if (!$crt) { throw 'Visual Studio x64 C++ runtime missing.' }
Write-Host "C++ runtime: $crt ($((Get-Item $crt).VersionInfo.FileVersionRaw))"
Copy-Item "$(Split-Path $crt)\*.dll" "$Package/ui/" -Force
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe /platform:x64 "/out:$(Resolve-Path $Package)\NekoSune Jarvis.exe" /win32icon:apps\jarvis_ui\windows\runner\resources\app_icon.ico packaging\windows\Launcher.cs
if ($LASTEXITCODE) { throw 'Launcher compilation failed.' }
