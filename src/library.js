  // ---------- 我的樂譜庫（雲端私人儲存，要密碼）：檔案總管模式 ----------
  // 平常不顯示；網址加 ?lib（或 #lib）或曾經登入過，才出現「📚」圖示。
  // 側欄：資料夾樹（可折疊）＋最近開啟＋搜尋＋拖拉上傳；「⤢ 展開」：整頁的檔案總管（表格、多選、排序）。
  (function initLibrary() {
    const tab = $("libTab"), list = $("libList"), q = $("libSearch");
    const API = "/api/lib";
    const EXT_RE = /\.(musicxml|xml|mxl|midi?)$/i;
    const DT = "application/x-jp-lib"; // 內部拖拉（移動）用的資料型別
    let items = [], extraFolders = [];
    let key = store.get("libKey");
    let cur = "";          // 目前開著的樂譜（樂譜庫路徑）
    let curFolder = "";    // 側欄選取的資料夾＝上傳目的地（""＝根目錄）
    let lfFolder = null;   // 展開模式目前資料夾：null＝全部
    let selected = new Set();
    let lastClick = null;
    const loadJSON = (k, d) => { try { return JSON.parse(store.get(k)) || d; } catch (e) { return d; } };
    let recent = loadJSON("libRecent", []);
    const folded = new Set(loadJSON("libFold", []));
    const saveRecent = () => store.set("libRecent", JSON.stringify(recent));
    const saveFold = () => store.set("libFold", JSON.stringify([...folded]));
    const wantLib = /[?&#]lib\b/.test(location.search + location.hash);
    if (key || wantLib) { tab.hidden = false; $("libMenu").hidden = false; }

    // ---- 小工具 ----
    const parentOf = (f) => (f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : "");
    const leaf = (f) => f.slice(f.lastIndexOf("/") + 1);
    const joinPath = (folder, name) => (folder ? folder + "/" : "") + name;
    const folderLabel = (f) => (f ? f.split("/").join(" › ") : "樂譜庫（根目錄）");
    const byTitle = (a, b) => a.title.localeCompare(b.title, "zh-Hant");
    const fmtSize = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round((n || 0) / 1024)) + " KB");
    const fmtDate = (s) => { const d = new Date(s); return isNaN(d) ? "" : `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`; };
    const findItem = (f) => items.find((it) => it.file === f);
    const under = (p, f) => p === f || p.startsWith(f + "/");
    function allFolders() {
      const s = new Set();
      const add = (f) => { const p = f.split("/"); for (let i = 1; i <= p.length; i++) s.add(p.slice(0, i).join("/")); };
      items.forEach((it) => it.folder && add(it.folder));
      extraFolders.forEach((f) => f && add(f));
      return [...s].sort((a, b) => a.localeCompare(b, "zh-Hant"));
    }
    const childFolders = (f) => allFolders().filter((x) => parentOf(x) === f);
    const filesIn = (f) => items.filter((it) => it.folder === f).sort(byTitle);
    const countUnder = (f) => items.filter((it) => !f || under(it.folder, f)).length;
    const matches = (k) => items.filter((it) => (it.title + " " + it.folder).toLowerCase().includes(k)).sort(byTitle);

    const err = (m) => { $("libErr").textContent = m || ""; $("lfErr").textContent = m || ""; };
    const setState = (m) => { $("libState").textContent = m || ""; $("lfState").textContent = m || ""; };
    async function call(a, opt) {
      opt = opt || {};
      const headers = Object.assign({ "x-lib-key": encodeURIComponent(key) }, opt.json ? { "Content-Type": "application/json" } : {});
      const r = await fetch(API + "?a=" + a + (opt.qs || ""), { method: opt.json ? "POST" : "GET", headers, body: opt.json ? JSON.stringify(opt.json) : undefined, cache: "no-store" });
      if (opt.raw && r.ok) return r;
      let j = null;
      try { j = await r.json(); } catch (e) {}
      if (!r.ok) {
        const e = new Error((j && j.error) || "HTTP " + r.status);
        e.status = r.status;
        throw e;
      }
      return j;
    }
    async function busy(msg, fn) {
      err("");
      try { return await fn(); }
      catch (e) {
        if (e.status === 401) { logout("密碼錯誤或已變更，請重新登入。"); return; }
        err(msg + "：" + e.message);
      }
    }

    // ---- 頁內對話框（不用 alert／confirm／prompt） ----
    function dialog(o) {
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

    // ---- ⋯ 選單 ----
    const pop = $("libPop");
    function closePop() { pop.hidden = true; }
    function popMenu(anchor, entries) {
      pop.innerHTML = "";
      entries.forEach((en) => {
        if (en === "-") { const s = document.createElement("div"); s.className = "menu-sep"; pop.appendChild(s); return; }
        const b = document.createElement("button"); b.type = "button"; b.className = "mi" + (en[2] ? " " + en[2] : ""); b.textContent = en[0];
        b.addEventListener("click", (e) => { e.stopPropagation(); closePop(); en[1](); });
        pop.appendChild(b);
      });
      pop.hidden = false;
      const r = anchor.getBoundingClientRect(), pw = pop.offsetWidth, ph = pop.offsetHeight;
      let left = Math.min(r.right - pw, window.innerWidth - pw - 8); left = Math.max(8, left);
      let top = r.bottom + 4; if (top + ph > window.innerHeight - 8) top = Math.max(8, r.top - ph - 4);
      pop.style.left = left + "px"; pop.style.top = top + "px";
    }
    document.addEventListener("click", (e) => { if (!pop.hidden && !pop.contains(e.target)) closePop(); }, true);
    window.addEventListener("resize", closePop);
    $("sideBody").addEventListener("scroll", closePop);
    $("lfWrap").addEventListener("scroll", closePop);

    function fileMenu(it, anchor) {
      popMenu(anchor, [
        ["▶ 開啟", () => openLib(it)],
        ["✎ 重新命名…", () => renameFile(it)],
        ["📁 移到資料夾…", () => askMove([it.file])],
        ["⬇ 下載原檔", () => downloadFiles([it.file])],
        "-",
        ["🗑 刪除", () => deleteFiles([it.file]), "danger"],
      ]);
    }
    function folderMenu(f, anchor) {
      popMenu(anchor, [
        ["⬆ 上傳到這裡…", () => pickUpload(f)],
        ["＋ 新增子資料夾…", () => mkdir(f)],
        ["✎ 重新命名…", () => renameFolder(f)],
        ["📁 移到…", () => askMoveFolder(f)],
        "-",
        ["🗑 刪除資料夾", () => rmdir(f), "danger"],
      ]);
    }

    // ---- 資料 ----
    function setData(data) {
      items = (data && data.items) || [];
      extraFolders = (data && data.folders) || [];
      $("libCount").textContent = "共 " + items.length + " 首";
      const fs = allFolders();
      if (curFolder && !fs.includes(curFolder)) curFolder = "";
      if (lfFolder && !fs.includes(lfFolder)) lfFolder = null;
      selected = new Set([...selected].filter(findItem));
      if (cur && !findItem(cur)) cur = "";
      recent = recent.filter(findItem); saveRecent();
      if (data && data.errors && data.errors.length) err("有些沒有完成：" + data.errors.join("；"));
      draw();
    }
    function draw() { drawSide(); drawRecentMenu(); if (!$("libFull").hidden) drawFull(); }
    // 路徑改變後，把目前曲目、最近開啟、選取一起換掉
    function remap(fn) {
      if (cur) cur = fn(cur);
      recent = recent.map(fn);
      selected = new Set([...selected].map(fn));
    }

    // ---- 拖拉 ----
    function dragFiles(e, files) { e.dataTransfer.setData(DT, JSON.stringify({ files })); e.dataTransfer.effectAllowed = "move"; }
    function dropTarget(el, f) {
      const ok = (e) => [...e.dataTransfer.types].includes(DT);
      el.addEventListener("dragover", (e) => { if (!ok(e)) return; e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = "move"; el.classList.add("drop"); });
      el.addEventListener("dragleave", () => el.classList.remove("drop"));
      el.addEventListener("drop", (e) => {
        if (!ok(e)) return;
        e.preventDefault(); e.stopPropagation(); el.classList.remove("drop");
        let d; try { d = JSON.parse(e.dataTransfer.getData(DT)); } catch (er) { return; }
        if (d.files) moveFiles(d.files, f); else if (d.folder) moveFolder(d.folder, f);
      });
    }
    function uploadZone(zone, overlay, active, target) {
      let n = 0;
      const isFiles = (e) => [...e.dataTransfer.types].includes("Files") && active();
      zone.addEventListener("dragenter", (e) => { if (!isFiles(e)) return; n++; overlay.querySelector("b").textContent = folderLabel(target()); overlay.hidden = false; });
      zone.addEventListener("dragover", (e) => { if (!isFiles(e)) return; e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = "copy"; });
      zone.addEventListener("dragleave", (e) => { if (!isFiles(e)) return; if (--n <= 0) { n = 0; overlay.hidden = true; } });
      zone.addEventListener("drop", (e) => {
        if (!isFiles(e)) return;
        e.preventDefault(); e.stopPropagation(); n = 0; overlay.hidden = true;
        upload(e.dataTransfer.files, target());
      });
    }

    // ---- 側欄：資料夾樹 ----
    function fileRow(it, depth, showFolder) {
      const r = document.createElement("div");
      r.className = "lt-row lt-file" + (it.file === cur ? " cur" : "");
      r.style.paddingLeft = depth * 16 + 20 + "px";
      r.draggable = true; r.title = it.file;
      r.innerHTML = '<span class="lt-ic">🎵</span><span class="lt-name"></span>' + (showFolder && it.folder ? '<span class="lt-sub"></span>' : "") + '<button type="button" class="lt-more" title="更多">⋯</button>';
      r.querySelector(".lt-name").textContent = it.title;
      if (showFolder && it.folder) r.querySelector(".lt-sub").textContent = it.folder;
      r.addEventListener("click", (e) => { if (!e.target.closest(".lt-more")) openLib(it); });
      r.querySelector(".lt-more").addEventListener("click", (e) => { e.stopPropagation(); fileMenu(it, e.currentTarget); });
      r.addEventListener("dragstart", (e) => dragFiles(e, [it.file]));
      return r;
    }
    function folderRow(f, depth) {
      const r = document.createElement("div");
      const open = !folded.has(f);
      r.className = "lt-row lt-dir" + (f === curFolder ? " sel" : "");
      r.style.paddingLeft = depth * 16 + 4 + "px";
      r.title = f ? f + "（點一下展開／收合，並設為上傳目的地）" : "樂譜庫根目錄";
      r.innerHTML = `<span class="lt-tw">${f ? (open ? "▾" : "▸") : ""}</span><span class="lt-ic">${f ? (open ? "📂" : "📁") : "📚"}</span><span class="lt-name"></span><span class="lt-sub"></span>` + (f ? '<button type="button" class="lt-more" title="更多">⋯</button>' : "");
      r.querySelector(".lt-name").textContent = f ? leaf(f) : "樂譜庫";
      r.querySelector(".lt-sub").textContent = countUnder(f);
      r.addEventListener("click", (e) => {
        if (e.target.closest(".lt-more")) return;
        if (f && (curFolder === f || e.target.closest(".lt-tw"))) { if (open) folded.add(f); else folded.delete(f); saveFold(); }
        else if (f && !open) { folded.delete(f); saveFold(); }
        curFolder = f;
        drawSide();
      });
      if (f) {
        r.querySelector(".lt-more").addEventListener("click", (e) => { e.stopPropagation(); folderMenu(f, e.currentTarget); });
        r.draggable = true;
        r.addEventListener("dragstart", (e) => { e.dataTransfer.setData(DT, JSON.stringify({ folder: f })); e.dataTransfer.effectAllowed = "move"; });
      }
      dropTarget(r, f);
      return r;
    }
    function head(t) { const h = document.createElement("div"); h.className = "lt-h"; h.textContent = t; return h; }
    function drawSide() {
      const k = q.value.trim().toLowerCase();
      list.innerHTML = "";
      $("libTarget").textContent = folderLabel(curFolder);
      if (!items.length && !extraFolders.length) {
        list.innerHTML = '<div class="hint lt-empty">樂譜庫還是空的。把檔案拖進這裡，或按「⬆ 上傳」。</div>';
        return;
      }
      if (k) {
        const show = matches(k);
        list.appendChild(head(`搜尋結果（${show.length}）`));
        if (!show.length) list.insertAdjacentHTML("beforeend", '<div class="hint lt-empty">找不到符合的樂譜。</div>');
        show.forEach((it) => list.appendChild(fileRow(it, -1, true)));
        return;
      }
      const rec = recent.map(findItem).filter(Boolean);
      if (rec.length) {
        list.appendChild(head("最近開啟"));
        rec.forEach((it) => list.appendChild(fileRow(it, -1, true)));
        list.appendChild(head("全部樂譜"));
      }
      list.appendChild(folderRow("", 0));
      const walk = (f, depth) => {
        childFolders(f).forEach((c) => { list.appendChild(folderRow(c, depth)); if (!folded.has(c)) walk(c, depth + 1); });
        filesIn(f).forEach((it) => list.appendChild(fileRow(it, depth - 1, false)));
      };
      walk("", 1);
    }
    function drawRecentMenu() {
      const box = $("recentList");
      box.innerHTML = "";
      const rec = key ? recent.map(findItem).filter(Boolean) : [];
      $("recentBox").hidden = !rec.length;
      rec.forEach((it) => {
        const b = document.createElement("button"); b.type = "button"; b.className = "mi"; b.textContent = "🕘 " + it.title; b.title = it.file;
        b.addEventListener("click", () => openLib(it));
        box.appendChild(b);
      });
    }

    // ---- 展開模式（檔案總管） ----
    function openFull() {
      $("libFull").hidden = false;
      lfFolder = curFolder || null;
      selected.clear(); lastClick = null;
      drawFull();
    }
    function closeFull() { $("libFull").hidden = true; closePop(); selected.clear(); }
    const lfTarget = () => lfFolder || "";
    function treeNode(f, label, ic, depth, cnt) {
      const r = document.createElement("div");
      r.className = "lt-row" + (lfFolder === f ? " sel" : "");
      r.style.paddingLeft = depth * 16 + 6 + "px";
      r.innerHTML = '<span class="lt-ic"></span><span class="lt-name"></span><span class="lt-sub"></span>' + (f ? '<button type="button" class="lt-more" title="更多">⋯</button>' : "");
      r.querySelector(".lt-ic").textContent = ic;
      r.querySelector(".lt-name").textContent = label;
      r.querySelector(".lt-sub").textContent = cnt;
      r.addEventListener("click", (e) => { if (e.target.closest(".lt-more")) return; lfFolder = f; selected.clear(); lastClick = null; $("lfSearch").value = ""; drawFull(); });
      if (f) {
        r.querySelector(".lt-more").addEventListener("click", (e) => { e.stopPropagation(); folderMenu(f, e.currentTarget); });
        r.draggable = true;
        r.addEventListener("dragstart", (e) => { e.dataTransfer.setData(DT, JSON.stringify({ folder: f })); e.dataTransfer.effectAllowed = "move"; });
      }
      dropTarget(r, f || "");
      return r;
    }
    function lfFiles() {
      const k = $("lfSearch").value.trim().toLowerCase();
      let files = k ? matches(k) : lfFolder === null ? items.slice() : filesIn(lfFolder);
      const s = $("lfSort").value;
      if (s === "date") files.sort((a, b) => String(b.uploadedAt).localeCompare(String(a.uploadedAt)));
      else if (s === "size") files.sort((a, b) => (b.size || 0) - (a.size || 0));
      else files.sort(byTitle);
      return files;
    }
    function drawFull() {
      const t = $("lfTree"); t.innerHTML = "";
      t.appendChild(treeNode(null, "全部樂譜", "📚", 0, items.length));
      t.appendChild(treeNode("", "根目錄（未分類）", "📄", 0, filesIn("").length));
      allFolders().forEach((f) => t.appendChild(treeNode(f, leaf(f), "📁", f.split("/").length - 1, countUnder(f))));

      const k = $("lfSearch").value.trim();
      const cr = $("lfCrumb"); cr.innerHTML = "";
      const link = (txt, f) => { const a = document.createElement("a"); a.textContent = txt; a.addEventListener("click", () => { lfFolder = f; selected.clear(); $("lfSearch").value = ""; drawFull(); }); dropTarget(a, f || ""); return a; };
      if (k) cr.textContent = `🔍 搜尋「${k}」`;
      else if (lfFolder === null) cr.textContent = "📚 全部樂譜";
      else {
        cr.appendChild(link("📚 樂譜庫", ""));
        if (lfFolder) lfFolder.split("/").forEach((seg, i, arr) => { cr.append(" › "); cr.appendChild(i === arr.length - 1 ? document.createTextNode(seg) : link(seg, arr.slice(0, i + 1).join("/"))); });
      }

      const tb = $("lfRows"); tb.innerHTML = "";
      const dirs = !k && lfFolder !== null ? childFolders(lfFolder) : [];
      const files = lfFiles();
      dirs.forEach((f) => {
        const tr = document.createElement("tr"); tr.className = "lf-dir";
        tr.innerHTML = '<td></td><td class="nm"><span class="lf-name">📁 </span></td><td class="c-sm c-hide"></td><td class="c-sm c-hide"></td><td class="c-hide"></td><td><button type="button" class="lt-more" title="更多">⋯</button></td>';
        tr.querySelector(".lf-name").append(leaf(f));
        tr.children[3].textContent = countUnder(f) + " 首";
        tr.querySelector(".lf-name").addEventListener("click", () => { lfFolder = f; selected.clear(); drawFull(); });
        tr.addEventListener("dblclick", () => { lfFolder = f; selected.clear(); drawFull(); });
        tr.querySelector(".lt-more").addEventListener("click", (e) => { e.stopPropagation(); folderMenu(f, e.currentTarget); });
        tr.draggable = true;
        tr.addEventListener("dragstart", (e) => { e.dataTransfer.setData(DT, JSON.stringify({ folder: f })); e.dataTransfer.effectAllowed = "move"; });
        dropTarget(tr, f);
        tb.appendChild(tr);
      });
      files.forEach((it, idx) => {
        const tr = document.createElement("tr");
        tr.className = (selected.has(it.file) ? "on" : "") + (it.file === cur ? " cur" : "");
        tr.draggable = true;
        tr.innerHTML = '<td><input type="checkbox"></td><td class="nm"><span class="lf-name"></span></td><td class="c-sm c-hide"></td><td class="c-sm c-hide"></td><td class="c-sm c-hide"></td><td><button type="button" class="lt-more" title="更多">⋯</button></td>';
        const cb = tr.querySelector("input");
        cb.checked = selected.has(it.file);
        tr.querySelector(".lf-name").textContent = "🎵 " + it.title;
        tr.querySelector(".lf-name").title = "開啟";
        tr.children[2].textContent = it.folder || "—";
        tr.children[3].textContent = fmtSize(it.size);
        tr.children[4].textContent = fmtDate(it.uploadedAt);
        const toggle = (on, shift) => {
          if (shift && lastClick != null) {
            const [a, b] = [Math.min(lastClick, idx), Math.max(lastClick, idx)];
            for (let i = a; i <= b; i++) on ? selected.add(files[i].file) : selected.delete(files[i].file);
          } else on ? selected.add(it.file) : selected.delete(it.file);
          lastClick = idx;
          drawFull();
        };
        cb.addEventListener("click", (e) => { e.stopPropagation(); toggle(cb.checked, e.shiftKey); });
        tr.addEventListener("click", (e) => {
          if (e.target.closest(".lt-more")) return;
          if (e.target.closest(".lf-name")) { openLib(it); return; }
          toggle(!selected.has(it.file), e.shiftKey);
        });
        tr.querySelector(".lt-more").addEventListener("click", (e) => { e.stopPropagation(); fileMenu(it, e.currentTarget); });
        tr.addEventListener("dragstart", (e) => dragFiles(e, selected.has(it.file) ? [...selected] : [it.file]));
        tb.appendChild(tr);
      });
      if (!dirs.length && !files.length) tb.innerHTML = `<tr><td colspan="6" class="empty">${k ? "找不到符合的樂譜。" : "這裡還沒有樂譜。把檔案從電腦拖進來，或按「⬆ 上傳」。"}</td></tr>`;
      const allOn = files.length > 0 && files.every((it) => selected.has(it.file));
      $("lfAll").checked = allOn;
      $("lfAll").indeterminate = !allOn && files.some((it) => selected.has(it.file));
      $("lfSel").hidden = !selected.size;
      $("lfSelN").textContent = selected.size;
    }

    // ---- 動作 ----
    async function refresh() {
      err("");
      try {
        setData(await call("list"));
        $("libLogin").hidden = true; $("libMain").hidden = false;
      } catch (e) {
        if (e.status === 401) logout("密碼錯誤，請重新輸入。");
        else showLogin("無法讀取樂譜庫：" + e.message);
      }
    }
    function showLogin(msg) {
      $("libLogin").hidden = false; $("libMain").hidden = true; $("libCount").textContent = "";
      err(msg);
    }
    function logout(msg) {
      key = ""; store.set("libKey", ""); items = []; extraFolders = []; list.innerHTML = "";
      closeFull(); drawRecentMenu(); showLogin(msg);
    }
    async function openLib(it) {
      err(""); setState("開啟中：" + it.title + "…");
      try {
        const r = await call("file", { raw: true, qs: "&f=" + encodeURIComponent(it.file) });
        const blob = await r.blob();
        await openAnyFile(new File([blob], leaf(it.file), { type: "application/octet-stream" }));
        cur = it.file;
        recent = [it.file].concat(recent.filter((f) => f !== it.file)).slice(0, 5); saveRecent();
        setState("");
        if (!$("libFull").hidden) closeFull();
        draw();
        if (isNarrow()) openPanel("");
      } catch (e) { setState(""); err("開啟失敗：" + e.message); }
    }
    async function renameFile(it) {
      const r = await dialog({ title: "重新命名", msg: "位置：" + folderLabel(it.folder), input: it.title, buttons: [{ v: "ok", label: "改名" }] });
      if (!r || !r.text || r.text === it.title) return;
      await busy("改名失敗", async () => {
        const d = await call("rename", { json: { file: it.file, newName: r.text } });
        remap((f) => (f === it.file ? d.file : f));
        setData(d);
      });
    }
    async function moveFiles(files, folder) {
      files = files.filter((f) => parentOf(f) !== folder);
      if (!files.length) return;
      await busy("移動失敗", async () => {
        setState(`移動 ${files.length} 首到「${folderLabel(folder)}」…`);
        const d = await call("move", { json: { files, folder } });
        const ok = new Set(d.items.map((it) => it.file));
        const moved = new Map(files.map((f) => [f, joinPath(folder, leaf(f))]).filter(([, t]) => ok.has(t)));
        remap((f) => moved.get(f) || f);
        setState(`已移動 ${moved.size} 首到「${folderLabel(folder)}」`);
        setData(d);
      });
    }
    async function askMove(files) {
      const r = await dialog({ title: "移到資料夾", msg: files.length === 1 ? "「" + leaf(files[0]).replace(EXT_RE, "") + "」要移到：" : `已選 ${files.length} 首，要移到：`, folders: allFolders(), folder: parentOf(files[0]), buttons: [{ v: "ok", label: "移動" }] });
      if (!r) return;
      if (r.isNew && !r.folder) { err("請輸入新資料夾名稱。"); return; }
      await moveFiles(files, r.folder);
    }
    async function moveFolder(from, toParent) {
      const to = joinPath(toParent, leaf(from));
      if (to === from) return;
      if (under(toParent, from)) { err("不能把資料夾搬進它自己裡面。"); return; }
      await doRenameFolder(from, to);
    }
    async function askMoveFolder(f) {
      const r = await dialog({ title: "移動資料夾", msg: "「" + leaf(f) + "」要移到哪個資料夾底下：", folders: allFolders().filter((x) => !under(x, f)), folder: parentOf(f), buttons: [{ v: "ok", label: "移動" }] });
      if (!r) return;
      await moveFolder(f, r.folder);
    }
    async function doRenameFolder(from, to) {
      await busy("資料夾改名／移動失敗", async () => {
        setState("處理中…");
        const d = await call("renameFolder", { json: { from, to } });
        const swap = (p) => (under(p, from) ? to + p.slice(from.length) : p);
        remap((f) => { const i = f.lastIndexOf("/"); return i < 0 ? f : joinPath(swap(f.slice(0, i)), f.slice(i + 1)); });
        if (under(curFolder, from)) curFolder = swap(curFolder);
        if (lfFolder && under(lfFolder, from)) lfFolder = swap(lfFolder);
        [...folded].forEach((x) => { if (under(x, from)) { folded.delete(x); folded.add(swap(x)); } }); saveFold();
        setState("");
        setData(d);
      });
    }
    async function renameFolder(f) {
      const r = await dialog({ title: "資料夾重新命名", msg: "位置：" + folderLabel(parentOf(f)), input: leaf(f), buttons: [{ v: "ok", label: "改名" }] });
      if (!r || !r.text || r.text === leaf(f)) return;
      await doRenameFolder(f, joinPath(parentOf(f), r.text));
    }
    async function mkdir(parent) {
      const r = await dialog({ title: "新增資料夾", msg: "建立在：" + folderLabel(parent), input: "", placeholder: "資料夾名稱，例：薩克斯風", buttons: [{ v: "ok", label: "建立" }] });
      if (!r || !r.text) return;
      const f = joinPath(parent, r.text.replace(/^\/+|\/+$/g, ""));
      if (f.split("/").length > 3) { err("資料夾最多 3 層。"); return; }
      await busy("建立資料夾失敗", async () => {
        const d = await call("mkdir", { json: { folder: f } });
        if (parent) folded.delete(parent); saveFold();
        curFolder = f;
        if (!$("libFull").hidden) lfFolder = f;
        setData(d);
      });
    }
    async function rmdir(f) {
      const files = items.filter((it) => under(it.folder, f)).map((it) => it.file);
      const r = await dialog(files.length
        ? { title: "刪除資料夾", msg: `「${folderLabel(f)}」裡有 ${files.length} 首樂譜（含子資料夾）。\n要連同樂譜一起刪除嗎？刪了就救不回來。`, buttons: [{ v: "ok", label: `全部刪除（${files.length} 首）`, danger: true }] }
        : { title: "刪除資料夾", msg: `要刪除空資料夾「${folderLabel(f)}」嗎？`, buttons: [{ v: "ok", label: "刪除", danger: true }] });
      if (!r) return;
      await busy("刪除失敗", async () => {
        if (files.length) await call("deleteMany", { json: { files } });
        setData(await call("rmdir", { json: { folder: f } }));
      });
    }
    async function deleteFiles(files) {
      const one = files.length === 1;
      const r = await dialog({ title: "刪除樂譜", msg: (one ? `要刪除「${leaf(files[0]).replace(EXT_RE, "")}」嗎？` : `要刪除已選的 ${files.length} 首樂譜嗎？`) + "\n刪了就救不回來。", buttons: [{ v: "ok", label: "刪除", danger: true }] });
      if (!r) return;
      await busy("刪除失敗", async () => {
        const d = await call("deleteMany", { json: { files } });
        files.forEach((f) => selected.delete(f));
        setState(`已刪除 ${files.length} 首`);
        setData(d);
      });
    }
    async function downloadFiles(files) {
      await busy("下載失敗", async () => {
        for (const f of files) {
          const r = await call("file", { raw: true, qs: "&f=" + encodeURIComponent(f) });
          downloadBlob(leaf(f), await r.blob(), "application/octet-stream");
          if (files.length > 1) await new Promise((ok) => setTimeout(ok, 400));
        }
      });
    }
    const toB64 = (file) => new Promise((ok, bad) => {
      const r = new FileReader();
      r.onload = () => ok(String(r.result).split(",")[1] || "");
      r.onerror = () => bad(r.error);
      r.readAsDataURL(file);
    });
    function uniqueName(folder, name) {
      const dot = name.lastIndexOf("."), b = name.slice(0, dot), ext = name.slice(dot);
      for (let n = 2; ; n++) { const c = `${b} (${n})${ext}`; if (!findItem(joinPath(folder, c))) return c; }
    }
    let upTarget = null;
    function pickUpload(folder) { upTarget = folder; $("libFiles").click(); }
    async function upload(files, folder) {
      files = [...files].filter(Boolean);
      if (!files.length) return;
      folder = folder || "";
      err("");
      let ok = 0, skip = 0, applyAll = null;
      const bad = [];
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        let name = f.name;
        if (!EXT_RE.test(name)) { bad.push(name + "（格式不支援）"); continue; }
        if (f.size > 3 * 1024 * 1024) { bad.push(name + "（超過 3 MB）"); continue; }
        if (findItem(joinPath(folder, name))) {
          let ch = applyAll;
          if (!ch) {
            const r = await dialog({
              title: "已經有同名的樂譜",
              msg: `「${folderLabel(folder)}」裡已經有「${name}」。`,
              check: files.length - i > 1 ? "之後的同名檔都這樣處理" : null,
              noCancel: true,
              buttons: [{ v: "both", label: "保留兩者（加 (2)）" }, { v: "over", label: "覆蓋", alt: true }, { v: "skip", label: "略過", alt: true }],
            });
            ch = r ? r.v : "skip";
            if (r && r.check) applyAll = ch;
          }
          if (ch === "skip") { skip++; continue; }
          if (ch === "both") name = uniqueName(folder, name);
        }
        setState(`上傳中 ${i + 1}/${files.length}：${f.name}`);
        try {
          setData(await call("upload", { json: { name, folder, data: await toB64(f) } }));
          ok++;
        } catch (e) {
          if (e.status === 401) { logout("密碼錯誤或已變更，請重新登入。"); return; }
          bad.push(f.name + "（" + e.message + "）");
        }
      }
      setState(`完成：上傳 ${ok} 個` + (skip ? `，略過 ${skip} 個` : "") + (bad.length ? `，失敗 ${bad.length} 個` : ""));
      if (bad.length) err("上傳失敗：" + bad.join("、"));
    }

    // ---- 事件 ----
    $("libLoginBtn").addEventListener("click", () => {
      const v = $("libPass").value.trim();
      if (!v) { err("請輸入密碼。"); return; }
      key = v; store.set("libKey", v); $("libPass").value = "";
      $("libMenu").hidden = false;
      refresh();
    });
    $("libPass").addEventListener("keydown", (e) => { if (e.key === "Enter") $("libLoginBtn").click(); });
    $("libUpBtn").addEventListener("click", () => pickUpload(curFolder));
    $("libFiles").addEventListener("change", () => { const fs = [...$("libFiles").files]; $("libFiles").value = ""; upload(fs, upTarget != null ? upTarget : !$("libFull").hidden ? lfTarget() : curFolder); upTarget = null; });
    $("libFullBtn").addEventListener("click", openFull);
    $("libMore").addEventListener("click", (e) => {
      e.stopPropagation();
      popMenu(e.currentTarget, [
        ["＋ 新增資料夾…", () => mkdir(curFolder)],
        ["⤢ 展開整理", openFull],
        ["⟳ 重新整理", () => busy("重新整理失敗", async () => setData(await call("reindex", { json: {} })))],
        "-",
        ["登出", () => logout("已登出。")],
      ]);
    });
    $("libMenu").addEventListener("click", () => { if (sideCur !== "lib") tab.click(); });
    q.addEventListener("input", drawSide);
    // 開了別的檔，就不再標亮樂譜庫曲目
    $("file").addEventListener("change", () => { cur = ""; draw(); });
    $("sample").addEventListener("click", () => { cur = ""; draw(); });

    $("lfClose").addEventListener("click", closeFull);
    $("lfUp").addEventListener("click", () => pickUpload(lfTarget()));
    $("lfMkdir").addEventListener("click", () => mkdir(lfTarget()));
    $("lfSearch").addEventListener("input", () => { selected.clear(); drawFull(); });
    $("lfSort").addEventListener("change", drawFull);
    document.querySelectorAll(".lf-table th[data-sort]").forEach((th) => th.addEventListener("click", () => { $("lfSort").value = th.dataset.sort; drawFull(); }));
    $("lfAll").addEventListener("change", () => { const fs = lfFiles(); if ($("lfAll").checked) fs.forEach((it) => selected.add(it.file)); else fs.forEach((it) => selected.delete(it.file)); drawFull(); });
    $("lfSelClear").addEventListener("click", () => { selected.clear(); drawFull(); });
    $("lfMove").addEventListener("click", () => askMove([...selected]));
    $("lfDel").addEventListener("click", () => deleteFiles([...selected]));
    $("lfDl").addEventListener("click", () => downloadFiles([...selected]));
    document.addEventListener("keydown", (e) => {
      if ($("libFull").hidden || !$("libDlg").hidden) return;
      if (e.key === "Escape") { if (!pop.hidden) closePop(); else closeFull(); }
      else if (e.key === "Delete" && selected.size && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) deleteFiles([...selected]);
    });
    uploadZone($("side"), $("libDrop"), () => sideCur === "lib" && !!key && !$("libMain").hidden, () => curFolder);
    uploadZone($("libFull"), $("lfDrop"), () => !!key, lfTarget);

    // 第一次打開時才連線
    let loaded = false;
    tab.addEventListener("click", () => {
      if (loaded) return;
      loaded = true;
      if (key) refresh(); else showLogin("");
    });
    if (wantLib) setTimeout(() => { if ($("libPanel").hidden) tab.click(); }, 0);
    // 已登入過：背景載入清單，讓「開啟 ▾ → 最近開啟」可以用
    if (key && recent.length) setTimeout(() => { if (!loaded) { loaded = true; refresh(); } }, 0);
  })();
