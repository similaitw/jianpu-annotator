"""安裝程式的第二步（由 install_windows.bat／install_mac.command 呼叫）：
1. 下載預設音色庫 GeneralUser GS 到 soundfonts/
2. Windows：下載官方 FluidSynth 到 fluidsynth/ 資料夾
3. 檢查 FluidSynth 能不能跑
"""
import json
import os
import shutil
import ssl
import subprocess
import sys
import urllib.error
import urllib.request
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
SF_DIR = os.path.join(HERE, "soundfonts")
FS_DIR = os.path.join(HERE, "fluidsynth")
UA = {"User-Agent": "local-backing-setup"}

# GeneralUser GS：作者在 GitHub 上的官方 repo（作者說這個 repo 就是給自動下載用的）
GU_URL = "https://raw.githubusercontent.com/mrbumpy409/GeneralUser-GS/main/GeneralUser-GS.sf2"
GU_LICENSE_URL = "https://raw.githubusercontent.com/mrbumpy409/GeneralUser-GS/main/documentation/LICENSE.txt"
GU_FILE = os.path.join(SF_DIR, "GeneralUser-GS.sf2")

FS_API = "https://api.github.com/repos/FluidSynth/fluidsynth/releases/latest"
FS_PAGE = "https://github.com/FluidSynth/fluidsynth/releases/latest"


def say(s=""):
    print(s, flush=True)


def download(url, dest):
    """先用 Python 下載；如果憑證之類出問題，改用系統內建的 curl。"""
    tmp = dest + ".part"
    try:
        req = urllib.request.Request(url, headers=UA)
        with urllib.request.urlopen(req, timeout=60) as r, open(tmp, "wb") as f:
            total = int(r.headers.get("Content-Length") or 0)
            got, shown = 0, -1
            while True:
                chunk = r.read(1 << 16)
                if not chunk:
                    break
                f.write(chunk)
                got += len(chunk)
                if total:
                    pct = got * 100 // total
                    if pct // 10 != shown:
                        shown = pct // 10
                        say(f"   {pct}%（{got // 1048576} / {total // 1048576} MB）")
        os.replace(tmp, dest)
        return
    except (ssl.SSLError, urllib.error.URLError) as e:
        say(f"   Python 下載失敗（{e}），改用 curl…")
    curl = shutil.which("curl") or shutil.which("curl.exe")
    if not curl:
        raise RuntimeError("下載失敗，而且找不到 curl")
    r = subprocess.run([curl, "-L", "--fail", "-o", tmp, url])
    if r.returncode != 0:
        raise RuntimeError("curl 下載失敗")
    os.replace(tmp, dest)


def fetch_json(url):
    tmp = os.path.join(HERE, "_tmp.json")
    try:
        download(url, tmp)
        with open(tmp, encoding="utf-8") as f:
            return json.load(f)
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)


def is_sf2(path):
    try:
        with open(path, "rb") as f:
            h = f.read(12)
        return h[:4] == b"RIFF" and h[8:12] == b"sfbk" and os.path.getsize(path) > 1_000_000
    except OSError:
        return False


def get_generaluser():
    os.makedirs(SF_DIR, exist_ok=True)
    if is_sf2(GU_FILE):
        say("✔ 已經有 GeneralUser GS 音色庫")
        return True
    say("↓ 下載 GeneralUser GS 音色庫（約 31 MB）…")
    try:
        download(GU_URL, GU_FILE)
        try:
            download(GU_LICENSE_URL, os.path.join(SF_DIR, "GeneralUser-GS-LICENSE.txt"))
        except Exception:
            pass
    except Exception as e:
        say(f"✘ 下載失敗：{e}")
    if is_sf2(GU_FILE):
        say("✔ GeneralUser GS 下載完成")
        return True
    say("✘ 沒有拿到 GeneralUser GS。可以自己到 https://www.schristiancollins.com/generaluser 下載，")
    say(f"  解壓縮後把 .sf2 檔放進：{SF_DIR}")
    return False


def find_fs():
    sys.path.insert(0, HERE)
    from render import find_fluidsynth
    return find_fluidsynth()


def check_fs(path):
    try:
        r = subprocess.run([path, "--version"], capture_output=True, text=True, timeout=30)
    except Exception as e:
        say(f"✘ FluidSynth 跑不起來：{e}")
        return False
    if r.returncode != 0:
        say(f"✘ FluidSynth 跑不起來（代碼 {r.returncode}）。")
        if os.name == "nt":
            say("  可能少了微軟的 Visual C++ 執行元件，請安裝：https://aka.ms/vs/17/release/vc_redist.x64.exe")
            say("  裝好後再雙擊一次 install_windows.bat。")
        return False
    say(f"✔ FluidSynth 可以用：{(r.stdout or r.stderr).strip().splitlines()[0]}")
    return True


def safe_extract(zf, dest):
    root = os.path.realpath(dest)
    for m in zf.infolist():
        target = os.path.realpath(os.path.join(dest, m.filename))
        if not (target == root or target.startswith(root + os.sep)):
            raise RuntimeError("壓縮檔內容怪怪的，停止解壓縮")
    zf.extractall(dest)


def get_fluidsynth_windows():
    say("↓ 從 GitHub 下載官方 FluidSynth（Windows 版）…")
    try:
        rel = fetch_json(FS_API)
        assets = [a for a in rel.get("assets", []) if a["name"].lower().endswith(".zip")]

        def pick(cond):
            c = [a for a in assets if cond(a["name"].lower())]
            return sorted(c, key=lambda a: len(a["name"]))[0] if c else None

        a = (pick(lambda n: "win10" in n and "x64" in n)
             or pick(lambda n: "win" in n and "x64" in n)
             or pick(lambda n: "win" in n and "64" in n))
        if not a:
            raise RuntimeError("找不到 Windows 64 位元的檔案")
        say(f"   版本 {rel.get('tag_name')}，檔案 {a['name']}")
        zpath = os.path.join(HERE, "_fluidsynth.zip")
        download(a["browser_download_url"], zpath)
        if os.path.isdir(FS_DIR):
            shutil.rmtree(FS_DIR)
        os.makedirs(FS_DIR)
        with zipfile.ZipFile(zpath) as zf:
            safe_extract(zf, FS_DIR)
        os.remove(zpath)
        return True
    except Exception as e:
        say(f"✘ 自動下載 FluidSynth 失敗：{e}")
        say(f"  請自己打開 {FS_PAGE}")
        say("  下載檔名有「win10-x64」的 .zip，解壓縮到這個資料夾：")
        say(f"  {FS_DIR}")
        say("  （裡面要有 bin\\fluidsynth.exe），然後再雙擊一次 install_windows.bat。")
        return False


def main():
    if sys.version_info < (3, 9):
        say("✘ Python 版本太舊，需要 3.9 以上")
        return 1
    os.makedirs(os.path.join(HERE, "output"), exist_ok=True)
    ok = get_generaluser()

    fs = find_fs()
    if not fs and os.name == "nt":
        get_fluidsynth_windows()
        fs = find_fs()
    if fs:
        ok = check_fs(fs) and ok
    else:
        ok = False
        if sys.platform == "darwin":
            say("✘ 找不到 FluidSynth。請在「終端機」輸入：brew install fluid-synth")
        elif os.name != "nt":
            say("✘ 找不到 FluidSynth。Linux 請用套件管理員安裝，例如：sudo apt install fluidsynth")
    try:
        import lameenc  # noqa: F401
        say("✔ MP3 編碼器（lameenc）可以用")
    except ImportError:
        say("⚠ 沒有 MP3 編碼器（lameenc），只能輸出 WAV")
    say()
    say("全部完成！" if ok else "有些步驟沒成功，請看上面的 ✘ 說明。")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
