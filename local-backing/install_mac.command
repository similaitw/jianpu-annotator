#!/bin/bash
# 本機伴奏產生器：安裝（Mac）。在 Finder 對這個檔案按右鍵 →「打開」。
cd "$(dirname "$0")" || exit 1
echo "=================================================="
echo "  本機伴奏產生器：安裝（Mac）"
echo "=================================================="
echo

done_wait() { echo; read -r -p "按 Enter 關閉視窗…" _; }

BREW=""
for b in /opt/homebrew/bin/brew /usr/local/bin/brew; do
  if [ -x "$b" ]; then BREW="$b"; break; fi
done
if [ -z "$BREW" ] && command -v brew >/dev/null 2>&1; then BREW="$(command -v brew)"; fi

if [ -z "$BREW" ]; then
  echo "找不到 Homebrew（Mac 上安裝免費軟體的工具）。"
  echo "請打開 https://brew.sh ，把網頁上「Install Homebrew」那一行指令"
  echo "貼到「終端機」執行（會要你輸入 Mac 的登入密碼）。"
  echo "裝好之後，再打開一次 install_mac.command。"
  done_wait
  exit 1
fi
PREFIX="$("$BREW" --prefix)"

echo "[1/4] 用 Homebrew 安裝 FluidSynth…"
if ! "$BREW" list fluid-synth >/dev/null 2>&1; then
  "$BREW" install fluid-synth || { echo "FluidSynth 安裝失敗，請看上面的訊息。"; done_wait; exit 1; }
else
  echo "已經裝好了"
fi

echo "[2/4] 準備 Python…"
PY=""
if [ -x "$PREFIX/bin/python3" ]; then PY="$PREFIX/bin/python3"; fi
if [ -z "$PY" ]; then
  "$BREW" install python || { echo "Python 安裝失敗"; done_wait; exit 1; }
  PY="$PREFIX/bin/python3"
fi
"$PY" --version

if [ ! -x .venv/bin/python ]; then
  "$PY" -m venv .venv || { echo "建立 Python 環境失敗"; done_wait; exit 1; }
fi

echo "[3/4] 安裝需要的 Python 套件…"
.venv/bin/python -m pip install --upgrade pip >/dev/null 2>&1
if ! .venv/bin/python -m pip install -r requirements.txt; then
  echo "有套件裝不起來，改成不裝 MP3 編碼器再試一次…"
  .venv/bin/python -m pip install mido numpy soundfile || { echo "安裝 Python 套件失敗，請確認有網路"; done_wait; exit 1; }
fi

echo "[4/4] 下載音色庫…"
if .venv/bin/python setup.py; then
  echo
  echo "安裝完成！以後打開 start_mac.command 就能開始用。"
else
  echo
  echo "有些步驟沒成功，請看上面的說明。修好後可以再打開一次 install_mac.command。"
fi
done_wait
