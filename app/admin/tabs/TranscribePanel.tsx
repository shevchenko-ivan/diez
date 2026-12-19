"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { FileAudio, Search, X } from "lucide-react";
import { TabSection } from "@/features/song/components/TabSection";
import type { createTabDraft, getSongChordsForTab, searchSongsForTab, TabSongHit } from "@/features/song/actions/tab-drafts";
import { parseLyricsWithChords } from "@/features/song/lib/parseLyrics";
import { TAB_DRAFT_LABELS } from "@/features/song/lib/tab-drafts";
import { Stop, transcribe, type Progress, type Transcribed } from "@/features/song/transcribe/transcribe";

/** What is said at every stage, and the stretch of the bar it takes (percent). */
const STAGES: Record<Progress["stage"], [text: string, from: number, to: number]> = {
  read: ["Читаю аудіофайл", 0, 5],
  program: ["Готую програму. Першого разу вона завантажується", 5, 10],
  notes: ["Слухаю ноти", 10, 70],
  tab: ["Складаю таб", 70, 100],
};
const WAYS: Record<Transcribed["way"], [name: string, about: string]> = {
  side: ["Різниця каналів", "Програма відняла правий канал від лівого, щоб послабити голос, бас і барабани."],
  mix: ["Запис як є", "Програма слухала весь запис без обробки."],
};
const RED = "#dc3c3c";
const muted = { color: "var(--text-muted)" };
const time = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

interface Props {
  findSongs: typeof searchSongsForTab;
  songChords: typeof getSongChordsForTab;
  save: typeof createTabDraft;
}

/**
 * «Розібрати пісню»: a recording becomes two draft tabs in this browser, the
 * admin listens and keeps the better one. The audio is never uploaded; only the
 * chosen tab goes to the server, and only on «Зберегти чернетку».
 */
export function TranscribePanel({ findSongs, songChords, save }: Props) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const abort = useRef<AbortController | null>(null);
  const [song, setSong] = useState<TabSongHit | null>(null);
  const [chords, setChords] = useState<string[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [result, setResult] = useState<{ drafts: Transcribed[]; mono: boolean } | null>(null);
  const [n, setN] = useState(0);
  const [label, setLabel] = useState<string>(TAB_DRAFT_LABELS[0]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => () => abort.current?.abort(), []);

  const start = async () => {
    if (!file || !song) return;
    const ac = (abort.current = new AbortController());
    setError("");
    setProgress({ stage: "read", part: 0 });
    try {
      const known = await songChords(song.id);
      if (!known) throw new Stop("Не вдалося отримати акорди пісні. Спробуй ще раз.");
      ac.signal.throwIfAborted();
      const r = await transcribe(file, known, setProgress, ac.signal);
      setChords(known.chords);
      setN(0);
      setResult(r);
    } catch (e) {
      if (!ac.signal.aborted) setError(e instanceof Stop ? e.message : "Розбір зупинився. Закрий зайві вкладки й спробуй ще раз.");
    }
    setProgress(null);
  };

  const draft = result?.drafts[n];
  const keep = async () => {
    if (!draft || !song) return;
    setSaving(true);
    setError("");
    const r = await save({ songId: song.id, label, tabText: draft.text, start: draft.start, end: draft.end, quality: draft.quality }).catch(() => ({ error: "Чернетка не збереглася. Спробуй ще раз." }));
    setSaving(false);
    if (r.error) return setError(r.error);
    dialog.current?.close();
    setResult(null); setSong(null); setFile(null);
    router.push("/admin/tabs?done=transcribed");
    router.refresh();
  };

  const close = () => { abort.current?.abort(); dialog.current?.close(); };
  const [text, from, to] = STAGES[progress?.stage ?? "read"];
  const percent = Math.round(from + (to - from) * (progress?.part ?? 0));
  const tab = draft && (parseLyricsWithChords(`Вступ:\n${draft.text}`).sections.find((s) => s.tab)?.tab ?? "");

  return (
    <div className="te-surface p-5 md:p-6 mb-10" style={{ borderRadius: "1.5rem" }}>
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div className="min-w-0 max-w-xl">
          <h2 className="text-lg font-bold uppercase tracking-tighter mb-1" style={{ color: "var(--text)" }}>Нова чернетка</h2>
          <p className="text-sm" style={muted}>Програма знайде гітару в аудіофайлі й запише її партію табом.</p>
        </div>
        <button type="button" onClick={() => dialog.current?.showModal()} className="te-pill-btn" style={{ minHeight: 44, color: "var(--orange)" }}>Розібрати пісню</button>
      </div>
      <p className="text-xs mt-4" style={muted}>
        Ноти розпізнає{" "}
        <a href="https://github.com/spotify/basic-pitch" target="_blank" rel="noopener noreferrer" className="underline">Basic Pitch</a> (Spotify, Apache 2.0). Фільтр нот навчено на наборі{" "}
        <a href="https://doi.org/10.5281/zenodo.3371780" target="_blank" rel="noopener noreferrer" className="underline">GuitarSet</a>,{" "}
        <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer" className="underline">CC BY 4.0</a>.{" "}
        <a href="/transcribe/v1/LICENSES.txt" target="_blank" className="underline">Усі ліцензії</a>
      </p>

      <dialog ref={dialog} aria-labelledby="transcribe-title"
        onCancel={(e) => { if (progress || result) e.preventDefault(); }} // Escape must not throw the work away
        className={`te-surface p-5 m-auto w-[calc(100%-2rem)] ${result ? "max-w-4xl" : "max-w-lg"} max-h-[calc(100dvh-2rem)] overflow-y-auto backdrop:bg-black/50`} style={{ borderRadius: "1.5rem", color: "var(--text)" }}>
        <div className="flex items-start justify-between gap-3">
          <h2 id="transcribe-title" className="text-lg font-bold">{result && song ? `${song.title} — ${song.artist}` : "Розібрати пісню"}</h2>
          <button type="button" aria-label={progress ? "Скасувати розбір і закрити" : "Закрити"} onClick={close} className="te-pressable shrink-0 inline-flex items-center justify-center rounded-xl" style={{ width: 44, height: 44, margin: -8 }}><X size={18} /></button>
        </div>

        {progress ? (
          <div className="mt-4">
            <p role="status" className="text-sm font-bold">{text}</p>
            <div role="progressbar" aria-label="Розбір пісні" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} className="te-inset mt-2 h-2 rounded-full overflow-hidden">
              <div className="h-full transition-[width] duration-300" style={{ width: `${percent}%`, background: "var(--orange)" }} />
            </div>
            <p className="text-sm mt-3" style={muted}>
              Не закривай цю вкладку до кінця розбору.
            </p>
            <div className="flex justify-end mt-4"><button type="button" onClick={() => abort.current?.abort()} className="te-pill-btn" style={{ minHeight: 44 }}>Скасувати</button></div>
          </div>
        ) : result && draft && tab !== undefined ? (
          <div className="mt-2">
            {result.drafts.length > 1 ? (
              <>
                <p className="text-sm">Програма склала дві чернетки. Послухай обидві та збережи кращу.</p>
                <div role="group" aria-label="Чернетка" className="flex flex-wrap gap-2 my-3">
                  {result.drafts.map((d, i) => (
                    <button key={d.way} type="button" aria-pressed={i === n} disabled={saving} onClick={() => { setN(i); setError(""); }} className="te-pill-btn" style={{ minHeight: 44, color: i === n ? "var(--orange)" : undefined }}>{WAYS[d.way][0]}</button>
                  ))}
                </div>
                <p className="text-sm" style={muted}>{WAYS[draft.way][1]}</p>
              </>
            ) : (
              <p className="text-sm">{result.mono ? "Це монозапис: лівий і правий канали однакові. Тому чернетка одна." : "Програма знайшла гітарну партію лише одним способом. Тому чернетка одна."}</p>
            )}
            <p className="text-sm mt-1" style={muted}>Уривок {time(draft.start)}–{time(draft.end)}. {draft.quality.playable}.</p>
            {draft.quality.notes.length > 0 && <ul className="text-sm mt-1 list-disc pl-5">{draft.quality.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
            <div className="mt-4"><TabSection key={draft.way} tab={tab} fontSize={12} songChords={chords} /></div>
            <div className="flex items-end justify-between gap-4 flex-wrap mt-4">
              <label className="block">
                <span className="block text-xs font-bold mb-1.5" style={muted}>Частина пісні</span>
                <select value={label} onChange={(e) => setLabel(e.target.value)} className="field-input text-base sm:text-sm" style={{ minHeight: 44 }}>{TAB_DRAFT_LABELS.map((l) => <option key={l}>{l}</option>)}</select>
              </label>
              <div className="flex gap-2 flex-wrap">
                <button type="button" disabled={saving} onClick={() => { setResult(null); setError(""); }} className="px-3 text-sm font-bold" style={{ minHeight: 44, color: "var(--text-muted)" }}>Розібрати іншу</button>
                <button type="button" disabled={saving} onClick={keep} className="te-pill-btn disabled:opacity-50" style={{ minHeight: 44, color: "var(--orange)" }}>{saving ? "Зберігаю…" : "Зберегти чернетку"}</button>
              </div>
            </div>
            {error && <p role="alert" className="text-sm mt-3" style={{ color: RED }}>{error}</p>}
            <p className="text-xs mt-3" style={muted}>Перевір таб і поправ його після збереження. На сторінці пісні він з’явиться лише після погодження.</p>
          </div>
        ) : (
          <div className="mt-3 space-y-5">
            <ul className="text-sm list-disc pl-5 space-y-1" style={muted}>
              <li>Найкраще виходить запис, де гітару добре чути: акустика, перебір. Повний гурт програма розбирає погано.</li>
              <li>Результат — чернетка. Перевір її та поправ перед погодженням.</li>
              <li>Аудіофайл не залишає цей комп’ютер.</li>
              <li>Потрібен комп’ютер із браузером Chrome або Edge. Першого разу він завантажить до 15 МБ.</li>
            </ul>
            <div>
              <h3 className="text-sm font-bold mb-2">Пісня</h3>
              <SongPick song={song} onPick={setSong} find={findSongs} />
            </div>
            <div>
              <h3 className="text-sm font-bold mb-2">Аудіофайл</h3>
              <label className="te-inset flex items-center gap-2 px-4 text-sm cursor-pointer rounded-xl focus-within:outline-2" style={{ minHeight: 44 }}>
                <FileAudio size={16} className="shrink-0 opacity-50" /><span className="truncate">{file ? file.name : "Вибрати файл"}</span>
                <input type="file" accept="audio/*,.mp3,.m4a,.wav,.flac,.ogg" className="sr-only" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setError(""); }} />
              </label>
              <p className="text-xs mt-1.5" style={muted}>MP3, M4A або WAV, до 10 хвилин.</p>
            </div>
            {error && <p role="alert" className="text-sm" style={{ color: RED }}>{error}</p>}
            <div className="flex justify-end"><button type="button" disabled={!file || !song} onClick={start} className="te-pill-btn disabled:opacity-50" style={{ minHeight: 44, color: "var(--orange)" }}>Почати розбір</button></div>
          </div>
        )}
      </dialog>
    </div>
  );
}

function SongPick({ song, onPick, find }: { song: TabSongHit | null; onPick: (s: TabSongHit | null) => void; find: Props["findSongs"] }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ term: string; hits: TabSongHit[] } | null>(null);
  const term = q.trim();

  useEffect(() => {
    if (song || term.length < 2) return;
    let live = true;
    const t = setTimeout(() => {
      find(term).catch(() => []).then((hits) => { if (live) setFound({ term, hits }); });
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [term, song, find]);

  if (song) {
    return (
      <div className="te-inset flex items-center justify-between gap-3 pl-4 text-sm rounded-xl">
        <span className="min-w-0 truncate">{song.title} — {song.artist}</span>
        <button type="button" onClick={() => onPick(null)} aria-label="Вибрати іншу пісню" className="te-pressable shrink-0 inline-flex items-center justify-center" style={{ width: 44, height: 44, color: "var(--text-muted)" }}><X size={16} /></button>
      </div>
    );
  }
  return (
    <div>
      <div className="relative">
        <Search size={16} className="absolute left-4 top-1/2 -translate-y-1/2 opacity-50 pointer-events-none" />
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Назва або виконавець…" aria-label="Пошук пісні" className="te-inset w-full pl-10 pr-4 text-base sm:text-sm rounded-xl outline-none" style={{ minHeight: 44 }} />
      </div>
      {term.length >= 2 && found && (
        <ul className="te-inset mt-2 p-1.5 text-sm rounded-xl overflow-y-auto max-h-48">
          {found.hits.map((h) => (
            <li key={h.id}><button type="button" onClick={() => onPick(h)} className="w-full text-left px-3 py-2.5 rounded-lg te-pressable">{h.title} <span style={muted}>— {h.artist}</span></button></li>
          ))}
          {found.hits.length === 0 && found.term === term && <li className="px-3 py-2.5" style={muted}>Такої пісні немає. Спершу додай її на сайт.</li>}
        </ul>
      )}
    </div>
  );
}
