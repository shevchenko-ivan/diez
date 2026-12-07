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
export interface LineSync {
  /** Official upload (YouTube Music "Topic" or the artist's own channel). */
  videoId: string;
  /** Where the timings came from — shown to admins only. */
  source: string;
  lines: Record<string, number>;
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
