@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  echo 還沒安裝，請先雙擊 install_windows.bat
  pause
  exit /b 1
)
".venv\Scripts\python.exe" app.py
pause
