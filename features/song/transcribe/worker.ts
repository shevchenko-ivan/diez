// A recording -> draft tabs, all on this computer: the notes are heard, and the
// part that repeats becomes a tab. Two ways to listen, because neither is always
// better: the recording as it is, and the difference between its channels, where
// the voice, bass and drums in the centre fade and a guitar at the side stays.
import { chords } from "./chroma";
import { halve } from "./dsp";
import filter from "./note-filter.json";
import { candidates, listen } from "./notes";
import { checkTab, filterNotes, notesToTab, type TabCheck, type TabDraft, type TreeModel } from "./notes-to-tab";
import type { Ort } from "./runtime";

export type Way = "side" | "mix";
export interface Draft { way: Way; tab: TabDraft; check: TabCheck }
export interface Job { base: string; left: Float32Array; right: Float32Array; chords: string[]; sections: string[][] }
export type Stage = "program" | "notes" | "tab";
export type Reply =
  | { stage: Stage; part: number }
  | { drafts: Draft[]; mono: boolean }
  | { failed: "program" | "error"; message: string };

const say = (r: Reply) => self.postMessage(r);

async function open(base: string) {
  const ort = (await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ `${base}/ort.wasm.min.mjs`)) as Ort;
  ort.env.logLevel = "error";
  ort.env.wasm.wasmPaths = `${base}/`;
  const r = await fetch(`${base}/notes.onnx`);
  if (!r.ok) throw new Error(`notes.onnx: ${r.status}`);
  return { ort, ear: await ort.InferenceSession.create(new Uint8Array(await r.arrayBuffer()), { executionProviders: ["wasm"] }) };
}

async function run({ base, left, right, chords: known, sections }: Job) {
  say({ stage: "program", part: 0 });
  const { ort, ear } = await open(base).catch((e) => { say({ failed: "program", message: String(e?.message ?? e) }); throw null; });

  const mix = left.map((v, i) => (v + right[i]) / 2), side = left.map((v, i) => (v - right[i]) / 2);
  const power = (x: Float32Array) => x.reduce((s, v) => s + v * v, 0);
  // Both channels (almost) the same: nothing is left of the difference.
  const mono = Math.sqrt(power(side) / (power(mix) || 1)) < 0.05;
  const gain = Math.min(8, 0.7 / Math.max(1e-4, side.reduce((m, v) => Math.max(m, Math.abs(v)), 0)));
  const ways: [Way, Float32Array][] = mono ? [["mix", mix]] : [["side", side.map((v) => v * gain)], ["mix", mix]];

  say({ stage: "notes", part: 0 });
  const heard = [];
  for (const [k, [way, sound]] of ways.entries()) {
    const { note, onset } = await listen(ort, ear, halve(sound), (a, b) => say({ stage: "notes", part: (k + a / b) / ways.length }));
    heard.push({ way, notes: filterNotes(candidates(note, onset), note, onset, filter as TreeModel) });
  }
  await ear.release();

  say({ stage: "tab", part: 0 });
  const { chroma, bass } = chords(halve(halve(mix)));
  const drafts = heard.flatMap(({ way, notes }, k): Draft[] => {
    say({ stage: "tab", part: (k + 0.5) / heard.length });
    const tab = notesToTab({ notes, chroma, bass, chords: known, sections });
    return tab ? [{ way, tab, check: checkTab(tab.text) }] : [];
  });
  say({ drafts, mono });
}
self.onmessage = (e: MessageEvent<Job>) => {
  run(e.data).catch((x) => { if (x) say({ failed: "error", message: String(x.message ?? x) }); });
};
