// 我的樂譜庫：樂譜存在 Vercel Blob「私人」儲存區，要密碼（環境變數 LIB_PASSWORD）才能讀寫。
// 一個函式處理全部動作：?a=list | file | upload | delete | reindex | rename | move | deleteMany | mkdir | renameFolder | rmdir | save | history | restore
// 資料夾不是實體，只是路徑前綴；空資料夾記在 index.json 的 folders 陣列。
import { put, get, del, list, copy } from "@vercel/blob";
import crypto from "node:crypto";

const ROOT = "lib/files/";
const INDEX = "lib/index.json";
const HIST = "lib/history/"; // 存回樂譜庫前的舊版備份：lib/history/<檔案路徑>/<時間>.<副檔名>，每首留最近 5 版
const KEEP = 5;
const EXTS = [".musicxml", ".xml", ".mxl", ".mid", ".midi"];
const MAX_BYTES = 3 * 1024 * 1024; // 單檔 3 MB（函式請求上限約 4.5 MB，base64 會變大）

const sha = (s) => crypto.createHash("sha256").update(String(s)).digest();
// 前端把密碼 encodeURIComponent 後放在標頭（可用中文、全形字）；兩邊都去掉頭尾空白再比對
const norm = (s) => String(s || "").normalize("NFC").trim();
function authed(req) {
  const pw = norm(process.env.LIB_PASSWORD);
  let key = String(req.headers["x-lib-key"] || "");
  try { key = decodeURIComponent(key); } catch (e) {}
  return pw.length > 0 && crypto.timingSafeEqual(sha(pw), sha(norm(key)));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 只留安全字元：去掉 .. 、反斜線、控制字元，資料夾最多 3 層
function cleanSeg(s) {
  return String(s || "").replace(/[\\\u0000-\u001f<>:"|?*]/g, "").replace(/^\.+/, "").trim().slice(0, 80);
}
function cleanFolder(f) {
  return String(f || "").split("/").map(cleanSeg).filter(Boolean).slice(0, 3).join("/");
}
function cleanPath(p) {
  const parts = String(p || "").split("/").map(cleanSeg).filter(Boolean);
  if (!parts.length || parts.length > 4) return "";
  const name = parts[parts.length - 1];
  const ext = name.slice(name.lastIndexOf(".")).toLowerCase();
  if (!EXTS.includes(ext) || name.lastIndexOf(".") <= 0) return "";
  return parts.join("/");
}
function toItem(file, size, uploadedAt) {
  const i = file.lastIndexOf("/");
  const name = file.slice(i + 1);
  return { title: name.replace(/\.[^.]+$/, ""), file, folder: i > 0 ? file.slice(0, i) : "", size, uploadedAt };
}
const sortItems = (items) => items.sort((a, b) => (a.folder + "/" + a.title).localeCompare(b.folder + "/" + b.title, "zh-Hant"));

async function readIndex() {
  const r = await get(INDEX, { access: "private", useCache: false });
  if (!r) return null;
  const txt = await new Response(r.stream).text();
  try {
    const j = JSON.parse(txt);
    if (!Array.isArray(j.items)) return null;
    if (!Array.isArray(j.folders)) j.folders = [];
    return j;
  } catch (e) { return null; }
}
// 空資料夾清單：去重、排序，有檔案的資料夾（含上層）不必記
function pruneFolders(folders, items) {
  const used = new Set();
  items.forEach((it) => { const p = it.folder.split("/"); for (let i = 1; i <= p.length; i++) if (it.folder) used.add(p.slice(0, i).join("/")); });
  return [...new Set(folders.map(cleanFolder).filter(Boolean))].filter((f) => !used.has(f)).sort((a, b) => a.localeCompare(b, "zh-Hant"));
}
async function writeIndex(items, folders) {
  const data = { items: sortItems(items), folders: pruneFolders(folders || [], items), updatedAt: new Date().toISOString() };
  await put(INDEX, JSON.stringify(data), { access: "private", allowOverwrite: true, contentType: "application/json", cacheControlMaxAge: 60 });
  return data;
}
async function rebuildIndex() {
  const items = [];
  let cursor;
  do {
    const r = await list({ prefix: ROOT, cursor, limit: 1000 });
    r.blobs.forEach((b) => items.push(toItem(b.pathname.slice(ROOT.length), b.size, b.uploadedAt)));
    cursor = r.hasMore ? r.cursor : undefined;
  } while (cursor);
  const old = await readIndex().catch(() => null);
  return writeIndex(items, old ? old.folders : []);
}
const bodyOf = (req) => (typeof req.body === "string" ? JSON.parse(req.body) : req.body || {});
const loadIndex = async () => (await readIndex()) || (await rebuildIndex());
// 搬一個檔：先 copy 到新路徑（失敗就讀出來再寫），成功後才刪舊的
async function moveBlob(from, to) {
  try { await copy(ROOT + from, ROOT + to, { access: "private", allowOverwrite: false, contentType: "application/octet-stream" }); }
  catch (e) {
    const r = await get(ROOT + from, { access: "private" });
    if (!r) throw new Error("找不到 " + from);
    const buf = Buffer.from(await new Response(r.stream).arrayBuffer());
    await put(ROOT + to, buf, { access: "private", allowOverwrite: false, contentType: "application/octet-stream" });
  }
  await del(ROOT + from).catch(() => {});
}
// 同時最多跑 4 個
async function pool(list, fn) {
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: Math.min(4, list.length) }, async () => { while (i < list.length) { const k = i++; out[k] = await fn(list[k]); } }));
  return out;
}
// 一批「舊路徑 → 新路徑」：跳過相同、衝突的，回傳新 index 和錯誤
async function applyMoves(idx, pairs) {
  const items = idx.items.slice();
  const have = new Set(items.map((it) => it.file));
  const errors = [];
  const todo = [];
  pairs.forEach(([from, to]) => {
    if (!from || !to) { errors.push((from || to || "?") + "：檔名不正確"); return; }
    if (from === to) return;
    if (!have.has(from)) { errors.push(from + "：找不到"); return; }
    if (have.has(to)) { errors.push(to.split("/").pop() + "：目的地已有同名檔"); return; }
    have.add(to); todo.push([from, to]);
  });
  const res = await pool(todo, async ([from, to]) => { try { await moveBlob(from, to); return null; } catch (e) { return from + "：" + (e.message || e); } });
  todo.forEach(([from, to], k) => {
    if (res[k]) { errors.push(res[k]); return; }
    const i = items.findIndex((it) => it.file === from);
    const old = items[i];
    items[i] = toItem(to, old.size, old.uploadedAt);
  });
  return { items, errors };
}
async function readBlob(p) {
  const r = await get(p, { access: "private" });
  if (!r) return null;
  return Buffer.from(await new Response(r.stream).arrayBuffer());
}
async function listAll(prefix) {
  const out = []; let cursor;
  do {
    const r = await list({ prefix, cursor, limit: 1000 });
    out.push(...r.blobs);
    cursor = r.hasMore ? r.cursor : undefined;
  } while (cursor);
  return out;
}
// 把目前的檔案複製一份到歷史區，只留最近 KEEP 版
async function backup(f) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const to = HIST + f + "/" + stamp + f.slice(f.lastIndexOf("."));
  try { await copy(ROOT + f, to, { access: "private", allowOverwrite: true, contentType: "application/octet-stream" }); }
  catch (e) {
    const buf = await readBlob(ROOT + f);
    if (!buf) return;
    await put(to, buf, { access: "private", allowOverwrite: true, contentType: "application/octet-stream" });
  }
  const vs = (await listAll(HIST + f + "/")).sort((a, b) => a.pathname.localeCompare(b.pathname));
  const old = vs.slice(0, Math.max(0, vs.length - KEEP)).map((b) => b.pathname);
  if (old.length) await del(old).catch(() => {});
}
const joinPath = (folder, name) => (folder ? folder + "/" : "") + name;
const baseName = (f) => f.slice(f.lastIndexOf("/") + 1);

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const a = String(req.query.a || "list");
  if (!norm(process.env.LIB_PASSWORD)) return res.status(503).json({ error: "樂譜庫尚未設定密碼（Vercel 環境變數 LIB_PASSWORD）" });
  if (!process.env.BLOB_READ_WRITE_TOKEN && !process.env.BLOB_STORE_ID) return res.status(503).json({ error: "樂譜庫尚未連接 Vercel Blob 儲存區" });
  if (!authed(req)) { await sleep(800); return res.status(401).json({ error: "密碼錯誤" }); }

  try {
    if (a === "list" && req.method === "GET") {
      return res.status(200).json(await loadIndex());
    }
    if (a === "reindex" && req.method === "POST") {
      return res.status(200).json(await rebuildIndex());
    }
    if (a === "file" && req.method === "GET") {
      const f = cleanPath(req.query.f);
      if (!f) return res.status(400).json({ error: "檔名不正確" });
      const r = await get(ROOT + f, { access: "private" });
      if (!r) return res.status(404).json({ error: "找不到這個檔案" });
      const buf = Buffer.from(await new Response(r.stream).arrayBuffer());
      res.setHeader("Content-Type", "application/octet-stream");
      return res.status(200).send(buf);
    }
    if (a === "upload" && req.method === "POST") {
      const body = bodyOf(req);
      const folder = cleanFolder(body.folder);
      const f = cleanPath((folder ? folder + "/" : "") + cleanSeg(body.name));
      if (!f) return res.status(400).json({ error: "只接受 " + EXTS.join(" ") + " 檔" });
      const buf = Buffer.from(String(body.data || ""), "base64");
      if (!buf.length) return res.status(400).json({ error: "檔案是空的" });
      if (buf.length > MAX_BYTES) return res.status(413).json({ error: "檔案太大（上限 3 MB）" });
      await put(ROOT + f, buf, { access: "private", allowOverwrite: true, contentType: "application/octet-stream" });
      const idx = (await readIndex()) || { items: [], folders: [] };
      const items = idx.items.filter((it) => it.file !== f);
      items.push(toItem(f, buf.length, new Date().toISOString()));
      return res.status(200).json(await writeIndex(items, idx.folders));
    }
    if ((a === "delete" || a === "deleteMany") && req.method === "POST") {
      const body = bodyOf(req);
      const files = [...new Set([].concat(a === "delete" ? body.file : body.files || []).map(cleanPath).filter(Boolean))];
      if (!files.length) return res.status(400).json({ error: "檔名不正確" });
      await del(files.map((f) => ROOT + f)).catch(() => {});
      const idx = await loadIndex();
      const gone = new Set(files);
      // 刪掉最後一首時保留資料夾（變成空資料夾）
      const folders = idx.folders.concat(idx.items.filter((it) => gone.has(it.file) && it.folder).map((it) => it.folder));
      return res.status(200).json(await writeIndex(idx.items.filter((it) => !gone.has(it.file)), folders));
    }
    if (a === "rename" && req.method === "POST") {
      const body = bodyOf(req);
      const f = cleanPath(body.file);
      if (!f) return res.status(400).json({ error: "檔名不正確" });
      const ext = f.slice(f.lastIndexOf("."));
      let nn = cleanSeg(body.newName).replace(/\.(musicxml|xml|mxl|midi?)$/i, "");
      if (!nn) return res.status(400).json({ error: "請輸入新的名稱" });
      const to = cleanPath(joinPath(f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : "", nn + ext));
      if (!to) return res.status(400).json({ error: "新名稱不正確" });
      const idx = await loadIndex();
      const r = await applyMoves(idx, [[f, to]]);
      if (r.errors.length) return res.status(409).json({ error: r.errors.join("；") });
      return res.status(200).json({ ...(await writeIndex(r.items, idx.folders)), file: to });
    }
    if (a === "move" && req.method === "POST") {
      const body = bodyOf(req);
      const folder = cleanFolder(body.folder);
      const files = [...new Set([].concat(body.files || []).map(cleanPath).filter(Boolean))];
      if (!files.length) return res.status(400).json({ error: "請選擇要移動的樂譜" });
      const idx = await loadIndex();
      const r = await applyMoves(idx, files.map((f) => [f, cleanPath(joinPath(folder, baseName(f)))]));
      const moved = new Set(files);
      const folders = idx.folders.concat(idx.items.filter((it) => moved.has(it.file) && it.folder).map((it) => it.folder));
      return res.status(200).json({ ...(await writeIndex(r.items, folders)), errors: r.errors });
    }
    if (a === "save" && req.method === "POST") {
      const body = bodyOf(req);
      const f = cleanPath(body.file);
      if (!f) return res.status(400).json({ error: "檔名不正確" });
      if (!/\.(musicxml|xml)$/i.test(f)) return res.status(400).json({ error: "只能存回 .musicxml／.xml 檔" });
      const buf = Buffer.from(String(body.data || ""), "base64");
      if (!buf.length) return res.status(400).json({ error: "檔案是空的" });
      if (buf.length > MAX_BYTES) return res.status(413).json({ error: "檔案太大（上限 3 MB）" });
      const idx = await loadIndex();
      const it = idx.items.find((x) => x.file === f);
      if (!it) return res.status(404).json({ error: "樂譜庫裡找不到原檔（可能已被移動或刪除），請改用「另存到樂譜庫」" });
      if (body.baseUpdatedAt && it.uploadedAt !== body.baseUpdatedAt) return res.status(409).json({ error: "這首在別的地方被改過" });
      await backup(f);
      await put(ROOT + f, buf, { access: "private", allowOverwrite: true, contentType: "application/octet-stream" });
      const item = toItem(f, buf.length, new Date().toISOString());
      const data = await writeIndex(idx.items.map((x) => (x.file === f ? item : x)), idx.folders);
      return res.status(200).json({ ...data, item });
    }
    if (a === "history" && req.method === "POST") {
      const f = cleanPath(bodyOf(req).file);
      if (!f) return res.status(400).json({ error: "檔名不正確" });
      const vs = (await listAll(HIST + f + "/")).sort((a, b) => b.pathname.localeCompare(a.pathname));
      return res.status(200).json({ versions: vs.map((b) => ({ version: baseName(b.pathname), size: b.size, uploadedAt: b.uploadedAt })) });
    }
    if (a === "restore" && req.method === "POST") {
      const body = bodyOf(req);
      const f = cleanPath(body.file), v = cleanSeg(body.version);
      if (!f || !v) return res.status(400).json({ error: "檔名不正確" });
      const buf = await readBlob(HIST + f + "/" + v);
      if (!buf) return res.status(404).json({ error: "找不到這個版本" });
      const idx = await loadIndex();
      if (idx.items.some((x) => x.file === f)) await backup(f); // 還原前也先備份目前的版本，可以再還原回來
      await put(ROOT + f, buf, { access: "private", allowOverwrite: true, contentType: "application/octet-stream" });
      const item = toItem(f, buf.length, new Date().toISOString());
      const data = await writeIndex(idx.items.filter((x) => x.file !== f).concat(item), idx.folders);
      return res.status(200).json({ ...data, item });
    }
    if (a === "mkdir" && req.method === "POST") {
      const folder = cleanFolder(bodyOf(req).folder);
      if (!folder) return res.status(400).json({ error: "請輸入資料夾名稱（最多 3 層）" });
      const idx = await loadIndex();
      return res.status(200).json(await writeIndex(idx.items, idx.folders.concat(folder)));
    }
    if (a === "renameFolder" && req.method === "POST") {
      const body = bodyOf(req);
      const from = cleanFolder(body.from), to = cleanFolder(body.to);
      if (!from || !to) return res.status(400).json({ error: "資料夾名稱不正確（最多 3 層）" });
      if (to === from) return res.status(200).json(await loadIndex());
      if ((to + "/").startsWith(from + "/")) return res.status(400).json({ error: "不能把資料夾搬進它自己裡面" });
      const idx = await loadIndex();
      const under = (p) => p === from || p.startsWith(from + "/");
      const swap = (p) => to + p.slice(from.length);
      const pairs = idx.items.filter((it) => under(it.folder)).map((it) => [it.file, cleanPath(joinPath(swap(it.folder), baseName(it.file)))]);
      if (pairs.some(([, t]) => !t)) return res.status(400).json({ error: "搬過去後資料夾超過 3 層" });
      const r = await applyMoves(idx, pairs);
      const parent = from.includes("/") ? from.slice(0, from.lastIndexOf("/")) : "";
      const folders = idx.folders.map((f) => (under(f) ? swap(f) : f)).concat(to, parent ? [parent] : []); // 搬走後原上層變空也保留
      if (r.errors.length) folders.push(from); // 有沒搬成功的，保留舊資料夾
      return res.status(200).json({ ...(await writeIndex(r.items, folders)), errors: r.errors });
    }
    if (a === "rmdir" && req.method === "POST") {
      const folder = cleanFolder(bodyOf(req).folder);
      if (!folder) return res.status(400).json({ error: "資料夾名稱不正確" });
      const idx = await loadIndex();
      const under = (p) => p === folder || p.startsWith(folder + "/");
      if (idx.items.some((it) => under(it.folder))) return res.status(409).json({ error: "資料夾裡還有樂譜，請先移走或刪除" });
      return res.status(200).json(await writeIndex(idx.items, idx.folders.filter((f) => !under(f))));
    }
    return res.status(400).json({ error: "不支援的動作" });
  } catch (e) {
    return res.status(500).json({ error: "伺服器錯誤：" + (e && e.message ? e.message : e) });
  }
}
