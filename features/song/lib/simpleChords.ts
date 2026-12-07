import type { Song } from "../types";
import { isOpenChord } from "./barre";
import { transposeChord } from "../data/chord-templates";

/**
 * Reduce a chord to its triad: root + major/minor (dim and aug kept).
 * A7 → A, Am7 → Am, Bbmaj7 → Bb, A5 → A, Dsus4 → D, Cadd9 → C, G/B → G.
 * Same key and changes, fewer extensions.
 */
export function simpleChord(chord: string): string {
  const m = chord.match(/^([A-H][#b]?)(.*)$/);
  if (!m) return chord;
  const [, root, rest] = m;
  const body = rest.split("/")[0];
  if (/^(dim|°|o(?!\w))/.test(body)) return `${root}dim`;
  if (/^(aug|\+)/.test(body)) return `${root}aug`;
  if (/^(m(?!aj)|min|-)/.test(body)) return `${root}m`;
  return root;
}

/** Triad for beginner mode — unless it would be harder to play: a chord
 *  that is an open shape in the shown key (after `transpose`) is kept when
 *  its triad needs a barre (B7 stays B7, Fmaj7 stays Fmaj7). */
export function beginnerChord(chord: string, transpose: number): string {
  const triad = simpleChord(chord);
  if (triad === chord) return chord;
  if (isOpenChord(transposeChord(chord, transpose)) && !isOpenChord(transposeChord(triad, transpose))) return chord;
  return triad;
}

/** The song with every chord reduced by `beginnerChord`. Inline chord rows
 *  (chord text inside the lyric string) are rewritten in place. */
export function simplifySong(song: Song, transpose = 0): Song {
  const simple = (c: string) => beginnerChord(c, transpose);
  return {
    ...song,
    chords: [...new Set(song.chords.map(simple))],
    sections: song.sections.map((sec) => ({
      ...sec,
      lines: sec.lines.map((line) => {
        const chords = line.chords.map((c) => ({ ...c, chord: simple(c.chord) }));
        if (!line.inlineChords) return { ...line, chords };
        // Inline rows carry the chord text inside `lyrics`: rewrite it in place
        // and pad with spaces so the next chords keep their columns.
        let lyrics = line.lyrics;
        line.chords.forEach((c, i) => {
          const at = c.col - line.lyricsCol;
          if (lyrics.startsWith(c.chord, at)) {
            const next = chords[i].chord.padEnd(c.chord.length, " ");
            lyrics = lyrics.slice(0, at) + next + lyrics.slice(at + c.chord.length);
          } else {
            chords[i] = c; // raw text differs from the stored name: leave it
          }
        });
        return { ...line, chords, lyrics };
      }),
    })),
  };
}
