@echo off
setlocal
cd /d "%~dp0"
set "APP=%CD%\dist\Milk Choco iOS Cheat.exe"
if not exist "%APP%" (
  echo App not built yet. Run Build-Windows-App.bat first.
  pause
  exit /b 1
)
start "" "%APP%"
