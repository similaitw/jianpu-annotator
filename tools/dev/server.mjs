// 本機測試伺服器：靜態檔＋ /api/lib（資料庫存在記憶體，重開就清空；設 TURSO_DATABASE_URL=file:xxx.db 可存成檔案）。用法：
//   python3 build.py && node tools/dev/server.mjs        → http://localhost:8790/?lib  密碼 testpw
import { register } from "node:module";
import http from "node:http"; import fs from "node:fs"; import path from "node:path"; import { fileURLToPath } from "node:url";
register("./hooks.mjs", import.meta.url);
process.env.LIB_PASSWORD ||= "testpw"; process.env.TURSO_DATABASE_URL ||= ":memory:";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PORT = Number(process.env.PORT || 8790);
const { default: handler } = await import(path.join(ROOT, "api/lib.js"));
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".json": "application/json", ".css": "text/css" };
http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://x");
  if (u.pathname === "/api/lib") {
    const chunks = []; for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks).toString();
    req.query = Object.fromEntries(u.searchParams);
    req.body = (req.headers["content-type"] || "").includes("json") && raw ? JSON.parse(raw) : undefined;
    res.status = (c) => { res.statusCode = c; return res; };
    res.json = (o) => { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(o)); };
    res.send = (b) => res.end(b);
    return handler(req, res);
  }
  const f = path.join(ROOT, decodeURIComponent(u.pathname === "/" ? "/index.html" : u.pathname));
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.statusCode = 404; return res.end(); }
  res.setHeader("Content-Type", types[path.extname(f)] || "application/octet-stream");
  fs.createReadStream(f).pipe(res);
}).listen(PORT, () => console.log(`http://localhost:${PORT}/?lib  （密碼 ${process.env.LIB_PASSWORD}）`));
