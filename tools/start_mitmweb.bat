@echo off
setlocal EnableExtensions
cd /d "%~dp0.."

set "VENV=%CD%\.mitm-venv"
if not exist "%VENV%\Scripts\mitmweb.exe" set "VENV=%CD%\..\.mitm-venv"
set "PY=%VENV%\Scripts\python.exe"
set "WEB=%VENV%\Scripts\mitmweb.exe"

if not exist "%WEB%" (
  echo [FAIL] mitmproxy venv missing: %VENV%
  exit /b 1
)

if not exist "%USERPROFILE%\.mitmproxy\mitmproxy-ca-cert.cer" (
  echo [SETUP] generating mitmproxy CA cert...
  "%PY%" -c "from pathlib import Path; from mitmproxy import certs; p=Path.home()/'.mitmproxy'; p.mkdir(parents=True,exist_ok=True); certs.CertStore.from_store(p,'mitmproxy',2048)"
)

if not exist "%CD%\captures" mkdir "%CD%\captures"

echo.
echo [MITMWEB] web UI: http://127.0.0.1:8081/
echo [MITMWEB] login:  %TS_PASS%
echo [MITMWEB] proxy:  0.0.0.0:8888
echo [MITMWEB] cert:   %USERPROFILE%\.mitmproxy\mitmproxy-ca-cert.cer
echo [MITMWEB] output: %CD%\captures\api_YYYYMMDD.jsonl
echo [MITMWEB] iPhone Wi-Fi proxy: server=192.168.100.13 port=8888
echo.

"%WEB%" --listen-host 0.0.0.0 --listen-port 8888 --web-host 0.0.0.0 --web-port 8081 --set block_global=false --set web_password=%TS_PASS% -s tools\mitm_capture.py
