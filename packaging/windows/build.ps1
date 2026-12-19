# Run from the PR branch with Node, Flutter, Visual Studio C++ and Inno Setup 6 installed.
$ErrorActionPreference = 'Stop'
Push-Location "$PSScriptRoot\..\.."
try {
    $iscc = @(
        "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe"
        (Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Inno Setup 6\ISCC.exe')
        "$env:ProgramFiles\Inno Setup 6\ISCC.exe"
    ) | Where-Object { Test-Path $_ } | Select-Object -First 1
    if (!$iscc) { throw 'Install Inno Setup 6 first.' }
    $output = Join-Path $PWD ("build-windows\" + (Get-Date -Format yyyyMMdd-HHmmss))
    $package = Join-Path $output 'package'
    npm ci --no-audit --no-fund
    if ($LASTEXITCODE) { throw 'Core dependency installation failed.' }
    npm run build
    if ($LASTEXITCODE) { throw 'Core build failed.' }
    Push-Location apps/jarvis_ui
    try {
        flutter build windows --release
        if ($LASTEXITCODE) { throw 'Flutter build failed.' }
    } finally { Pop-Location }

    & "$PSScriptRoot\stage.ps1" -Package $package
    Copy-Item package-lock.json "$package\core"
    npm ci --prefix "$package\core" --omit=dev --no-audit --no-fund
    if ($LASTEXITCODE) { throw 'Production dependency installation failed.' }
    $app = Start-Process -FilePath "$package\NekoSune Jarvis.exe" -ArgumentList '--smoke-test' -WindowStyle Hidden -Wait -PassThru
    if ($app.ExitCode) { throw "Startup failed. Check port 3000 and $package\logs\core.log" }

    $version = (Select-String -Path apps/jarvis_ui/pubspec.yaml -Pattern '^version:\s*([^+\s]+)').Matches[0].Groups[1].Value
    Copy-Item "$PSScriptRoot\jarvis.iss" $output
    & $iscc /Q "/DAppVersion=$version" "$output\jarvis.iss"
    if ($LASTEXITCODE) { throw 'Installer compilation failed.' }
    Write-Host "Installer: $output\installer\NekoSune-Jarvis-Setup.exe"
    Write-Host "Portable:  $package\NekoSune Jarvis.exe"
} finally { Pop-Location }
