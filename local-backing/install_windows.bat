@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
echo ==================================================
echo   本機伴奏產生器：安裝（Windows）
echo ==================================================
echo.

set "PY="
py -3 --version >nul 2>&1
if not errorlevel 1 set "PY=py -3"
if not defined PY (
  python --version >nul 2>&1
  if not errorlevel 1 set "PY=python"
)
if not defined PY goto nopython

echo [1/3] 建立程式用的 Python 環境（.venv）...
if not exist ".venv\Scripts\python.exe" (
  %PY% -m venv .venv
)
if not exist ".venv\Scripts\python.exe" goto venvfail

echo [2/3] 安裝需要的 Python 套件...
".venv\Scripts\python.exe" -m pip install --upgrade pip >nul 2>&1
".venv\Scripts\python.exe" -m pip install -r requirements.txt
if errorlevel 1 (
  echo.
  echo 有套件裝不起來，改成不裝 MP3 編碼器再試一次...
  ".venv\Scripts\python.exe" -m pip install mido numpy soundfile
  if errorlevel 1 goto pipfail
)

echo [3/3] 下載音色庫和 FluidSynth...
".venv\Scripts\python.exe" setup.py
if errorlevel 1 goto setupfail

echo.
echo 安裝完成！以後雙擊 start_windows.bat 就能開始用。
echo.
pause
exit /b 0

:nopython
echo 找不到 Python。
echo 請到 https://www.python.org/downloads/ 下載安裝 Python 3（3.10 以上）。
echo 安裝時第一個畫面記得勾「Add python.exe to PATH」。
echo 裝好後，再雙擊一次 install_windows.bat。
echo.
pause
exit /b 1

:venvfail
echo 建立 Python 環境失敗。請確認 Python 安裝完整，或刪掉 .venv 資料夾再試一次。
pause
exit /b 1

:pipfail
echo 安裝 Python 套件失敗。請確認有連上網路，再雙擊一次 install_windows.bat。
pause
exit /b 1

:setupfail
echo.
echo 有些步驟沒成功，請看上面的說明。修好後可以再雙擊一次 install_windows.bat（已經下載的不會重抓）。
pause
exit /b 1
