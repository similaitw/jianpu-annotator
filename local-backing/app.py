"""本機伴奏產生器：在自己電腦上把 MIDI 變成好聽的伴奏檔（WAV／MP3）。

啟動：python app.py   然後瀏覽器開 http://localhost:8765
只聽本機（127.0.0.1），別台電腦連不進來。
"""
import json
import os
import shutil
import sys
import threading
import time
import traceback
import uuid
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import quote, unquote, urlparse, parse_qs

import render as R

HERE = os.path.dirname(os.path.abspath(__file__))
SF_DIR = os.path.join(HERE, "soundfonts")
OUT_DIR = os.path.join(HERE, "output")
WORK_DIR = os.path.join(HERE, "work")
UPLOAD_DIR = os.path.join(WORK_DIR, "uploads")
SETTINGS = os.path.join(HERE, "settings.json")
UI_FILE = os.path.join(HERE, "ui.html")
MAX_UPLOAD = 20 * 1024 * 1024

JOBS = {}
RENDER_LOCK = threading.Lock()


def load_settings():
    try:
        with open(SETTINGS, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {}


def save_settings(data):
    tmp = SETTINGS + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    os.replace(tmp, SETTINGS)


def status():
    fs = R.find_fluidsynth()
    return {
        "fluidsynth": fs,
        "fluidsynth_version": R.fluidsynth_version(fs) if fs else None,
        "soundfonts": R.list_soundfonts(SF_DIR),
        "groups": [{"id": g, "name": R.GROUP_NAMES[g]} for g in R.GROUPS],
        "settings": load_settings(),
        "mp3": _has_lameenc(),
        "platform": sys.platform,
    }


def _has_lameenc():
    try:
        import lameenc  # noqa: F401
        return True
    except ImportError:
        return False


def list_outputs():
    if not os.path.isdir(OUT_DIR):
        return []
    items = []
    for n in os.listdir(OUT_DIR):
        if n.lower().endswith((".wav", ".mp3")):
            p = os.path.join(OUT_DIR, n)
            items.append({"file": n, "size": os.path.getsize(p), "mtime": os.path.getmtime(p)})
    items.sort(key=lambda x: -x["mtime"])
    return items[:50]


def run_job(job_id, upload_id, title, opts):
    job = JOBS[job_id]

    def log(s):
        job["log"].append(s)

    work = os.path.join(WORK_DIR, job_id)
    try:
        with RENDER_LOCK:
            log("開始…")
            res = R.render(os.path.join(UPLOAD_DIR, upload_id + ".mid"), title, opts, SF_DIR, OUT_DIR,
                           work, log=log)
        job.update(status="done", files=res["files"], seconds=res["seconds"])
    except R.RenderError as e:
        job.update(status="error", error=str(e))
    except Exception as e:
        traceback.print_exc()
        job.update(status="error", error=f"程式出錯：{e}")
    finally:
        shutil.rmtree(work, ignore_errors=True)


class Handler(BaseHTTPRequestHandler):
    server_version = "LocalBacking/1.0"

    def log_message(self, fmt, *args):  # 安靜一點，只印錯誤
        if args and str(args[1]).startswith(("4", "5")):
            sys.stderr.write("%s\n" % (fmt % args))

    # ---------- 回應工具
    def _json(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _err(self, msg, code=400):
        self._json({"error": msg}, code)

    def _body(self, limit=1024 * 1024):
        n = int(self.headers.get("Content-Length") or 0)
        if n > limit:
            raise ValueError("檔案太大")
        return self.rfile.read(n)

    def _local_only(self):
        # 只接受「本機網址」打開的網頁：擋掉別的網站假冒過來的請求
        host = (self.headers.get("Host") or "").rsplit(":", 1)[0].strip("[]")
        if host not in ("localhost", "127.0.0.1", "::1"):
            self._err("只接受本機網址 http://localhost", 403)
            return False
        origin = self.headers.get("Origin")
        if origin and urlparse(origin).hostname not in ("localhost", "127.0.0.1"):
            self._err("只接受本機網頁的請求", 403)
            return False
        return True

    # ---------- GET
    def do_GET(self):
        if not self._local_only():
            return
        u = urlparse(self.path)
        path = u.path
        if path in ("/", "/index.html"):
            with open(UI_FILE, "rb") as f:
                body = f.read()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)
        elif path == "/api/status":
            self._json(status())
        elif path == "/api/outputs":
            self._json({"files": list_outputs()})
        elif path.startswith("/api/job/"):
            job = JOBS.get(path.rsplit("/", 1)[-1])
            if not job:
                return self._err("找不到這個工作", 404)
            self._json(job)
        elif path.startswith("/output/"):
            self._send_file(unquote(path[len("/output/"):]), "dl" in parse_qs(u.query))
        else:
            self._err("找不到", 404)

    def _send_file(self, name, download):
        name = os.path.basename(name)
        full = os.path.join(OUT_DIR, name)
        if not name or not os.path.isfile(full):
            return self._err("找不到檔案", 404)
        size = os.path.getsize(full)
        ctype = "audio/mpeg" if name.lower().endswith(".mp3") else "audio/wav"
        start, end = 0, size - 1
        rng = self.headers.get("Range")
        partial = False
        if rng and rng.startswith("bytes="):
            try:
                a, b = rng[6:].split(",")[0].split("-")
                if a:
                    start = int(a)
                    end = int(b) if b else size - 1
                else:
                    start = max(0, size - int(b))
                end = min(end, size - 1)
                partial = start <= end
            except ValueError:
                partial = False
            if not partial:
                start, end = 0, size - 1
        self.send_response(206 if partial else 200)
        self.send_header("Content-Type", ctype)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(end - start + 1))
        if partial:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        disp = "attachment" if download else "inline"
        self.send_header("Content-Disposition", f"{disp}; filename=\"backing{os.path.splitext(name)[1]}\"; "
                                                f"filename*=UTF-8''{quote(name)}")
        self.end_headers()
        with open(full, "rb") as f:
            f.seek(start)
            left = end - start + 1
            while left > 0:
                chunk = f.read(min(1 << 16, left))
                if not chunk:
                    break
                try:
                    self.wfile.write(chunk)
                except (BrokenPipeError, ConnectionResetError):
                    return
                left -= len(chunk)

    # ---------- POST
    def do_POST(self):
        if not self._local_only():
            return
        path = urlparse(self.path).path
        try:
            if path == "/api/upload":
                data = self._body(MAX_UPLOAD)
                if data[:4] != b"MThd":
                    return self._err("這不是 MIDI 檔（.mid）。MusicXML 請先在簡譜標註器「匯出 ▾ → MIDI」。")
                name = unquote(self.headers.get("X-Filename") or "song.mid")
                up_id = uuid.uuid4().hex[:12]
                os.makedirs(UPLOAD_DIR, exist_ok=True)
                p = os.path.join(UPLOAD_DIR, up_id + ".mid")
                with open(p, "wb") as f:
                    f.write(data)
                try:
                    info = R.analyze(p)
                except R.RenderError as e:
                    return self._err(str(e))
                info.update(upload_id=up_id, title=os.path.splitext(os.path.basename(name))[0])
                self._json(info)
            elif path == "/api/render":
                req = json.loads(self._body() or b"{}")
                up_id = str(req.get("upload_id", ""))
                if not up_id.isalnum() or not os.path.isfile(os.path.join(UPLOAD_DIR, up_id + ".mid")):
                    return self._err("請重新選一次 MIDI 檔")
                opts = req.get("opts") or {}
                s = load_settings()
                s["groups"] = opts.get("groups", {})
                for k in ("metro_gain", "mp3", "countin", "metronome"):
                    if k in opts:
                        s[k] = opts[k]
                save_settings(s)
                job_id = uuid.uuid4().hex[:12]
                JOBS[job_id] = {"id": job_id, "status": "running", "log": [], "files": [], "error": None,
                                "started": time.time()}
                threading.Thread(target=run_job, args=(job_id, up_id, str(req.get("title") or "song"), opts),
                                 daemon=True).start()
                self._json({"job": job_id})
            elif path == "/api/open-folder":
                os.makedirs(OUT_DIR, exist_ok=True)
                target = SF_DIR if (json.loads(self._body() or b"{}").get("which") == "soundfonts") else OUT_DIR
                os.makedirs(target, exist_ok=True)
                if sys.platform.startswith("win"):
                    os.startfile(target)  # noqa
                elif sys.platform == "darwin":
                    import subprocess
                    subprocess.Popen(["open", target])
                else:
                    import subprocess
                    subprocess.Popen(["xdg-open", target])
                self._json({"ok": True, "path": target})
            else:
                self._err("找不到", 404)
        except ValueError as e:
            self._err(str(e))
        except Exception as e:
            traceback.print_exc()
            self._err(f"程式出錯：{e}", 500)


def main():
    port = int(os.environ.get("PORT", "8765"))
    server = None
    for p in range(port, port + 20):
        try:
            server = ThreadingHTTPServer(("127.0.0.1", p), Handler)
            port = p
            break
        except OSError:
            continue
    if not server:
        print("找不到可以用的連接埠（8765–8784 都被占用）")
        sys.exit(1)
    url = f"http://localhost:{port}/"
    print("=" * 50)
    print(" 本機伴奏產生器已啟動")
    print(f" 瀏覽器打開：{url}")
    print(" 要結束：關掉這個視窗，或按 Ctrl+C")
    print("=" * 50)
    if not R.find_fluidsynth():
        print("⚠ 找不到 FluidSynth，請先執行安裝程式。")
    if "--no-browser" not in sys.argv:
        threading.Timer(1.0, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n已結束")


if __name__ == "__main__":
    main()
