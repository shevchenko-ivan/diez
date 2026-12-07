import type { LineSync } from "./lib/lineSync";
import type { ChordDef } from "./data/chord-templates";

export type Difficulty = "easy" | "medium" | "hard";

export interface ChordPlacement {
  chord: string;
  col: number;        // exact character column where the chord sits
}

export interface ChordLine {
  chords: ChordPlacement[]; // chords with their exact column positions
  lyrics: string;           // lyric text without leading whitespace
  lyricsCol: number;        // column where lyrics start (preserves indent)
  /**
   * When true, the chord substrings are still embedded inside `lyrics` at
   * their `col` positions — the renderer should skip the separate chord row
   * and instead color the chord characters inline within the lyric text.
   * Used for mixed rows like "вст. Am" or "Solo: G D Em C".
   */
  inlineChords?: boolean;
  /**
   * Inline performer marker that points to a previously-defined section,
   * e.g. "Приспів x2" (parsed from "|Приспів| x2"). Rendered as a compact
   * section-label chip — does NOT open a new section.
   */
  marker?: string;
}

export interface SongSection {
  label: string;      // "Куплет 1", "Приспів", "Бридж"
  lines: ChordLine[];
  tab?: string;       // raw ASCII tablature (6 string lines)
}

// ─── Strumming patterns (rich model — multiple per song) ─────────────────────
export type StrumDir = "D" | "U";
export type NoteLength = "1/4" | "1/8" | "1/16" | "1/4t" | "1/8t" | "1/16t";

/**
 * A single strum within a pattern. Compact JSON keys (d/a/m/r) match the
 * shape stored in `song_strumming_patterns.strokes` to keep the column
 * payload small.
 */
export interface Stroke {
  d: StrumDir;
  /** Accented (louder). Drawn with ">" mark. */
  a?: boolean;
  /** Palm-muted / staccato. */
  m?: boolean;
  /** Rest — slot keeps timing but produces no sound. */
  r?: boolean;
}

export interface StrumPattern {
  id: string;
  position: number;
  name: string;
  tempo: number;
  noteLength: NoteLength;
  strokes: Stroke[];
}

export interface SongVariant {
  id: string;
  label: string;
  sections: SongSection[];
  chords: string[];
  key: string;
  capo?: number;
  views: number;
  createdAt: string;
  isPrimary: boolean;
  /** The user who contributed this variant (regular users only — catalogue
   *  and admin-made variants carry no author). Links to /u/<id>. */
  author?: { id: string; name: string };
  /** Admin-picked default voicing index per chord name (e.g. {"Bb6": 0, "A7": 2}). */
  chordVoicings?: Record<string, number>;
  /** Admin-drawn custom shapes per chord name. Appended to that chord's voicing list. */
  customVoicings?: Record<string, ChordDef>;
  /** When an admin-expert marked these chords as checked («Перевірено
   *  музикантом»). Unset = not checked. */
  verifiedAt?: string;
  /** This variant's own strumming; replaces the song-level patterns on it. */
  strumPatterns?: StrumPattern[];
  /** This variant's own lesson video («ID» or «ID?t=12»); replaces the song's. */
  lessonYoutubeId?: string;
  /** Sync with an official recording (migration 038). */
  lineSync?: LineSync;
}

export interface Song {
  /** DB row id. Populated by getSongBySlug only (admin edit link on the song
   *  page); list queries leave it undefined. */
  id?: string;
  slug: string;
  title: string;
  artist: string;
  album?: string;
  genre: string;
  key: string;
  capo?: number;
  timeSignature?: string;
  difficulty: Difficulty;
  chords: string[];
  views: number;
  sections: SongSection[];
  youtubeId?: string;
  /** Separate YouTube lesson ("розбір": someone showing how to play it),
   *  shown under the lyrics. Not the clip/audio used by the player. */
  lessonYoutubeId?: string;
  coverImage?: string;
  coverColor?: string;
  /** Row creation timestamp (Postgres `timestamptz` → ISO string). Used by
   *  the song page to emit a valid `VideoObject.uploadDate` for Google. */
  createdAt?: string;
  /** Source-catalogue popularity counter — only populated by getSongsByArtist
      (the artist page sorts its list on the client). */
  sourceViews?: number;
  variants?: SongVariant[];
  /** Active variant's sync with an official recording, if any. */
  lineSync?: LineSync;
  primaryVariantId?: string;
  activeVariantId?: string;
  /** Rich strumming patterns (multiple per song). */
  strumPatterns?: StrumPattern[];
  /** Admin-picked default voicing index per chord name (variant-scoped). */
  chordVoicings?: Record<string, number>;
  /** Admin-drawn custom shapes per chord name (variant-scoped). */
  customVoicings?: Record<string, ChordDef>;
  /** The active variant's «Перевірено експертом» date (set by applyVariant). */
  verifiedAt?: string;
  /** List views only: the primary variant is not checked, another one is. */
  otherVariantVerified?: boolean;
}
