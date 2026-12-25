@echo off
setlocal
cd /d "%~dp0"
title Stop Jarvis
rem Stops only the test copy started by start-jarvis.bat: its core, the UI and
rem their windows. The installed Jarvis is left alone.

echo Stopping the Jarvis test core and UI...
taskkill /fi "WINDOWTITLE eq Jarvis Core*" /t /f >nul 2>nul
taskkill /fi "WINDOWTITLE eq Jarvis test launcher*" /t /f >nul 2>nul

rem Anything left that runs from this folder: the core (node src\index.ts),
rem the UI built here, and the flutter run that started it.
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$root = (Resolve-Path '%~dp0').Path.TrimEnd('\');" ^
  "$ui = Join-Path $root 'apps\jarvis_ui';" ^
  "$left = Get-CimInstance Win32_Process | Where-Object {" ^
  "  ($_.Name -eq 'node.exe' -and $_.CommandLine -like ('*' + $root + '*src*index.ts*')) -or" ^
  "  ($_.Name -eq 'nekosune_jarvis_ui.exe' -and $_.ExecutablePath -like ($ui + '\*')) -or" ^
  "  ($_.Name -eq 'dart.exe' -and $_.CommandLine -like '*flutter_tools*' -and $_.CommandLine -like '*run*-d*windows*')" ^
  "};" ^
  "foreach ($p in $left) { Write-Host ('  stopping ' + $p.Name + ' (' + $p.ProcessId + ')'); Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue };" ^
  "if (-not $left) { Write-Host '  nothing else was running' }"

netstat -ano | findstr /r /c:":3000 .*LISTENING" >nul
if not errorlevel 1 (
  echo Port 3000 is still in use. That is probably the installed Jarvis, which this leaves running.
  echo Quit it from its tray icon if you want it stopped too.
) else (
  echo Jarvis is stopped.
)
timeout /t 4 >nul 2>nul
