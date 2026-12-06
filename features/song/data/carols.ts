// Traditional carols (колядки) and щедрівки. Their searches are worded
// «колядка … текст» / «текст колядки …» / «щедрик текст» (GSC, 12.2026), and
// those queries sat at positions 6–9 while the title read
// «… — Українські народні: текст пісні й акорди». Song pages listed here get a
// carol-specific title and description, a matching caption, and a «Ще
// колядки» block linking the rest of this list and the koliadky topic.
//
// Static on purpose: the song page is ISR-cached per path, and reading a
// "songs"-tagged cache here would re-render every carol page on each admin
// save (see lib/cache-tags.ts). Titles are display titles. Only slugs of
// published songs belong here — a merged duplicate 308-redirects and must
// not be linked.
export type CarolKind = "колядка" | "щедрівка";

export interface Carol {
  slug: string;
  title: string;
  kind: CarolKind;
  /** Feast the song belongs to, when narrower than its kind (19 Dec). */
  feast?: "миколая";
}

export const CAROLS: Carol[] = [
  { slug: "nova-radist-stala-kolyadka", title: "Нова радість стала", kind: "колядка" },
  { slug: "dobryy-vechir-tobi-pane-hospodaryu", title: "Добрий вечір тобі, пане господарю", kind: "колядка" },
  { slug: "zirka-yaskrava-v-nebi-tryvozhnomu", title: "Зірка яскрава в небі тривожному", kind: "колядка" },
  { slug: "nebo-i-zemlya", title: "Небо і земля", kind: "колядка" },
  { slug: "boh-predvichnyy-narodyvsya", title: "Бог предвічний народився", kind: "колядка" },
  { slug: "po-vsomu-svitu-stala-novyna", title: "По всьому світу стала новина", kind: "колядка" },
  { slug: "na-rizdvo-khrystove-anhel-pryletiv", title: "На Різдво Христове ангел прилетів", kind: "колядка" },
  { slug: "ustavay-vzhe-brate", title: "Уставай вже, брате", kind: "колядка" },
  { slug: "spy-isuse-spy", title: "Спи, Ісусе, спи", kind: "колядка" },
  { slug: "prechystaya-diva", title: "Пречистая Діва", kind: "колядка" },
  { slug: "oy-v-poli-vyshnya-stoyala", title: "Ой в полі вишня стояла", kind: "колядка" },
  { slug: "sumnyy-buv-svyat-vechir", title: "Сумний був свят-вечір", kind: "колядка" },
  { slug: "khodyt-po-zemli-svyatyy-mykolay", title: "Ходить по землі Святий Миколай", kind: "колядка", feast: "миколая" },
  { slug: "oy-khto-khto-mykolaya-lyubyt", title: "Ой хто, хто Миколая любить", kind: "колядка", feast: "миколая" },
  { slug: "shchedryk", title: "Щедрик", kind: "щедрівка" },
  { slug: "oy-shchedryy-vechir-hospodaronku", title: "Ой щедрий вечір, господароньку", kind: "щедрівка" },
  { slug: "shchedrivka-oy-syvaya-tay-zozulenka", title: "Ой сивая та й зозуленька", kind: "щедрівка" },
  { slug: "shchedrivka-pyrohy-vylazte-z-pechi", title: "Пироги, вилазьте з печі", kind: "щедрівка" },
];

const BY_SLUG = new Map(CAROLS.map((c) => [c.slug, c]));

// Songs of the same feast go first in «Ще колядки»: Миколай → Миколай,
// щедрівки → щедрівки, колядки → колядки.
export function carolGroup(c: Carol): string {
  return c.feast ?? c.kind;
}

/** Other carols, the ones of `slug`'s feast first, list order kept within. */
export function carolsByFeast(slug: string): Carol[] {
  const self = BY_SLUG.get(slug);
  const others = CAROLS.filter((c) => c.slug !== slug);
  if (!self) return others;
  const g = carolGroup(self);
  return [...others.filter((c) => carolGroup(c) === g), ...others.filter((c) => carolGroup(c) !== g)];
}

export function getCarol(slug: string): Carol | undefined {
  return BY_SLUG.get(slug);
}

// Genitive for «текст колядки» / «текст щедрівки».
export function carolGenitive(kind: CarolKind): string {
  return kind === "щедрівка" ? "щедрівки" : "колядки";
}
