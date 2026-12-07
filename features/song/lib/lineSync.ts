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
  chords: [
,
      ],
      chords: [
        [0.0, "Bb"], [1.79, "A7"], [3.58, "Dm"], [4.48, "C"], [5.39, "Bbm"], [7.17, "A7"], [10.75, "Bb"], [12.52,
        "A7"], [14.35, "Dm"], [15.26, "C"], [16.14, "Bb"], [19.71, "A7"], [21.5, "Dm"], [22.36, "C"], [23.27, "Bb"],
        [25.08, "A7"], [28.89, "Bb"], [30.67, "A7"], [32.46, "Dm"], [33.34, "C"], [34.23, "Bb"], [37.83, "A7"],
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
        [216.85, "Bb"], [220.43, "A7"], [222.21, "Dm"], [223.12, "C"], [224.0, "Bb"], [227.4, "A7"], [230.9, "Dm"]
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
