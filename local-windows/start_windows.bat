@echo off
setlocal
title ICS Sentinel - Local Lab - Build 2026.10.12.10

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 24 or newer is required. Install Node.js, then run this script again.
  pause
  exit /b 1
)

node -e "if (Number(process.versions.node.split('.')[0]) < 24) process.exit(1)"
if errorlevel 1 (
  echo This local package requires Node.js 24 or newer.
  node --version
  pause
  exit /b 1
)

if "%LOCALAPPDATA%"=="" set "LOCALAPPDATA=%USERPROFILE%\AppData\Local"
set "ICS_SENTINEL_DATA_DIR=%LOCALAPPDATA%\ICSSentinel\data"
set "ICS_SENTINEL_HOST=127.0.0.1"
set "ICS_SENTINEL_PORT=4173"
cd /d "%~dp0"
echo ICS SENTINEL LOCAL LAB - BUILD 2026.10.12.10
echo Launcher: %~dp0
echo Starting the simulated ICS Sentinel lab...
echo Data is stored in "%ICS_SENTINEL_DATA_DIR%".
echo Keep this window open while using the app. Press Ctrl+C to stop it.
node src\server.mjs
if errorlevel 1 (
  echo The local server stopped with an error.
  pause
)



