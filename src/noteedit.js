  // 狀態用 var：layout.js 初始化時就會呼叫 neSync()（早於這段執行）
  // =====================================================================
  //  點選音符修改：直接改 MusicXML DOM（每個音的 n.el），序列化成 origText 後重新 parse＋render
  //  只處理第一聲部；和弦只改最高音；連音只能改音高。
  // =====================================================================
  var neOn = false;          // 編輯模式
  var neSel = null;          // 選取的音 { m: 小節索引, i: 音索引 }（對應 parsed.measures[m].notes[i]）
  var neTab = "pick";        // ✎ 面板分頁：pick＝點選修改、text＝文字輸入
  var neUndo = [], neRedo = [];
  var neDirty = false;
  var scoreSource = { type: "sample" }; // library {file, uploadedAt} | local {name} | sample | generated
  var neDraftTimer = 0, neActx = null;
  const NE_EPS = 1e-6;
  // 可記譜的音值（四分音符＝1）：[長度, type, 附點數]
  const NE_TYPES = [[6, "whole", 1], [4, "whole", 0], [3, "half", 1], [2, "half", 0], [1.5, "quarter", 1], [1, "quarter", 0], [0.75, "eighth", 1], [0.5, "eighth", 0], [0.375, "16th", 1], [0.25, "16th", 0], [0.125, "32nd", 0]];
  const NE_DUR_ZH = { whole: "全音符", half: "二分音符", quarter: "四分音符", eighth: "八分音符", "16th": "十六分音符", "32nd": "三十二分音符" };
  // MusicXML <note> 子元素的規定順序（插入新元素時照這個順序，MuseScore 才讀得乾淨）
  const NE_ORDER = ["grace", "cue", "chord", "pitch", "unpitched", "rest", "duration", "tie", "instrument", "voice", "type", "dot", "accidental", "time-modification", "stem", "notehead", "notehead-text", "staff", "beam", "notations", "lyric", "play", "listen"];
  const NE_ACC = { 1: "sharp", "-1": "flat", 0: "natural", 2: "double-sharp", "-2": "flat-flat" };
  class NeErr extends Error {}
  const neTypeOf = (q) => NE_TYPES.find((t) => Math.abs(t[0] - q) < NE_EPS);
  function nePieces(q) {
    const out = []; let rem = q, g = 0;
    while (rem > NE_EPS && g++ < 64) { const t = NE_TYPES.find((x) => x[0] <= rem + NE_EPS); if (!t) break; out.push(t[0]); rem -= t[0]; }
    return out;
  }

  // ---------- DOM 小工具 ----------
  const neKids = (el, tag) => [...el.children].filter((c) => c.tagName === tag);
  const neKid = (el, tag) => neKids(el, tag)[0] || null;
  function neMk(doc, tag, text) { const e = doc.createElement(tag); if (text != null) e.textContent = String(text); return e; }
  function nePut(el, child) {
    const ord = NE_ORDER.indexOf(child.tagName);
    const after = [...el.children].find((c) => NE_ORDER.indexOf(c.tagName) > ord);
    el.insertBefore(child, after || null);
    return child;
  }
  function neSetKid(el, tag, text) { let k = neKid(el, tag); if (!k) k = nePut(el, neMk(el.ownerDocument, tag)); k.textContent = String(text); return k; }
  const neRm = (el, tag) => neKids(el, tag).forEach((k) => k.remove());
  function neSerialize(doc) {
    const s = new XMLSerializer().serializeToString(doc);
    return s.startsWith("<?xml") ? s : '<?xml version="1.0" encoding="UTF-8"?>\n' + s;
  }

  // ---------- 小節、聲部 ----------
  const nePart = () => parsed.doc.querySelector("part");
  const neMeasEls = () => neKids(nePart(), "measure");
  const neIsV1 = (el) => ((neKid(el, "voice") || {}).textContent || "1").trim() === "1";
  const neV1 = (mel) => neKids(mel, "note").filter((el) => !neKid(el, "grace") && !neKid(el, "chord") && neIsV1(el));
  function neChord(el) { const g = [el]; let s = el.nextElementSibling; while (s && s.tagName === "note" && neKid(s, "chord")) { g.push(s); s = s.nextElementSibling; } return g; }
  function neCtx(mi) {
    let div = 1, beats = 4, bt = 4;
    const ms = neMeasEls();
    for (let i = 0; i <= mi && i < ms.length; i++) ms[i].querySelectorAll("attributes").forEach((a) => {
      const d = a.querySelector("divisions"); if (d) div = parseFloat(d.textContent);
      const t = a.querySelector("time"); if (t && t.querySelector("beats")) { beats = parseInt(t.querySelector("beats").textContent) || 4; bt = parseInt(t.querySelector("beat-type").textContent) || 4; }
    });
    return { div, len: (beats * 4) / bt, mel: ms[mi] };
  }
  const neQ = (el, div) => parseFloat((neKid(el, "duration") || { textContent: "0" }).textContent) / div;
  function neSetQ(el, q, div) {
    const t = neTypeOf(q);
    if (!t) throw new NeErr("不是可記譜的音值");
    neSetKid(el, "duration", Math.round(q * div));
    neSetKid(el, "type", t[1]);
    neRm(el, "dot");
    for (let k = 0; k < t[2]; k++) nePut(el, neMk(el.ownerDocument, "dot"));
    const rest = neKid(el, "rest"); if (rest) rest.removeAttribute("measure");
  }
  // divisions 太小（例如 1）時沒辦法表示八分、十六分：整份等比放大成 8 的倍數
  function neEnsureDivs() {
    const doc = parsed.doc;
    const ds = [...doc.querySelectorAll("attributes > divisions")];
    const gcd = (a, b) => (b ? gcd(b, a % b) : a);
    let f = 1;
    ds.forEach((d) => { const v = Math.max(1, Math.round(parseFloat(d.textContent))); const need = 8 / gcd(v, 8); f = (f * need) / gcd(f, need); });
    if (f === 1) return;
    ds.forEach((d) => (d.textContent = Math.round(parseFloat(d.textContent)) * f));
    doc.querySelectorAll("note > duration, backup > duration, forward > duration, direction > offset, harmony > offset").forEach((d) => (d.textContent = Math.round(parseFloat(d.textContent) * f)));
  }

  // ---------- 音高 ----------
  function neReadPitch(el) {
    const p = neKid(el, "pitch");
    if (!p) return null;
    const al = neKid(p, "alter");
    return { step: neKid(p, "step").textContent.trim(), alter: al ? Math.round(parseFloat(al.textContent)) : 0, octave: parseInt(neKid(p, "octave").textContent) };
  }
  function neWritePitch(el, pt) {
    const doc = el.ownerDocument;
    const rest = neKid(el, "rest");
    if (rest) rest.remove();
    let p = neKid(el, "pitch");
    if (!p) p = nePut(el, neMk(doc, "pitch"));
    p.textContent = "";
    p.appendChild(neMk(doc, "step", pt.step));
    if (pt.alter) p.appendChild(neMk(doc, "alter", pt.alter));
    p.appendChild(neMk(doc, "octave", pt.octave));
  }
  function neKeyAlter(fifths, step) {
    if (fifths > 0 && "FCGDAEB".slice(0, fifths).includes(step)) return 1;
    if (fifths < 0 && "BEADGCF".slice(0, -fifths).includes(step)) return -1;
    return 0;
  }
  // 依調號與小節內前面出現過的臨時記號，重寫這個小節的 <accidental>
  function neFixAcc(mel, fifths) {
    const seen = {};
    neKids(mel, "note").forEach((el) => {
      if (!neIsV1(el) || neKid(el, "grace")) return;
      const p = neReadPitch(el);
      if (!p) return;
      const id = p.step + p.octave;
      const exp = id in seen ? seen[id] : neKeyAlter(fifths, p.step);
      neRm(el, "accidental");
      if (p.alter !== exp) nePut(el, neMk(el.ownerDocument, "accidental", NE_ACC[p.alter] || "natural"));
      seen[id] = p.alter;
    });
  }
  // 和弦：只改最高音
  function nePitchEl(el) {
    let best = el, bv = -1e9;
    neChord(el).forEach((e) => { const p = neReadPitch(e); if (p && midiOf(p) > bv) { bv = midiOf(p); best = e; } });
    return best;
  }

  // ---------- 連結線 ----------
  const neTieSel = (type) => `:scope > tie[type="${type}"], :scope > notations > tied[type="${type}"]`;
  const neHasTie = (el, type) => !!el.querySelector(neTieSel(type));
  function neSetTie(el, type, on) {
    el.querySelectorAll(neTieSel(type)).forEach((x) => x.remove());
    const nt = neKid(el, "notations");
    if (on) {
      const doc = el.ownerDocument;
      const t = neMk(doc, "tie"); t.setAttribute("type", type); nePut(el, t);
      const n2 = nt || nePut(el, neMk(doc, "notations"));
      const td = neMk(doc, "tied"); td.setAttribute("type", type); n2.appendChild(td);
    } else if (nt && !nt.children.length) nt.remove();
  }
  // 全曲第一聲部依序排好（跨小節），用來找「下一個音」
  function neAllV1() { const out = []; neMeasEls().forEach((m) => out.push(...neV1(m))); return out; }
  // 移除不成立的連結線（前後音高不同、接到休止符…）
  function neFixTies() {
    const all = neAllV1();
    all.forEach((el, k) => {
      const p = neReadPitch(el), nx = all[k + 1], np = nx && neReadPitch(nx);
      if (neHasTie(el, "start") && (!p || !np || midiOf(p) !== midiOf(np))) neSetTie(el, "start", false);
    });
    all.forEach((el, k) => {
      if (neHasTie(el, "stop") && !(k > 0 && neHasTie(all[k - 1], "start"))) neSetTie(el, "stop", false);
    });
  }
  function neClearBeams(mel) { mel.querySelectorAll("note > beam, note > stem").forEach((x) => x.remove()); }

  // ---------- 選取 ----------
  const neNote = () => (neSel && parsed && parsed.measures[neSel.m] ? parsed.measures[neSel.m].notes[neSel.i] : null);
  function neFlat() { const out = []; parsed.measures.forEach((m, mi) => m.notes.forEach((n, i) => out.push({ m: mi, i }))); return out; }
  function neSelect(m, i, scroll) {
    if (!parsed || !parsed.measures[m] || !parsed.measures[m].notes[i]) return;
    neSel = { m, i };
    neMark(scroll);
    neInspect();
    neMsg("");
  }
  function neMove(d) {
    if (!parsed) return;
    const f = neFlat();
    if (!f.length) return;
    let k = neSel ? f.findIndex((x) => x.m === neSel.m && x.i === neSel.i) : -1;
    k = k < 0 ? (d > 0 ? 0 : f.length - 1) : Math.max(0, Math.min(f.length - 1, k + d));
    neSelect(f[k].m, f[k].i, true);
  }
  function neMark(scroll) {
    document.querySelectorAll("#sheet rect.nh.nsel").forEach((r) => r.classList.remove("nsel"));
    const n = neOn && neNote();
    if (!n || !n.hl) return;
    n.hl.classList.add("nsel");
    if (scroll) {
      const r = n.hl.getBoundingClientRect(), box = $("main").getBoundingClientRect();
      const bottom = Math.min(box.bottom, window.innerHeight - (document.body.classList.contains("ne-docked") ? 150 : 0));
      if (r.top < box.top + 10 || r.bottom > bottom - 10) n.hl.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }
  function neAfterRender() {
    if (!neOn) return;
    if (neSel && !neNote()) {
      const f = parsed ? neFlat() : [];
      neSel = f.length ? f.filter((x) => x.m <= neSel.m).pop() || f[0] : null;
    }
    neMark(false);
    neInspect();
  }

  // ---------- 檢視器 ----------
  const nePitchName = (p) => p.step + (p.alter > 0 ? "♯".repeat(p.alter) : p.alter < 0 ? "♭".repeat(-p.alter) : "") + p.octave;
  function neMsg(t, ok) { const e = $("neMsg"); e.textContent = t || ""; e.classList.toggle("ok", !!ok); }
  function neInspect() {
    const n = neOn && neNote();
    $("neNone").hidden = !!n;
    $("neInsp").hidden = !n;
    $("neUndo").disabled = !neUndo.length;
    $("neRedo").disabled = !neRedo.length;
    neSaveUi();
    if (!n) return;
    const m = parsed.measures[neSel.m];
    $("nePos").textContent = `第 ${neSel.m + 1} 小節・第 ${neSel.i + 1} 個音`;
    const t = neTypeOf(n.dur);
    const durZh = t ? (t[2] ? "附點" : "") + NE_DUR_ZH[t[1]] : `${Math.round(n.dur * 1000) / 1000} 拍`;
    const lab = n.lab ? n.lab.acc + n.lab.text : "";
    const cur = $("neCur");
    cur.innerHTML = "目前：<b></b> <span></span>";
    cur.querySelector("b").textContent = n.rest ? "0" : lab;
    cur.querySelector("span").textContent = (n.rest ? "休止符" : "（" + nePitchName(n.pitch) + "）") + " " + durZh;
    const mel = n.el.parentNode;
    const tuplet = !!mel.querySelector("time-modification");
    const chord = neChord(n.el).length > 1;
    const total = m.notes.reduce((s, x) => s + x.dur, 0);
    const len = neCtx(neSel.m).len;
    const cap = Math.max(len, total);
    const noDur = tuplet || chord;
    document.querySelectorAll("#neDurs [data-q]").forEach((b) => {
      const q = parseFloat(b.dataset.q);
      b.classList.toggle("on", !!t && Math.abs(t[0] / (t[2] ? 1.5 : 1) - q) < NE_EPS);
      b.disabled = noDur || n.start + q > cap + NE_EPS;
      b.title = b.disabled && !noDur ? "超過小節長度" : "";
    });
    const dotQ = t ? (t[2] ? t[0] / 1.5 : t[0] * 1.5) : 0;
    $("neDot").classList.toggle("on", !!(t && t[2]));
    $("neDot").disabled = noDur || !t || !neTypeOf(dotQ) || n.start + dotQ > cap + NE_EPS;
    $("neTie").classList.toggle("on", !!n.tieStart);
    $("neTie").disabled = n.rest;
    document.querySelectorAll('[data-ne-act="split"], [data-ne-act="merge"]').forEach((b) => (b.disabled = noDur));
    document.querySelector('[data-ne-act="split"]').disabled = noDur || !neTypeOf(n.dur / 2);
    document.querySelector('[data-ne-act="merge"]').disabled = noDur || neSel.i >= m.notes.length - 1;
    ["octDown", "octUp", "sharp", "flat", "natural"].forEach((a) => (document.querySelector(`[data-ne-act="${a}"]`).disabled = n.rest));
    document.querySelector('[data-ne-act="rest"]').disabled = n.rest;
    // 歌詞
    const vs = $("neVerse");
    const nV = Math.max(1, ...parsed.measures.flatMap((mm) => mm.notes.map((x) => (x.fileLy || []).length)));
    const keepV = parseInt(vs.value) || 1;
    vs.innerHTML = "";
    for (let v = 1; v <= nV + 1; v++) { const o = document.createElement("option"); o.value = v; o.textContent = v <= nV ? `第 ${v} 段` : "＋新段"; vs.appendChild(o); }
    vs.value = Math.min(keepV, nV + 1);
    neFillLyric();
    let hint = "";
    if (chord) hint = "這是和弦，目前只顯示和修改最高音（音值不能改）。";
    else if (tuplet) hint = "這小節有連音，只能改音高。";
    if (hint && !$("neMsg").textContent) neMsg(hint);
  }
  function neFillLyric() {
    const n = neNote();
    if (!n) return;
    const v = parseInt($("neVerse").value) || 1;
    const l = n.rest ? null : (n.fileLy || [])[v - 1];
    $("neLyric").value = l ? l.text : "";
    $("neLyric").disabled = n.rest;
  }

  // ---------- 修改（每次都可以復原） ----------
  function neApply(txt) {
    origText = txt;
    parsed = parseScore(txt);
    origInfo = parsed.info;
    showMeta();
    render();
  }
  function neEdit(fn) {
    const n = neNote();
    if (!n || !parsed) return;
    const before = origText;
    let res;
    try {
      res = fn(n);
    } catch (e) {
      try { neApply(before); } catch (e2) {}
      neMsg(e instanceof NeErr ? e.message : "修改失敗：" + e.message);
      return;
    }
    if (res === false) return;
    neUndo.push(before); if (neUndo.length > 100) neUndo.shift();
    neRedo = [];
    neApply(neSerialize(parsed.doc));
    neSetDirty(true);
    neMsg((res && res.msg) || "");
    const nn = neNote();
    if (nn && !nn.rest && res && res.sound !== false) neBeep(midiOf(nn.pitch));
  }
  function neUndoRedo(back) {
    const from = back ? neUndo : neRedo, to = back ? neRedo : neUndo;
    if (!from.length) return;
    to.push(origText);
    neApply(from.pop());
    neSetDirty(true);
    neMsg(back ? "已復原" : "已重做", true);
  }
  const neMeasFifths = () => parsed.measures[neSel.m].fifths;
  function nePrevPitch() {
    const f = neFlat();
    let k = f.findIndex((x) => x.m === neSel.m && x.i === neSel.i);
    for (k--; k >= 0; k--) { const x = parsed.measures[f[k].m].notes[f[k].i]; if (!x.rest) return x.pitch; }
    return { step: "G", alter: 0, octave: 4 };
  }
  // 設成某個音（保留在最接近參考音的八度）
  function neSetPitch(n, mk) {
    const el = nePitchEl(n.el);
    const ref = neReadPitch(el) || nePrevPitch();
    const pt = mk(ref);
    if (pt.octave < 0 || pt.octave > 9) throw new NeErr("音太高或太低了");
    const wasRest = !!neKid(el, "rest");
    neWritePitch(el, pt);
    if (wasRest && !neKid(el, "type")) { const { div } = neCtx(neSel.m); const q = neQ(el, div); if (neTypeOf(q)) neSetQ(el, q, div); }
    neFixAcc(el.parentNode, neMeasFifths());
    neFixTies();
    return {};
  }
  function neNearest(step, alter, ref) {
    const rm = midiOf(ref);
    let best = null, bd = 1e9;
    for (let o = ref.octave - 1; o <= ref.octave + 1; o++) {
      const p = { step, alter, octave: o }, d = Math.abs(midiOf(p) - rm);
      if (d < bd - 1e-9) { bd = d; best = p; }
    }
    return best;
  }
  function neDigit(d) {
    neEdit((n) => neSetPitch(n, (ref) => {
      const fifths = neMeasFifths();
      let step, alter;
      if ($("mode").value === "fixed") { step = STEPS[d - 1]; alter = 0; }
      else {
        const [ts] = tonicFor(fifths, parsed.info.minor, $("minorMode").value);
        step = STEPS[(STEP_IDX[ts] + d - 1) % 7];
        alter = neKeyAlter(fifths, step);
      }
      return neNearest(step, alter, ref);
    }));
  }
  function neStep(dir) {
    neEdit((n) => {
      if (n.rest) throw new NeErr("休止符請先按 1–7 變回音符");
      return neSetPitch(n, (p) => {
        const abs = p.octave * 7 + STEP_IDX[p.step] + dir;
        const step = STEPS[((abs % 7) + 7) % 7];
        return { step, alter: neKeyAlter(neMeasFifths(), step), octave: Math.floor(abs / 7) };
      });
    });
  }
  function neOct(dir) {
    neEdit((n) => { if (n.rest) throw new NeErr("休止符沒有音高"); return neSetPitch(n, (p) => ({ ...p, octave: p.octave + dir })); });
  }
  function neAlter(delta) {
    neEdit((n) => {
      if (n.rest) throw new NeErr("休止符沒有音高");
      return neSetPitch(n, (p) => {
        const a = delta === null ? 0 : Math.max(-2, Math.min(2, p.alter + delta));
        if (a === p.alter) throw new NeErr(delta === null ? "已經是還原（♮）了" : "不能再升／降了");
        return { ...p, alter: a };
      });
    });
  }
  function neDurOk(n) {
    if (neChord(n.el).length > 1) throw new NeErr("和弦目前只能改音高");
    if (n.el.parentNode.querySelector("time-modification")) throw new NeErr("連音只能改音高");
  }
  function neMakeRest(ref, q, div) {
    const doc = ref.ownerDocument;
    const r = neMk(doc, "note");
    r.appendChild(neMk(doc, "rest"));
    r.appendChild(neMk(doc, "duration", Math.round(q * div)));
    const v = neKid(ref, "voice"); if (v) r.appendChild(neMk(doc, "voice", v.textContent));
    const t = neTypeOf(q); r.appendChild(neMk(doc, "type", t[1]));
    for (let k = 0; k < t[2]; k++) r.appendChild(neMk(doc, "dot"));
    const st = neKid(ref, "staff"); if (st) r.appendChild(neMk(doc, "staff", st.textContent));
    return r;
  }
  function neAfter(ref, el) { const g = neChord(ref); const last = g[g.length - 1]; last.parentNode.insertBefore(el, last.nextSibling); return el; }
  function neRests(ref, q, div) { let at = ref; nePieces(q).forEach((p) => { at = neAfter(at, neMakeRest(ref, p, div)); }); }
  // 把 el 換成幾個加起來是 q 的音（音符用連結線串起來，休止符就並排）
  function neFill(el, q, div) {
    const ps = nePieces(q);
    const isRest = !!neKid(el, "rest");
    const hadStart = neHasTie(el, "start");
    neSetQ(el, ps[0], div);
    let at = el;
    for (let k = 1; k < ps.length; k++) {
      const c = el.cloneNode(true);
      neRm(c, "lyric");
      c.querySelectorAll(":scope > notations > slur").forEach((x) => x.remove());
      neSetQ(c, ps[k], div);
      if (!isRest) { neSetTie(c, "stop", true); neSetTie(c, "start", k < ps.length - 1 || hadStart); }
      at.parentNode.insertBefore(c, at.nextSibling);
      at = c;
    }
    if (!isRest && ps.length > 1) neSetTie(el, "start", true);
  }
  function neSetDur(newQ) {
    neEdit((n) => {
      neDurOk(n);
      if (!neTypeOf(newQ)) throw new NeErr("不是可記譜的音值");
      neEnsureDivs();
      const { div, len, mel } = neCtx(neSel.m);
      const list = neV1(mel), k = list.indexOf(n.el);
      if (k < 0) throw new NeErr("找不到這個音");
      const qs = list.map((e) => neQ(e, div));
      const start = qs.slice(0, k).reduce((a, b) => a + b, 0);
      const cap = Math.max(len, qs.reduce((a, b) => a + b, 0));
      const cur = qs[k];
      if (Math.abs(newQ - cur) < NE_EPS) return false;
      if (start + newQ > cap + NE_EPS) throw new NeErr("超過小節長度");
      neSetQ(n.el, newQ, div);
      if (newQ < cur) neRests(n.el, cur - newQ, div);
      else {
        let need = newQ - cur;
        for (let j = k + 1; j < list.length && need > NE_EPS; j++) {
          const e = list[j], q = qs[j];
          if (q <= need + NE_EPS) { neChord(e).forEach((x) => x.remove()); need -= q; }
          else {
            const rest = q - need;
            if (neChord(e).length > 1) { if (neTypeOf(rest)) neChord(e).forEach((x) => neSetQ(x, rest, div)); else { const prev = e.previousElementSibling; neChord(e).forEach((x) => x.remove()); neRests(prev, rest, div); } }
            else neFill(e, rest, div);
            need = 0;
          }
        }
      }
      neClearBeams(mel);
      neFixTies();
      return {};
    });
  }
  function neDurBy(f) { const n = neNote(); if (n) neSetDur(n.dur * f); }
  function neDot() {
    const n = neNote(); if (!n) return;
    const t = neTypeOf(n.dur);
    if (!t) { neMsg("這個音不能加附點"); return; }
    neSetDur(t[2] ? n.dur / 1.5 : n.dur * 1.5);
  }
  function neRest() {
    neEdit((n) => {
      if (n.rest) throw new NeErr("已經是休止符了");
      const el = n.el;
      neChord(el).slice(1).forEach((x) => x.remove());
      ["pitch", "unpitched", "accidental", "tie", "stem", "beam", "notehead", "lyric"].forEach((t) => neRm(el, t));
      const nt = neKid(el, "notations");
      if (nt) { nt.querySelectorAll("tied").forEach((x) => x.remove()); if (!nt.children.length) nt.remove(); }
      nePut(el, neMk(el.ownerDocument, "rest"));
      neFixTies();
      return { sound: false };
    });
  }
  function neTie() {
    neEdit((n) => {
      if (n.rest) throw new NeErr("休止符不能加連結線");
      const all = neAllV1(), k = all.indexOf(n.el), nx = all[k + 1];
      const p = neReadPitch(n.el), np = nx && neReadPitch(nx);
      const on = !neHasTie(n.el, "start");
      if (on && (!nx || !np)) throw new NeErr("後面沒有音可以連");
      if (on && midiOf(p) !== midiOf(np)) throw new NeErr("下一個音的音高不同，連結線只能連同一個音高（不同音高要用圓滑線）");
      neSetTie(n.el, "start", on);
      if (nx) neSetTie(nx, "stop", on);
      return { sound: false, msg: on ? "已加上連結線" : "已取消連結線" };
    });
  }
  function neSplit() {
    neEdit((n) => {
      neDurOk(n);
      neEnsureDivs();
      const { div, mel } = neCtx(neSel.m);
      const half = neQ(n.el, div) / 2;
      if (!neTypeOf(half)) throw new NeErr("這個音值不能平分成兩個");
      const hadStart = neHasTie(n.el, "start");
      neSetQ(n.el, half, div);
      const c = n.el.cloneNode(true);
      neRm(c, "lyric");
      c.querySelectorAll(":scope > notations > slur").forEach((x) => x.remove());
      if (!neKid(c, "rest")) { neSetTie(c, "stop", false); neSetTie(c, "start", hadStart); neSetTie(n.el, "start", false); }
      neAfter(n.el, c);
      neClearBeams(mel);
      neFixTies();
      return { msg: "已拆成兩個音" };
    });
  }
  function neMerge() {
    neEdit((n) => {
      neDurOk(n);
      neEnsureDivs();
      const { div, mel } = neCtx(neSel.m);
      const list = neV1(mel), k = list.indexOf(n.el), nx = list[k + 1];
      if (!nx) throw new NeErr("後面沒有同一小節的音可以合併");
      if (neChord(nx).length > 1) throw new NeErr("下一個是和弦，不能合併");
      const total = neQ(n.el, div) + neQ(nx, div);
      const nxStart = neHasTie(nx, "start");
      nx.remove();
      if (neTypeOf(total)) { neSetQ(n.el, total, div); if (!neKid(n.el, "rest")) neSetTie(n.el, "start", nxStart); }
      else { neSetTie(n.el, "start", false); neFill(n.el, total, div); if (nxStart && !neKid(n.el, "rest")) { const l = neV1(mel); neSetTie(l[l.indexOf(n.el) + nePieces(total).length - 1], "start", true); } }
      neClearBeams(mel);
      neFixTies();
      return { msg: neTypeOf(total) ? "已合併" : "合起來不是單一音值，改成兩個音加連結線" };
    });
  }
  function neLyric() {
    const v = parseInt($("neVerse").value) || 1, text = $("neLyric").value.trim();
    neEdit((n) => {
      if (n.rest) throw new NeErr("休止符沒有歌詞");
      const el = n.el, doc = el.ownerDocument;
      const lys = neKids(el, "lyric").filter((l) => l.getAttribute("number") !== "jp");
      let ly = lys.find((l) => parseInt(l.getAttribute("number")) === v) || (lys.every((l) => !l.getAttribute("number")) ? lys[v - 1] : null);
      const old = ly ? [...ly.querySelectorAll("text")].map((t) => t.textContent).join("").trim() : "";
      if (old === text) return false;
      if (!text) { if (ly) ly.remove(); return { sound: false, msg: "已刪除這個音的歌詞" }; }
      if (!ly) {
        ly = neMk(doc, "lyric"); ly.setAttribute("number", v);
        ly.appendChild(neMk(doc, "syllabic", "single"));
        ly.appendChild(neMk(doc, "text", text));
        const after = lys.find((l) => (parseInt(l.getAttribute("number")) || 0) > v);
        if (after) el.insertBefore(ly, after); else nePut(el, ly);
      } else {
        [...ly.children].filter((c) => c.tagName === "text" || c.tagName === "elision" || (c.tagName === "syllabic" && c !== neKid(ly, "syllabic"))).forEach((c) => c.remove());
        if (!neKid(ly, "syllabic")) ly.insertBefore(neMk(doc, "syllabic", "single"), ly.firstChild);
        neKid(ly, "syllabic").after(neMk(doc, "text", text));
      }
      return { sound: false, msg: $("lyricText").value.trim() ? "已改檔案裡的歌詞；目前畫面用的是「📝 標題與歌詞」貼上的歌詞，清空那裡才看得到。" : "已更新歌詞" };
    });
  }
  function neBeep(midi) {
    if (!$("neSound").checked) return;
    try {
      if (!neActx) neActx = new (window.AudioContext || window.webkitAudioContext)();
      const c = neActx, t = c.currentTime + 0.01;
      const o = c.createOscillator(), g = c.createGain();
      o.type = "triangle"; o.frequency.value = 440 * Math.pow(2, (midi - 69) / 12);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.3, t + 0.01); g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
      o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + 0.32);
    } catch (e) {}
  }

  // ---------- 編輯模式開關 ----------
  function neSetTab(t) {
    neTab = t;
    document.querySelectorAll("#neTabs [data-ne-tab]").forEach((b) => b.classList.toggle("on", b.dataset.neTab === t));
    $("nePick").hidden = t !== "pick";
    $("neText").hidden = t !== "text";
    neSync();
  }
  var neReady = false;
  function neSync() {
    if (!neReady) return;
    const want = sideCur === "ed" && neTab === "pick";
    if (want && !neOn) neSetOn(true);
    else if (!want && neOn && !(isNarrow() && sideCur === "")) neSetOn(false);
    neDock();
  }
  function neSetOn(on) {
    neOn = on;
    $("sheet").classList.toggle("editing", on);
    if (!on) { neSel = null; neMark(false); }
    else { neMark(false); neAskTranspose(); }
    neInspect();
    neDock();
  }
  // 手機：編輯時把檢視器移到畫面底部（側欄關起來也能改）
  function neDock() {
    const dock = $("neDock"), insp = $("neInspWrap");
    const want = neOn && isNarrow() && sideCur !== "ed"; // 抽屜開著時檢視器留在抽屜裡
    if (want && insp.parentNode !== dock) { dock.appendChild(insp); }
    else if (!want && insp.parentNode === dock) { $("nePick").insertBefore(insp, $("nePick").firstChild); }
    dock.hidden = !want;
    document.body.classList.toggle("ne-docked", want);
  }
  let neAsking = false;
  async function neAskTranspose() {
    if (!parsed || !neOn || neAsking || !origText) return;
    const tp = tpVal();
    if (!tp) return;
    neAsking = true;
    const r = await uiDialog({ title: "目前有移調", msg: `目前移調 ${tp > 0 ? "+" : ""}${tp}。要把移調套用到樂譜再編輯，還是回到原調編輯？`, buttons: [{ v: "apply", label: "套用移調" }, { v: "orig", label: "回原調", alt: true }], noCancel: true });
    neAsking = false;
    if (r && r.v === "apply") {
      neUndo.push(origText); neRedo = [];
      const t = transposeXml(origText, tp);
      $("tpSemi").value = 0; $("tpPreset").value = "";
      neApply(t);
      neSetDirty(true);
      neMsg("已把移調套用到樂譜", true);
    } else {
      tpSet(0);
    }
  }
  function neAfterTranspose() { if (neOn && tpVal()) neAskTranspose(); }

  // ---------- 載入、來源、未存檔 ----------
  function neOnLoad(fromSample) {
    neUndo = []; neRedo = []; neSel = null;
    neSetDirty(false);
    scoreSource = { type: fromSample ? "sample" : "local" };
    if (neOn) setTimeout(neAskTranspose, 0);
  }
  function setScoreSource(s) { scoreSource = s; neSaveUi(); }
  function scoreSourceRemap(from, to) { if (scoreSource.type === "library" && scoreSource.file === from) { scoreSource = { ...scoreSource, file: to }; neSaveUi(); } }
  function neSetDirty(d) {
    neDirty = d;
    $("neDirtyTag").hidden = !d;
    if (parsed) showMeta();
    clearTimeout(neDraftTimer);
    if (d) neDraftTimer = setTimeout(() => store.set("noteEditDraft", JSON.stringify({ text: origText, source: scoreSource, title: fileBase(), savedAt: new Date().toISOString() })), 1000);
  }
  function neSaved(msg) {
    neSetDirty(false);
    clearTimeout(neDraftTimer);
    store.set("noteEditDraft", "");
    neMsg(msg || "已存檔", true);
    $("neSrcMsg") && ($("neSrcMsg").textContent = msg || "");
  }
  // 開別的曲子前：有未存檔的修改就先問
  async function neGuard() {
    if (!neDirty) return true;
    const r = await uiDialog({ title: "還沒存檔", msg: "目前的修改還沒存檔。要先存檔嗎？", buttons: [{ v: "save", label: "存檔" }, { v: "drop", label: "不存", alt: true }] });
    if (!r) return false;
    if (r.v === "save") return await neSave();
    neSetDirty(false); store.set("noteEditDraft", "");
    return true;
  }
  window.addEventListener("beforeunload", (e) => { if (neDirty) { e.preventDefault(); e.returnValue = ""; } });

  // ---------- 存檔 ----------
  const neIsLibXml = () => scoreSource.type === "library" && /\.(musicxml|xml)$/i.test(scoreSource.file);
  function neSaveUi() {
    const li = !!(libBridge && libBridge.loggedIn());
    $("neSaveBack").hidden = !(li && neIsLibXml());
    $("neSaveAs").hidden = !li && !(libBridge && store.get("libKey"));
    const s = scoreSource;
    $("neSrc").textContent = "來源：" + (s.type === "library" ? "樂譜庫「" + s.file + "」" + (neIsLibXml() ? "" : "（不是 MusicXML，存檔會另存成 .musicxml）") : s.type === "local" ? (s.name ? "本機檔案「" + s.name + "」" : "本機檔案") + "（不會改到你電腦裡的檔，請下載或另存到樂譜庫）" : s.type === "sample" ? "範例" : s.type === "generated" ? "唱歌輸入／線上編寫／MIDI 轉換" : "");
  }
  function neXml() {
    const d = new DOMParser().parseFromString(origText, "application/xml");
    if (d.querySelector("parsererror")) throw new Error("修改後的 MusicXML 格式有問題，沒有存檔");
    parseScore(origText);
    return origText;
  }
  function neB64(str) {
    const b = new TextEncoder().encode(str);
    let s = "";
    for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
    return btoa(s);
  }
  async function neSave() {
    if (libBridge && store.get("libKey") && (await libBridge.ensure())) return neIsLibXml() ? neSaveBack(false) : neSaveAs();
    return neDownload();
  }
  function neDownload() {
    try { downloadBlob(fileBase() + ".musicxml", neXml(), "application/vnd.recordare.musicxml+xml"); }
    catch (e) { neMsg(e.message); return false; }
    neSaved("已下載 MusicXML");
    return true;
  }
  async function neSaveBack(force) {
    let xml;
    try { xml = neXml(); } catch (e) { neMsg(e.message); return false; }
    try {
      neMsg("存檔中…", true);
      const d = await libBridge.call("save", { json: { file: scoreSource.file, data: neB64(xml), baseUpdatedAt: force ? null : scoreSource.uploadedAt || null } });
      setScoreSource({ type: "library", file: d.item.file, uploadedAt: d.item.uploadedAt });
      libBridge.setData(d); libBridge.opened(d.item.file);
      neSaved("已存回樂譜庫（舊版已自動備份，可在樂譜庫 ⋯ →「版本紀錄」還原）");
      return true;
    } catch (e) {
      if (e.status === 409) {
        const r = await uiDialog({ title: "這首在別的地方被改過", msg: "樂譜庫裡的這首，在你開啟之後被別的裝置或視窗改過了。", buttons: [{ v: "over", label: "還是覆蓋", danger: true }, { v: "as", label: "另存新檔", alt: true }] });
        if (!r) return false;
        return r.v === "over" ? neSaveBack(true) : neSaveAs();
      }
      if (e.status === 404) { neMsg(e.message); return neSaveAs(); }
      neMsg("存檔失敗：" + e.message);
      return false;
    }
  }
  async function neSaveAs() {
    let xml;
    try { xml = neXml(); } catch (e) { neMsg(e.message); return false; }
    if (!libBridge || !(await libBridge.ensure())) { neMsg("請先登入樂譜庫（📚）"); return false; }
    const srcFolder = scoreSource.type === "library" && scoreSource.file.includes("/") ? scoreSource.file.slice(0, scoreSource.file.lastIndexOf("/")) : "";
    const r = await uiDialog({ title: "另存到樂譜庫", msg: "曲名（檔名）與資料夾：", input: fileBase(), folders: libBridge.folders(), folder: srcFolder, buttons: [{ v: "ok", label: "存檔" }] });
    if (!r || !r.text) return false;
    const name = r.text.replace(/\.(musicxml|xml|mxl|midi?)$/i, "").replace(/[\\/:*?"<>|]/g, "_") + ".musicxml";
    const folder = (r.folder || "").replace(/^\/+|\/+$/g, "");
    let path = (folder ? folder + "/" : "") + name;
    try {
      neMsg("存檔中…", true);
      if (libBridge.findItem(path)) {
        const c = await uiDialog({ title: "已經有同名的樂譜", msg: `「${folder || "樂譜庫"}」裡已經有「${name}」。`, buttons: [{ v: "over", label: "覆蓋（舊版會備份）", danger: true }, { v: "both", label: "改名存（加 (2)）", alt: true }] });
        if (!c) { neMsg(""); return false; }
        if (c.v === "over") {
          const d = await libBridge.call("save", { json: { file: path, data: neB64(xml) } });
          setScoreSource({ type: "library", file: d.item.file, uploadedAt: d.item.uploadedAt });
          libBridge.setData(d); libBridge.opened(path);
          neSaved("已存到樂譜庫「" + path + "」");
          return true;
        }
        let k = 2, nm = name;
        while (libBridge.findItem((folder ? folder + "/" : "") + nm)) nm = name.replace(/\.musicxml$/, ` (${k++}).musicxml`);
        path = (folder ? folder + "/" : "") + nm;
      }
      const d = await libBridge.call("upload", { json: { name: path.split("/").pop(), folder, data: neB64(xml) } });
      libBridge.setData(d);
      const it = libBridge.findItem(path) || { file: path, uploadedAt: null };
      setScoreSource({ type: "library", file: it.file, uploadedAt: it.uploadedAt });
      libBridge.opened(it.file);
      neSaved("已存到樂譜庫「" + it.file + "」");
      return true;
    } catch (e) { neMsg("存檔失敗：" + e.message); return false; }
  }

  // ---------- 自動草稿：上次沒存的修改 ----------
  function neCheckDraft() {
    let d = null;
    try { d = JSON.parse(store.get("noteEditDraft") || "null"); } catch (e) {}
    if (!d || !d.text) return;
    const t = new Date(d.savedAt);
    const when = isNaN(t) ? "" : `${t.getMonth() + 1}/${t.getDate()} ${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}`;
    uiDialog({ title: "有上次沒存的修改", msg: `有上次沒存的修改（${when}《${d.title || "未命名"}》），要還原嗎？`, buttons: [{ v: "load", label: "還原" }, { v: "drop", label: "丟掉", alt: true }], noCancel: true }).then(async (r) => {
      if (!r || r.v !== "load") { store.set("noteEditDraft", ""); return; }
      await loadText(d.text, false);
      setScoreSource(d.source || { type: "local" });
      neUndo = [];
      neSetDirty(true);
      openPanel("ed"); neSetTab("pick");
      neMsg("已還原上次的修改，記得存檔", true);
    });
  }

  // ---------- 事件 ----------
  (function initNoteEdit() {
    document.querySelectorAll("#neTabs [data-ne-tab]").forEach((b) => b.addEventListener("click", () => {
      neSetTab(b.dataset.neTab);
      // 手機：選「點選修改」後收起抽屜，讓出樂譜；修改工具列固定在底部
      if (b.dataset.neTab === "pick" && isNarrow()) { openPanel(""); neMsg("點譜上的音來修改"); }
    }));
    document.querySelectorAll('[data-go="ed"]').forEach((b) => b.addEventListener("click", () => neSetTab("text")));
    $("sheet").addEventListener("click", (e) => {
      if (!neOn) return;
      const r = e.target.closest && e.target.closest("rect.nh");
      if (!r) return;
      neSelect(parseInt(r.dataset.m), parseInt(r.dataset.i), false);
      const n = neNote(); if (n && !n.rest) neBeep(midiOf(n.pitch));
    });
    document.querySelectorAll("#neDigits [data-d]").forEach((b) => b.addEventListener("click", () => neDigit(parseInt(b.dataset.d))));
    document.querySelectorAll("#neDurs [data-q]").forEach((b) => b.addEventListener("click", () => neSetDur(parseFloat(b.dataset.q))));
    const acts = { octDown: () => neOct(-1), octUp: () => neOct(1), sharp: () => neAlter(1), flat: () => neAlter(-1), natural: () => neAlter(null), dot: neDot, rest: neRest, tie: neTie, split: neSplit, merge: neMerge };
    document.querySelectorAll("[data-ne-act]").forEach((b) => b.addEventListener("click", () => acts[b.dataset.neAct]()));
    $("nePrev").addEventListener("click", () => neMove(-1));
    $("neNext").addEventListener("click", () => neMove(1));
    $("neMoreBtn").addEventListener("click", () => $("neDock").classList.toggle("more"));
    $("neDone").addEventListener("click", () => { if (isNarrow()) neSetOn(false); else openPanel(""); });
    $("neUndo").addEventListener("click", () => neUndoRedo(true));
    $("neRedo").addEventListener("click", () => neUndoRedo(false));
    $("neVerse").addEventListener("change", neFillLyric);
    $("neLyric").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); neLyric(); } });
    $("neLyric").addEventListener("change", neLyric);
    $("neSaveBack").addEventListener("click", () => neSaveBack(false));
    $("neSaveAs").addEventListener("click", () => neSaveAs());
    $("neDl").addEventListener("click", neDownload);
    document.addEventListener("keydown", (e) => {
      if (!$("libDlg").hidden || !$("libFull").hidden) return;
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement && document.activeElement.tagName) && document.activeElement.type !== "checkbox" && document.activeElement.type !== "radio" && document.activeElement.type !== "range";
      const mod = e.ctrlKey || e.metaKey;
      if (mod && (e.key === "s" || e.key === "S")) { if (parsed) { e.preventDefault(); neSave(); } return; }
      if (typing) return;
      if (e.key === " " && !mod) {
        if (!parsed) return;
        e.preventDefault();
        if (playing) stopPlay();
        else { const n = neOn && neNote(); if (n) { timeline(); startPlay(n.tq); } else startPlay(); }
        return;
      }
      if (!neOn) return;
      if (mod && (e.key === "z" || e.key === "Z")) { e.preventDefault(); neUndoRedo(!e.shiftKey); return; }
      if (mod && (e.key === "y" || e.key === "Y")) { e.preventDefault(); neUndoRedo(false); return; }
      if (mod || e.altKey) return;
      const k = e.key;
      let done = true;
      if (k === "ArrowLeft") neMove(-1);
      else if (k === "ArrowRight") neMove(1);
      else if (k === "Escape") { neSel = null; neMark(false); neInspect(); }
      else if (!neNote()) done = false;
      else if (/^[1-7]$/.test(k)) neDigit(parseInt(k));
      else if (k === "0" || k === "Delete" || k === "Backspace") neRest();
      else if (k === "ArrowUp") e.shiftKey ? neOct(1) : neStep(1);
      else if (k === "ArrowDown") e.shiftKey ? neOct(-1) : neStep(-1);
      else if (k === "=" || k === "+") neAlter(1);
      else if (k === "-" || k === "_") neAlter(-1);
      else if (k === "[") neDurBy(0.5);
      else if (k === "]") neDurBy(2);
      else if (k === ".") neDot();
      else if (k === "t" || k === "T") neTie();
      else done = false;
      if (done) e.preventDefault();
    });
    window.addEventListener("resize", () => neDock());
    neReady = true;
    neSetTab("pick");
    setTimeout(neCheckDraft, 300);
  })();
