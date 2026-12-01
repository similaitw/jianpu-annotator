  // ---------- 我的樂譜庫（雲端私人儲存，要密碼） ----------
  // 平常不顯示；網址加 ?lib（或 #lib）或曾經登入過，才出現「📚 我的樂譜庫」分頁。
  (function initLibrary() {
    const tab = $("libTab"), list = $("libList"), q = $("libSearch");
    const API = "/api/lib";
    let items = [];
    let key = store.get("libKey");
    const wantLib = /[?&#]lib\b/.test(location.search + location.hash);
    if (key || wantLib) { tab.hidden = false; $("libMenu").hidden = false; }

    const err = (m) => { $("libErr").textContent = m || ""; };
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
    function showLogin(msg) {
      $("libLogin").hidden = false; $("libMain").hidden = true; $("libCount").textContent = "";
      err(msg);
    }
    function setData(data) {
      items = (data && data.items) || [];
      $("libCount").textContent = "共 " + items.length + " 首";
      const folders = [...new Set(items.map((it) => it.folder).filter(Boolean))];
      $("libFolders").innerHTML = folders.map((f) => `<option value="${f.replace(/"/g, "&quot;")}">`).join("");
      draw();
    }
    function draw() {
      const k = q.value.trim().toLowerCase();
      const show = items.filter((it) => !k || (it.title + " " + (it.folder || "")).toLowerCase().includes(k));
      list.innerHTML = "";
      if (!items.length) { list.innerHTML = '<div class="hint">樂譜庫還是空的，按「⬆ 上傳」加入第一首。</div>'; return; }
      if (!show.length) { list.innerHTML = '<div class="hint">找不到符合的樂譜。</div>'; return; }
      let lastFolder = null;
      show.forEach((it) => {
        if ((it.folder || "") !== lastFolder) {
          lastFolder = it.folder || "";
          const h = document.createElement("div"); h.className = "lib-folder"; h.textContent = lastFolder ? "📁 " + lastFolder : "📄 未分類"; list.appendChild(h);
        }
        const cell = document.createElement("span"); cell.className = "lib-cell";
        const b = document.createElement("button");
        b.type = "button"; b.className = "alt lib-item"; b.textContent = it.title; b.title = it.file;
        b.addEventListener("click", () => openLib(it, b));
        const d = document.createElement("button");
        d.type = "button"; d.className = "alt lib-del"; d.textContent = "🗑"; d.title = "刪除（按兩下確認）";
        d.addEventListener("click", () => delLib(it, d));
        cell.append(b, d); list.appendChild(cell);
      });
    }
    async function refresh() {
      err("");
      try {
        setData(await call("list"));
        $("libLogin").hidden = true; $("libMain").hidden = false;
      } catch (e) {
        if (e.status === 401) { key = ""; store.set("libKey", ""); showLogin("密碼錯誤，請重新輸入。"); }
        else showLogin("無法讀取樂譜庫：" + e.message);
      }
    }
    async function openLib(it, btn) {
      err(""); btn.disabled = true;
      try {
        const r = await call("file", { raw: true, qs: "&f=" + encodeURIComponent(it.file) });
        const blob = await r.blob();
        await openAnyFile(new File([blob], it.file.split("/").pop(), { type: "application/octet-stream" }));
        if (isNarrow()) openPanel("");
      } catch (e) { err("開啟失敗：" + e.message); }
      finally { btn.disabled = false; }
    }
    let delTimer = null;
    async function delLib(it, btn) {
      if (!btn.classList.contains("sure")) {
        list.querySelectorAll(".lib-del.sure").forEach((x) => { x.classList.remove("sure"); x.textContent = "🗑"; });
        btn.classList.add("sure"); btn.textContent = "確定刪除？";
        clearTimeout(delTimer);
        delTimer = setTimeout(() => { btn.classList.remove("sure"); btn.textContent = "🗑"; }, 4000);
        return;
      }
      err(""); btn.disabled = true;
      try { setData(await call("delete", { json: { file: it.file } })); }
      catch (e) { err("刪除失敗：" + e.message); btn.disabled = false; }
    }
    const toB64 = (file) => new Promise((ok, bad) => {
      const r = new FileReader();
      r.onload = () => ok(String(r.result).split(",")[1] || "");
      r.onerror = () => bad(r.error);
      r.readAsDataURL(file);
    });
    async function upload(files) {
      files = [...files].filter(Boolean);
      if (!files.length) { err("請先選擇檔案。"); return; }
      err("");
      const st = $("libUpState"), folder = $("libFolder").value.trim();
      $("libUpBtn").disabled = true;
      let ok = 0; const bad = [];
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        st.textContent = `上傳中 ${i + 1}/${files.length}：${f.name}`;
        try {
          if (!/\.(musicxml|xml|mxl|midi?)$/i.test(f.name)) throw new Error("格式不支援");
          if (f.size > 3 * 1024 * 1024) throw new Error("超過 3 MB");
          setData(await call("upload", { json: { name: f.name, folder, data: await toB64(f) } }));
          ok++;
        } catch (e) { bad.push(f.name + "（" + e.message + "）"); }
      }
      st.textContent = `完成：成功 ${ok} 個` + (bad.length ? `，失敗 ${bad.length} 個` : "");
      if (bad.length) err("上傳失敗：" + bad.join("、"));
      $("libFiles").value = "";
      $("libUpBtn").disabled = false;
    }

    $("libLoginBtn").addEventListener("click", () => {
      const v = $("libPass").value.trim();
      if (!v) { err("請輸入密碼。"); return; }
      key = v; store.set("libKey", v); $("libPass").value = "";
      refresh();
    });
    $("libPass").addEventListener("keydown", (e) => { if (e.key === "Enter") $("libLoginBtn").click(); });
    $("libLogout").addEventListener("click", () => { key = ""; store.set("libKey", ""); items = []; list.innerHTML = ""; showLogin("已登出。"); });
    $("libUpToggle").addEventListener("click", () => { $("libUp").hidden = !$("libUp").hidden; });
    $("libUpBtn").addEventListener("click", () => upload($("libFiles").files));
    $("libFiles").addEventListener("change", () => { if ($("libFiles").files.length) upload($("libFiles").files); });
    $("libMenu").addEventListener("click", () => { if (sideCur !== "lib") tab.click(); });
    const up = $("libUp");
    up.addEventListener("dragover", (e) => { e.preventDefault(); e.stopPropagation(); up.classList.add("drag"); });
    up.addEventListener("dragleave", () => up.classList.remove("drag"));
    up.addEventListener("drop", (e) => { e.preventDefault(); e.stopPropagation(); up.classList.remove("drag"); upload(e.dataTransfer.files); });
    q.addEventListener("input", draw);

    // 第一次打開分頁時才連線
    let loaded = false;
    tab.addEventListener("click", () => {
      if (loaded) return;
      loaded = true;
      if (key) refresh(); else showLogin("");
    });
    if (wantLib) setTimeout(() => { if ($("libPanel").hidden) tab.click(); }, 0);
  })();
