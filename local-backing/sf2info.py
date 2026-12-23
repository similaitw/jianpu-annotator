"""讀 SF2／SF3 音色庫裡的音色（preset）清單。只讀檔頭，不載入聲音樣本，所以很快。"""
import os
import struct

_cache = {}


def _chunks(f, start, end):
    """在 [start, end) 範圍內逐一列出 RIFF 子區塊：(id, 資料起點, 長度)。"""
    pos = start
    while pos + 8 <= end:
        f.seek(pos)
        head = f.read(8)
        if len(head) < 8:
            break
        cid, size = struct.unpack("<4sI", head)
        yield cid, pos + 8, size
        pos += 8 + size + (size & 1)


def read_presets(path):
    """回傳 [{'bank': int, 'program': int, 'name': str}, ...]（依 bank、program 排序）。"""
    st = os.stat(path)
    key = (path, st.st_mtime, st.st_size)
    if key in _cache:
        return _cache[key]
    presets = []
    with open(path, "rb") as f:
        head = f.read(12)
        if len(head) < 12 or head[:4] != b"RIFF" or head[8:12] != b"sfbk":
            raise ValueError("不是 SF2／SF3 音色庫檔")
        for cid, data, size in _chunks(f, 12, st.st_size):
            if cid != b"LIST":
                continue
            f.seek(data)
            if f.read(4) != b"pdta":
                continue
            for sid, sdata, ssize in _chunks(f, data + 4, data + size):
                if sid != b"phdr":
                    continue
                f.seek(sdata)
                raw = f.read(ssize)
                n = ssize // 38
                for i in range(n - 1):  # 最後一筆是 EOP 結尾記號
                    rec = raw[i * 38:(i + 1) * 38]
                    name = rec[:20].split(b"\0", 1)[0].decode("latin-1").strip()
                    program, bank = struct.unpack("<HH", rec[20:24])
                    presets.append({"bank": bank, "program": program, "name": name})
    presets.sort(key=lambda p: (p["bank"], p["program"]))
    _cache[key] = presets
    return presets
