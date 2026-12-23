  // ---------- 🎯 挑戰練習、🔊 WAV 匯出、🎬 直式短影片 ----------
  const pxInt = (id, d) => { const v = parseInt($(id).value); return isNaN(v) ? d : v; };
  const pxClamp = (v, a, b) => Math.max(a, Math.min(b, v));
  // 讀取範圍輸入框（1 起算，含頭尾），超出時修正
  function pxRangeOf(fromId, toId) {
    const n = parsed ? parsed.measures.length : 1;
    let a = pxClamp(pxInt(fromId, 1), 1, n), b = pxClamp(pxInt(toId, n), 1, n);
    if (b < a) [a, b] = [b, a];
    return [a, b];
  }
  // 第 a～b 小節（1 起算）在時間軸上的起訖（四分音符）
  function pxQRange(a, b) {
    const t = timeline();
    const ms = parsed.measures;
    return [ms[a - 1].q0, b < ms.length ? ms[b].q0 : t.total];
  }

  // ===== 挑戰練習 =====
  let pxCover = store.get("pxCover") || "none";
  let pxRevealed = new Set(), pxDoc = null, pxPlaying = false;
  function pxSyncSeg() {
    document.querySelectorAll("#pxCoverSeg [data-cv]").forEach((b) => b.classList.toggle("on", b.dataset.cv === pxCover));
  }
  function pxUpdateCount() {
    if (!parsed) { $("pxCount").textContent = ""; return; }
    const [a, b] = pxRangeOf("pxFrom", "pxTo");
    $("pxCount").textContent = `共 ${b - a + 1} 小節（全曲 ${parsed.measures.length} 小節）`;
  }
  // render() 畫完後呼叫：在範圍內的小節蓋上遮罩
  function pxAfterRender() {
    if (!parsed) return;
    if (parsed.measures.length !== pxDoc) {
      // 換了一首曲子（小節數不同）：範圍重設為前 16 小節
      pxDoc = parsed.measures.length;
      pxRevealed = new Set();
      $("pxFrom").value = 1;
      $("pxTo").value = Math.min(16, parsed.measures.length);
      $("pxFrom").max = $("pxTo").max = parsed.measures.length;
    }
    pxUpdateCount();
    if (pxCover === "none") return;
    const [a, b] = pxRangeOf("pxFrom", "pxTo");
    for (let i = a - 1; i <= b - 1; i++) {
      if (pxRevealed.has(i)) continue;
      const g0 = parsed.measures[i].geo;
      if (!g0) continue;
      const boxes = [];
      if ((pxCover === "jp" || pxCover === "all")) boxes.push([g0.jy0, g0.jy1]);
      if ((pxCover === "staff" || pxCover === "all") && g0.staff) boxes.push([g0.sy0, g0.sy1]);
      if (!boxes.length) continue;
      const g = svgEl(g0.svg, "g", { class: "px-cover", "data-m": i });
      const x0 = g0.x0 + 2, w = Math.max(10, g0.x1 - g0.x0 - 4);
      boxes.forEach(([y0, y1]) => {
        svgEl(g, "rect", { x: x0, y: y0, width: w, height: Math.max(8, y1 - y0), rx: 6, fill: "#f4f7fb", stroke: "#9db3cf", "stroke-width": 1, "stroke-dasharray": "4 3" });
        svgEl(g, "text", { x: x0 + w / 2, y: (y0 + y1) / 2 + 6, "text-anchor": "middle", "font-size": 16, fill: "#7d93b0", "font-family": "sans-serif" }, "?");
      });
      const title = document.createElementNS(SVGNS, "title");
      title.textContent = `第 ${i + 1} 小節：點一下揭曉`;
      g.appendChild(title);
      g.addEventListener("click", (e) => { e.stopPropagation(); e.preventDefault(); pxRevealed.add(i); g.remove(); });
      g.addEventListener("pointerdown", (e) => e.stopPropagation());
    }
  }
  function pxOnStop() {
    pxPlaying = false;
    $("pxPlay").textContent = "▶ 播放這段";
    onPlayTick = null;
  }
  document.querySelectorAll("#pxCoverSeg [data-cv]").forEach((b) => b.addEventListener("click", () => {
    pxCover = b.dataset.cv;
    store.set("pxCover", pxCover);
    pxRevealed = new Set();
    pxSyncSeg();
    render();
  }));
  pxSyncSeg();
  ["pxFrom", "pxTo"].forEach((id) => $(id).addEventListener("change", () => {
    const [a, b] = pxRangeOf("pxFrom", "pxTo");
    $("pxFrom").value = a; $("pxTo").value = b;
    pxRevealed = new Set();
    render();
  }));
  $("pxReveal").addEventListener("click", () => {
    if (!parsed) return;
    parsed.measures.forEach((m, i) => pxRevealed.add(i));
    document.querySelectorAll(".px-cover").forEach((g) => g.remove());
  });
  $("pxRecover").addEventListener("click", () => {
    pxRevealed = new Set();
    if (pxCover === "none") { pxCover = "jp"; store.set("pxCover", pxCover); pxSyncSeg(); }
    render();
  });
  $("pxPlay").addEventListener("click", () => {
    if (!parsed) return;
    if (playing && pxPlaying) { stopPlay(); return; }
    sfThenPlay(() => {
      const [a, b] = pxRangeOf("pxFrom", "pxTo");
      const [q0, q1] = pxQRange(a, b);
      startPlay(q0, q1, $("pxLoop").checked);
      pxPlaying = true;
      $("pxPlay").textContent = "■ 停止";
    });
  });

  // 截出第 a～b 小節成一份新的 MusicXML（保留開頭的調號、拍號、譜號、速度）
  function excerptXml(a, b) {
    const doc = parsed.doc.cloneNode(true);
    const ORDER = ["divisions", "key", "time", "staves", "part-symbol", "instruments", "clef"];
    doc.querySelectorAll("part").forEach((part) => {
      const ms = [...part.children].filter((e) => e.tagName === "measure");
      const carry = new Map();
      let tempoDir = null;
      ms.forEach((m, i) => {
        if (i < a - 1) {
          m.querySelectorAll(":scope > attributes > *").forEach((c) => carry.set(c.tagName + "#" + (c.getAttribute("number") || ""), c.cloneNode(true)));
          m.querySelectorAll(":scope > direction").forEach((d) => { if (d.querySelector("sound[tempo]")) tempoDir = d.cloneNode(true); });
          m.querySelectorAll(":scope > sound[tempo]").forEach((d) => { tempoDir = d.cloneNode(true); });
        }
      });
      const first = ms[a - 1];
      if (first && carry.size) {
        let at = first.querySelector(":scope > attributes");
        if (!at) { at = doc.createElementNS(first.namespaceURI, "attributes"); first.insertBefore(at, first.firstChild); }
        [...at.children].forEach((c) => carry.set(c.tagName + "#" + (c.getAttribute("number") || ""), c));
        const all = [...carry.values()];
        while (at.firstChild) at.removeChild(at.firstChild);
        all.sort((x, y) => {
          const ix = ORDER.indexOf(x.tagName), iy = ORDER.indexOf(y.tagName);
          return (ix < 0 ? 99 : ix) - (iy < 0 ? 99 : iy);
        }).forEach((c) => at.appendChild(c));
      }
      if (first && tempoDir && !first.querySelector("sound[tempo]")) {
        const at = first.querySelector(":scope > attributes");
        first.insertBefore(tempoDir, at ? at.nextSibling : first.firstChild);
      }
      ms.forEach((m, i) => { if (i < a - 1 || i > b - 1) m.remove(); });
      [...part.children].filter((e) => e.tagName === "measure").forEach((m, i) => {
        m.setAttribute("number", String(i + 1));
        m.removeAttribute("implicit");
        // 最後一小節補上終止線
        m.querySelectorAll(":scope > print").forEach((p) => { p.removeAttribute("new-system"); p.removeAttribute("new-page"); });
      });
    });
    const wt = doc.querySelector("work > work-title") || doc.querySelector("movement-title");
    const suffix = `（第 ${a}–${b} 小節）`;
    if (wt) wt.textContent = (wt.textContent || "") + suffix;
    return new XMLSerializer().serializeToString(doc);
  }
  $("pxDl").addEventListener("click", () => {
    if (!parsed) return;
    const [a, b] = pxRangeOf("pxFrom", "pxTo");
    downloadBlob(`${fileBase()}_第${a}-${b}小節.musicxml`, excerptXml(a, b), "application/vnd.recordare.musicxml+xml");
  });

  // ===== 🔊 WAV 匯出 =====
  function encodeWav(buf) {
    const ch = buf.numberOfChannels, sr = buf.sampleRate, n = buf.length;
    const dv = new DataView(new ArrayBuffer(44 + n * ch * 2));
    const ws = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
    ws(0, "RIFF"); dv.setUint32(4, 36 + n * ch * 2, true); ws(8, "WAVE"); ws(12, "fmt ");
    dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, ch, true);
    dv.setUint32(24, sr, true); dv.setUint32(28, sr * ch * 2, true); dv.setUint16(32, ch * 2, true); dv.setUint16(34, 16, true);
    ws(36, "data"); dv.setUint32(40, n * ch * 2, true);
    const data = [];
    for (let c = 0; c < ch; c++) data.push(buf.getChannelData(c));
    let o = 44;
    for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) {
      const v = Math.max(-1, Math.min(1, data[c][i]));
      dv.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true); o += 2;
    }
    return dv.buffer;
  }
  $("dlWav").addEventListener("click", async () => {
    if (!parsed) return;
    const btn = $("dlWav");
    const label = btn.textContent;
    btn.disabled = true; btn.textContent = "🔊 產生中…";
    try {
      await sfEnsure(sfVoice, true);
      const t = timeline(), sp = playSpq(), sr = 44100;
      const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      const oc = new OAC(1, Math.ceil(sr * (t.total * sp + 1)), sr);
      scheduleVoice(oc, oc.destination, 0.1, sp, t.audio, 0, t.total);
      const buf = await oc.startRendering();
      if (sfVoice !== "synth") normalizeBuf(buf, 0.9);
      downloadBlob(fileBase() + ".wav", encodeWav(buf), "audio/wav");
    } catch (e) {
      $("err").textContent = "WAV 匯出失敗：" + e.message;
    } finally {
      btn.disabled = false; btn.textContent = label;
    }
  });

  // ===== 🎬 直式短影片 =====
  const VW = 1080, VH = 1920, V_TOP = 290, V_BOT = 1580, V_SC = 2.3; // 放大後左右跟著游標捲動
  let vid = null; // { rows:[{svg,img,h,y}], rec, ac, raf, chunks, url, ext }
  const vidMime = () => ["video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"]
    .find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m)) || "";
  function svgToImg(svg) {
    return new Promise((res, rej) => {
      const vb = svg.getAttribute("viewBox").split(/\s+/).map(Number);
      const c = svg.cloneNode(true);
      c.querySelectorAll(".px-cover").forEach((x) => x.remove());
      c.querySelectorAll("rect.nh").forEach((x) => x.setAttribute("fill", "none"));
      c.setAttribute("xmlns", SVGNS);
      c.setAttribute("width", vb[2] * 3); c.setAttribute("height", vb[3] * 3);
      c.removeAttribute("style");
      const img = new Image();
      const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(c)], { type: "image/svg+xml" }));
      img.onload = () => { URL.revokeObjectURL(url); res({ img, w: vb[2], h: vb[3] }); };
      img.onerror = () => { URL.revokeObjectURL(url); rej(new Error("樂譜轉圖失敗")); };
      img.src = url;
    });
  }
  async function vidPrepare() {
    const svgs = [...$("sheet").querySelectorAll(".row > svg")];
    const rows = [];
    let y = 0;
    for (const svg of svgs) {
      const r = await svgToImg(svg);
      rows.push({ svg, img: r.img, h: r.h * V_SC, y });
      y += r.h * V_SC + 10;
    }
    return rows;
  }
  function vidLabel(n) {
    if (!n || !n.lab) return null;
    return n.lab;
  }
  let vidScroll = 0, vidPan = 0;
  function vidDraw(q, note, opts) {
    const cv = $("vidCv"), c = cv.getContext("2d");
    const F = "'Noto Sans TC','Noto Sans CJK TC','Microsoft JhengHei','PingFang TC',sans-serif";
    c.fillStyle = "#fff"; c.fillRect(0, 0, VW, VH);
    // 標題
    c.fillStyle = "#14202e"; c.textAlign = "center";
    c.font = `bold 68px ${F}`;
    const ttl = $("title").value.trim() || parsed.info.title || "（未命名）";
    c.fillText(ttl.length > 16 ? ttl.slice(0, 15) + "…" : ttl, VW / 2, 150);
    c.font = `36px ${F}`; c.fillStyle = "#5b6b80";
    const sub = keyName(parsed.info.fifths, parsed.info.minor) + `　${parsed.info.beats}/${parsed.info.beatType}` + (parsed.info.tempo ? `　♩=${Math.round(parsed.info.tempo * ((parseFloat($("speed").value) || 100) / 100))}` : "");
    c.fillText(sub, VW / 2, 215);
    // 樂譜：目前這一行捲到上方
    const rows = vid.rows;
    let ri = 0;
    const pn = note || (opts && opts.panNote);
    if (pn && pn.hl) { const s = pn.hl.ownerSVGElement; const k = rows.findIndex((r) => r.svg === s); if (k >= 0) ri = k; }
    else if (opts && opts.row != null) ri = opts.row;
    const target = rows.length ? rows[ri].y - 30 : 0;
    vidScroll = opts && opts.snap ? target : vidScroll + (target - vidScroll) * 0.18;
    // 左右：讓目前的音停在畫面左邊 40% 的位置
    const maxPan = Math.max(0, 760 * V_SC - VW);
    let px = 0;
    if (pn && pn.hl) px = (parseFloat(pn.hl.getAttribute("x")) + parseFloat(pn.hl.getAttribute("width")) / 2) * V_SC - VW * 0.4;
    else if (opts && opts.panX != null) px = opts.panX;
    px = pxClamp(px, 0, maxPan);
    vidPan = opts && opts.snap ? px : vidPan + (px - vidPan) * 0.12;
    c.save();
    c.beginPath(); c.rect(0, V_TOP, VW, V_BOT - V_TOP); c.clip();
    rows.forEach((r) => {
      const y = V_TOP + r.y - vidScroll;
      if (y > V_BOT || y + r.h < V_TOP) return;
      c.drawImage(r.img, -vidPan, y, 760 * V_SC, r.h);
    });
    if (note && note.hl) {
      const row = rows[ri];
      const hx = parseFloat(note.hl.getAttribute("x")), hy = parseFloat(note.hl.getAttribute("y"));
      const hw = parseFloat(note.hl.getAttribute("width")), hh = parseFloat(note.hl.getAttribute("height"));
      c.fillStyle = "rgba(255,193,7,0.38)";
      const y = V_TOP + row.y - vidScroll;
      const rr = 10, X = -vidPan + hx * V_SC, Y = y + hy * V_SC, Wd = hw * V_SC, Hh = hh * V_SC;
      c.beginPath();
      if (c.roundRect) c.roundRect(X, Y, Wd, Hh, rr); else c.rect(X, Y, Wd, Hh);
      c.fill();
    }
    c.restore();
    // 上下淡出
    const fade = (y0, y1) => { const gr = c.createLinearGradient(0, y0, 0, y1); gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(1, "rgba(255,255,255,0)"); c.fillStyle = gr; c.fillRect(0, Math.min(y0, y1), VW, Math.abs(y1 - y0)); };
    fade(V_TOP, V_TOP + 20); fade(V_BOT, V_BOT - 60);
    // 目前的音（大字）
    const lab = vidLabel(note);
    c.fillStyle = "#1f6feb"; c.textAlign = "center";
    if (lab) {
      const txt = lab.acc + lab.text;
      c.font = `bold 170px ${F}`;
      const by = 1760;
      c.fillText(txt, VW / 2, by);
      const tw = c.measureText(lab.text).width, cx = VW / 2 + (lab.acc ? c.measureText(lab.acc).width / 2 : 0);
      for (let i = 0; i < Math.abs(lab.oct); i++) {
        c.beginPath();
        const dy = lab.oct > 0 ? by - 150 - i * 30 : by + 32 + i * 30;
        c.arc(cx, dy, 11, 0, Math.PI * 2); c.fill();
      }
      void tw;
    }
    // 進度條與小節
    const p = opts && opts.p != null ? opts.p : 0;
    c.fillStyle = "#e5e9ef"; c.fillRect(80, 1858, VW - 160, 10);
    c.fillStyle = "#1f6feb"; c.fillRect(80, 1858, (VW - 160) * pxClamp(p, 0, 1), 10);
    c.font = `28px ${F}`; c.fillStyle = "#8a97a8"; c.textAlign = "left";
    if (note) { const mi = parsed.measures.findIndex((m) => m.notes.includes(note)); if (mi >= 0) c.fillText(`第 ${mi + 1} 小節`, 80, 1840); }
    c.textAlign = "right"; c.fillText("簡譜標註器", VW - 80, 1840);
  }
  function vidSetLen() {
    if (!parsed) return;
    const [a, b] = pxRangeOf("vidFrom", "vidTo");
    const [q0, q1] = pxQRange(a, b);
    const sec = Math.round((q1 - q0) * playSpq() + 2.5);
    $("vidLen").textContent = `影片長度約 ${Math.floor(sec / 60)} 分 ${sec % 60} 秒（照目前播放速度）` + (sec > 90 ? "。Instagram 限時動態每段 60 秒，可以縮小範圍。" : "");
  }
  async function vidOpen() {
    if (!parsed) return;
    stopPlay();
    document.querySelectorAll("details.menu[open]").forEach((d) => d.removeAttribute("open"));
    $("vidDlg").hidden = false;
    $("vidFrom").max = $("vidTo").max = parsed.measures.length;
    if (!vid || vid.doc !== parsed.measures.length) { $("vidFrom").value = 1; $("vidTo").value = parsed.measures.length; }
    $("vidGo").hidden = false; $("vidStop").hidden = true; $("vidSave").hidden = true;
    $("vidProg").style.width = "0";
    $("vidMsg").textContent = "會一邊播放一邊錄下畫面和聲音（1080×1920 直式），可以貼到 Instagram、Threads。錄影時請讓這個分頁保持在最前面，錄的時候會聽到聲音。";
    if (!vidMime()) { $("vidMsg").textContent = "這個瀏覽器不支援錄影，請改用電腦版 Chrome 或 Edge。"; $("vidGo").hidden = true; }
    vidSetLen();
    try {
      const old = vid && vid.url;
      vid = { rows: await vidPrepare(), doc: parsed.measures.length, url: old };
      const [a] = pxRangeOf("vidFrom", "vidTo");
      const m = parsed.measures[a - 1];
      vidDraw(0, null, { snap: true, panNote: m.notes.find((n) => !n.rest) || m.notes[0], row: Math.max(0, vid.rows.findIndex((r) => m.geo && r.svg === m.geo.svg)) });
    } catch (e) { $("vidMsg").textContent = "準備影片失敗：" + e.message; }
  }
  function vidFinish() {
    if (!vid) return;
    cancelAnimationFrame(vid.raf);
    if (vid.rec && vid.rec.state !== "inactive") vid.rec.stop();
    if (vid.ac) { const ac = vid.ac; vid.ac = null; setTimeout(() => { try { ac.close(); } catch (e) {} }, 300); }
  }
  async function vidStart() {
    if (!vid || !vid.rows) return;
    await sfEnsure(sfVoice, true);
    const [a, b] = pxRangeOf("vidFrom", "vidTo");
    $("vidFrom").value = a; $("vidTo").value = b;
    const [q0, q1] = pxQRange(a, b);
    const t = timeline(), sp = playSpq();
    const ac = new (window.AudioContext || window.webkitAudioContext)();
    const dest = ac.createMediaStreamDestination();
    const cv = $("vidCv");
    const stream = cv.captureStream(30);
    dest.stream.getAudioTracks().forEach((tr) => stream.addTrack(tr));
    const mime = vidMime();
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6000000 });
    const chunks = [];
    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    rec.onstop = () => {
      if (vid.url) URL.revokeObjectURL(vid.url);
      const type = mime.split(";")[0];
      vid.url = URL.createObjectURL(new Blob(chunks, { type }));
      vid.ext = type === "video/mp4" ? "mp4" : "webm";
      $("vidGo").hidden = false; $("vidGo").textContent = "● 重錄"; $("vidStop").hidden = true; $("vidSave").hidden = false;
      $("vidMsg").textContent = "錄好了。按「下載影片」存檔" + (vid.ext === "webm" ? "（WebM 格式；Instagram 若不收，可以先用剪映或線上轉檔轉成 MP4）。" : "（MP4）。");
    };
    vid.ac = ac; vid.rec = rec;
    $("vidGo").hidden = true; $("vidStop").hidden = false; $("vidSave").hidden = true;
    $("vidMsg").textContent = "錄影中…請讓這個分頁保持在最前面。";
    rec.start(500);
    const lead = 1.0;
    const tq0 = ac.currentTime + lead - q0 * sp; // q=0 的時間點
    const master = scheduleVoice(ac, dest, tq0, sp, t.audio, q0, q1);
    master.connect(ac.destination);
    tl = t;
    const endT = tq0 + q1 * sp + 1.5;
    const m = parsed.measures[a - 1];
    const firstRow = Math.max(0, vid.rows.findIndex((r) => m.geo && r.svg === m.geo.svg));
    const firstNote = m.notes.find((n) => !n.rest) || m.notes[0];
    let lastNote = firstNote;
    vidDraw(0, null, { snap: true, row: firstRow, panNote: firstNote, p: 0 });
    const loop = () => {
      if (!vid.ac) return;
      const now = ac.currentTime;
      const q = (now - tq0) / sp;
      const note = q >= q0 && q < q1 ? noteAtQ(q) : null;
      if (note) lastNote = note;
      const p = (q - q0) / (q1 - q0);
      vidDraw(q, note, { row: firstRow, p, panNote: lastNote });
      $("vidProg").style.width = pxClamp(p, 0, 1) * 100 + "%";
      if (now >= endT) { vidFinish(); return; }
      vid.raf = requestAnimationFrame(loop);
    };
    vid.raf = requestAnimationFrame(loop);
  }
  $("recVideo").addEventListener("click", vidOpen);
  $("vidGo").addEventListener("click", vidStart);
  $("vidStop").addEventListener("click", vidFinish);
  $("vidSave").addEventListener("click", () => {
    if (!vid || !vid.url) return;
    const a = document.createElement("a");
    a.href = vid.url; a.download = fileBase() + "." + (vid.ext || "webm");
    document.body.appendChild(a); a.click(); a.remove();
  });
  $("vidClose").addEventListener("click", () => { vidFinish(); $("vidDlg").hidden = true; });
  ["vidFrom", "vidTo"].forEach((id) => $(id).addEventListener("change", () => {
    vidSetLen();
    if (!vid || !vid.rows || vid.ac) return;
    const [a] = pxRangeOf("vidFrom", "vidTo");
    const m = parsed.measures[a - 1];
    vidDraw(0, null, { snap: true, panNote: m.notes.find((n) => !n.rest) || m.notes[0], row: Math.max(0, vid.rows.findIndex((r) => m.geo && r.svg === m.geo.svg)) });
  }));
  $("speed").addEventListener("input", () => { if (!$("vidDlg").hidden) vidSetLen(); });
