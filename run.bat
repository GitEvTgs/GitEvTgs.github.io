@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0" || exit /b 1

set "PORT=8000"
set "PYTHON_CMD="

where python >nul 2>&1
if not errorlevel 1 set "PYTHON_CMD=python"

if not defined PYTHON_CMD (
    where python3 >nul 2>&1
    if not errorlevel 1 set "PYTHON_CMD=python3"
)

if not defined PYTHON_CMD (
    where py >nul 2>&1
    if not errorlevel 1 set "PYTHON_CMD=py"
)

if defined PYTHON_CMD (
    echo Starting METRO CITY on http://127.0.0.1:%PORT%/
    start "" /b cmd /c "timeout /t 2 /nobreak >nul && start http://127.0.0.1:%PORT%/"
    "%PYTHON_CMD%" -m http.server %PORT% --bind 127.0.0.1
    exit /b
)

where powershell.exe >nul 2>&1
if not errorlevel 1 (
    echo Python was not found. Starting the built-in PowerShell web server...
    powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0serve.ps1" -Port %PORT%
    pause
    exit /b
)

echo ERROR: Python and PowerShell were not found.
echo Install Python 3 or run this folder with a local static web server.
pause
exit /b 1
