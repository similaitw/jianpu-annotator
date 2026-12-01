// 我的樂譜庫：樂譜存在 Vercel Blob「私人」儲存區，要密碼（環境變數 LIB_PASSWORD）才能讀寫。
// 一個函式處理全部動作：?a=list | file | upload | delete | reindex
import { put, get, del, list } from "@vercel/blob";
import crypto from "node:crypto";

const ROOT = "lib/files/";
const INDEX = "lib/index.json";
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
  try { const j = JSON.parse(txt); return Array.isArray(j.items) ? j : null; } catch (e) { return null; }
}
async function writeIndex(items) {
  const data = { items: sortItems(items), updatedAt: new Date().toISOString() };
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
  return writeIndex(items);
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const a = String(req.query.a || "list");
  if (!norm(process.env.LIB_PASSWORD)) return res.status(503).json({ error: "樂譜庫尚未設定密碼（Vercel 環境變數 LIB_PASSWORD）" });
  if (!process.env.BLOB_READ_WRITE_TOKEN && !process.env.BLOB_STORE_ID) return res.status(503).json({ error: "樂譜庫尚未連接 Vercel Blob 儲存區" });
  if (!authed(req)) { await sleep(800); return res.status(401).json({ error: "密碼錯誤" }); }

  try {
    if (a === "list" && req.method === "GET") {
      const idx = (await readIndex()) || (await rebuildIndex());
      return res.status(200).json(idx);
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
      const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
      const folder = cleanFolder(body.folder);
      const f = cleanPath((folder ? folder + "/" : "") + cleanSeg(body.name));
      if (!f) return res.status(400).json({ error: "只接受 " + EXTS.join(" ") + " 檔" });
      const buf = Buffer.from(String(body.data || ""), "base64");
      if (!buf.length) return res.status(400).json({ error: "檔案是空的" });
      if (buf.length > MAX_BYTES) return res.status(413).json({ error: "檔案太大（上限 3 MB）" });
      await put(ROOT + f, buf, { access: "private", allowOverwrite: true, contentType: "application/octet-stream" });
      const idx = (await readIndex()) || { items: [] };
      const items = idx.items.filter((it) => it.file !== f);
      items.push(toItem(f, buf.length, new Date().toISOString()));
      return res.status(200).json(await writeIndex(items));
    }
    if (a === "delete" && req.method === "POST") {
      const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
      const f = cleanPath(body.file);
      if (!f) return res.status(400).json({ error: "檔名不正確" });
      await del(ROOT + f).catch(() => {});
      const idx = (await readIndex()) || { items: [] };
      return res.status(200).json(await writeIndex(idx.items.filter((it) => it.file !== f)));
    }
    return res.status(400).json({ error: "不支援的動作" });
  } catch (e) {
    return res.status(500).json({ error: "伺服器錯誤：" + (e && e.message ? e.message : e) });
  }
}
