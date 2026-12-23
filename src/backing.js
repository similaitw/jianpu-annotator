  // ---------- 🎹 音色（SoundFont）與 🎧 伴奏檔 ----------
  // 真實樂器取樣：FluidR3_GM（CC BY 3.0），由 gleitz/midi-js-soundfonts 轉成 mp3，經 jsDelivr 免費 CDN 按需下載
  const SF_BASE = "https://cdn.jsdelivr.net/gh/gleitz/midi-js-soundfonts@gh-pages/FluidR3_GM/";
  // sustain：吹奏／拉奏類，長音超過取樣長度時循環中段；release：放開後的餘音（秒）
  const SF_VOICES = [
    { id: "synth", zh: "電子音（原本）" },
    { id: "acoustic_grand_piano", zh: "鋼琴", release: 0.3 },
    { id: "alto_sax", zh: "中音薩克斯風", sustain: true, release: 0.12 },
    { id: "flute", zh: "長笛", sustain: true, release: 0.12 },
    { id: "violin", zh: "小提琴", sustain: true, release: 0.15 },
    { id: "acoustic_guitar_nylon", zh: "木吉他", release: 0.25 },
    { id: "electric_piano_1", zh: "電鋼琴", release: 0.3 },
    { id: "string_ensemble_1", zh: "弦樂", sustain: true, release: 0.3 },
  ];
  const SF_BASS = { id: "acoustic_bass", zh: "低音貝斯", release: 0.12 };
  const sfInfo = (id) => SF_VOICES.find((v) => v.id === id) || (id === SF_BASS.id ? SF_BASS : SF_VOICES[0]);
  const sfBanks = {}; // id → Promise<Map(midi → AudioBuffer)>
  const sfReady = {}; // id → Map（已下載完成，可同步使用）
  let sfDecCtx = null;

  // "Ab4" → 68
  function sfNoteMidi(name) {
    const m = /^([A-G])(b|#)?(-?\d)$/.exec(name);
    if (!m) return null;
    const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1]];
    return (parseInt(m[3]) + 1) * 12 + base + (m[2] === "b" ? -1 : m[2] === "#" ? 1 : 0);
  }
  // midi-js-soundfonts 的 JS 檔：MIDI.Soundfont.xxx = {"A0":"data:audio/mp3;base64,....", ...}
  function sfParse(text) {
    const out = [];
    const re = /"([A-G](?:b|#)?-?\d)"\s*:\s*"data:audio\/[a-z0-9.+-]+;base64,([A-Za-z0-9+/=\s]+)"/g;
    let m;
    while ((m = re.exec(text))) {
      const midi = sfNoteMidi(m[1]);
      if (midi != null) out.push({ midi, b64: m[2] });
    }
    return out;
  }
  function sfB64(b64) {
    const s = atob(b64.replace(/\s+/g, ""));
    const u = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
    return u.buffer;
  }
  function sfDecodeOne(ctx, ab) {
    return new Promise((res, rej) => {
      const p = ctx.decodeAudioData(ab, res, rej);
      if (p && p.then) p.then(res, rej);
    });
  }
  function sfLoad(id) {
    if (id === "synth") return Promise.resolve(null);
    if (!sfBanks[id]) {
      sfBanks[id] = (async () => {
        const r = await fetch(SF_BASE + id + "-mp3.js");
        if (!r.ok) throw new Error("下載失敗（HTTP " + r.status + "）");
        const ents = sfParse(await r.text());
        if (!ents.length) throw new Error("音色檔格式不對");
        const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
        if (!sfDecCtx) sfDecCtx = new OAC(1, 1, 44100);
        const map = new Map();
        await Promise.all(ents.map(async (e) => {
          try { map.set(e.midi, await sfDecodeOne(sfDecCtx, sfB64(e.b64))); } catch (er) { /* 單一音壞掉就略過 */ }
        }));
        if (!map.size) throw new Error("音色解碼失敗");
        sfReady[id] = map;
        return map;
      })();
      sfBanks[id].catch(() => { delete sfBanks[id]; }); // 失敗了下次可以重試
    }
    return sfBanks[id];
  }
  // 挑最近的取樣，用 playbackRate 補差
  function sfPick(bank, midi) {
    if (!bank || !bank.size) return null;
    if (bank.has(midi)) return { buf: bank.get(midi), rate: 1 };
    let best = null, bd = 1e9;
    for (const k of bank.keys()) { const d = Math.abs(k - midi); if (d < bd) { bd = d; best = k; } }
    return { buf: bank.get(best), rate: Math.pow(2, (midi - best) / 12) };
  }
  // 取樣樂器：把 audio 事件（{midi,t,dur,vel?}）排進 ctx，回傳 master（與 scheduleSynth 相同用法）
  function scheduleSampled(ctx, dest, t0, spq, audio, q0, q1, bank, o) {
    o = o || {};
    const master = ctx.createGain();
    master.gain.value = o.gain == null ? 0.8 : o.gain;
    master.connect(dest);
    const rel = o.release || 0.15, tr = o.transpose || 0;
    audio.forEach((e) => {
      if (e.t < q0 - 1e-6 || e.t >= q1 - 1e-6) return;
      const pk = sfPick(bank, e.midi + tr);
      if (!pk) return;
      const st = t0 + e.t * spq;
      const du = Math.max(0.06, Math.min(e.dur, q1 - e.t) * spq * (o.legato || 0.96));
      const src = ctx.createBufferSource();
      src.buffer = pk.buf;
      src.playbackRate.value = pk.rate;
      const natural = pk.buf.duration / pk.rate;
      if (o.sustain && natural < du + rel + 0.05) {
        // 長音：循環取樣中段（midi-js 的取樣沒有循環點，取中間比較穩定的一段）
        src.loop = true;
        src.loopStart = pk.buf.duration * 0.35;
        src.loopEnd = pk.buf.duration * 0.75;
      }
      const v = e.vel == null ? 1 : e.vel;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, st);
      g.gain.linearRampToValueAtTime(v, st + 0.006);
      g.gain.setValueAtTime(v, st + du);
      g.gain.exponentialRampToValueAtTime(0.0005, st + du + rel);
      src.connect(g); g.connect(master);
      src.start(st);
      src.stop(st + du + rel + 0.02);
    });
    return master;
  }
  // 依音色排旋律：取樣已下載好就用取樣，否則用原本的電子音
  function scheduleVoice(ctx, dest, t0, spq, audio, q0, q1, o) {
    o = o || {};
    const v = sfInfo(o.voice || sfVoice);
    const bank = sfReady[v.id];
    const tr = o.transpose || 0;
    if (!bank) {
      const a = tr ? audio.map((e) => Object.assign({}, e, { midi: e.midi + tr })) : audio;
      const m = scheduleSynth(ctx, dest, t0, spq, a, q0, q1);
      if (o.synthGain != null) m.gain.value = o.synthGain;
      return m;
    }
    return scheduleSampled(ctx, dest, t0, spq, audio, q0, q1, bank, { sustain: v.sustain, release: v.release, gain: o.gain, transpose: tr });
  }
  // 節拍器的「喀」聲
  function scheduleClick(ctx, dest, st, accent) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = "sine";
    o.frequency.value = accent ? 1760 : 1175;
    g.gain.setValueAtTime(0, st);
    g.gain.linearRampToValueAtTime(accent ? 0.5 : 0.32, st + 0.002);
    g.gain.exponentialRampToValueAtTime(0.001, st + 0.07);
    o.connect(g); g.connect(dest);
    o.start(st); o.stop(st + 0.09);
  }
  // 一拍幾個四分音符（6/8、9/8、12/8 用附點四分音符當一拍）
  function beatQ(beats, beatType) {
    return beatType === 8 && beats % 3 === 0 && beats > 3 ? 1.5 : 4 / beatType;
  }

  // ===== 和弦記號（MusicXML <harmony>）=====
  const HK = {
    major: [0, 4, 7], minor: [0, 3, 7], augmented: [0, 4, 8], diminished: [0, 3, 6],
    dominant: [0, 4, 7, 10], "major-seventh": [0, 4, 7, 11], "minor-seventh": [0, 3, 7, 10],
    "diminished-seventh": [0, 3, 6, 9], "augmented-seventh": [0, 4, 8, 10], "half-diminished": [0, 3, 6, 10],
    "major-minor": [0, 3, 7, 11], "major-sixth": [0, 4, 7, 9], "minor-sixth": [0, 3, 7, 9],
    "dominant-ninth": [0, 4, 7, 10, 14], "major-ninth": [0, 4, 7, 11, 14], "minor-ninth": [0, 3, 7, 10, 14],
    "dominant-11th": [0, 7, 10, 14, 17], "major-11th": [0, 4, 7, 11, 14], "minor-11th": [0, 3, 7, 10, 14],
    "dominant-13th": [0, 4, 7, 10, 14], "major-13th": [0, 4, 7, 11, 14], "minor-13th": [0, 3, 7, 10, 14],
    "suspended-second": [0, 2, 7], "suspended-fourth": [0, 5, 7], power: [0, 7], pedal: [0],
    Neapolitan: [0, 4, 7], Italian: [0, 4, 10], French: [0, 4, 6, 10], German: [0, 4, 7, 10], Tristan: [0, 3, 6, 10],
  };
  const DEG_SEMI = { 1: 0, 2: 2, 3: 4, 4: 5, 5: 7, 6: 9, 7: 10, 9: 14, 11: 17, 13: 21 };
  const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  function harmonyChord(h) {
    const kt = (h.querySelector("kind") || { textContent: "major" }).textContent.trim() || "major";
    if (kt === "none") return { nc: true };
    const rs = h.querySelector("root > root-step");
    if (!rs) return null;
    const ra = h.querySelector("root > root-alter");
    const root = (PC[rs.textContent.trim()] + (ra ? Math.round(parseFloat(ra.textContent)) : 0) + 12) % 12;
    let iv = (HK[kt] || HK.major).slice();
    h.querySelectorAll("degree").forEach((d) => {
      const val = parseInt((d.querySelector("degree-value") || {}).textContent);
      const alt = Math.round(parseFloat((d.querySelector("degree-alter") || { textContent: "0" }).textContent) || 0);
      const typ = ((d.querySelector("degree-type") || {}).textContent || "").trim();
      if (!(val in DEG_SEMI)) return;
      const s = DEG_SEMI[val];
      if (typ === "add") iv.push(s + alt);
      else if (typ === "subtract") iv = iv.filter((x) => x % 12 !== s % 12 && !(val === 7 && x === 11));
      else if (typ === "alter") { iv = iv.filter((x) => x % 12 !== s % 12); iv.push(s + alt); }
    });
    const bs = h.querySelector("bass > bass-step");
    const ba = h.querySelector("bass > bass-alter");
    const bass = bs ? (PC[bs.textContent.trim()] + (ba ? Math.round(parseFloat(ba.textContent)) : 0) + 12) % 12 : root;
    return { root, iv, bass };
  }
  // 找出整份譜的和弦記號：[{t（四分音符）, chord}]；measures 要先跑過 timeline()（有 q0）
  function harmonyTrack(doc, measures) {
    const parts = [...doc.querySelectorAll("part")];
    const part = parts.find((p) => p.querySelector("harmony"));
    if (!part) return [];
    const out = [];
    let div = 1;
    [...part.children].filter((c) => c.tagName === "measure").forEach((m, i) => {
      if (!measures[i]) return;
      let t = 0;
      for (const el of m.children) {
        if (el.tagName === "attributes") { const d = el.querySelector("divisions"); if (d) div = parseFloat(d.textContent) || div; continue; }
        const dur = () => parseFloat((el.querySelector("duration") || { textContent: "0" }).textContent) / div;
        if (el.tagName === "backup") { t -= dur(); continue; }
        if (el.tagName === "forward") { t += dur(); continue; }
        if (el.tagName === "note") { if (!el.querySelector("chord") && !el.querySelector("grace")) t += dur(); continue; }
        if (el.tagName !== "harmony") continue;
        const ch = harmonyChord(el);
        if (!ch) continue;
        const off = el.querySelector(":scope > offset");
        out.push({ t: measures[i].q0 + Math.max(0, t + (off ? parseFloat(off.textContent) / div : 0)), chord: ch });
      }
    });
    out.sort((a, b) => a.t - b.t);
    // 同一時間點只留最後一個
    return out.filter((h, i) => !(out[i + 1] && Math.abs(out[i + 1].t - h.t) < 1e-6));
  }
  // 和弦 → 伴奏事件：每次換和弦、和弦跨小節時在小節頭再彈一次；和弦在 F3～E4，貝斯在 C2～B2
  function chordAudio(track, measures, total) {
    const chords = [], bass = [];
    const bars = measures.map((m) => m.q0);
    track.forEach((h, i) => {
      if (h.chord.nc) return;
      const end = i + 1 < track.length ? track[i + 1].t : total;
      if (end <= h.t + 1e-6) return;
      const hits = [h.t, ...bars.filter((b) => b > h.t + 1e-6 && b < end - 1e-6)];
      const pcs = [...new Set(h.chord.iv.map((x) => (h.chord.root + x) % 12))];
      const voicing = pcs.map((pc) => 53 + ((pc - 53) % 12 + 12) % 12).sort((a, b) => a - b);
      const bm = 36 + ((h.chord.bass - 36) % 12 + 12) % 12;
      hits.forEach((st, k) => {
        const en = k + 1 < hits.length ? hits[k + 1] : end;
        voicing.forEach((mi) => chords.push({ midi: mi, t: st, dur: en - st, vel: 0.55 }));
        bass.push({ midi: bm, t: st, dur: en - st, vel: 0.9 });
      });
    });
    return { chords, bass };
  }
  // 讓最大音量落在 0.9
  function normalizeBuf(buf, target) {
    let pk = 0;
    for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < d.length; i++) { const a = Math.abs(d[i]); if (a > pk) pk = a; } }
    if (pk < 1e-5) return 0;
    const k = (target || 0.9) / pk;
    for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] *= k; }
    return pk;
  }
  // 產生伴奏：cfg = { voice, melody, transpose, countIn, metro, chords, chordVoice }
  async function renderBacking(cfg) {
    const t = timeline(), sp = playSpq(), sr = 44100;
    const { info, measures } = parsed;
    const bq = beatQ(info.beats, info.beatType);
    const barLen = (info.beats * 4) / info.beatType;
    const pre = cfg.countIn ? barLen : 0;
    const lead = 0.15;
    const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const oc = new OAC(1, Math.ceil(sr * (lead + (pre + t.total) * sp + 2)), sr);
    const out = oc.createGain();
    out.connect(oc.destination);
    const t0 = lead + pre * sp; // q=0 的時間
    if (cfg.countIn) for (let q = 0, k = 0; q < barLen - 1e-6; q += bq, k++) scheduleClick(oc, out, lead + q * sp, k === 0);
    if (cfg.metro) {
      measures.forEach((m, i) => {
        const end = i + 1 < measures.length ? measures[i + 1].q0 : t.total;
        for (let q = m.q0, k = 0; q < end - 1e-6; q += bq, k++) scheduleClick(oc, out, t0 + q * sp, k === 0);
      });
    }
    if (cfg.melody) scheduleVoice(oc, out, t0, sp, t.audio, 0, t.total, { voice: cfg.voice, transpose: cfg.transpose, gain: 0.85 });
    if (cfg.chords) {
      const ca = chordAudio(harmonyTrack(parsed.doc, measures), measures, t.total);
      const cv = sfInfo(cfg.chordVoice);
      scheduleVoice(oc, out, t0, sp, ca.chords, 0, t.total, { voice: cv.id, transpose: cfg.transpose, gain: 0.45, synthGain: 0.12 });
      const bassVoice = cv.id === "synth" ? "synth" : sfReady[SF_BASS.id] ? SF_BASS.id : cv.id;
      scheduleVoice(oc, out, t0, sp, ca.bass, 0, t.total, { voice: bassVoice, transpose: cfg.transpose, gain: 0.7, synthGain: 0.22 });
    }
    const buf = await oc.startRendering();
    normalizeBuf(buf, 0.9);
    return buf;
  }

  // ---- 以下是畫面（UI）----
  let sfVoice = sfInfo(store.get("sfVoice")).id;
  let sfToastTimer = 0;
  function sfToast(msg, ms) {
    const el = $("sfToast");
    clearTimeout(sfToastTimer);
    if (!msg) { el.hidden = true; return; }
    el.textContent = msg;
    el.hidden = false;
    if (ms) sfToastTimer = setTimeout(() => { el.hidden = true; }, ms);
  }
  function sfFillSelect(sel, list, val) {
    sel.innerHTML = "";
    list.forEach((v) => { const o = document.createElement("option"); o.value = v.id; o.textContent = v.zh; sel.appendChild(o); });
    sel.value = val;
  }
  function sfSyncSelects() { ["voice", "voice2", "bkVoice"].forEach((id) => { if ($(id)) $(id).value = sfVoice; }); }
  // 確保音色已下載；失敗就退回電子音（quiet：成功時不另外提示）
  async function sfEnsure(id, quiet) {
    if (id === "synth" || sfReady[id]) return true;
    const v = sfInfo(id);
    sfToast(`⏳ 正在下載「${v.zh}」音色…（第一次約 1～2 MB）`);
    try {
      await sfLoad(id);
      sfToast(quiet ? "" : `✓「${v.zh}」音色好了`, 2500);
      return true;
    } catch (e) {
      if (sfVoice === id) { sfVoice = "synth"; store.set("sfVoice", sfVoice); sfSyncSelects(); }
      sfToast(`「${v.zh}」音色下載失敗（可能沒有網路），先改用電子音。`, 6000);
      return false;
    }
  }
  function sfSetVoice(id) {
    sfVoice = sfInfo(id).id;
    store.set("sfVoice", sfVoice);
    sfSyncSelects();
    if (playing) stopPlay();
    sfEnsure(sfVoice);
  }
  let sfWaiting = false;
  // 播放前先等音色下載好
  async function sfThenPlay(fn) {
    if (sfWaiting) return;
    if (sfVoice !== "synth" && !sfReady[sfVoice]) {
      sfWaiting = true;
      try { await sfEnsure(sfVoice, true); } finally { sfWaiting = false; }
    }
    fn();
  }
  sfFillSelect($("voice"), SF_VOICES, sfVoice);
  sfFillSelect($("voice2"), SF_VOICES, sfVoice);
  ["voice", "voice2"].forEach((id) => $(id).addEventListener("change", () => sfSetVoice($(id).value)));
  if (sfVoice !== "synth") sfLoad(sfVoice).catch(() => {}); // 背景先下載上次選的音色

  // ===== 🎧 伴奏檔對話框 =====
  const BK_CHORD_VOICES = ["acoustic_grand_piano", "string_ensemble_1", "electric_piano_1", "acoustic_guitar_nylon", "synth"].map(sfInfo);
  let bkOpt = { melody: true, transpose: 0, countIn: 1, metro: false, chords: true, chordVoice: "acoustic_grand_piano" };
  try { Object.assign(bkOpt, JSON.parse(store.get("bkOpts") || "{}")); } catch (e) {}
  sfFillSelect($("bkVoice"), SF_VOICES, sfVoice);
  sfFillSelect($("bkChordVoice"), BK_CHORD_VOICES, sfInfo(bkOpt.chordVoice).id);
  (() => {
    const s = $("bkKey");
    for (let k = -6; k <= 6; k++) {
      const o = document.createElement("option");
      o.value = k;
      o.textContent = k === 0 ? "0（原調）" : k > 0 ? `+${k}（升 ${k} 個半音）` : `${k}（降 ${-k} 個半音）`;
      s.appendChild(o);
    }
  })();
  const BK_KEYS = ["C", "D♭", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];
  function bkKeyName(semi) {
    // 原調主音（大調用調號，小調用關係小調）往上 semi 個半音
    const f = parsed.info.fifths, minor = parsed.info.minor;
    const pc = (((f * 7) % 12) + 12 + (minor ? 9 : 0) + semi) % 12;
    return BK_KEYS[(pc + 1200) % 12] + (minor ? " 小調" : " 大調");
  }
  function bkHasHarmony() { return !!(parsed && parsed.doc.querySelector("part harmony")); }
  function bkUpdate() {
    if (!parsed) return;
    const has = bkHasHarmony();
    $("bkChord").disabled = !has;
    $("bkChordVoice").disabled = !has || !$("bkChord").checked;
    $("bkChordHint").textContent = has ? "依譜上的和弦記號，加鋼琴／弦樂和弦與低音。" : "這份譜沒有和弦記號（MusicXML 的 <harmony>），不能加和弦伴奏。";
    const tr = parseInt($("bkKey").value) || 0;
    $("bkKeyHint").textContent = tr ? `聽起來：${bkKeyName(0)} → ${bkKeyName(tr)}（只改音檔，譜不變）` : `原調：${bkKeyName(0)}`;
    const t = timeline();
    const spd = parseFloat($("speed").value) || 100;
    const pre = $("bkCount").value === "1" ? (parsed.info.beats * 4) / parsed.info.beatType : 0;
    const sec = Math.round((t.total + pre) * playSpq() + 2);
    $("bkSpeedV").textContent = `${spd}%（♩=${Math.round((parsed.info.tempo || 90) * spd / 100)}）`;
    $("bkLen").textContent = `長度約 ${Math.floor(sec / 60)} 分 ${sec % 60} 秒。`;
    const anything = $("bkMel").checked || $("bkMetro").checked || (has && $("bkChord").checked);
    $("bkGo").disabled = !anything;
    const warn = "旋律、節拍器、和弦伴奏至少要選一樣。";
    if (!anything) $("bkMsg").textContent = warn;
    else if ($("bkMsg").textContent === warn) $("bkMsg").textContent = "";
  }
  function bkSave() {
    bkOpt = {
      melody: $("bkMel").checked, transpose: parseInt($("bkKey").value) || 0, countIn: $("bkCount").value === "1" ? 1 : 0,
      metro: $("bkMetro").checked, chords: $("bkChord").checked, chordVoice: $("bkChordVoice").value,
    };
    store.set("bkOpts", JSON.stringify(bkOpt));
  }
  function bkOpen() {
    if (!parsed) return;
    if (playing) stopPlay();
    document.querySelectorAll("details.menu[open]").forEach((d) => d.removeAttribute("open"));
    $("bkVoice").value = sfVoice;
    $("bkMel").checked = bkOpt.melody;
    $("bkKey").value = String(bkOpt.transpose);
    $("bkCount").value = String(bkOpt.countIn);
    $("bkMetro").checked = bkOpt.metro;
    $("bkChord").checked = bkOpt.chords;
    $("bkChordVoice").value = sfInfo(bkOpt.chordVoice).id;
    $("bkSpeed").value = $("speed").value;
    $("bkMsg").textContent = "";
    $("bkProg").hidden = true;
    $("bkDlg").hidden = false;
    bkUpdate();
  }
  async function bkGo() {
    if (!parsed) return;
    bkSave();
    const cfg = Object.assign({}, bkOpt, { voice: sfVoice });
    if (!bkHasHarmony()) cfg.chords = false;
    const btn = $("bkGo");
    btn.disabled = true;
    $("bkProg").hidden = false;
    const notes = [];
    try {
      const need = [];
      if (cfg.melody && cfg.voice !== "synth") need.push(cfg.voice);
      if (cfg.chords && cfg.chordVoice !== "synth") need.push(cfg.chordVoice, SF_BASS.id);
      for (const id of [...new Set(need)]) {
        if (sfReady[id]) continue;
        $("bkMsg").textContent = `⏳ 下載「${sfInfo(id).zh}」音色中…`;
        try { await sfLoad(id); } catch (e) {
          if (id === SF_BASS.id) continue; // 沒有貝斯就用和弦的音色彈低音
          notes.push(`「${sfInfo(id).zh}」下載失敗，改用電子音`);
          if (id === cfg.voice && cfg.melody) { cfg.voice = "synth"; if (sfVoice === id) { sfVoice = "synth"; store.set("sfVoice", "synth"); sfSyncSelects(); } }
          if (id === cfg.chordVoice) cfg.chordVoice = "synth";
        }
      }
      $("bkMsg").textContent = "⏳ 產生音檔中…（長的曲子要等幾秒）";
      const buf = await renderBacking(cfg);
      const tag = (cfg.transpose ? `_${cfg.transpose > 0 ? "+" : ""}${cfg.transpose}` : "");
      downloadBlob(`${fileBase()}_伴奏${tag}.wav`, encodeWav(buf), "audio/wav");
      $("bkMsg").textContent = "✓ 已下載" + (notes.length ? "。注意：" + notes.join("；") + "。" : "。");
    } catch (e) {
      $("bkMsg").textContent = "產生失敗：" + e.message;
    } finally {
      btn.disabled = false;
      $("bkProg").hidden = true;
      bkUpdate();
    }
  }
  $("dlBacking").addEventListener("click", bkOpen);
  $("bkGo").addEventListener("click", bkGo);
  $("bkClose").addEventListener("click", () => { $("bkDlg").hidden = true; });
  $("bkDlg").addEventListener("click", (e) => { if (e.target === $("bkDlg")) $("bkDlg").hidden = true; });
  $("bkVoice").addEventListener("change", () => sfSetVoice($("bkVoice").value));
  ["bkMel", "bkKey", "bkCount", "bkMetro", "bkChord", "bkChordVoice"].forEach((id) => $(id).addEventListener("change", () => { bkSave(); bkUpdate(); }));
  $("bkSpeed").addEventListener("input", () => {
    $("speed").value = $("bkSpeed").value;
    $("speed").dispatchEvent(new Event("input"));
    bkUpdate();
  });
