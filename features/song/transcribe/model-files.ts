// The models and their runtime: ~90 MB, downloaded once and kept in the
// browser's cache. They are not in git and not in the site's static files
// (25 MiB limit per file), so they come from NEXT_PUBLIC_TRANSCRIBE_BASE in
// parts of at most 20 MB; without it, from public/transcribe (git-ignored).
// tools/split-model.mjs cuts a folder into parts and prints FILES.
//
// separation.onnx is htdemucs_6s converted to ONNX. Its code is MIT, but its
// author says the weights «are provided only for scientific purposes»
// (github.com/facebookresearch/demucs/issues/327): don't host it publicly
// before that is settled.
export const BASE = (process.env.NEXT_PUBLIC_TRANSCRIBE_BASE || "/transcribe").replace(/\/+$/, "");
const CACHE = "diez-transcribe";

export interface ModelFile { size: number; sha256: string; parts: number }
export const FILES = {
  "notes.onnx": { size: 230444, sha256: "2c3c1d144bfa61ad236e92e169c13535c880469a12a047d4e73451f2c059a0ec", parts: 1 },
  "runtime-wasm.mjs": { size: 53457, sha256: "59cf781530e1a16df2a291d78798e3ec1152467edaec402d6f9599d85047c302", parts: 1 },
  "runtime.mjs": { size: 70742, sha256: "329cd956772397a1aedd668e911195d39afefb182f6fc14aafa4f08ac8d8f379", parts: 1 },
  "runtime.wasm": { size: 28747738, sha256: "ca319e9539cd0f1e291cf56074760121eaf39650f5dbf84b6e52c07f4b2944ec", parts: 2 },
  "separation.onnx": { size: 59806176, sha256: "ae2685f75bb6b13ae2c6ed9c8ce9c5687a3de7fae8630bef316abe68a2cf2a4e", parts: 3 },
} satisfies Record<string, ModelFile>;
export type FileName = keyof typeof FILES;

/** The files aren't where they should be: not a fault of the recording or the computer. */
export class NoModel extends Error {}

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
/** Part n of a file; the hash in the name lets the host cache it forever. */
export const partUrl = (base: string, name: FileName, n: number) => `${base}/${name}.${FILES[name].sha256.slice(0, 12)}.${n}`;

/** All files, checked against their hashes. `progress` gets 0..1 of what had to be downloaded. */
export async function loadFiles(base: string, progress: (part: number) => void): Promise<Record<FileName, Uint8Array<ArrayBuffer>>> {
  const names = Object.keys(FILES) as FileName[], out = {} as Record<FileName, Uint8Array<ArrayBuffer>>;
  // No cache in some private windows: then it just downloads every time.
  const cache = await globalThis.caches?.open(CACHE).catch(() => undefined);
  const key = (name: FileName) => `/__transcribe/${FILES[name].sha256}`;
  for (const name of names) {
    const had = await cache?.match(key(name));
    const data = had && new Uint8Array(await had.arrayBuffer());
    if (data?.length === FILES[name].size) out[name] = data;
  }
  const missing = names.filter((n) => !out[n]), all = missing.reduce((s, n) => s + FILES[n].size, 0);
  let done = 0;
  for (const name of missing) {
    const { size, sha256, parts } = FILES[name], data = new Uint8Array(size);
    let at = 0;
    for (let n = 0; n < parts; n++) {
      const r = await fetch(partUrl(base, name, n)).catch(() => null);
      if (!r?.ok || !r.body) throw new NoModel(`${name}.${n}: ${r ? r.status : "network"}`);
      const reader = r.body.getReader();
      for (let x = await reader.read(); !x.done; x = await reader.read()) {
        if (at + x.value.length > size) throw new NoModel(`${name}: too long`);
        data.set(x.value, at);
        at += x.value.length;
        done += x.value.length;
        progress(done / all);
      }
    }
    if (hex(await crypto.subtle.digest("SHA-256", data)) !== sha256) throw new NoModel(`${name}: wrong content`);
    out[name] = data;
    await cache?.put(key(name), new Response(data)).catch(() => {});
  }
  // Older versions.
  const keep = new Set(names.map((n) => new URL(key(n), location.origin).href));
  for (const r of (await cache?.keys()) ?? []) if (!keep.has(r.url)) await cache?.delete(r);
  return out;
}
