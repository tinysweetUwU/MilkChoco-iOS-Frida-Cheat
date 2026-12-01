@echo off
setlocal EnableExtensions
cd /d "%~dp0.."

set "VENV=%CD%\.mitm-venv"
if not exist "%VENV%\Scripts\mitmdump.exe" set "VENV=%CD%\..\.mitm-venv"
set "PY=%VENV%\Scripts\python.exe"
set "MITM=%VENV%\Scripts\mitmdump.exe"

if not exist "%MITM%" (
  echo [FAIL] mitmproxy venv missing: %VENV%
  exit /b 1
)

if not exist "%USERPROFILE%\.mitmproxy\mitmproxy-ca-cert.cer" (
  echo [SETUP] generating mitmproxy CA cert...
  "%PY%" -c "from pathlib import Path; from mitmproxy import certs; p=Path.home()/'.mitmproxy'; p.mkdir(parents=True,exist_ok=True); certs.CertStore.from_store(p,'mitmproxy',2048)"
)

if not exist "%CD%\captures" mkdir "%CD%\captures"

echo.
echo [MITM] proxy:  0.0.0.0:8888
echo [MITM] cert:   %USERPROFILE%\.mitmproxy\mitmproxy-ca-cert.cer
echo [MITM] output: %CD%\captures\api_YYYYMMDD.jsonl
echo [MITM] iPhone Wi-Fi proxy: server=192.168.100.13 port=8888
echo.

"%MITM%" --listen-host 0.0.0.0 --listen-port 8888 --set block_global=false -s tools\mitm_capture.py
