@echo off
chcp 65001 >nul
title Clinic Booking Server - Dr. Elyasi
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   Node.js is not installed.
  echo   Download it from https://nodejs.org and run this file again.
  echo.
  pause
  exit /b 1
)

echo.
echo   Starting the clinic booking server...
echo   Keep this window open. Press Ctrl+C to stop.
echo.

node server/index.js

echo.
echo   Server stopped.
pause >nul