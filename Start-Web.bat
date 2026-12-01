@echo off
chcp 65001 >nul
cd /d "%~dp0"
start "Milk Choco iOS - Live Log" /separate cmd /k "python tools\start_web.py"
