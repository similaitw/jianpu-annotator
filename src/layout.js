  // ---------- 版面設定面板：數字設定、預設組、記憶、匯入／匯出 ----------
  const LAYOUT_IDS = ["perRow", "fontSize", "lyricSize", "sideMargin", "barPad", "rowGap", "jpGap", "lyLine", "showTies", "showSlurs", "showLyrics", "showStaff"];
  const LAYOUT_DEFAULT = { perRow: 4, fontSize: 17, lyricSize: 13, sideMargin: 14, barPad: 0, rowGap: 4, jpGap: 0, lyLine: 1.35, showTies: true, showSlurs: true, showLyrics: true, showStaff: true };
  const LAYOUT_PRESETS = {
    "預設": {},
    "A4 緊湊（每行 5 小節）": { perRow: 5, fontSize: 15, lyricSize: 12, sideMargin: 10, rowGap: 2 },
    "大字教學（每行 3 小節）": { perRow: 3, fontSize: 24, lyricSize: 17, sideMargin: 16, rowGap: 8, jpGap: 4 },
    "只看簡譜": { perRow: 4, showStaff: false, jpGap: 0 },
  };
  function readLayout() {
    const o = {};
    LAYOUT_IDS.forEach((id) => { const el = $(id); o[id] = el.type === "checkbox" ? el.checked : parseFloat(el.value); });
    return o;
  }
  function writeLayout(o) {
    LAYOUT_IDS.forEach((id) => {
      if (!(id in o)) return;
      const el = $(id);
      if (el.type === "checkbox") el.checked = !!o[id]; else if (Number.isFinite(+o[id])) el.value = o[id];
    });
  }
  function saveLayout() { store.set("jpLayout", JSON.stringify(readLayout())); }
  function applyLayout(o, doRender) {
    writeLayout({ ...LAYOUT_DEFAULT, ...o });
    saveLayout();
    if (doRender !== false) render();
  }
  (function initLayout() {
    try { const s = store.get("jpLayout"); if (s) writeLayout(JSON.parse(s)); } catch (e) {}
    const sel = $("layPreset");
    Object.keys(LAYOUT_PRESETS).forEach((n) => { const o = document.createElement("option"); o.textContent = n; sel.appendChild(o); });
    sel.addEventListener("change", () => { applyLayout(LAYOUT_PRESETS[sel.value] || {}); });
    $("layReset").addEventListener("click", () => { sel.value = "預設"; applyLayout({}); });
    $("layExport").addEventListener("click", () => downloadBlob("版面設定.json", JSON.stringify(readLayout(), null, 2), "application/json"));
    $("layImport").addEventListener("change", async (e) => {
      const f = e.target.files[0]; e.target.value = "";
      if (!f) return;
      try { applyLayout(JSON.parse(await f.text())); $("layErr").textContent = ""; } catch (er) { $("layErr").textContent = "匯入失敗：不是有效的版面設定檔"; }
    });
    LAYOUT_IDS.forEach((id) => { $(id).addEventListener("input", saveLayout); $(id).addEventListener("change", saveLayout); });
  })();
  // ---- 頁內對話框（不用 alert／confirm／prompt） ----
  function uiDialog(o) {
    return new Promise((done) => {
      const w = $("libDlg"), body = $("dlgBody"), btns = $("dlgBtns");
      $("dlgT").textContent = o.title || "";
      $("dlgMsg").textContent = o.msg || "";
      body.innerHTML = ""; btns.innerHTML = "";
      let inp = null, sel = null, newInp = null, chk = null;
      if (o.input != null) {
        inp = document.createElement("input"); inp.type = "text"; inp.value = o.input; inp.placeholder = o.placeholder || "";
        body.appendChild(inp);
      }
      if (o.folders) {
        sel = document.createElement("select");
        const opt = (v, t) => { const e = document.createElement("option"); e.value = v; e.textContent = t; sel.appendChild(e); };
        opt("", "📚 樂譜庫（根目錄）");
        o.folders.forEach((f) => opt(f, "　".repeat(f.split("/").length - 1) + "📁 " + leaf(f)));
        opt("\u0000new", "＋ 新資料夾…");
        sel.value = o.folder != null && o.folders.concat("").includes(o.folder) ? o.folder : "";
        newInp = document.createElement("input"); newInp.type = "text"; newInp.placeholder = "新資料夾名稱，例：薩克斯風/練習曲"; newInp.hidden = true;
        sel.addEventListener("change", () => { newInp.hidden = sel.value !== "\u0000new"; if (!newInp.hidden) newInp.focus(); });
        body.append(sel, newInp);
      }
      let chs = null;
      if (o.choices) {
        chs = document.createElement("div"); chs.className = "dlg-choices";
        o.choices.forEach(([v, t], i) => {
          const l = document.createElement("label"); l.className = "chk";
          const rd = document.createElement("input"); rd.type = "radio"; rd.name = "dlgChoice"; rd.value = v; rd.checked = i === 0;
          l.append(rd, document.createTextNode(" " + t)); chs.appendChild(l);
        });
        body.appendChild(chs);
      }
      if (o.check) {
        const l = document.createElement("label"); l.className = "chk";
        chk = document.createElement("input"); chk.type = "checkbox";
        l.append(chk, document.createTextNode(" " + o.check)); body.appendChild(l);
      }
      const finish = (v) => {
        w.hidden = true;
        document.removeEventListener("keydown", onKey, true);
        done(v);
      };
      const result = (b) => ({
        v: b.v,
        text: inp ? inp.value.trim() : "",
        folder: sel ? (sel.value === "\u0000new" ? newInp.value.trim() : sel.value) : null,
        isNew: sel ? sel.value === "\u0000new" : false,
        check: chk ? chk.checked : false,
        choice: chs ? (chs.querySelector("input:checked") || {}).value : null,
      });
      const all = (o.buttons || [{ v: "ok", label: "確定" }]).concat(o.noCancel ? [] : [{ v: null, label: "取消", alt: true }]);
      let first = null;
      all.forEach((b) => {
        const e = document.createElement("button"); e.type = "button"; e.textContent = b.label;
        if (b.danger) e.className = "danger-b"; else if (b.alt) e.className = "alt";
        e.addEventListener("click", () => finish(b.v === null ? null : result(b)));
        btns.appendChild(e);
        if (!first) first = e;
      });
      const onKey = (e) => {
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(null); }
        else if (e.key === "Enter" && e.target.tagName === "INPUT" && e.target.type === "text") { e.preventDefault(); first.click(); }
      };
      document.addEventListener("keydown", onKey, true);
      w.hidden = false;
      if (inp) { inp.focus(); inp.select(); } else first.focus();
    });
  }
  $("libDlg").addEventListener("click", (e) => { if (e.target === $("libDlg")) $("dlgBtns").lastElementChild.click(); });
  // ---------- 上方選單（開啟／新增／速度／匯出） ----------
  (function initMenus() {
    const menus = [...document.querySelectorAll(".top details.menu")];
    const closeAll = (except) => menus.forEach((m) => { if (m !== except) m.open = false; });
    menus.forEach((m) => m.addEventListener("toggle", () => { if (m.open) closeAll(m); }));
    document.addEventListener("click", (e) => {
      const inMenu = e.target.closest(".top details.menu");
      if (!inMenu) { closeAll(); return; }
      if (e.target.closest(".menu-box .mi")) setTimeout(() => (inMenu.open = false), 0);
    });
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      const wasOpen = menus.some((m) => m.open) || !$("railPop").hidden;
      closeAll(); $("railPop").hidden = true;
      // 手機：沒有其他東西要關時，Esc 關閉抽屜
      if (!wasOpen && isNarrow() && sideCur && $("libDlg").hidden && $("libFull").hidden) openPanel("");
    });
  })();
  // ---------- 左側圖示列＋面板（同一時間只開一個） ----------
  const SIDE_KEY = "jpSide";
  let sideCur = "";
  function isNarrow() { return window.matchMedia("(max-width:899px)").matches; }
  function openPanel(name) {
    name = name || "";
    document.querySelectorAll("#sideBody > .sp").forEach((s) => (s.hidden = s.dataset.p !== name));
    $("side").hidden = !name;
    sideCur = name;
    document.querySelectorAll("#rail [data-panel]").forEach((b) => b.classList.toggle("on", b.dataset.panel === name));
    $("railMore").classList.toggle("on", ["ed", "midi", "sing", "px"].includes(name));
    document.querySelectorAll("#railPop [data-pop]").forEach((b) => b.classList.toggle("on", b.dataset.pop === name));
    $("railPop").hidden = true;
    $("side").style.transform = "";
    if (!isNarrow()) store.set(SIDE_KEY, name || "none");
    neSync();
  }
  (function initSide() {
    document.querySelectorAll("#rail [data-panel]").forEach((b) => b.addEventListener("click", () => {
      openPanel(b.dataset.panel === sideCur ? "" : b.dataset.panel);
    }));
    document.querySelectorAll("[data-go]").forEach((b) => b.addEventListener("click", () => openPanel(b.dataset.go)));
    $("sideClose").addEventListener("click", () => openPanel(""));
    // 手機：底部分頁列的「⋯ 更多」（✎ 🎹 🎤）
    $("railMore").addEventListener("click", (e) => {
      e.stopPropagation();
      $("railPop").hidden = !$("railPop").hidden;
    });
    document.querySelectorAll("#railPop [data-pop]").forEach((b) => b.addEventListener("click", () => openPanel(b.dataset.pop === sideCur ? "" : b.dataset.pop)));
    document.addEventListener("click", (e) => { if (!$("railPop").hidden && !e.target.closest("#railPop")) $("railPop").hidden = true; });
    // 手機：抽屜往下滑關閉
    (function swipe() {
      const side = $("side"), grab = $("sideGrab");
      let y0 = null, dy = 0;
      const start = (y) => { y0 = y; dy = 0; side.style.transition = "none"; };
      const move = (y) => { if (y0 == null) return; dy = Math.max(0, y - y0); side.style.transform = `translateY(${dy}px)`; };
      const end = () => {
        if (y0 == null) return;
        side.style.transition = "";
        if (dy > 70) openPanel(""); else side.style.transform = "";
        y0 = null;
      };
      grab.addEventListener("touchstart", (e) => start(e.touches[0].clientY), { passive: true });
      grab.addEventListener("touchmove", (e) => { e.preventDefault(); move(e.touches[0].clientY); }, { passive: false });
      grab.addEventListener("touchend", end);
      grab.addEventListener("pointerdown", (e) => { if (e.pointerType === "mouse") { start(e.clientY); grab.setPointerCapture(e.pointerId); } });
      grab.addEventListener("pointermove", (e) => { if (e.pointerType === "mouse") move(e.clientY); });
      grab.addEventListener("pointerup", (e) => { if (e.pointerType === "mouse") end(); });
      // 面板捲到最上面時，在標題列往下拉也可以關
      const body = $("sideBody");
      body.addEventListener("touchstart", (e) => { if (body.scrollTop <= 0 && e.target.closest("h3")) start(e.touches[0].clientY); }, { passive: true });
      body.addEventListener("touchmove", (e) => { if (y0 != null) move(e.touches[0].clientY); }, { passive: true });
      body.addEventListener("touchend", end);
    })();
    // 手機版的速度滑桿在「匯出 ▾」裡，和桌機的同步
    $("speed2").addEventListener("input", () => { $("speed").value = $("speed2").value; $("speed").dispatchEvent(new Event("input")); });
    $("speed").addEventListener("input", () => { $("speed2").value = $("speed").value; $("speedv2").textContent = $("speed").value + "%"; });
    const kindSync = () => document.querySelectorAll("#kindSeg [data-kind]").forEach((b) => b.classList.toggle("on", b.dataset.kind === $("kind").value));
    document.querySelectorAll("#kindSeg [data-kind]").forEach((b) => b.addEventListener("click", () => {
      if ($("kind").value === b.dataset.kind) return;
      $("kind").value = b.dataset.kind; kindSync();
      $("kind").dispatchEvent(new Event("change"));
    }));
    kindSync();
    const saved = store.get(SIDE_KEY);
    if (isNarrow()) openPanel("");
    else if (saved === "none") openPanel("");
    else if (saved === "lib") setTimeout(() => { if ($("libTab").hidden) openPanel("tag"); else if (sideCur !== "lib") $("libTab").click(); }, 0);
    else openPanel(saved && $("sideBody").querySelector(`.sp[data-p="${saved}"]`) ? saved : "tag");
  })();
