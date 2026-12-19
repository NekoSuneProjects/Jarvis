param([string]$Package = "package", [ValidateSet("debug","release")] [string]$Configuration = "release")
$ErrorActionPreference = 'Stop'
$ui = "apps/jarvis_ui/build/windows/x64/runner/$Configuration"
if (!(Test-Path "$ui/nekosune_jarvis_ui.exe")) { throw 'Build the Flutter Windows app first.' }
if (Test-Path "$Package/core/.env") { throw 'Use a clean staging directory to avoid including private settings.' }
foreach ($folder in 'ui','runtime','logs','core') {
    New-Item -ItemType Directory -Force "$Package/$folder" | Out-Null
}
Copy-Item "$ui/*" "$Package/ui/" -Recurse -Force
Copy-Item 'dist' "$Package/core/" -Recurse -Force
Copy-Item package.json,.env.example,packaging/windows/desktop.mjs "$Package/core/" -Force
Copy-Item (Get-Command node.exe).Source "$Package/runtime/node.exe" -Force
$vswhere = Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Microsoft Visual Studio\Installer\vswhere.exe'
$crt = & $vswhere -products '*' -find 'VC\Redist\MSVC\*\x64\Microsoft.VC*.CRT\msvcp140.dll' | Select-Object -First 1
if (!$crt) { throw 'Visual Studio x64 C++ runtime missing.' }
Copy-Item "$(Split-Path $crt)\*.dll" "$Package/ui/" -Force
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe /platform:x64 "/out:$(Resolve-Path $Package)\NekoSune Jarvis.exe" /win32icon:apps\jarvis_ui\windows\runner\resources\app_icon.ico packaging\windows\Launcher.cs
if ($LASTEXITCODE) { throw 'Launcher compilation failed.' }
