@echo off
setlocal
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0start.ps1"
set "START_EXIT=%ERRORLEVEL%"
pause
exit /b %START_EXIT%
