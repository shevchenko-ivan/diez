// Song sections (jsonb) back to the editor text: the raw text when stored,
// else rebuilt from the legacy parsed form.

// Matches standalone chord tokens: Am, C#m7, Bbmaj7, F/C, Cmaj7#11, C7b9, etc.
// Whitelist of qualities mirrors features/song/lib/parseLyrics.ts — keep in sync.
const CHORD_QUALITIES = [
  "maj7#11", "13sus4", "mMaj7", "7sus4", "9sus4",
  "maj13", "maj9", "maj7", "m7b5", "add9", "add11",
  "aug7", "dim7", "dim9", "sus2", "sus4",
  "7b5", "7#5", "7b9", "7#9", "7#11",
  "m6", "m7", "m9", "m11",
  "13", "11",
  "m", "maj", "min", "dim", "aug", "sus", "add",
  "5", "6", "7", "9",
].map(q => q.replace(/[#+]/g, "\\$&")).join("|");
const CHORD_TOKEN_RE = new RegExp(
  `^[A-H][b#]?(${CHORD_QUALITIES})?(\\/[A-H][b#]?)?$`,
);

function isChordOnlyLine(text: string): boolean {
  const tokens = text.trim().split(/\s+/);
  return tokens.length > 0 && tokens.every((t) => CHORD_TOKEN_RE.test(t));
}

// Serialize word-aligned chords as UG-style: chord line above lyric line,
// with chords padded to align above their word.
function serializeWordAligned(words: string[], chords: string[]): string {
  // Build the lyric line and track each word's column position
  const lyricLine = words.join(" ");
  const wordCols: number[] = [];
  let col = 0;
  for (let j = 0; j < words.length; j++) {
    wordCols.push(col);
    col += words[j].length + 1; // +1 for space
  }

  // Build chord line with spaces so each chord sits above its word
  let chordLine = "";
  for (let j = 0; j < chords.length; j++) {
    if (!chords[j]) continue;
    const targetCol = wordCols[j] ?? chordLine.length;
    while (chordLine.length < targetCol) chordLine += " ";
    chordLine += chords[j];
  }

  return chordLine.trimEnd() + "\n" + lyricLine;
}

export function serializeSections(data: unknown): string {
  // New format: { raw, sections } — return raw text as-is
  if (data && typeof data === "object" && "raw" in (data as Record<string, unknown>)) {
    return (data as Record<string, unknown>).raw as string;
  }

  // Legacy: SongSection[] — reconstruct from parsed data
  const sections = data;
  if (!Array.isArray(sections)) return "";
  return (sections as { label: string; lines: { chords: string[]; lyrics: string }[] }[])
    .map((section) => {
      const header = section.label ? `${section.label}:\n` : "";
      const lines = section.lines
        .map((line) => {
          const words = line.lyrics ? line.lyrics.split(/\s+/) : [];
          const chords = line.chords ?? [];
          const hasChords = chords.some((c) => c);

          // Chord-only line (no lyrics)
          if (words.length === 0 && chords.length > 0) {
            return chords.join("  ");
          }

          // Word-aligned: render as two lines (chord line + lyric line)
          if (hasChords && chords.length === words.length) {
            return serializeWordAligned(words, chords);
          }

          // Legacy: chords stored as lyrics text (bare chord names)
          if (line.lyrics && isChordOnlyLine(line.lyrics)) {
            return line.lyrics.trim();
          }

          // Lyrics only or legacy sequential chords
          if (hasChords) {
            const prefix = chords.filter(Boolean).map((c) => `[${c}]`).join("");
            return prefix + (line.lyrics ?? "");
          }

          return line.lyrics ?? "";
        })
        .join("\n");
      return header + lines;
    })
    .join("\n\n");
}
