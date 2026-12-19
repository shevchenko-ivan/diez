// node tools/split-model.mjs <folder with the model files> <out folder>
// Cuts every file into parts of at most 20 MB, named by content hash, and
// prints the FILES table for features/song/transcribe/model-files.ts.
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";

const [from, to] = process.argv.slice(2), MAX = 20e6;
mkdirSync(to, { recursive: true });
for (const name of readdirSync(from).sort()) {
  const data = readFileSync(`${from}/${name}`), sha256 = createHash("sha256").update(data).digest("hex"), parts = Math.ceil(data.length / MAX);
  for (let n = 0; n < parts; n++) writeFileSync(`${to}/${name}.${sha256.slice(0, 12)}.${n}`, data.subarray(n * MAX, (n + 1) * MAX));
  console.log(`  "${name}": { size: ${data.length}, sha256: "${sha256}", parts: ${parts} },`);
}
