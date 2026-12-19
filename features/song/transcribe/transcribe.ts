// Page side of the worker: reads the file, follows the progress, puts the result in words.
import type { TabDraftQuality } from "../lib/tab-drafts";
import type { TabDraft } from "./notes-to-tab";
import type { Draft, Job, Reply, Stage, Way } from "./worker";

/** The runtime and the notes model, cached for a year: changed files need a new folder. */
const FILES = "/transcribe/v1";

export interface Progress { stage: "read" | Stage; part: number }
export interface Transcribed { way: Way; text: string; start: number; end: number; quality: TabDraftQuality }
/** A message for the person, as opposed to a bug. */
export class Stop extends Error {}

const PLAY = { ok: "Можна зіграти", hard: "Можна зіграти з зусиллям", no: "Зіграти не вийде" };

/** Too little agrees with the rest of the song to trust the draft. */
function weak(t: TabDraft): boolean {
  const best = t.other[0]?.[0] ?? 0, control = Math.max(0, ...t.other.map((x) => x[1]));
  const rows = t.text.split("\n").slice(2), dense = t.notes / (rows[0].split("|").length - 2);
  const top = Math.max(0, ...rows.flatMap((r) => (r.match(/\d+/g) ?? []).map(Number))), self = [...t.self].sort((a, b) => a - b);
  const fits = (best >= 0.5 || best - control >= 0.25) && dense >= 3 && top <= 12;
  return !fits && !(t.copies >= 3 && self[self.length >> 1] >= 0.65 && dense >= 5);
}

function describe({ way, tab, check }: Draft): Transcribed {
  // An easier version that can be played beats the exact one that can't.
  const easier = check.alt?.verdict === "ok" ? check.alt : null, verdict = easier ? "ok" : check.verdict, notes: string[] = [];
  if (weak(tab)) notes.push("Результат слабкий: перевір кожен такт або спробуй інший запис.");
  if (tab.tr) notes.push("Тональність запису інша, ніж в акордів на Diez.");
  if (easier) notes.push("Це спрощена версія: точну партію зіграти важко.");
  if (verdict === "no") notes.push(...new Set(check.spots.map(([bar, , what]) => `Такт ${bar}: ${what}.`)));
  if (tab.other.length) notes.push(`Збіг з іншим місцем пісні: ${Math.round(tab.other[0][0] * 100)} %.`);
  return {
    way, text: easier?.text ?? tab.text, start: tab.start, end: Math.round((tab.start + (tab.end - tab.start) / Math.max(1, tab.copies)) * 10) / 10,
    quality: { playable: PLAY[verdict], notes },
  };
}

export async function transcribe(file: File, song: { chords: string[]; sections: string[][] }, onProgress: (p: Progress) => void, signal: AbortSignal): Promise<{ drafts: Transcribed[]; mono: boolean }> {
  onProgress({ stage: "read", part: 0 });
  let audio: AudioBuffer;
  try { audio = await new OfflineAudioContext(2, 1, 44100).decodeAudioData(await file.arrayBuffer()); } catch { throw new Stop("Цей файл не вдалося прочитати як аудіо. Спробуй MP3, M4A або WAV."); }
  signal.throwIfAborted();
  if (audio.duration < 30) throw new Stop("Запис закороткий: потрібно щонайменше 30 секунд.");
  if (audio.duration > 600) throw new Stop("Запис задовгий: до 10 хвилин.");
  const left = audio.getChannelData(0).slice(), right = audio.numberOfChannels > 1 ? audio.getChannelData(1).slice() : left.slice();

  const { drafts, mono } = await new Promise<{ drafts: Draft[]; mono: boolean }>((resolve, reject) => {
    const w = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    const fail = (e: unknown) => { w.terminate(); reject(e); };
    signal.addEventListener("abort", () => fail(signal.reason), { once: true });
    w.onerror = (e) => fail(new Error(e.message));
    w.onmessage = ({ data }: MessageEvent<Reply>) => {
      if ("stage" in data) return onProgress({ stage: data.stage, part: data.part });
      if ("failed" in data) return fail(data.failed === "program" ? new Stop("Не вдалося завантажити програму для розбору. Перевір інтернет або спробуй пізніше.") : new Error(data.message));
      w.terminate();
      resolve(data);
    };
    w.postMessage({ base: new URL(FILES, location.origin).href, left, right, ...song } satisfies Job, [left.buffer, right.buffer]);
  });
  if (!drafts.length) throw new Stop("Не знайшов гітарної партії, яка повторюється. Спробуй інший запис, наприклад акустичний.");
  return { drafts: drafts.map(describe), mono };
}
