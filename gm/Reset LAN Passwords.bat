@echo off
setlocal
cd /d "%~dp0"
title Savage Worlds GM - Reset LAN Passwords

set "PYTHON_CMD="
py -3 -c "import sys; assert sys.version_info[0] == 3" >nul 2>nul
if %errorlevel%==0 set "PYTHON_CMD=py -3"

if not defined PYTHON_CMD (
  python -c "import sys; assert sys.version_info[0] == 3" >nul 2>nul
  if %errorlevel%==0 set "PYTHON_CMD=python"
)

if not defined PYTHON_CMD (
  echo.
  echo Python 3 was not found on this computer.
  echo Run "Start LAN Session.bat" first for instructions to install Python 3.
  echo.
  pause
  exit /b 1
)

echo.
echo This will clear the GM password and all player logins for LAN mode.
echo Your campaign data folder ^(characters, notes, maps^) will NOT be touched.
echo.
choice /C YN /M "Reset all LAN passwords and print a new setup code"
if errorlevel 2 (
  echo Cancelled.
  pause
  exit /b 0
)

%PYTHON_CMD% lan_server.py --reset
pause
