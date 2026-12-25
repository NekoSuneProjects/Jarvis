@echo off
setlocal
cd /d "%~dp0"
if /i "%~1"=="core" goto core

title Jarvis test launcher
where node >nul 2>nul || (echo Node.js is not installed or not on PATH. & pause & exit /b 1)
set UI=%~dp0apps\jarvis_ui\build\windows\x64\runner\Release\nekosune_jarvis_ui.exe
if not exist "%UI%" (
  echo The UI is not built yet. Run build.bat first, then this again.
  pause
  exit /b 1
)

if not exist node_modules (
  echo Installing core packages...
  call npm install || (pause & exit /b 1)
)
if not exist .env if exist .env.example copy .env.example .env >nul

netstat -ano | findstr /r /c:":3000 .*LISTENING" >nul
if not errorlevel 1 (
  echo Port 3000 is already in use, most likely by the installed Jarvis.
  echo Quit it from its tray icon ^(Quit^), then run this again.
  pause
  exit /b 1
)

rem Say so when the UI's code is newer than the built app.
powershell -NoProfile -Command "$exe=(Get-Item $env:UI).LastWriteTime; $new=Get-ChildItem -Recurse '%~dp0apps\jarvis_ui\lib' -File | Where-Object { $_.LastWriteTime -gt $exe } | Select-Object -First 1; if ($new) { Write-Host 'Note: the UI code changed since the last build. Run build.bat to see the changes.' -ForegroundColor Yellow }"

echo Starting the core...
start "Jarvis Core" cmd /k ""%~f0" core"

echo Waiting for the core to answer on http://127.0.0.1:3000 ...
set /a tries=0
:wait
curl -s -f -o nul http://127.0.0.1:3000/health && goto ready
set /a tries+=1
if %tries% geq 120 (
  echo The core did not start. Look at the "Jarvis Core" window for the error.
  pause
  exit /b 1
)
timeout /t 1 /nobreak >nul
goto wait

:ready
echo Core is up. Starting the UI...
start "" /wait "%UI%"

echo UI closed. Stopping the core...
taskkill /fi "WINDOWTITLE eq Jarvis Core*" /t /f >nul 2>nul
exit /b 0

:core
title Jarvis Core
set JARVIS_SUPERVISED=1
:again
node --import tsx src/index.ts
if %errorlevel%==75 (
  echo Restarting the core...
  goto again
)
echo The core stopped ^(exit code %errorlevel%^).
exit /b %errorlevel%
