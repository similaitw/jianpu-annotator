#!/bin/bash
# 本機伴奏產生器：啟動（Mac）
cd "$(dirname "$0")" || exit 1
if [ ! -x .venv/bin/python ]; then
  echo "還沒安裝，請先打開 install_mac.command"
  read -r -p "按 Enter 關閉視窗…" _
  exit 1
fi
.venv/bin/python app.py
