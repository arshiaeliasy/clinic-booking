@echo off
chcp 65001 >nul
title Clinic Booking Server - Network Mode
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo   Node.js is not installed. Download it from https://nodejs.org
  pause
  exit /b 1
)

set HOST=0.0.0.0
set PORT=4321

echo.
echo   Network mode: other devices in the clinic Wi-Fi can open
echo   http://YOUR-PC-IP:4321   (find the IP with: ipconfig)
echo.
echo   Keep this window open. Press Ctrl+C to stop.
echo.

node server/index.js

echo.
echo   Server stopped.
pause >nul