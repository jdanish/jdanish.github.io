@echo off
setlocal
cd /d "%~dp0"
title Savage Worlds GM - LAN Server

set "PYTHON_CMD="
py -3 -c "import sys; assert sys.version_info[0] == 3" >nul 2>nul
if %errorlevel%==0 set "PYTHON_CMD=py -3"

if not defined PYTHON_CMD (
  python -c "import sys; assert sys.version_info[0] == 3" >nul 2>nul
  if %errorlevel%==0 set "PYTHON_CMD=python"
)

if not defined PYTHON_CMD (
  echo.
  echo ==============================================================
  echo   Python 3 was not found on this computer.
  echo ==============================================================
  echo.
  echo No extra packages are needed - just standard Python 3.
  echo.
  where winget >nul 2>nul
  if %errorlevel%==0 (
    choice /C YN /M "Install Python 3 automatically now using winget"
    if errorlevel 2 goto :open_python_site
    winget install --id Python.Python.3.13 -e --source winget
    if not errorlevel 1 (
      echo.
      echo Python was installed. Please close this window and double-click
      echo "Start LAN Session.bat" again to launch the server.
      pause
      exit /b 0
    )
    echo.
    echo Automatic install did not finish. Opening the download page instead...
  )
  :open_python_site
  echo Download and install Python from:
  echo   https://www.python.org/downloads/windows/
  echo.
  echo When installing, check "Add python.exe to PATH" if you see that option.
  echo After installing, double-click "Start LAN Session.bat" again.
  echo.
  start "" "https://www.python.org/downloads/windows/"
  pause
  exit /b 1
)

%PYTHON_CMD% lan_server.py
if errorlevel 1 (
  echo.
  echo The server stopped with an error. Read the message above for details.
  pause
)
