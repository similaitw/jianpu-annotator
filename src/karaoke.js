  // ===== 🎷 點歌練習（伴奏、變速、升降 Key、A-B 循環）=====
  // 內建伴奏讀自「薩克斯風點歌練習」網站（音檔只放在那個私人網站，不放進這個公開 repo）；
  // 自己加的音檔（例如 Colab 去人聲做好的伴奏）存在這台裝置瀏覽器的 IndexedDB，不上傳。
  const KA_DEFAULT_SRC = "https://simi-sax-practice.vercel.app";
  const KA_WORKLET = /* @@pitch-worklet */ "";
  const KA_TAG_ORDER = ["純伴奏", "伴奏", "導唱", ""];
  const kaFmt = (t) => { if (!isFinite(t) || t < 0) t = 0; const m = Math.floor(t / 60), s = Math.floor(t % 60); return m + ":" + String(s).padStart(2, "0"); };
  const kaEsc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const ka = { src: (store.get("kaSrc") || KA_DEFAULT_SRC).replace(/\/+$/, ""), seed: [], user: [], query: "", cur: null, speed: parseFloat(store.get("kaSpeed")) || 1, key: 0, a: null, b: null, loaded: false, loading: false, objUrl: null };
  const kaAudio = new Audio();
  kaAudio.preload = "metadata";
  kaAudio.crossOrigin = "anonymous"; // 升降 Key 要用 Web Audio 處理，跨網站音檔需要這個

  // ---- 自己加的音檔：IndexedDB ----
  let kaDbp = null;
  function kaDb() {
    if (kaDbp) return kaDbp;
    kaDbp = new Promise((res, rej) => {
      const r = indexedDB.open("jianpu-karaoke", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("songs", { keyPath: "id" });
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return kaDbp;
  }
  async function kaStore(mode) { return (await kaDb()).transaction("songs", mode || "readonly").objectStore("songs"); }
  const kaWrap = (req) => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });

  function kaMsg(t, bad) { const m = $("kaMsg"); m.textContent = t || ""; m.classList.toggle("bad", !!bad); }

  async function kaLoad() {
    if (ka.loading) return;
    ka.loading = true;
    kaMsg("讀取歌單中…");
    try { ka.user = await kaWrap((await kaStore()).getAll()); } catch (e) { ka.user = []; }
    try {
      const r = await fetch(ka.src + "/songs.json", { cache: "no-cache" });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const j = await r.json();
      ka.seed = (j.songs || []).map((s) => ({ ...s, url: ka.src + s.src, builtin: true }));
      kaMsg("");
    } catch (e) {
      ka.seed = [];
      kaMsg("讀不到點歌練習網站的歌單（" + e.message + "）。自己加的音檔還是可以用。", true);
    }
    ka.loaded = true; ka.loading = false;
    kaRender();
  }

  function kaAll() { return [...ka.seed, ...[...ka.user].sort((x, y) => x.added - y.added)]; }
  function kaGroups(list) {
    const m = new Map();
    list.forEach((s) => { if (!m.has(s.title)) m.set(s.title, []); m.get(s.title).push(s); });
    m.forEach((vs) => vs.sort((x, y) => { const ix = KA_TAG_ORDER.indexOf(x.tag || ""), iy = KA_TAG_ORDER.indexOf(y.tag || ""); return (ix < 0 ? 9 : ix) - (iy < 0 ? 9 : iy); }));
    return [...m.entries()];
  }
  function kaRender() {
    const q = ka.query.trim().toLowerCase();
    const list = kaAll().filter((s) => !q || s.title.toLowerCase().includes(q) || (s.tag || "").toLowerCase().includes(q));
    const box = $("kaList");
    if (!list.length) { box.innerHTML = `<div class="hint ka-empty">${ka.loaded ? (q ? "找不到這首歌" : "還沒有歌") : ""}</div>`; return; }
    box.innerHTML = kaGroups(list).map(([title, vs]) => `<div class="ka-row"><span class="ka-t">${kaEsc(title)}</span><span class="ka-vs">${vs.map((s) =>
      `<span class="ka-v"><button type="button" class="alt ka-pick${s.builtin ? "" : " ka-own"}${ka.cur && ka.cur.id === s.id ? " on" : ""}" data-ka="${kaEsc(s.id)}">${kaEsc(s.tag || (s.builtin ? "播放" : "我的"))}</button>${s.builtin ? "" : `<button type="button" class="alt ka-del" data-kadel="${kaEsc(s.id)}" title="從這台裝置刪除">×</button>`}</span>`).join("")}</span></div>`).join("");
  }
  $("kaList").addEventListener("click", async (e) => {
    const p = e.target.closest("[data-ka]");
    if (p) { const s = kaAll().find((x) => x.id === p.dataset.ka); if (s) kaPlaySong(s); return; }
    const d = e.target.closest("[data-kadel]");
    if (d) {
      if (!d.classList.contains("sure")) { d.classList.add("sure"); d.textContent = "刪除？"; setTimeout(() => { d.classList.remove("sure"); d.textContent = "×"; }, 3000); return; }
      try { await kaWrap((await kaStore("readwrite")).delete(d.dataset.kadel)); } catch (err) {}
      if (ka.cur && ka.cur.id === d.dataset.kadel) kaClose();
      ka.user = ka.user.filter((x) => x.id !== d.dataset.kadel);
      kaRender();
    }
  });
  $("kaSearch").addEventListener("input", (e) => { ka.query = e.target.value; kaRender(); });

  // 加入自己的音檔
  $("kaAddBtn").addEventListener("click", () => $("kaFile").click());
  $("kaFile").addEventListener("change", async (e) => {
    const files = [...e.target.files];
    e.target.value = "";
    let n = 0;
    for (const f of files) {
      if (!/^audio\//.test(f.type) && !/\.(mp3|m4a|wav|ogg|aac|flac)$/i.test(f.name)) continue;
      const base = f.name.replace(/\.[^.]+$/, "");
      const m = base.match(/^(.*?)[\s_\-（(]*(純伴奏|伴奏|導唱|no_vocals|instrumental)[)）]?$/i);
      const title = (m ? m[1] : base).trim() || base;
      const tag = m ? (/伴奏|no_vocals|instrumental/i.test(m[2]) ? "伴奏" : m[2]) : "我的";
      const s = { id: "u" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), title, tag, blob: f, added: Date.now() };
      try { await kaWrap((await kaStore("readwrite")).put(s)); ka.user.push(s); n++; }
      catch (err) { kaMsg("存不進這台裝置（" + err.message + "）", true); }
    }
    if (n) kaMsg(`加入 ${n} 首，存在這台裝置的瀏覽器裡。`);
    kaRender();
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  });

  // ---- 播放 ----
  function kaKeys() { try { return JSON.parse(store.get("kaKeys") || "{}"); } catch (e) { return {}; } }
  function kaPlaySong(s) {
    if (playing) stopPlay(); // 樂譜的播放先停
    ka.cur = s; ka.a = ka.b = null;
    if (ka.objUrl) { URL.revokeObjectURL(ka.objUrl); ka.objUrl = null; }
    let url = s.url;
    if (s.blob) { ka.objUrl = url = URL.createObjectURL(s.blob); kaAudio.removeAttribute("crossorigin"); }
    else kaAudio.crossOrigin = "anonymous";
    kaAudio.src = url;
    kaApplySpeed();
    $("kaBar").hidden = false;
    document.body.classList.add("ka-on");
    $("kaTitle").textContent = s.title + (s.tag ? "（" + s.tag + "）" : "");
    kaSetKey(kaKeys()[s.id] || 0, { save: false });
    kaDrawAB();
    kaAudio.play().catch((e) => kaMsg("無法播放：" + e.message, true));
    kaRender();
  }
  function kaClose() {
    kaAudio.pause();
    kaAudio.removeAttribute("src"); kaAudio.load();
    ka.cur = null;
    $("kaBar").hidden = true;
    document.body.classList.remove("ka-on");
    kaRender();
  }
  function kaApplySpeed() {
    kaAudio.playbackRate = ka.speed;
    kaAudio.preservesPitch = true; kaAudio.webkitPreservesPitch = true; kaAudio.mozPreservesPitch = true;
    $("kaSpeed").value = String(ka.speed);
  }
  $("kaSpeed").addEventListener("change", (e) => { ka.speed = parseFloat(e.target.value) || 1; store.set("kaSpeed", ka.speed); kaApplySpeed(); });
  $("kaPlay").addEventListener("click", () => { if (!ka.cur) return; if (kaAudio.paused) { if (playing) stopPlay(); kaAudio.play().catch(() => {}); if (kaCtx && kaCtx.state !== "running") kaCtx.resume().catch(() => {}); } else kaAudio.pause(); });
  $("kaBack").addEventListener("click", () => { kaAudio.currentTime = Math.max(0, kaAudio.currentTime - 5); });
  $("kaFwd").addEventListener("click", () => { kaAudio.currentTime = Math.min(kaAudio.duration || 0, kaAudio.currentTime + 5); });
  $("kaClose").addEventListener("click", kaClose);
  $("kaSeek").addEventListener("input", (e) => { if (isFinite(kaAudio.duration)) kaAudio.currentTime = (e.target.value / 1000) * kaAudio.duration; });
  const kaSync = () => {
    $("kaPlay").textContent = kaAudio.paused ? "▶" : "❚❚";
    $("kaPlay").setAttribute("aria-label", kaAudio.paused ? "播放" : "暫停");
  };
  kaAudio.addEventListener("play", kaSync);
  kaAudio.addEventListener("pause", kaSync);
  kaAudio.addEventListener("ended", kaSync);
  kaAudio.addEventListener("error", () => {
    if (!ka.cur) return;
    kaMsg(ka.cur.builtin ? "伴奏音檔讀不到。若是剛換新版，點歌練習網站要允許簡譜標註器讀取（見說明）。" : "這個音檔瀏覽器播不了。", true);
    $("kaTitle").textContent = "⚠ " + ka.cur.title + "：讀不到音檔";
  });
  kaAudio.addEventListener("loadedmetadata", kaDrawAB);
  kaAudio.addEventListener("timeupdate", () => {
    const d = kaAudio.duration, t = kaAudio.currentTime;
    if (ka.a != null && ka.b != null && t >= ka.b) kaAudio.currentTime = ka.a;
    if (isFinite(d) && d > 0) $("kaSeek").value = Math.round((t / d) * 1000);
    $("kaTime").textContent = kaFmt(t) + " / " + kaFmt(d);
  });

  // ---- A-B 循環 ----
  $("kaA").addEventListener("click", () => { ka.a = kaAudio.currentTime; if (ka.b != null && ka.b <= ka.a) ka.b = null; kaDrawAB(); });
  $("kaB").addEventListener("click", () => { if (ka.a == null) ka.a = 0; if (kaAudio.currentTime > ka.a + 0.5) { ka.b = kaAudio.currentTime; kaAudio.currentTime = ka.a; } kaDrawAB(); });
  $("kaAB0").addEventListener("click", () => { ka.a = ka.b = null; kaDrawAB(); });
  function kaDrawAB() {
    const d = kaAudio.duration, band = $("kaBand");
    $("kaA").classList.toggle("on", ka.a != null);
    $("kaB").classList.toggle("on", ka.b != null);
    $("kaAB0").hidden = ka.a == null && ka.b == null;
    if (!isFinite(d) || d <= 0 || ka.a == null) { band.hidden = true; return; }
    const a = ka.a / d, b = (ka.b != null ? ka.b : d) / d;
    band.hidden = false;
    band.style.left = a * 100 + "%"; band.style.width = Math.max(0.5, (b - a) * 100) + "%";
  }

  // ---- 升降 Key（第一次用到才接 Web Audio；速度仍由 playbackRate 處理）----
  let kaCtx = null, kaShift = null, kaGraphFail = false, kaWorkletUrl = null;
  async function kaEnsureGraph() {
    if (kaShift) return true;
    if (kaGraphFail) return false;
    try {
      if (ka.cur && ka.cur.builtin && !kaAudio.crossOrigin) throw new Error("no-cors");
      const AC = window.AudioContext || window.webkitAudioContext;
      const ctx = new AC({ latencyHint: "playback" });
      if (!kaWorkletUrl) kaWorkletUrl = URL.createObjectURL(new Blob([KA_WORKLET], { type: "text/javascript" }));
      await ctx.audioWorklet.addModule(kaWorkletUrl);
      const node = new AudioWorkletNode(ctx, "pitch-shifter", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
      const src = ctx.createMediaElementSource(kaAudio); // 之後聲音改由 Web Audio 輸出
      src.connect(node).connect(ctx.destination);
      node.onprocessorerror = () => kaMsg("升降 Key 處理出錯，請按「原調」或重新整理", true);
      kaCtx = ctx; kaShift = node;
      if (!kaAudio.paused) ctx.resume().catch(() => {});
      return true;
    } catch (e) {
      kaGraphFail = true;
      kaMsg("這個瀏覽器不支援升降 Key", true);
      return false;
    }
  }
  async function kaSetKey(k, opt) {
    const save = !opt || opt.save !== false;
    k = Math.max(-6, Math.min(6, Math.round(k)));
    ka.key = k;
    if (save && ka.cur) { const m = kaKeys(); if (k) m[ka.cur.id] = k; else delete m[ka.cur.id]; store.set("kaKeys", JSON.stringify(m)); }
    $("kaKey").textContent = k === 0 ? "原調" : (k > 0 ? "升 " + k : "降 " + -k);
    $("kaKey").classList.toggle("on", k !== 0);
    if (k !== 0 && !(await kaEnsureGraph())) return;
    if (kaShift) {
      kaShift.parameters.get("pitch").setValueAtTime(Math.pow(2, ka.key / 12), kaCtx.currentTime);
      if (kaCtx.state !== "running" && !kaAudio.paused) kaCtx.resume().catch(() => {});
    }
  }
  $("kaKeyUp").addEventListener("click", () => kaSetKey(ka.key + 1));
  $("kaKeyDn").addEventListener("click", () => kaSetKey(ka.key - 1));
  $("kaKey").addEventListener("click", () => kaSetKey(0));

  // 樂譜的 ▶ 播放和伴奏不要同時響
  $("play").addEventListener("click", () => { if (!kaAudio.paused) kaAudio.pause(); }, true);

  // 打開 🎷 面板時才讀歌單
  document.querySelectorAll('[data-panel="ka"],[data-pop="ka"]').forEach((b) => b.addEventListener("click", () => { if (!ka.loaded) kaLoad(); }));
  $("kaReload").addEventListener("click", () => { ka.loaded = false; kaLoad(); });
  if (store.get("jpSide") === "ka") kaLoad();
