/**
 * Line-by-line sync of a song variant with an official recording on YouTube.
 *
 * `lines` maps "<sectionIdx>.<lineIdx>" (indexes into the variant's
 * `sections`) to the second the line starts in the video. Lines without a
 * time are never highlighted — instrumental bars can be skipped.
 *
 * PROTOTYPE: timings live in code, keyed by variant id. Once the format is
 * agreed, this moves to a `song_variants.line_sync jsonb` column and the
 * tap tool (?sync=tap on the song page) saves there instead of printing JSON.
 */
/** Beat grid of the recording + when each chord starts. */
export interface BeatGrid {
  /** Bar start times, seconds (4 beats per bar). */
  bars: number[];
  /** Typical bar length, seconds (used after the last bar). */
  barLength: number;
  /** [second, chord] — chords come from the verified variant, time from the recording. */
  chords: [number, string][];
}

export interface LineSync {
  /** Official upload (YouTube Music "Topic" or the artist's own channel). */
  videoId: string;
  /** Where the timings came from — shown to admins only. */
  source: string;
  lines: Record<string, number>;
  grid?: BeatGrid;
  /** Editor inputs (/admin/songs/sync): tempo and time of the first downbeat. */
  edit?: { bpm: number; offset: number };
}

/** Validates a stored/submitted value; returns a clean LineSync or null. */
export function parseLineSync(value: unknown): LineSync | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (typeof v.videoId !== "string" || !/^[A-Za-z0-9_-]{11}$/.test(v.videoId)) return null;
  const num = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0 && x < 36000;
  const lines: Record<string, number> = {};
  if (v.lines && typeof v.lines === "object" && !Array.isArray(v.lines)) {
    for (const [k, t] of Object.entries(v.lines as Record<string, unknown>)) {
      if (/^\d{1,3}\.\d{1,3}$/.test(k) && num(t)) lines[k] = t;
    }
  }
  const out: LineSync = {
    videoId: v.videoId,
    source: typeof v.source === "string" ? v.source.slice(0, 200) : "",
    lines,
  };
  const g = v.grid as Record<string, unknown> | undefined;
  if (g && typeof g === "object" && Array.isArray(g.bars) && Array.isArray(g.chords) && num(g.barLength)) {
    const bars = (g.bars as unknown[]).filter(num).slice(0, 2000);
    const chords = (g.chords as unknown[])
      .filter(
        (c): c is [number, string] =>
          Array.isArray(c) && num(c[0]) && typeof c[1] === "string" && c[1].length > 0 && c[1].length <= 16,
      )
      .slice(0, 4000)
      .map((c) => [c[0], c[1]] as [number, string]);
    if (bars.length > 0 && g.barLength > 0.2) out.grid = { bars, barLength: g.barLength, chords };
  }
  const e = v.edit as Record<string, unknown> | undefined;
  if (e && typeof e === "object" && num(e.bpm) && num(e.offset) && e.bpm >= 30 && e.bpm <= 300) {
    out.edit = { bpm: e.bpm, offset: e.offset };
  }
  return out;
}

const PROTOTYPE: Record<string, LineSync> = {
  // Скрябін — Спи собі сама, основний варіант (перевірено експертом).
  // Відео: офіційний канал «Гурт Скрябін», альбом «Натура» (240 с).
  // Час рядків: відкрита база синхронних текстів LRCLIB, запис 7324464
  // (альбом «Натура», 239 с). Програш 4.1 — оцінка (4-те коло з 4).
  "977efe9d-4924-4a74-9bc3-e913c5584052": {
    videoId: "oAFsYJEsd2M",
    source: "LRCLIB 7324464",
    lines: {
      "1.0": 0, "2.0": 10.18, "2.1": 13.98, "2.2": 17.71, "2.3": 21.07, "2.4": 28.4, "2.5": 31.85,
      "2.6": 35.54, "2.7": 39.05, "3.0": 46.37, "3.1": 49.97, "3.2": 53.64, "3.3": 57.07, "3.4": 60.67,
      "3.5": 64.18, "3.6": 67.93, "3.7": 71.33, "4.0": 75.02, "4.1": 101.47, "5.0": 110.28, "5.1": 114.36,
      "5.2": 117.82, "5.3": 121.47, "5.4": 124.82, "5.5": 128.56, "5.6": 132.2, "5.7": 135.77, "6.0": 142.73,
      "6.1": 146.56, "6.2": 150.16, "6.3": 153.71, "6.4": 157.39, "6.5": 160.53, "6.6": 164.42, "6.7": 167.87,
      "7.0": 203.72, "7.1": 207.43, "7.2": 211.14, "7.3": 214.33, "7.4": 218.19, "7.5": 221.79, "7.6": 225.29,
    },
    // Сітка тактів (136 BPM) і час кожної зміни акорду — з аналізу офіційного
    // запису. Самі акорди — з перевіреного тексту: там, де аналіз і текст
    // розійшлися (вступ Bbm, перший рядок куплету, кінець), взято текст.
    grid: {
      barLength: 1.79,
      bars: [
        0, 1.99, 3.78, 5.57, 7.36, 9.14, 10.93, 12.7, 14.55, 16.34, 18.15, 19.89, 21.68, 23.47, 25.26, 26.99, 28.89,
        30.67, 32.46, 34.23, 36.01, 37.83, 39.61, 41.4, 43.21, 45, 46.76, 48.58, 50.36, 52.18, 53.94, 55.73, 57.54,
        59.33, 61.11, 62.9, 64.69, 66.48, 68.29, 70.08, 71.84, 73.63, 75.42, 77.21, 78.99, 80.81, 82.59, 84.38, 86.17,
        87.96, 89.77, 91.56, 93.3, 95.11, 96.92, 98.71, 100.5, 102.28, 104.07, 105.86, 107.65, 109.44, 111.22, 113.01,
        114.8, 116.59, 118.4, 120.19, 121.97, 123.76, 125.53, 127.34, 129.13, 130.94, 132.73, 134.51, 136.28, 138.09,
        139.88, 141.64, 143.43, 145.24, 147.03, 148.82, 150.6, 152.42, 154.2, 156.01, 157.78, 159.57, 161.36, 163.17,
        164.95, 166.74, 168.53, 170.34, 172.11, 173.89, 175.66, 177.47, 179.26, 181.05, 182.83, 184.65, 186.43,
        188.22, 190.01, 191.8, 193.56, 195.37, 197.16, 198.97, 200.74, 202.52, 204.34, 206.12, 207.89, 209.7, 211.49,
        213.3, 215.06, 216.85, 218.64, 220.43, 222.21, 224, 225.81, 227.6, 229.39, 231.18, 232.97
      ],
      chords: [
        [0, "Bb"], [1.97, "A7"], [3.76, "Dm"], [4.66, "C"], [5.57, "Bbm"], [7.35, "A7"], [10.93, "Bb"], [12.7,
        "A7"], [14.53, "Dm"], [15.44, "C"], [16.32, "Bb"], [19.89, "A7"], [21.68, "Dm"], [22.54, "C"], [23.45, "Bb"],
        [25.26, "A7"], [28.89, "Bb"], [30.67, "A7"], [32.46, "Dm"], [33.34, "C"], [34.23, "Bb"], [37.83, "A7"],
        [39.61, "Dm"], [40.52, "C"], [41.4, "Bb"], [43.21, "A7"], [46.76, "Bb"], [48.58, "A7"], [50.36, "Dm"], [51.27,
        "C"], [52.18, "Bb"], [55.73, "A7"], [57.54, "Dm"], [58.42, "C"], [59.33, "Bb"], [62.9, "A7"], [64.69, "Dm"],
        [65.6, "C"], [66.48, "Bb"], [70.08, "A7"], [71.84, "Dm"], [72.75, "C"], [73.63, "Bb"], [75.42, "A7"], [78.99,
        "Bb"], [80.81, "A7"], [82.59, "Dm"], [83.5, "C"], [84.38, "Bb"], [87.96, "A7"], [89.77, "Dm"], [90.65, "C"],
        [91.56, "Bb"], [95.11, "A7"], [96.92, "Dm"], [97.8, "C"], [98.71, "Bb"], [102.28, "A7"], [104.07, "Dm"],
        [104.95, "C"], [105.86, "Bb"], [107.65, "A7"], [111.22, "Bb"], [113.01, "A7"], [114.8, "Dm"], [115.71, "C"],
        [116.59, "Bb"], [120.19, "A7"], [121.97, "Dm"], [122.86, "C"], [123.76, "Bb"], [127.34, "A7"], [129.13, "Dm"],
        [130.03, "C"], [130.94, "Bb"], [134.51, "A7"], [136.28, "Dm"], [137.18, "C"], [138.09, "Bb"], [139.88, "A7"],
        [143.43, "Bb"], [145.24, "A7"], [147.03, "Dm"], [147.93, "C"], [148.82, "Bb"], [152.42, "A7"], [154.2, "Dm"],
        [155.11, "C"], [156.01, "Bb"], [159.57, "A7"], [161.36, "Dm"], [162.26, "C"], [163.17, "Bb"], [166.74, "A7"],
        [168.53, "Dm"], [169.44, "C"], [170.34, "Bb"], [172.11, "A7"], [175.66, "Bb"], [177.47, "A7"], [179.26, "Dm"],
        [180.16, "C"], [181.05, "Bb"], [184.65, "A7"], [186.43, "Dm"], [187.32, "C"], [188.22, "Bb"], [191.8, "A7"],
        [193.56, "Dm"], [194.47, "C"], [195.37, "Bb"], [198.97, "A7"], [200.74, "Dm"], [201.64, "C"], [202.52, "Bb"],
        [206.12, "A7"], [207.89, "Dm"], [208.79, "C"], [209.7, "Bb"], [213.3, "A7"], [215.06, "Dm"], [215.97, "C"],
        [216.85, "Bb"], [220.43, "A7"], [222.21, "Dm"], [223.12, "C"], [224, "Bb"], [227.4, "A7"], [230.9, "Dm"]
      ],
    },
  },
};

export function getLineSync(variantId: string | undefined): LineSync | undefined {
  return variantId ? PROTOTYPE[variantId] : undefined;
}

/** Key of the line playing at `t` (last line whose start ≤ t), or null. */
export function activeLineAt(sync: LineSync, t: number): string | null {
  let best: string | null = null;
  let bestT = -Infinity;
  for (const [key, start] of Object.entries(sync.lines)) {
    if (start <= t + 0.15 && start > bestT) {
      best = key;
      bestT = start;
    }
  }
  return best;
}
