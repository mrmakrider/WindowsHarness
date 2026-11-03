@echo off
title Windows Harness Launcher
cd /d "%~dp0"

echo ========================================================
echo   Windows Harness - Autonomous AI Coding Agent
echo   Ported from and synchronizing with Sanuu7/AndroidHarness
echo ========================================================
echo.

where node >nul 2>nul
if %errorlevel% neq 0 (
    echo [ERROR] Node.js is required but was not found in PATH.
    echo Please install Node.js from https://nodejs.org
    pause
    exit /b 1
)

echo Starting Windows Harness Engine...
start "Windows Harness Engine" node server\index.js --launch

echo Windows Harness is launching in native App window.
echo You can also access it anytime at: http://localhost:38888
exit /b 0
