@echo off
setlocal EnableExtensions
cd /d "%~dp0"
title Milk Choco iOS Cheat - Windows App Builder

set "PYRUN=py -3"
py -3 --version >nul 2>&1
if errorlevel 1 (
  where python >nul 2>&1
  if errorlevel 1 (
    echo.
    echo [ERROR] Python launcher not found. Install Python 3.11 or 3.12 from python.org.
    echo.
    pause
    exit /b 1
  )
  set "PYRUN=python"
)

%PYRUN% "tools\build_windows_app.py"
set "RC=%ERRORLEVEL%"

echo.
pause
exit /b %RC%
