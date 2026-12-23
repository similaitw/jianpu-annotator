# 🎷 本機伴奏產生器（local-backing）

把 **MIDI 檔** 變成好聽的 **伴奏檔（WAV／MP3）**，用真實錄音取樣做成的音色（鋼琴、弦樂、鼓、貝斯…），比網頁內建的合成音色自然很多。做好的 MP3 可以加進「薩克斯風點歌練習」網頁練習。

- **在你自己的電腦上跑**（Windows 或 Mac），不是網站的一部分，不上傳任何東西、不用錢。
- 可以：靜音某個聲部（例如旋律留給薩克斯風吹）、調每個聲部音量、**升降 Key（−6～+6 半音）**、**改速度（50%～150%）**、加**預備拍**和**節拍器**。
- 因為是從 MIDI 重新產生聲音，移調、改速度都**不會讓音質變差**（這就是用 MIDI 的好處）。
- 每一組樂器（鋼琴／弦樂／鼓／貝斯／其他）可以各自選用不同的音色庫（SF2 檔），以後找到更好的音色庫，丟進資料夾就能換。

用到的免費工具：[FluidSynth](https://www.fluidsynth.org/)（把 MIDI 變成聲音的程式，LGPL-2.1 授權）＋ 預設音色庫 [GeneralUser GS](https://www.schristiancollins.com/generaluser)。

---

## 一、下載程式

1. 打開 https://github.com/similaitw/jianpu-annotator ，按綠色「Code」→「Download ZIP」。
   （這個功能還在分支 `feature/local-backing` 時，改用這個網址下載：
   https://github.com/similaitw/jianpu-annotator/archive/refs/heads/feature/local-backing.zip ）
2. 解壓縮，裡面的 **`local-backing`** 資料夾就是這個程式。可以把它搬到「文件」之類的地方。

## 二、安裝（只要做一次）

### Windows

1. 先裝 **Python 3**（3.10 以上）：到 https://www.python.org/downloads/ 下載安裝。
   **安裝的第一個畫面要勾「Add python.exe to PATH」**。
2. 打開 `local-backing` 資料夾，**雙擊 `install_windows.bat`**。
   - 如果跳出「Windows 已保護您的電腦」，按「其他資訊」→「仍要執行」。
   - 它會：建立程式用的 Python 環境 → 安裝套件 → 下載 GeneralUser GS 音色庫（約 31 MB）→ 下載官方 FluidSynth（Windows 版）。
   - 看到「安裝完成！」就好了。
3. 如果顯示 FluidSynth 跑不起來，通常是缺微軟的 Visual C++ 執行元件：安裝 https://aka.ms/vs/17/release/vc_redist.x64.exe 後，再雙擊一次 `install_windows.bat`。

### Mac

1. 需要 **Homebrew**（Mac 上安裝免費軟體的工具）。還沒有的話：打開 https://brew.sh ，把「Install Homebrew」下面那一行指令複製，貼到「終端機」（應用程式 → 工具程式 → 終端機）按 Enter，照指示輸入 Mac 登入密碼。
2. 打開 `local-backing` 資料夾，**對 `install_mac.command` 按右鍵 →「打開」→ 再按「打開」**
   （第一次直接雙擊，Mac 可能會說「無法打開，因為來自未識別的開發者」，用右鍵打開就可以）。
   - 它會：用 Homebrew 安裝 FluidSynth 和 Python → 安裝套件 → 下載 GeneralUser GS 音色庫。
   - 如果還是打不開：打開「終端機」，輸入 `bash ` （後面有空格），把 `install_mac.command` 拖進終端機視窗，按 Enter。

## 三、使用

1. **Windows：雙擊 `start_windows.bat`；Mac：對 `start_mac.command` 按右鍵 →「打開」**。
   會出現一個黑色（或白色）視窗，瀏覽器也會自動打開 **http://localhost:8765** 。
   用的時候**不要關掉那個視窗**；用完關掉它就結束了。
2. **① 選 MIDI 檔**：把 `.mid` 拖進頁面，或點一下選檔。
   - 簡譜標註器的譜：在標註器按「匯出 ▾ → MIDI」先存成 `.mid`（那個 MIDI 只有旋律）。
   - 流行歌：找有鼓、弦樂、鋼琴、貝斯等音軌的 MIDI 檔效果最好。
3. **② 聲部**：頁面會列出每個音軌（名稱、原本的樂器、聲道 10＝鼓）。
   - 要自己吹的旋律 → 勾「靜音」。
   - 「組別」決定這個聲部用哪一組的音色庫；「音量」調這個聲部大小聲。
4. **③ 每組用的音色庫**：鋼琴／弦樂／鼓／貝斯／其他，各自選音色庫檔案和音色。
   - 「自動（照 MIDI）」＝照 MIDI 原本指定的樂器。
   - 換成只有一種樂器的音色庫（例如單獨的鋼琴 SF2）時，程式會自動選它的第一個音色，也可以自己選。
   - 這裡的選擇會記住，下次不用重選。
5. **④ 移調、速度、節拍**：升降 Key、速度、預備拍（前面多一小節拍子聲）、節拍器（整首都有拍子聲）。
6. 按 **🎵 產生伴奏**。一首 3～4 分鐘的歌通常幾十秒到一兩分鐘。
7. 完成後可以直接試聽、按「⬇ 下載」，檔案也存在 `local-backing/output/` 資料夾（頁面上點「output 資料夾」會直接打開）。
   檔名會寫上調和速度，例如 `月亮代表我的心_伴奏_降2_速度90.mp3`。
8. 把 MP3 傳到手機（LINE 傳給自己、Google 雲端硬碟…），再加到薩克斯風點歌練習網頁的歌單裡。

> 想用指令列也可以：`.venv/bin/python render.py 歌.mid 2 90`（升 2 半音、速度 90%）。Windows 是 `.venv\Scripts\python.exe`。

## 四、換更好聽的音色庫（自己下載，選用）

把 `.sf2`（或 `.sf3`）檔放進 **`local-backing/soundfonts/`** 資料夾，在頁面上按「重新整理清單」，就能在 ③ 選它。音色庫通常很大，請自己下載；下面都是可以免費用的：

| 音色庫 | 適合 | 大小 | 授權 | 哪裡下載 |
|---|---|---|---|---|
| **Salamander Grand Piano**（Yamaha C5 平台鋼琴，SF2 版） | 鋼琴 | 約 296 MB（`.tar.xz`，用 [7-Zip](https://www.7-zip.org/) 或 Mac 的「解壓縮」） | **CC BY 3.0**（作者 Alexander Holm；公開使用時要標註作者） | [FreePats 鋼琴頁](https://freepats.zenvoid.org/Piano/acoustic-grand-piano.html) 的 `SalamanderGrandPiano-SF2-V3+20200602.tar.xz` |
| **Upright Piano KW**（Kawai 直立鋼琴） | 鋼琴（較輕、聲音溫暖） | 約 27 MB（`.7z`） | **CC0 1.0**（公有領域，隨便用） | 同上 FreePats 鋼琴頁的 `UprightPianoKW-SF2-20220221.7z` |
| **MuseScore General** | GM 全套（弦樂、鼓、管樂都有，比 GeneralUser GS 大） | 約 208 MB | **MIT**（部分取樣為公有領域／CC0） | [MuseScore 手冊的 SoundFont 頁面](https://musescore.org/en/handbook/3/soundfonts-and-sfz-files) 的「SF2 Direct download」 |

建議組合：鋼琴組用 Salamander，其他組先用 GeneralUser GS 或 MuseScore General，聽聽看再調。

小提醒：
- 只支援 **SF2／SF3** 格式。很多免費弦樂庫（例如 Sonatina Symphonic Orchestra）是 SFZ 格式，這個程式不能用。
- 音色庫越大，產生越慢、也越吃記憶體。

## 五、授權

- **這個程式**（`local-backing/` 裡的程式碼）：跟著簡譜標註器 repo。
- **GeneralUser GS**（預設音色庫，安裝時從作者的 GitHub [mrbumpy409/GeneralUser-GS](https://github.com/mrbumpy409/GeneralUser-GS) 下載）：作者 S. Christian Collins，**GeneralUser GS License v2.0**——個人或商業的音樂創作都可以自由使用，也可以放進軟體、修改；作者請大家不要直接連結他網站上的下載檔，要介紹時連到他的網站 https://www.schristiancollins.com/generaluser 。安裝時會一併下載授權全文到 `soundfonts/GeneralUser-GS-LICENSE.txt`。
- **FluidSynth**：LGPL-2.1。Windows 版從官方 GitHub 發行頁下載，Mac 版用 Homebrew 安裝。
- Python 套件：mido（MIT）、numpy（BSD）、soundfile（BSD）、lameenc（LGPL-3.0 以上，內含 MP3 編碼器 LAME）。
- 音色庫檔案和產生出來的伴奏都**不會**放進 GitHub（已寫在 `.gitignore`）。有版權的流行歌 MIDI 和伴奏請自己保存、自己練習用。

## 六、限制和常見問題

- **要先有 MIDI**：MusicXML 不能直接用，請在簡譜標註器「匯出 ▾ → MIDI」。這裡不處理 YouTube 或 MP3 原曲（不能去人聲）。
- **花電腦的時間**：每一組樂器各算一次聲音再混在一起，歌越長、聲部越多、音色庫越大就越久。
- **音質看音色庫**：GeneralUser GS 已經比網頁音色好很多，但要更像真的，鋼琴換 Salamander 效果最明顯。
- **節拍器的聲音**用「其他」組的音色庫裡的鼓組（木魚聲）；如果那個音色庫沒有鼓組，會改用鼓組的。
- **頁面打不開**：確認黑色視窗還開著；如果 8765 被別的程式占用，程式會自動改用 8766、8767…，看黑色視窗上寫的網址。
- **產生出來沒聲音**：通常是某組選了不對的音色（例如鼓組選了鋼琴音色庫的「自動」）。換回 GeneralUser GS 試試。
- **重新安裝**：刪掉 `.venv` 資料夾，再執行一次安裝程式。已下載的音色庫不會重抓。
- 這個程式只在你的電腦上開一個只有自己連得到的網頁（http://localhost），別台電腦連不進來。
