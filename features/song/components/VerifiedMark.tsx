import { BadgeCheck } from "lucide-react";

// lucide's badge-check outline, drawn dashed: «checked, but in another
// variant». The check itself stays solid so the two icons read as one family.
const BADGE_PATH =
  "M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76Z";

/** The «Перевірено експертом» glyph. `partial` = only a non-primary /
 *  non-active variant of the song is checked. */
export function VerifiedIcon({ size = 14, partial = false }: { size?: number; partial?: boolean }) {
  if (!partial) return <BadgeCheck size={size} aria-hidden="true" />;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={BADGE_PATH} strokeDasharray="3.2 3.6" opacity={0.75} />
      <path d="m9 12 2 2 4-4" />
    </svg>
  );
}

export const VERIFIED_LABEL = "Перевірено експертом";
export const VERIFIED_OTHER_LABEL = "Перевірено експертом інший варіант пісні";

/** «Перевірено експертом» in song lists and cards: the same orange icon as
 *  on the song page (VerifiedBadge), without its popup — a list row is a
 *  link, so a tap opens the song. Native title gives the hint on hover. */
export function VerifiedMark({ size = 14, partial = false }: { size?: number; partial?: boolean }) {
  const label = partial ? VERIFIED_OTHER_LABEL : VERIFIED_LABEL;
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className="inline-flex flex-shrink-0"
      style={{ color: "var(--orange)" }}
    >
      <VerifiedIcon size={size} partial={partial} />
    </span>
  );
}
