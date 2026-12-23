// 本機測試：把 import "@libsql/client/web"（只能連雲端）換成 Node 版，才能用記憶體／本機檔案資料庫
export async function resolve(spec, ctx, next) {
  if (spec === "@libsql/client/web") return next("@libsql/client", ctx);
  return next(spec, ctx);
}
