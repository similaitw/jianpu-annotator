  // =====================================================================
  //  移調：以半音為單位移動整首曲子（調號一起換，音名依新調號拼寫）
  //  做法：在 MusicXML 文件層面改 <key><fifths> 與每個 <pitch>，再交給 parseScore
  // =====================================================================
  const tpFifths = (f, s) => { let v = (((f + 7 * s) % 12) + 12) % 12; if (v > 6) v -= 12; return v; }; // 結果 -5..+6
  function tpPitch(p, s, fOld, fNew) {
    const oldT = TONIC_MAJOR_STEP[String(fOld)], newT = TONIC_MAJOR_STEP[String(fNew)];
    const dia = (((STEP_IDX[newT[0]] - STEP_IDX[oldT[0]]) % 7) + 7) % 7;
    // 找出和半音數最接近、且與調號主音字母差一致的音級移動量
    let d = dia, best = Infinity;
    for (let k = -3; k <= 3; k++) {
      const c = dia + 7 * k, err = Math.abs((c * 12) / 7 - s);
      if (err < best) { best = err; d = c; }
    }
    const midi = 12 * (p.octave + 1) + STEP_SEMI[STEP_IDX[p.step]] + p.alter + s;
    const abs = p.octave * 7 + STEP_IDX[p.step] + d;
    const step = STEPS[((abs % 7) + 7) % 7], octave = Math.floor(abs / 7);
    let alter = midi - (12 * (octave + 1) + STEP_SEMI[STEP_IDX[step]]);
    if (Math.abs(alter) > 2) { // 保險：改用最簡單的拼法
      const pc = ((midi % 12) + 12) % 12, names = ["C", 0, "C", 1, "D", 0, "E", -1, "E", 0, "F", 0, "F", 1, "G", 0, "A", -1, "A", 0, "B", -1, "B", 0];
      return { step: names[pc * 2], alter: names[pc * 2 + 1], octave: Math.floor((midi - names[pc * 2 + 1]) / 12) - 1 };
    }
    return { step, alter, octave };
  }
  function transposeXml(text, s) {
    if (!s) return text;
    const doc = new DOMParser().parseFromString(text, "application/xml");
    if (doc.querySelector("parsererror")) return text;
    doc.querySelectorAll("part").forEach((part) => {
      let fOld = 0, fNew = tpFifths(0, s);
      part.querySelectorAll("measure").forEach((m) => {
        for (const el of m.querySelectorAll("attributes key fifths, note")) {
          if (el.tagName === "fifths") {
            fOld = parseInt(el.textContent) || 0; fNew = tpFifths(fOld, s);
            el.textContent = String(fNew);
            continue;
          }
          const pe = el.querySelector("pitch");
          if (!pe) continue;
          const g = (q) => pe.querySelector(q);
          const p = { step: g("step").textContent.trim(), alter: g("alter") ? Math.round(parseFloat(g("alter").textContent)) : 0, octave: parseInt(g("octave").textContent) };
          const n = tpPitch(p, s, fOld, fNew);
          g("step").textContent = n.step; g("octave").textContent = String(n.octave);
          let a = g("alter");
          if (n.alter) { if (!a) { a = doc.createElement("alter"); pe.insertBefore(a, g("octave")); } a.textContent = String(n.alter); }
          else if (a) a.remove();
          const acc = el.querySelector("accidental"); // 原本的臨時記號已不適用，交給顯示端重算
          if (acc) acc.remove();
        }
      });
    });
    return new XMLSerializer().serializeToString(doc);
  }
