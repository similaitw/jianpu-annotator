# 簡譜標註器（jianpu-annotator）— 給 Claude Code 的專案說明

## 使用者
- Similai，台灣，**一律用繁體中文、台灣用語**回覆；回覆簡短直接，做完再報告，不要一直問。
- 看得懂程式但不常寫；介面文字也要繁體中文。
- 吹中音薩克斯風（E♭ alto），簡譜預設**絕對音 C=1**。

## 目前任務
兩份規格書，按階段做，每完成一階段就在規格書「進度」打勾、commit、push：
1. `docs/layout-v3-spec.md`：版面重整（先做）
2. `docs/note-edit-spec.md`：點選音符修改與存檔（建議 v3 階段 2 完成後開始；使用者指定時以使用者為準）

## 專案結構
- 單一頁面網站：`src/template.html`（版面＋CSS）、`src/app.js`（主程式），用 `/* @@include xxx.js */` 引入 `compose.js layout.js sing.js library.js midiin.js transpose.js`。
- **改完一定要跑 `python3 build.py`** 產生 `index.html`（commit 時要一起放進去）。Vercel 也會用 `vercel.json` 的 buildCommand 再建一次。
- `vendor/vexflow-bravura.js`：VexFlow（內嵌，不連 CDN）。
- `api/lib.js`：我的樂譜庫後端（Vercel Function），資料存在 Turso（`@libsql/client/web`），連線用環境變數 `TURSO_DATABASE_URL`、`TURSO_AUTH_TOKEN`；密碼在環境變數 `LIB_PASSWORD`（三個都不要讀取、不要印出、不要改）。**不要再用 Vercel Blob**（Hobby 額度會超過被停用）。
- `backend/`：圖檔辨識（homr）Docker 後端，目前網頁上隱藏（`OMR_ENABLED = false`），不要動。
- `v1.html`：舊版，保留不動。

## 本機測試
```bash
python3 build.py
node tools/dev/server.mjs          # http://localhost:8790/?lib ，樂譜庫密碼 testpw（資料庫存在記憶體）
node tools/dev/api-test.mjs        # 樂譜庫 API 自動測試（伺服器開著時跑）
```
- 用 Python Playwright（Chromium）測：桌機 1280×800、手機 390×800，**截圖自己看過**再 push；同時收集 `pageerror` 和 console error。
- 唱歌輸入可用假麥克風：Chromium 參數 `--use-fake-ui-for-media-stream --use-fake-device-for-media-stream --use-file-for-fake-audio-capture=<wav>`。
- 測試用樂譜：`src/sample.musicxml`（小星星）。不要把有版權的譜放進 repo（`scores/` 已在 .gitignore）。

## 部署
- GitHub `similaitw/jianpu-annotator`（公開），push `main` → Vercel 自動部署到 https://jianpu-annotator.vercel.app
- Vercel：team `similaitws-projects`（team_J1ljUZSAGhmc4t8kqYUKdXrx），project `prj_SG8CfHOCsIinH61AYl6bGVgVNd8y`
- Commit 作者：`git -c user.name="similaitw" -c user.email="similai.tw@gmail.com" commit`

## 規則
- 不能產生任何費用（Vercel Hobby、Turso 免費方案內）；不要加付費服務。
- 公開 repo 只放公有領域或自己授權的範例曲。
- 不要用 `alert()`／`confirm()`／`prompt()`，改用頁內提示。
- 列印／PDF 只印樂譜，A4。
- 不能讓使用者存在 localStorage 的設定遺失（`sgCal`、`libKey`、版面設定等鍵名照舊）。
