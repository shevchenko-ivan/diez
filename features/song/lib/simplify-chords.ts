import type { Song, SongSection, ChordLine } from "../types";

// Teacher's rule for «Простіші акорди»: a major chord stays major, a minor
// chord stays minor; power chords (A5) and sus chords stay as written.
// Am7 → Am, Cmaj7 → C, G7 → G, D/F# → D. Diminished, augmented and m7b5
// have no plain major/minor twin, so they are kept too.
const CHORD_RE = /^([A-H][#b]?)([^/]*)(?:\/([A-H][#b]?))?$/;

export function simplifyChord(chord: string): string {
  const m = chord.match(CHORD_RE);
  if (!m) return chord;
  const [, root, suffix] = m;
  if (/^5$|sus|dim|aug|°|ø|\+|b5/.test(suffix)) return chord;
  const minor = /^m(?!aj)/.test(suffix) || suffix.startsWith("-");
  return minor ? `${root}m` : root;
}

function simplifyLine(line: ChordLine): ChordLine {
  if (line.chords.length === 0) return line;
  if (!line.inlineChords) {
    return { ...line, chords: line.chords.map((c) => ({ ...c, chord: simplifyChord(c.chord) })) };
  }
  // Inline rows keep the chord text inside `lyrics` at `col`: rewrite it there
  // and shift the following chords by the change in length.
  let lyrics = line.lyrics;
  let shift = 0;
  const chords = [...line.chords]
    .sort((a, b) => a.col - b.col)
    .map(({ chord, col }) => {
      const simple = simplifyChord(chord);
      const at = col - line.lyricsCol + shift;
      if (lyrics.slice(at, at + chord.length) !== chord) return { chord, col: col + shift };
      lyrics = lyrics.slice(0, at) + simple + lyrics.slice(at + chord.length);
      const out = { chord: simple, col: col + shift };
      shift += simple.length - chord.length;
      return out;
    });
  return { ...line, lyrics, chords };
}

export function simplifySong(song: Song): Song {
  const sections: SongSection[] = song.sections.map((s) => ({ ...s, lines: s.lines.map(simplifyLine) }));
  const chords = [...new Set(song.chords.map(simplifyChord))];
  return { ...song, sections, chords };
}
