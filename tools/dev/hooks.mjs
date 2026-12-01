// 把 import "@vercel/blob" 換成 fake-blob.mjs
export async function resolve(spec, ctx, next) {
  if (spec === "@vercel/blob") return { url: new URL("./fake-blob.mjs", import.meta.url).href, shortCircuit: true };
  return next(spec, ctx);
}
