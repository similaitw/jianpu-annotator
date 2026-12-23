// 我的樂譜庫：樂譜存在 Turso（libSQL）資料庫，要密碼（環境變數 LIB_PASSWORD）才能讀寫。
// 連線用環境變數 TURSO_DATABASE_URL、TURSO_AUTH_TOKEN（Turso 免費方案）。
// 一個函式處理全部動作：?a=list | file | upload | delete | reindex | rename | move | deleteMany | mkdir | renameFolder | rmdir | save | history | restore
// 資料表：files（樂譜本體，gzip 壓縮後存成 BLOB）、history（存回前的舊版，每首留最近 5 版）、folders（空資料夾）。
// 資料夾不是實體，只是路徑前綴；有樂譜的資料夾不必記在 folders。
import { createClient } from "@libsql/client/web";
import crypto from "node:crypto";
import zlib from "node:zlib";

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

let _db = null, _ready = null;
function db() {
  if (!_db) _db = createClient({ url: process.env.TURSO_DATABASE_URL, authToken: process.env.TURSO_AUTH_TOKEN });
  if (!_ready) _ready = _db.batch([
    "CREATE TABLE IF NOT EXISTS files (path TEXT PRIMARY KEY, data BLOB NOT NULL, size INTEGER NOT NULL, uploaded_at TEXT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS history (path TEXT NOT NULL, version TEXT NOT NULL, data BLOB NOT NULL, size INTEGER NOT NULL, uploaded_at TEXT NOT NULL, PRIMARY KEY (path, version))",
    "CREATE TABLE IF NOT EXISTS folders (path TEXT PRIMARY KEY)",
  ], "write").then(() => _db, (e) => { _ready = null; throw e; });
  return _ready;
}
const pack = (buf) => zlib.gzipSync(buf);
const unpack = (v) => zlib.gunzipSync(Buffer.from(v));
const now = () => new Date().toISOString();

// 空資料夾清單：去重、排序，有檔案的資料夾（含上層）不必記
function pruneFolders(folders, items) {
  const used = new Set();
  items.forEach((it) => { const p = it.folder.split("/"); for (let i = 1; i <= p.length; i++) if (it.folder) used.add(p.slice(0, i).join("/")); });
  return [...new Set(folders.map(cleanFolder).filter(Boolean))].filter((f) => !used.has(f)).sort((a, b) => a.localeCompare(b, "zh-Hant"));
}
// 樂譜清單（不讀檔案內容，只讀路徑、大小、時間）
async function loadIndex() {
  const c = await db();
  const [fr, dr] = await c.batch(["SELECT path, size, uploaded_at FROM files", "SELECT path FROM folders"], "read");
  const items = fr.rows.map((r) => toItem(String(r.path), Number(r.size), String(r.uploaded_at)));
  return { items: sortItems(items), folders: pruneFolders(dr.rows.map((r) => String(r.path)), items), updatedAt: now() };
}
// 把空資料夾清單整個換掉（有樂譜的資料夾自動拿掉）
async function setFolders(folders) {
  const c = await db();
  const fr = await c.execute("SELECT path FROM files");
  const items = fr.rows.map((r) => toItem(String(r.path), 0, ""));
  const keep = pruneFolders(folders, items);
  await c.batch(["DELETE FROM folders", ...keep.map((f) => ({ sql: "INSERT OR IGNORE INTO folders (path) VALUES (?)", args: [f] }))], "write");
}
const bodyOf = (req) => (typeof req.body === "string" ? JSON.parse(req.body) : req.body || {});
// 一批「舊路徑 → 新路徑」：跳過相同、衝突的，回傳錯誤（舊版歷史一起搬）
async function applyMoves(idx, pairs) {
  const c = await db();
  const have = new Set(idx.items.map((it) => it.file));
  const errors = [];
  const todo = [];
  pairs.forEach(([from, to]) => {
    if (!from || !to) { errors.push((from || to || "?") + "：檔名不正確"); return; }
    if (from === to) return;
    if (!have.has(from)) { errors.push(from + "：找不到"); return; }
    if (have.has(to)) { errors.push(to.split("/").pop() + "：目的地已有同名檔"); return; }
    have.add(to); todo.push([from, to]);
  });
  // 先搬到暫時名稱再搬到新名稱，避免 a→b、b→c 這種互換時撞名
  if (todo.length) {
    const tmp = (k) => "\u0001mv" + k; // 控制字元不會出現在真的檔名裡，不會撞名
    await c.batch([
      ...todo.flatMap(([from], k) => [
        { sql: "UPDATE files SET path = ? WHERE path = ?", args: [tmp(k), from] },
        { sql: "UPDATE history SET path = ? WHERE path = ?", args: [tmp(k), from] },
      ]),
      ...todo.flatMap(([, to], k) => [
        { sql: "UPDATE files SET path = ? WHERE path = ?", args: [to, tmp(k)] },
        { sql: "UPDATE history SET path = ? WHERE path = ?", args: [to, tmp(k)] },
      ]),
    ], "write");
  }
  return { errors };
}
async function readFile(f) {
  const c = await db();
  const r = await c.execute({ sql: "SELECT data FROM files WHERE path = ?", args: [f] });
  return r.rows.length ? unpack(r.rows[0].data) : null;
}
// 寫入一首樂譜；backup=true 時先把目前的版本放進 history，只留最近 KEEP 版
async function writeFile(f, buf, backup) {
  const c = await db();
  const at = now();
  const stmts = [];
  if (backup) {
    const version = at.replace(/[:.]/g, "-") + f.slice(f.lastIndexOf("."));
    stmts.push({ sql: "INSERT OR REPLACE INTO history (path, version, data, size, uploaded_at) SELECT path, ?, data, size, ? FROM files WHERE path = ?", args: [version, at, f] });
    stmts.push({ sql: "DELETE FROM history WHERE path = ? AND version NOT IN (SELECT version FROM history WHERE path = ? ORDER BY version DESC LIMIT ?)", args: [f, f, KEEP] });
  }
  stmts.push({ sql: "INSERT INTO files (path, data, size, uploaded_at) VALUES (?, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET data = excluded.data, size = excluded.size, uploaded_at = excluded.uploaded_at", args: [f, pack(buf), buf.length, at] });
  await c.batch(stmts, "write");
  return toItem(f, buf.length, at);
}
// 動作做完：存空資料夾清單，回傳最新清單
async function finish(folders) { await setFolders(folders); return loadIndex(); }
const joinPath = (folder, name) => (folder ? folder + "/" : "") + name;
const baseName = (f) => f.slice(f.lastIndexOf("/") + 1);

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const a = String(req.query.a || "list");
  if (!norm(process.env.LIB_PASSWORD)) return res.status(503).json({ error: "樂譜庫尚未設定密碼（Vercel 環境變數 LIB_PASSWORD）" });
  if (!process.env.TURSO_DATABASE_URL) return res.status(503).json({ error: "樂譜庫尚未連接 Turso 資料庫（Vercel 環境變數 TURSO_DATABASE_URL、TURSO_AUTH_TOKEN）" });
  if (!authed(req)) { await sleep(800); return res.status(401).json({ error: "密碼錯誤" }); }

  try {
    if (a === "list" && req.method === "GET") {
      return res.status(200).json(await loadIndex());
    }
    if (a === "reindex" && req.method === "POST") {
      return res.status(200).json(await loadIndex()); // 清單直接從資料表算，不需要重建
    }
    if (a === "file" && req.method === "GET") {
      const f = cleanPath(req.query.f);
      if (!f) return res.status(400).json({ error: "檔名不正確" });
      const buf = await readFile(f);
      if (!buf) return res.status(404).json({ error: "找不到這個檔案" });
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
      const idx = await loadIndex();
      await writeFile(f, buf, false);
      return res.status(200).json(await finish(idx.folders));
    }
    if ((a === "delete" || a === "deleteMany") && req.method === "POST") {
      const body = bodyOf(req);
      const files = [...new Set([].concat(a === "delete" ? body.file : body.files || []).map(cleanPath).filter(Boolean))];
      if (!files.length) return res.status(400).json({ error: "檔名不正確" });
      const idx = await loadIndex();
      const c = await db();
      await c.batch(files.flatMap((f) => [
        { sql: "DELETE FROM files WHERE path = ?", args: [f] },
        { sql: "DELETE FROM history WHERE path = ?", args: [f] },
      ]), "write");
      const gone = new Set(files);
      // 刪掉最後一首時保留資料夾（變成空資料夾）
      const folders = idx.folders.concat(idx.items.filter((it) => gone.has(it.file) && it.folder).map((it) => it.folder));
      return res.status(200).json(await finish(folders));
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
      return res.status(200).json({ ...(await finish(idx.folders)), file: to });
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
      return res.status(200).json({ ...(await finish(folders)), errors: r.errors });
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
      const item = await writeFile(f, buf, true);
      const data = await finish(idx.folders);
      return res.status(200).json({ ...data, item });
    }
    if (a === "history" && req.method === "POST") {
      const f = cleanPath(bodyOf(req).file);
      if (!f) return res.status(400).json({ error: "檔名不正確" });
      const c = await db();
      const r = await c.execute({ sql: "SELECT version, size, uploaded_at FROM history WHERE path = ? ORDER BY version DESC", args: [f] });
      return res.status(200).json({ versions: r.rows.map((x) => ({ version: String(x.version), size: Number(x.size), uploadedAt: String(x.uploaded_at) })) });
    }
    if (a === "restore" && req.method === "POST") {
      const body = bodyOf(req);
      const f = cleanPath(body.file), v = cleanSeg(body.version);
      if (!f || !v) return res.status(400).json({ error: "檔名不正確" });
      const c = await db();
      const hr = await c.execute({ sql: "SELECT data FROM history WHERE path = ? AND version = ?", args: [f, v] });
      if (!hr.rows.length) return res.status(404).json({ error: "找不到這個版本" });
      const buf = unpack(hr.rows[0].data);
      const idx = await loadIndex();
      // 還原前也先備份目前的版本，可以再還原回來
      const item = await writeFile(f, buf, idx.items.some((x) => x.file === f));
      const data = await finish(idx.folders);
      return res.status(200).json({ ...data, item });
    }
    if (a === "mkdir" && req.method === "POST") {
      const folder = cleanFolder(bodyOf(req).folder);
      if (!folder) return res.status(400).json({ error: "請輸入資料夾名稱（最多 3 層）" });
      const idx = await loadIndex();
      return res.status(200).json(await finish(idx.folders.concat(folder)));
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
      return res.status(200).json({ ...(await finish(folders)), errors: r.errors });
    }
    if (a === "rmdir" && req.method === "POST") {
      const folder = cleanFolder(bodyOf(req).folder);
      if (!folder) return res.status(400).json({ error: "資料夾名稱不正確" });
      const idx = await loadIndex();
      const under = (p) => p === folder || p.startsWith(folder + "/");
      if (idx.items.some((it) => under(it.folder))) return res.status(409).json({ error: "資料夾裡還有樂譜，請先移走或刪除" });
      return res.status(200).json(await finish(idx.folders.filter((f) => !under(f))));
    }
    return res.status(400).json({ error: "不支援的動作" });
  } catch (e) {
    return res.status(500).json({ error: "伺服器錯誤：" + (e && e.message ? e.message : e) });
  }
}
