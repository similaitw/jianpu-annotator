  // =====================================================================
  //  MIDI 鍵盤輸入（Web MIDI）：逐音輸入／跟節拍器即時錄音 → 寫進「線上編寫」的簡譜文字
  // =====================================================================
  (function initMidiIn() {
    const NAMES = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];
    const SCALE = { 0: 1, 2: 2, 4: 3, 5: 4, 7: 5, 9: 6, 11: 7 };
    const VALID = new Set([1, 2, 3, 4, 6, 8, 12, 16]);
    const mi = { access: null, ctx: null, dur: 4, last: null, held: new Map(), voices: new Map(), rec: null };
    const ed = $("edText");

    // ---- 音高 → 簡譜記號（依「調號」「音高對應」設定，和 parseJianpuText 互為反函數）----
    function jpPitch(midi) {
      const fifths = parseInt($("edKey").value) || 0, mode = $("edMode").value;
      const [ts, ta] = mode === "fixed" ? ["C", 0] : TONIC_MAJOR_STEP[String(fifths)];
      const T = 60 + STEP_SEMI[STEP_IDX[ts]] + ta;
      const rel = midi - T, oct = Math.floor(rel / 12), r = ((rel % 12) + 12) % 12;
      let s;
      if (SCALE[r]) s = String(SCALE[r]);
      else if (fifths < 0 || (fifths === 0 && (r === 3 || r === 10))) s = "b" + SCALE[r + 1]; // C 調慣例：♭3、♭7，其餘用升記號
      else s = "#" + SCALE[r - 1];
      return s + (oct > 0 ? "'".repeat(oct) : ",".repeat(-oct));
    }
    // 音值（十六分為單位）→ 簡譜記號；不能單獨記譜的長度用連結線拆開（休止符不加連結線）
    function jpDur(base, units, rest) {
      const one = (u) => ({ 16: " - - -", 12: " - -", 8: " -", 6: ".", 4: "", 3: "_.", 2: "_", 1: "__" }[u]);
      const parts = [];
      let left = units;
      if (left >= 4) { const big = left - (left % 4); parts.push(base + (big === 4 ? "" : " -".repeat(big / 4 - 1))); left -= big; }
      if (left) parts.push(base + one(left));
      return parts.join(rest ? " " : " ~ ");
    }
    const measUnits = () => Math.round(((parseInt($("edBeats").value) || 4) * 16) / (parseInt($("edBeatType").value) || 4));
    function usedUnits(text) {
      try { return parseJianpuText(text, parseInt($("edKey").value) || 0, $("edMode").value).events.reduce((s, e) => s + e.units, 0); }
      catch (e) { return 0; }
    }
    function changed() { ed.dispatchEvent(new Event("input")); }
    function append(tok) {
      let t = ed.value.replace(/\s+$/, "");
      t = (t ? t + " " : "") + tok;
      const u = usedUnits(t);
      if (u && u % measUnits() === 0) t += " |";
      ed.value = t;
      ed.scrollTop = ed.scrollHeight;
      changed();
    }
    function curUnits() {
      let u = mi.dur;
      if ($("miDot").checked) u = u * 1.5;
      return VALID.has(u) ? u : mi.dur;
    }

    // ---- 按鍵發聲 ----
    function audio() {
      if (!mi.ctx) mi.ctx = new (window.AudioContext || window.webkitAudioContext)();
      if (mi.ctx.state === "suspended") mi.ctx.resume();
      return mi.ctx;
    }
    function soundOn(midi, vel) {
      if (!$("miEcho").checked) return;
      const ctx = audio(), t = ctx.currentTime, f = 440 * Math.pow(2, (midi - 69) / 12);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.25 * (0.4 + vel / 127), t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.08, t + 0.4);
      g.connect(ctx.destination);
      const os = [["triangle", f, 1], ["sine", f * 2, 0.2]].map(([type, fr, v]) => {
        const o = ctx.createOscillator(), gg = ctx.createGain();
        o.type = type; o.frequency.value = fr; gg.gain.value = v;
        o.connect(gg); gg.connect(g); o.start(t); return o;
      });
      soundOff(midi);
      mi.voices.set(midi, { g, os });
    }
    function soundOff(midi) {
      const v = mi.voices.get(midi);
      if (!v) return;
      const t = mi.ctx.currentTime;
      v.g.gain.cancelScheduledValues(t);
      v.g.gain.setValueAtTime(v.g.gain.value, t);
      v.g.gain.exponentialRampToValueAtTime(0.0005, t + 0.15);
      v.os.forEach((o) => o.stop(t + 0.2));
      mi.voices.delete(midi);
    }

    // ---- MIDI 訊息 ----
    function onMsg(e) {
      const [s, d1, d2] = e.data, cmd = s & 0xf0;
      const now = performance.now();
      if (cmd === 0x90 && d2 > 0) noteOn(d1, d2, now);
      else if (cmd === 0x80 || (cmd === 0x90 && d2 === 0)) noteOff(d1, now);
    }
    function noteOn(midi, vel, now) {
      soundOn(midi, vel);
      mi.held.set(midi, now);
      $("miNow").textContent = `${NAMES[midi % 12]}${Math.floor(midi / 12) - 1}　簡譜 ${jpPitch(midi)}`;
      if (mi.rec) { if (mi.rec.running) mi.rec.notes.push({ midi, on: now, off: null }); return; }
      // 逐音輸入：同時按下（和弦）只留最高音
      const l = mi.last;
      if (l && now - l.time < 60) {
        if (midi <= l.midi) return;
        ed.value = ed.value.slice(0, l.pos);
      }
      const pos = ed.value.replace(/\s+$/, "").length;
      append(jpDur(jpPitch(midi), curUnits(), false));
      mi.last = { time: now, midi, pos };
    }
    function noteOff(midi, now) {
      soundOff(midi);
      mi.held.delete(midi);
      if (mi.rec && mi.rec.running) {
        for (let i = mi.rec.notes.length - 1; i >= 0; i--) {
          const n = mi.rec.notes[i];
          if (n.midi === midi && n.off === null) { n.off = now; break; }
        }
      }
    }

    async function connect() {
      const stEl = $("miStatus");
      if (!navigator.requestMIDIAccess) {
        stEl.textContent = "這個瀏覽器不支援 MIDI（iPhone／iPad 的 Safari 都不行），請改用電腦或 Android 的 Chrome／Edge。";
        stEl.className = "err"; return;
      }
      try {
        mi.access = mi.access || (await navigator.requestMIDIAccess());
      } catch (e) {
        stEl.textContent = "瀏覽器沒有允許使用 MIDI：" + e.message; stEl.className = "err"; return;
      }
      const hook = () => {
        const ins = [...mi.access.inputs.values()];
        ins.forEach((i) => { i.onmidimessage = onMsg; });
        stEl.className = "hint";
        stEl.textContent = ins.length ? "已連接：" + ins.map((i) => i.name).join("、") : "沒有偵測到 MIDI 鍵盤，請插上 USB 線（或開啟藍牙 MIDI）再按一次。";
        $("miConnect").textContent = ins.length ? "🎹 重新偵測" : "🎹 連接 MIDI 鍵盤";
      };
      mi.access.onstatechange = hook;
      hook();
      audio();
    }

    // ---- 即時錄音：預備一小節 → 跟節拍器彈 → 停止後量化成簡譜 ----
    function recStart() {
      if (!mi.access) { connect(); }
      const ctx = audio();
      const bpm = parseInt($("edTempo").value) || 90;
      const beats = parseInt($("edBeats").value) || 4, bt = parseInt($("edBeatType").value) || 4;
      const beatSec = (60 / bpm) * (4 / bt);
      const t0a = ctx.currentTime + 0.15, t0p = performance.now() + 150;
      const startP = t0p + beats * beatSec * 1000; // 預備拍結束＝第 1 小節開始
      const rec = { notes: [], running: false, beatSec, beats, startP, timer: 0, next: 0, t0a };
      mi.rec = rec;
      const sched = () => {
        while (t0a + rec.next * beatSec < ctx.currentTime + 0.2) {
          sgClick(ctx, t0a + rec.next * beatSec, rec.next % beats === 0);
          rec.next++;
        }
        const el = (performance.now() - t0p) / 1000 / beatSec;
        if (el < beats) $("miRecState").textContent = `預備… ${beats - Math.floor(el)}`;
        else {
          rec.running = true;
          const b = Math.floor(el - beats);
          $("miRecState").textContent = `● 錄音中　第 ${Math.floor(b / beats) + 1} 小節 第 ${(b % beats) + 1} 拍`;
        }
      };
      rec.timer = setInterval(sched, 25); sched();
      $("miRec").hidden = true; $("miStop").hidden = false;
    }
    function recStop() {
      const rec = mi.rec;
      if (!rec) return;
      clearInterval(rec.timer);
      mi.rec = null;
      $("miRec").hidden = false; $("miStop").hidden = true;
      const endP = performance.now();
      const grid = parseInt($("miGrid").value) || 2; // 十六分為單位
      const unitMs = rec.beatSec * 1000 / (16 / (parseInt($("edBeatType").value) || 4)); // 一個十六分的毫秒
      const q = (ms) => Math.round((ms - rec.startP) / unitMs / grid) * grid;
      // 和弦（同時按下）只留最高音；之後當作單旋律
      const ns = rec.notes.filter((n) => n.on > rec.startP - unitMs * grid).sort((a, b) => a.on - b.on);
      const mono = [];
      ns.forEach((n) => {
        const p = mono[mono.length - 1];
        if (p && n.on - p.on < 60) { if (n.midi > p.midi) { p.midi = n.midi; p.off = n.off; } return; }
        mono.push({ ...n });
      });
      if (!mono.length) { $("miRecState").textContent = "沒有錄到任何音"; return; }
      const notes = mono.map((n) => ({ midi: n.midi, s: Math.max(0, q(n.on)), e: q(n.off === null ? endP : n.off) }));
      for (let i = 0; i < notes.length; i++) {
        const n = notes[i], nx = notes[i + 1];
        if (n.e <= n.s) n.e = n.s + grid;
        if (nx && nx.s <= n.s) nx.s = n.s + grid;
        if (nx && n.e > nx.s) n.e = nx.s;
        if (n.e <= n.s) n.e = n.s + grid;
      }
      const M = measUnits();
      const shift = Math.floor(notes[0].s / M) * M; // 前面整小節的空白不要
      const toks = [];
      let pos = shift;
      const bar = () => { if ((pos - shift) % M === 0 && toks.length && toks[toks.length - 1] !== "|") toks.push("|"); };
      notes.forEach((n) => {
        if (n.s > pos) { toks.push(jpDur("0", n.s - pos, true)); pos = n.s; bar(); }
        toks.push(jpDur(jpPitch(n.midi), n.e - n.s, false));
        pos = n.e; bar();
      });
      // 把錄到的內容補滿最後一小節
      const tail = (M - ((pos - shift) % M)) % M;
      if (tail) { toks.push(jpDur("0", tail, true)); toks.push("|"); }
      let t = ed.value.replace(/\s+$/, "");
      const before = usedUnits(t);
      if (t && before % M) { t += " " + jpDur("0", M - (before % M), true); } // 先把原本沒寫滿的小節補休止
      ed.value = (t ? t + " |\n" : "") + toks.join(" ");
      changed();
      $("miRecState").textContent = `轉好了：${notes.length} 個音。可以直接在文字框修改。`;
    }

    // ---- 介面 ----
    document.querySelectorAll("#miDurs button").forEach((b) => b.addEventListener("click", () => {
      mi.dur = parseInt(b.dataset.u);
      document.querySelectorAll("#miDurs button").forEach((x) => x.classList.toggle("on", x === b));
    }));
    $("miConnect").addEventListener("click", connect);
    $("miRest").addEventListener("click", () => { mi.last = null; append(jpDur("0", curUnits(), true)); });
    $("miTie").addEventListener("click", () => { mi.last = null; append("~"); });
    $("miBack").addEventListener("click", () => {
      mi.last = null;
      const toks = ed.value.trim().split(/\s+/).filter(Boolean);
      while (toks.length && toks[toks.length - 1] === "|") toks.pop();
      // 一個音可能帶著延長線 -，一起刪
      while (toks.length && toks[toks.length - 1] === "-") toks.pop();
      toks.pop();
      while (toks.length && (toks[toks.length - 1] === "~" || toks[toks.length - 1] === "|")) toks.pop();
      ed.value = toks.join(" ");
      changed();
    });
    $("miRec").addEventListener("click", recStart);
    $("miStop").addEventListener("click", recStop);
  })();
