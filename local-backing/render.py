"""MIDI → 伴奏音檔的核心：分析音軌、移調、改速度、加預備拍／節拍器、用 FluidSynth 分組算出聲音、混音、輸出 WAV／MP3。"""
import glob
import os
import re
import shutil
import subprocess
import sys

import mido
import numpy as np
import soundfile as sf

from sf2info import read_presets

HERE = os.path.dirname(os.path.abspath(__file__))
SAMPLE_RATE = 44100

GROUPS = ["piano", "strings", "drums", "bass", "other"]
GROUP_NAMES = {"piano": "鋼琴", "strings": "弦樂", "drums": "鼓", "bass": "貝斯", "other": "其他"}

GM_NAMES = [
    "Acoustic Grand Piano", "Bright Acoustic Piano", "Electric Grand Piano", "Honky-tonk Piano",
    "Electric Piano 1", "Electric Piano 2", "Harpsichord", "Clavinet", "Celesta", "Glockenspiel",
    "Music Box", "Vibraphone", "Marimba", "Xylophone", "Tubular Bells", "Dulcimer", "Drawbar Organ",
    "Percussive Organ", "Rock Organ", "Church Organ", "Reed Organ", "Accordion", "Harmonica",
    "Tango Accordion", "Nylon Guitar", "Steel Guitar", "Jazz Guitar", "Clean Guitar", "Muted Guitar",
    "Overdriven Guitar", "Distortion Guitar", "Guitar Harmonics", "Acoustic Bass", "Finger Bass",
    "Pick Bass", "Fretless Bass", "Slap Bass 1", "Slap Bass 2", "Synth Bass 1", "Synth Bass 2",
    "Violin", "Viola", "Cello", "Contrabass", "Tremolo Strings", "Pizzicato Strings",
    "Orchestral Harp", "Timpani", "String Ensemble 1", "String Ensemble 2", "Synth Strings 1",
    "Synth Strings 2", "Choir Aahs", "Voice Oohs", "Synth Voice", "Orchestra Hit", "Trumpet",
    "Trombone", "Tuba", "Muted Trumpet", "French Horn", "Brass Section", "Synth Brass 1",
    "Synth Brass 2", "Soprano Sax", "Alto Sax", "Tenor Sax", "Baritone Sax", "Oboe", "English Horn",
    "Bassoon", "Clarinet", "Piccolo", "Flute", "Recorder", "Pan Flute", "Blown Bottle", "Shakuhachi",
    "Whistle", "Ocarina", "Square Lead", "Saw Lead", "Calliope Lead", "Chiff Lead", "Charang Lead",
    "Voice Lead", "Fifths Lead", "Bass + Lead", "New Age Pad", "Warm Pad", "Polysynth Pad",
    "Choir Pad", "Bowed Pad", "Metallic Pad", "Halo Pad", "Sweep Pad", "Rain FX", "Soundtrack FX",
    "Crystal FX", "Atmosphere FX", "Brightness FX", "Goblins FX", "Echoes FX", "Sci-fi FX", "Sitar",
    "Banjo", "Shamisen", "Koto", "Kalimba", "Bagpipe", "Fiddle", "Shanai", "Tinkle Bell", "Agogo",
    "Steel Drums", "Woodblock", "Taiko Drum", "Melodic Tom", "Synth Drum", "Reverse Cymbal",
    "Guitar Fret Noise", "Breath Noise", "Seashore", "Bird Tweet", "Telephone Ring", "Helicopter",
    "Applause", "Gunshot",
]

CHANNEL_TYPES = {"note_on", "note_off", "control_change", "program_change", "pitchwheel",
                 "aftertouch", "polytouch"}


class RenderError(Exception):
    pass


# ---------------------------------------------------------------- 工具

def find_fluidsynth():
    """找 FluidSynth 執行檔：環境變數 → 程式資料夾裡的 fluidsynth/ → PATH → Homebrew 常見位置。"""
    env = os.environ.get("FLUIDSYNTH")
    if env and os.path.isfile(env):
        return env
    exe = "fluidsynth.exe" if os.name == "nt" else "fluidsynth"
    local = sorted(glob.glob(os.path.join(HERE, "fluidsynth", "**", exe), recursive=True))
    if local:
        return local[0]
    p = shutil.which("fluidsynth")
    if p:
        return p
    for cand in ("/opt/homebrew/bin/fluidsynth", "/usr/local/bin/fluidsynth"):
        if os.path.isfile(cand):
            return cand
    return None


def fluidsynth_version(path):
    try:
        r = subprocess.run([path, "--version"], capture_output=True, text=True, timeout=20,
                           **_no_window())
        m = re.search(r"version\s+([\d.]+)", r.stdout + r.stderr)
        return m.group(1) if m else "?"
    except Exception:
        return None


def _no_window():
    if os.name == "nt":
        return {"creationflags": 0x08000000}  # CREATE_NO_WINDOW
    return {}


def list_soundfonts(sf_dir):
    out = []
    if not os.path.isdir(sf_dir):
        return out
    for name in sorted(os.listdir(sf_dir), key=str.lower):
        if name.lower().endswith((".sf2", ".sf3")):
            full = os.path.join(sf_dir, name)
            try:
                presets = read_presets(full)
                err = None
            except Exception as e:  # 壞檔也列出來，讓使用者知道
                presets, err = [], str(e)
            out.append({"file": name, "size": os.path.getsize(full), "presets": presets, "error": err})
    return out


def safe_name(s):
    s = re.sub(r"[^\w\-\u3400-\u9fff\uf900-\ufaff]+", "_", s, flags=re.UNICODE).strip("_")
    return s[:60] or "song"


def default_group(program, is_drum):
    if is_drum:
        return "drums"
    if program < 8:
        return "piano"
    if 32 <= program < 40:
        return "bass"
    if 40 <= program < 52:
        return "strings"
    return "other"


# ---------------------------------------------------------------- 讀 MIDI

def load_midi(path):
    try:
        mid = mido.MidiFile(path, clip=True)
    except Exception as e:
        raise RenderError(f"讀不了這個 MIDI 檔：{e}")
    tracks = []
    for tr in mid.tracks:
        t, evs = 0, []
        for m in tr:
            t += m.time
            evs.append((t, m))
        tracks.append(evs)
    return mid, tracks


def analyze(path):
    """列出每個「音軌＋聲道」（有音符的才列），給網頁顯示。"""
    mid, tracks = load_midi(path)
    parts = []
    for ti, evs in enumerate(tracks):
        tname = ""
        info = {}
        for t, m in evs:
            if m.type == "track_name" and not tname:
                tname = m.name.strip()
            if m.type == "program_change":
                d = info.setdefault(m.channel, {"notes": 0, "program": None, "low": 127, "high": 0})
                if d["program"] is None:
                    d["program"] = m.program
            if m.type == "note_on" and m.velocity > 0:
                d = info.setdefault(m.channel, {"notes": 0, "program": None, "low": 127, "high": 0})
                d["notes"] += 1
                d["low"] = min(d["low"], m.note)
                d["high"] = max(d["high"], m.note)
        for ch, d in sorted(info.items()):
            if d["notes"] == 0:
                continue
            is_drum = ch == 9
            prog = d["program"] if d["program"] is not None else 0
            parts.append({
                "id": f"t{ti}c{ch}",
                "track": ti,
                "channel": ch,
                "name": tname or f"音軌 {ti + 1}",
                "program": prog,
                "instrument": "鼓組（第 10 聲道）" if is_drum else GM_NAMES[prog],
                "is_drum": is_drum,
                "notes": d["notes"],
                "low": d["low"],
                "high": d["high"],
                "group": default_group(prog, is_drum),
            })
    try:
        seconds = mid.length
    except Exception:
        seconds = 0
    return {"parts": parts, "seconds": round(seconds, 1), "ticks_per_beat": mid.ticks_per_beat,
            "type": mid.type}


# ---------------------------------------------------------------- 音色選擇

def resolve_preset(presets, bank, prog, drum):
    have = {(p["bank"], p["program"]) for p in presets}
    cands = [(128, prog), (128, 0)] if drum else [(bank, prog), (0, prog)]
    for c in cands:
        if c in have:
            return c
    if not presets:
        raise RenderError("音色庫裡沒有任何音色")
    pref = [p for p in presets if (p["bank"] == 128) == drum]
    p = (pref or presets)[0]
    return (p["bank"], p["program"])


def parse_preset(s):
    """'auto' → None；'0:48' → (0, 48)。"""
    if not s or s == "auto":
        return None
    b, p = s.split(":")
    return (int(b), int(p))


# ---------------------------------------------------------------- 產生每組的 MIDI

def _to_track(abs_events):
    """[(abs_tick, order, msg)] → mido.MidiTrack（換回相對時間）。"""
    abs_events.sort(key=lambda e: (e[0], e[1]))
    tr = mido.MidiTrack()
    last = 0
    for t, _, m in abs_events:
        tr.append(m.copy(time=t - last))
        last = t
    return tr


def build_plan(mid, tracks, opts):
    """算好移調／速度／預備拍後的共用資料。"""
    tpq = mid.ticks_per_beat
    factor = max(0.25, min(4.0, opts.get("tempo", 100) / 100.0))

    sigs = []
    tempos = []
    for evs in tracks:
        for t, m in evs:
            if m.type == "time_signature":
                sigs.append((t, m.numerator, m.denominator))
            elif m.type == "set_tempo":
                tempos.append((t, m.tempo))
    sigs.sort()
    tempos.sort()
    if not sigs or sigs[0][0] > 0:
        sigs.insert(0, (0, 4, 4))
    if not tempos or tempos[0][0] > 0:
        tempos.insert(0, (0, 500000))

    num0, den0 = sigs[0][1], sigs[0][2]
    beat0 = tpq * 4 // den0
    shift = num0 * beat0 if opts.get("countin") else 0

    last_note = 0
    for evs in tracks:
        for t, m in evs:
            if m.type in ("note_on", "note_off"):
                last_note = max(last_note, t)

    def sh(t, m):
        if t == 0 and m.type not in ("note_on", "note_off"):
            return 0
        return t + shift

    end_tick = last_note + shift + tpq * 4  # 多留一小節讓殘響收尾

    conductor = []
    for i, (t, tempo) in enumerate(tempos):
        newt = max(1, min(16777215, int(round(tempo / factor))))
        conductor.append((0 if t == 0 else t + shift, i, mido.MetaMessage("set_tempo", tempo=newt)))
    for i, (t, n, d) in enumerate(sigs):
        conductor.append((0 if t == 0 else t + shift, 1000 + i,
                          mido.MetaMessage("time_signature", numerator=n, denominator=d)))

    return {"tpq": tpq, "sigs": sigs, "shift": shift, "sh": sh, "end_tick": end_tick,
            "last_note": last_note, "conductor": conductor, "factor": factor}


def _finish_file(plan, part_tracks):
    out = mido.MidiFile(type=1, ticks_per_beat=plan["tpq"])
    cond = list(plan["conductor"])
    cond.append((plan["end_tick"], 10 ** 9, mido.MetaMessage("marker", text="end")))
    out.tracks.append(_to_track(cond))
    for evs in part_tracks:
        out.tracks.append(_to_track(evs))
    return out


def build_group_midi(tracks, plan, parts, opts, presets, manual):
    """把同一組（同一個音色庫）的聲部放進一個 MIDI 檔。parts: [(part_dict, part_opts)]"""
    transpose = int(opts.get("transpose", 0))
    used = {p["channel"] for p, _ in parts}
    free = [c for c in range(16) if c != 9 and c not in used]
    out_tracks = []
    for p, po in parts:
        ti, ch, drum = p["track"], p["channel"], p["is_drum"]
        vol = max(0.0, min(1.0, float(po.get("volume", 1.0))))
        evs = [(t, m) for t, m in tracks[ti] if m.type in CHANNEL_TYPES and m.channel == ch]

        first_bank, first_prog = (128 if drum else 0), 0
        bank_now = 0
        for t, m in evs:
            if m.type == "control_change" and m.control == 0:
                bank_now = m.value
            if m.type == "program_change":
                first_prog = m.program
                if not drum:
                    first_bank = bank_now
                break
        init = manual if manual else resolve_preset(presets, first_bank, first_prog, drum)

        if init[0] == 128:
            out_ch = 9
        elif ch == 9:
            out_ch = free.pop(0) if free else 15
        else:
            out_ch = ch

        res = []
        order = 0

        def add(t, msg):
            nonlocal order
            res.append((t, order, msg))
            order += 1

        def select(t, bank, prog):
            if out_ch != 9:
                add(t, mido.Message("control_change", channel=out_ch, control=0, value=min(127, bank)))
                add(t, mido.Message("control_change", channel=out_ch, control=32, value=0))
            add(t, mido.Message("program_change", channel=out_ch, program=prog))

        select(0, *init)
        if not any(t == 0 and m.type == "control_change" and m.control == 7 for t, m in evs):
            add(0, mido.Message("control_change", channel=out_ch, control=7, value=int(round(100 * vol))))

        bank_now = 0
        for t, m in evs:
            nt = plan["sh"](t, m)
            if m.type in ("note_on", "note_off"):
                note = m.note + (0 if drum else transpose)
                if 0 <= note <= 127:
                    add(nt, m.copy(channel=out_ch, note=note))
            elif m.type == "control_change":
                if m.control == 0:
                    bank_now = m.value
                elif m.control == 32:
                    pass
                elif m.control == 7:
                    add(nt, m.copy(channel=out_ch, value=int(round(m.value * vol))))
                else:
                    add(nt, m.copy(channel=out_ch))
            elif m.type == "program_change":
                if not manual:
                    b, pr = resolve_preset(presets, 128 if drum else bank_now, m.program, drum)
                    select(nt, b, pr)
            else:
                add(nt, m.copy(channel=out_ch))
        out_tracks.append(res)
    return _finish_file(plan, out_tracks)


def build_click_midi(plan, opts, presets):
    """預備拍（一小節）＋節拍器。用 GM 鼓組的木魚聲：76 重拍、77 其他拍。"""
    tpq, shift = plan["tpq"], plan["shift"]
    clicks = []
    if opts.get("countin"):
        n, d = plan["sigs"][0][1], plan["sigs"][0][2]
        beat = tpq * 4 // d
        for k in range(n):
            clicks.append((k * beat, 76 if k == 0 else 77))
    if opts.get("metronome"):
        sigs = plan["sigs"]
        song_end = plan["last_note"] + 1
        for i, (start, n, d) in enumerate(sigs):
            end = sigs[i + 1][0] if i + 1 < len(sigs) else song_end
            beat = tpq * 4 // d
            t, k = start, 0
            while t < end:
                clicks.append((t + shift, 76 if k % n == 0 else 77))
                t += beat
                k += 1
    if not clicks:
        return None
    b, p = resolve_preset(presets, 128, 0, True)
    ch = 9 if b == 128 else 0
    evs = []
    if ch != 9:
        evs.append((0, 0, mido.Message("control_change", channel=ch, control=0, value=min(127, b))))
    evs.append((0, 1, mido.Message("program_change", channel=ch, program=p)))
    for i, (t, note) in enumerate(clicks):
        vel = 120 if note == 76 else 95
        evs.append((t, 10 + 2 * i, mido.Message("note_on", channel=ch, note=note, velocity=vel)))
        evs.append((t + max(1, tpq // 8), 11 + 2 * i, mido.Message("note_off", channel=ch, note=note, velocity=0)))
    return _finish_file(plan, [evs])


# ---------------------------------------------------------------- FluidSynth

def run_fluidsynth(fs, sf2, mid_path, wav_path):
    base = [fs, "-ni", "-q", "-R", "1", "-C", "1", "-r", str(SAMPLE_RATE),
            "-o", "synth.polyphony=512"]
    tries = [
        base + ["-g", "0.5", "-T", "wav", "-O", "float", "-F", wav_path, sf2, mid_path],
        base + ["-g", "0.3", "-F", wav_path, sf2, mid_path],  # 給沒有 libsndfile 的版本：輸出 raw 16-bit
    ]
    last_err = ""
    for cmd in tries:
        if os.path.exists(wav_path):
            os.remove(wav_path)
        try:
            r = subprocess.run(cmd, capture_output=True, text=True, timeout=1800, **_no_window())
        except subprocess.TimeoutExpired:
            raise RenderError("FluidSynth 跑超過 30 分鐘，放棄了")
        last_err = (r.stderr or r.stdout or "").strip()
        if os.path.exists(wav_path) and os.path.getsize(wav_path) > 0:
            return read_audio(wav_path)
    raise RenderError("FluidSynth 沒有產生音檔。" + (f"訊息：{last_err[-500:]}" if last_err else ""))


def read_audio(path):
    with open(path, "rb") as f:
        head = f.read(4)
    if head == b"RIFF":
        data, sr = sf.read(path, dtype="float32", always_2d=True)
    else:  # raw s16 立體聲
        raw = np.fromfile(path, dtype="<i2")
        raw = raw[: len(raw) // 2 * 2]
        data = (raw.reshape(-1, 2).astype(np.float32)) / 32768.0
    if data.shape[1] == 1:
        data = np.repeat(data, 2, axis=1)
    return data[:, :2]


# ---------------------------------------------------------------- 主流程

def render(midi_path, title, opts, sf_dir, out_dir, work_dir, log=print):
    fs = find_fluidsynth()
    if not fs:
        raise RenderError("找不到 FluidSynth。請先執行安裝程式（install_windows.bat 或 install_mac.command）。")
    mid, tracks = load_midi(midi_path)
    info = analyze(midi_path)
    plan = build_plan(mid, tracks, opts)
    part_opts = opts.get("parts", {})
    groups_cfg = opts.get("groups", {})
    available = {s["file"]: s for s in list_soundfonts(sf_dir)}
    if not available:
        raise RenderError("soundfonts 資料夾裡沒有任何 .sf2／.sf3 音色庫。請先執行安裝程式。")
    default_sf = "GeneralUser-GS.sf2" if "GeneralUser-GS.sf2" in available else sorted(available)[0]

    def sf_for(g):
        name = (groups_cfg.get(g) or {}).get("sf") or default_sf
        if name not in available:
            log(f"⚠ 找不到 {name}，{GROUP_NAMES.get(g, g)}改用 {default_sf}")
            name = default_sf
        return name

    jobs = []
    for g in GROUPS:
        members = []
        for p in info["parts"]:
            po = part_opts.get(p["id"], {})
            if po.get("mute"):
                continue
            if (po.get("group") or p["group"]) == g:
                members.append((p, po))
        if members:
            jobs.append((g, members))
    want_clicks = opts.get("countin") or opts.get("metronome")
    if not jobs and not want_clicks:
        raise RenderError("所有聲部都靜音了，沒有東西可以產生")

    os.makedirs(work_dir, exist_ok=True)
    os.makedirs(out_dir, exist_ok=True)
    stems = []
    total = len(jobs) + (1 if want_clicks else 0)
    step = 0
    for g, members in jobs:
        step += 1
        cfg = groups_cfg.get(g) or {}
        sfname = sf_for(g)
        presets = available[sfname]["presets"]
        manual = parse_preset(cfg.get("preset"))
        if manual and manual not in {(p["bank"], p["program"]) for p in presets}:
            log(f"⚠ {sfname} 裡沒有音色 {manual[0]}:{manual[1]}，改用自動")
            manual = None
        log(f"({step}/{total}) 正在產生「{GROUP_NAMES[g]}」，{len(members)} 個聲部，音色庫 {sfname}…")
        gm = build_group_midi(tracks, plan, members, opts, presets, manual)
        mp = os.path.join(work_dir, f"group_{g}.mid")
        wp = os.path.join(work_dir, f"group_{g}.wav")
        gm.save(mp)
        audio = run_fluidsynth(fs, os.path.join(sf_dir, sfname), mp, wp)
        gain = max(0.0, min(2.0, float(cfg.get("gain", 1.0))))
        stems.append((audio, gain))

    if want_clicks:
        step += 1
        cands = [sf_for("other"), sf_for("drums")] + sorted(available)
        click_sf = next((c for c in cands if any(p["bank"] == 128 for p in available[c]["presets"])), cands[0])
        log(f"({step}/{total}) 正在產生預備拍／節拍器…")
        cm = build_click_midi(plan, opts, available[click_sf]["presets"])
        mp = os.path.join(work_dir, "click.mid")
        wp = os.path.join(work_dir, "click.wav")
        cm.save(mp)
        audio = run_fluidsynth(fs, os.path.join(sf_dir, click_sf), mp, wp)
        stems.append((audio, max(0.0, min(2.0, float(opts.get("metro_gain", 0.8))))))

    log("混音中…")
    length = max(a.shape[0] for a, _ in stems)
    mix = np.zeros((length, 2), dtype=np.float32)
    for a, gain in stems:
        mix[: a.shape[0]] += a * gain
    # 去掉尾巴的靜音（留 0.5 秒）
    loud = np.nonzero(np.max(np.abs(mix), axis=1) > 1e-4)[0]
    if len(loud):
        mix = mix[: min(length, loud[-1] + SAMPLE_RATE // 2)]
    peak = float(np.max(np.abs(mix))) if mix.size else 0.0
    if peak < 1e-5:
        raise RenderError("產生出來的聲音是靜音。可能是選的音色庫或音色不對，請換一個試試。")
    mix *= 0.89 / peak  # 正規化到 -1 dBFS

    t = int(opts.get("transpose", 0))
    key_txt = "原調" if t == 0 else (f"升{t}" if t > 0 else f"降{-t}")
    base = f"{safe_name(title)}_伴奏_{key_txt}_速度{int(round(plan['factor'] * 100))}"
    wav_out = os.path.join(out_dir, base + ".wav")
    sf.write(wav_out, mix, SAMPLE_RATE, subtype="PCM_16")
    files = [os.path.basename(wav_out)]
    log("WAV 完成")

    if opts.get("mp3", True):
        try:
            import lameenc
            enc = lameenc.Encoder()
            enc.set_bit_rate(192)
            enc.set_in_sample_rate(SAMPLE_RATE)
            enc.set_channels(2)
            enc.set_quality(2)
            pcm = (np.clip(mix, -1, 1) * 32767).astype("<i2").tobytes()
            mp3 = enc.encode(pcm) + enc.flush()
            mp3_out = os.path.join(out_dir, base + ".mp3")
            with open(mp3_out, "wb") as f:
                f.write(mp3)
            files.append(os.path.basename(mp3_out))
            log("MP3 完成")
        except ImportError:
            log("⚠ 沒有安裝 lameenc，只輸出 WAV（可以重跑安裝程式）")
    return {"files": files, "seconds": round(mix.shape[0] / SAMPLE_RATE, 1)}


if __name__ == "__main__":
    # 指令列用法：python render.py 歌.mid [移調] [速度%]
    import json
    p = sys.argv[1]
    o = {"transpose": int(sys.argv[2]) if len(sys.argv) > 2 else 0,
         "tempo": int(sys.argv[3]) if len(sys.argv) > 3 else 100}
    print(json.dumps(analyze(p), ensure_ascii=False, indent=1))
    print(render(p, os.path.splitext(os.path.basename(p))[0], o, os.path.join(HERE, "soundfonts"),
                 os.path.join(HERE, "output"), os.path.join(HERE, "work")))
