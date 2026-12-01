// 本機測試用的假 @vercel/blob（存在記憶體，重開就清空）
const m = new Map();
export async function put(p, data, o = {}) {
  if (o.access !== "private") throw new Error("access 必須是 private");
  if (m.has(p) && !o.allowOverwrite) throw new Error("blob already exists");
  m.set(p, { buf: Buffer.from(data), at: new Date().toISOString() });
  return { pathname: p };
}
export async function get(p) { const b = m.get(p); return b ? { stream: new Blob([b.buf]).stream(), blob: {} } : null; }
export async function del(p) { [].concat(p).forEach((k) => m.delete(k)); }
export async function copy(from, to, o = {}) { const b = m.get(from); if (!b) throw new Error("not found"); return put(to, b.buf, { ...o, access: "private" }); }
export async function list({ prefix = "" } = {}) {
  return { blobs: [...m].filter(([k]) => k.startsWith(prefix)).map(([k, v]) => ({ pathname: k, size: v.buf.length, uploadedAt: v.at })), hasMore: false };
}
