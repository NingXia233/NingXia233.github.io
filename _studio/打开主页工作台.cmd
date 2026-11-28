@echo off
cd /d "%~dp0.."
curl.exe -fsS --max-time 2 http://127.0.0.1:4173/api/state >nul 2>nul
if not errorlevel 1 (
  start "" "http://127.0.0.1:4173/"
  exit /b 0
)
node "_studio/server.mjs" --open
if errorlevel 1 pause
