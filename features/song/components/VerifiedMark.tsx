import { BadgeCheck } from "lucide-react";

/** «Перевірено експертом» in song lists and cards: the same orange icon as
 *  on the song page (VerifiedBadge), without its popup — a list row is a
 *  link, so a tap opens the song. Native title gives the hint on hover. */
export function VerifiedMark({ size = 14 }: { size?: number }) {
  return (
    <span
      role="img"
      aria-label="Перевірено експертом"
      title="Перевірено експертом"
      className="inline-flex flex-shrink-0"
      style={{ color: "var(--orange)" }}
    >
      <BadgeCheck size={size} aria-hidden="true" />
    </span>
  );
}
