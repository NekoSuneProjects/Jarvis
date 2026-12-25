@echo off
setlocal EnableDelayedExpansion
cd /d "%~dp0"
title Install Jarvis dependencies
rem Installs what Jarvis needs to run from source on Windows, then the
rem project's own packages. Anything already installed is left as it is.
rem   Node.js 24, Git, Python 3.12 (local speech), Visual Studio C++ build
rem   tools and Flutter 3.38.9 (the UI), and optionally Ollama (local AI).

set FLUTTER_VERSION=3.38.9
where winget >nul 2>nul || (
  echo winget was not found. Install "App Installer" from the Microsoft Store, then run this again.
  pause & exit /b 1
)

call :need node OpenJS.NodeJS.LTS "Node.js"
call :need git Git.Git "Git"
call :needpy
call :need ollama Ollama.Ollama "Ollama (local AI)" optional
call :buildtools
call :refreshpath

rem ---- Flutter (no winget package: cloned from GitHub at the version CI uses)
where flutter >nul 2>nul
if errorlevel 1 (
  if not exist "%USERPROFILE%\flutter\bin\flutter.bat" (
    echo Downloading Flutter %FLUTTER_VERSION% to %USERPROFILE%\flutter ...
    git clone -b %FLUTTER_VERSION% --depth 1 https://github.com/flutter/flutter.git "%USERPROFILE%\flutter" || (echo Could not download Flutter. & pause & exit /b 1)
  )
  powershell -NoProfile -Command "$p=[Environment]::GetEnvironmentVariable('Path','User'); $f=Join-Path $env:USERPROFILE 'flutter\bin'; if (($p -split ';') -notcontains $f) { [Environment]::SetEnvironmentVariable('Path', ($p.TrimEnd(';') + ';' + $f), 'User') }"
  set "PATH=!PATH!;%USERPROFILE%\flutter\bin"
) else (
  echo Flutter is already installed.
)

rem ---- Node version check (the core needs 20 or newer, 24 is what releases use)
for /f "tokens=1 delims=." %%v in ('node -p "process.versions.node"') do set NODEMAJOR=%%v
if !NODEMAJOR! lss 20 (
  echo Node.js !NODEMAJOR! is too old. Jarvis needs 20 or newer: winget upgrade OpenJS.NodeJS.LTS
  pause & exit /b 1
)

echo.
echo Installing the core's packages...
call npm install || (echo npm install failed. & pause & exit /b 1)
if not exist .env if exist .env.example copy .env.example .env >nul

echo.
echo Getting the UI's packages...
call flutter config --enable-windows-desktop >nul
pushd apps\jarvis_ui
call flutter pub get || (popd & echo flutter pub get failed. & pause & exit /b 1)
popd

echo.
call flutter doctor
echo.
echo Done. Run start-jarvis.bat to start Jarvis. If a new tool was installed,
echo open a new window first so it is on PATH.
pause
exit /b 0

rem ---- helpers --------------------------------------------------------------

:need
rem %1 command to look for, %2 winget id, %3 name, %4 "optional" to ask first
where %1 >nul 2>nul && (echo %~3 is already installed. & exit /b 0)
if /i "%~4"=="optional" (
  set /p answer=Install %~3? [y/N] 
  if /i not "!answer!"=="y" exit /b 0
)
echo Installing %~3...
winget install --id %2 -e --accept-source-agreements --accept-package-agreements --silent
exit /b 0

:needpy
for %%v in (3.12 3.11 3.10) do (
  py -%%v --version >nul 2>nul && (echo Python %%v is already installed. & exit /b 0)
)
echo Installing Python 3.12 ^(for local speech recognition^)...
winget install --id Python.Python.3.12 -e --accept-source-agreements --accept-package-agreements --silent
exit /b 0

:buildtools
rem The Flutter Windows build needs the MSVC C++ tools.
set VSWHERE=%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe
if exist "%VSWHERE%" (
  for /f "usebackq delims=" %%i in (`"%VSWHERE%" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do (
    echo Visual Studio C++ tools are already installed.
    exit /b 0
  )
)
echo Installing Visual Studio Build Tools with C++ ^(a few GB, takes a while^)...
winget install --id Microsoft.VisualStudio.2022.BuildTools -e --accept-source-agreements --accept-package-agreements --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
exit /b 0

:refreshpath
rem Picks up PATH changes from the installers without opening a new window.
for /f "usebackq delims=" %%p in (`powershell -NoProfile -Command "[Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')"`) do set "PATH=%%p"
exit /b 0
