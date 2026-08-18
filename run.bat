@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ============================================================
echo   Broiler Farm BOQ - Flask Server
echo   URL: http://localhost:5000   (close this window to stop)
echo ============================================================
echo.

REM Find a working Python (avoid the Microsoft Store stub)
set "PYEXE="
if exist "%LOCALAPPDATA%\Programs\Python\Python311\python.exe" set "PYEXE=%LOCALAPPDATA%\Programs\Python\Python311\python.exe"
if not defined PYEXE ( py -3 --version >nul 2>&1 && set "PYEXE=py -3" )
if not defined PYEXE ( python --version >nul 2>&1 && set "PYEXE=python" )

if not defined PYEXE (
    echo [ERROR] Python not found on this PC.
    echo         Install Python 3.11 from https://www.python.org/downloads/
    echo         and tick "Add python.exe to PATH" during setup.
    echo.
    pause
    exit /b 1
)

echo Using Python: %PYEXE%
echo Opening browser in 2 seconds...
echo.
start "" /B cmd /c "timeout /t 2 /nobreak >nul && start http://localhost:5000"

%PYEXE% app.py

echo.
echo ============================================================
echo   Server stopped. If there are red errors above,
echo   take a screenshot and send it.
echo ============================================================
pause
