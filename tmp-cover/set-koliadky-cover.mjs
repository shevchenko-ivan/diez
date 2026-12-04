// Uploads koliadky-cover.jpg to Supabase storage (bucket "artists", folder songs/)
// and sets it as cover_image on the listed carol songs.
// Run from the diez web repo root (needs .env.local with NEXT_PUBLIC_SUPABASE_URL
// and SUPABASE_SERVICE_ROLE_KEY):
//   node --env-file=.env.local set-koliadky-cover.mjs path/to/koliadky-cover.jpg [--dry]
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

const SLUGS = [
  // artist «Колядка»
  "boh-predvichnyy-narodyvsya",
  "dobryy-vechir-tobi-pane-hospodaryu-kolyadka",
  "nebo-i-zemlya",
  "nova-radist-stala-kolyadka",
  "po-vsomu-svitu-stala-novyna",
  // «Українські народні»
  "dobryy-vechir-tobi-pane-hospodaryu",
  "na-rizdvo-khrystove-anhel-pryletiv",
  "oy-khto-khto-mykolaya-lyubyt",
  "oy-shchedryy-vechir-hospodaronku",
  "shchedrivka-oy-syvaya-tay-zozulenka",
  "shchedrivka-pyrohy-vylazte-z-pechi",
  "ustavay-vzhe-brate",
  "khodyt-po-zemli-svyatyy-mykolay",
  "nova-radist-stala",
  "sumnyy-buv-svyat-vechir",
  // album covers replaced on Ivan's choice (04.12)
  "shchedryk",
  "spy-isuse-spy",
];

const [file, flag] = process.argv.slice(2);
const dry = flag === "--dry";
const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const path = `songs/koliadky-${Date.now()}.jpg`;
let url = "(dry run)";
if (!dry) {
  const { error } = await sb.storage.from("artists").upload(path, readFileSync(file), {
    contentType: "image/jpeg",
    upsert: false,
  });
  if (error) throw error;
  url = sb.storage.from("artists").getPublicUrl(path).data.publicUrl;
}
console.log("cover:", url);

const { data: before, error: e1 } = await sb.from("songs").select("slug, cover_image").in("slug", SLUGS);
if (e1) throw e1;
console.log(`found ${before.length}/${SLUGS.length} songs`);
for (const r of before) console.log("  before", r.slug, r.cover_image);
if (dry) process.exit(0);

const { data: after, error: e2 } = await sb.from("songs").update({ cover_image: url }).in("slug", SLUGS).select("slug");
if (e2) throw e2;
console.log(`updated ${after.length} songs`);
