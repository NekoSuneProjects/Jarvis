@echo off
setlocal
cd /d "%~dp0"
title Build Jarvis
rem Builds the Jarvis app (UI) for testing and checks the core's code.
rem start-jarvis.bat then runs what this builds, without building again.

where node >nul 2>nul || (echo Node.js is not installed. Run install.bat first. & pause & exit /b 1)
where flutter >nul 2>nul || (echo Flutter is not installed. Run install.bat first. & pause & exit /b 1)

if not exist node_modules (
  echo Installing core packages...
  call npm install || (pause & exit /b 1)
)
echo Checking the core's code...
call npx tsc --noEmit -p . || (echo The core has type errors, see above. & pause & exit /b 1)

echo Building the UI (release)...
pushd apps\jarvis_ui
call flutter build windows --release || (popd & echo The UI build failed, see above. & pause & exit /b 1)
popd

echo.
echo Built apps\jarvis_ui\build\windows\x64\runner\Release\nekosune_jarvis_ui.exe
echo Run start-jarvis.bat to start Jarvis.
timeout /t 5 >nul 2>nul
exit /b 0
