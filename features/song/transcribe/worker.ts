// A recording -> a draft tab, all on this computer: the guitar is separated
// from the mix, its notes are heard, and the part that repeats becomes a tab.
import { chords } from "./chroma";
import { halve } from "./dsp";
import { loadFiles, NoModel } from "./model-files";
import filter from "./note-filter.json";
import { candidates, listen } from "./notes";
import { checkTab, filterNotes, notesToTab, type TabCheck, type TabDraft, type TreeModel } from "./notes-to-tab";
import type { Ort } from "./runtime";
import { separate } from "./separate";

export interface Job { base: string; left: Float32Array; right: Float32Array; chords: string[]; sections: string[][] }
export type Stage = "model" | "separate" | "notes" | "tab";
export type Reply =
  | { stage: Stage; part: number; slow?: boolean }
  | { tab: TabDraft | null; check: TabCheck | null }
  | { failed: "model" | "error"; message: string };

const say = (r: Reply) => self.postMessage(r);
const script = (d: Uint8Array<ArrayBuffer>) => URL.createObjectURL(new Blob([d], { type: "text/javascript" }));

async function run(job: Job) {
  say({ stage: "model", part: 0 });
  const files = await loadFiles(job.base, (part) => say({ stage: "model", part }));
  const ort = (await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ script(files["runtime.mjs"]))) as Ort;
  ort.env.logLevel = "error";
  ort.env.wasm.wasmPaths = { mjs: script(files["runtime-wasm.mjs"]) };
  ort.env.wasm.wasmBinary = files["runtime.wasm"].buffer;

  const split = async (device: "webgpu" | "wasm") => {
    const session = await ort.InferenceSession.create(files["separation.onnx"], { executionProviders: [device] });
    const r = await separate(ort, session, [job.left, job.right], (a, b) => say({ stage: "separate", part: a / b, slow: device === "wasm" }));
    await session.release();
    return r;
  };
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  // Without a graphics card, or when it gives up (too little memory), the processor does it, slowly.
  const { stem } = await ((await gpu?.requestAdapter().catch(() => null)) ? split("webgpu").catch(() => split("wasm")) : split("wasm"));

  say({ stage: "notes", part: 0 });
  const ear = await ort.InferenceSession.create(files["notes.onnx"], { executionProviders: ["wasm"] });
  const heard = await listen(ort, ear, halve(stem), (a, b) => say({ stage: "notes", part: a / b }));
  await ear.release();
  const notes = filterNotes(candidates(heard.note, heard.onset), heard.note, heard.onset, filter as TreeModel);

  say({ stage: "tab", part: 0 });
  const mono = job.left.map((v, i) => (v + job.right[i]) / 2);
  const { chroma, bass } = chords(halve(halve(mono)));
  const tab = notesToTab({ notes, chroma, bass, chords: job.chords, sections: job.sections });
  say({ tab, check: tab && checkTab(tab.text) });
}
self.onmessage = (e: MessageEvent<Job>) => {
  run(e.data).catch((x) => say({ failed: x instanceof NoModel ? "model" : "error", message: String(x?.message ?? x) }));
};
