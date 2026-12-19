import type { NextConfig } from "next";
import { withPostHogConfig } from "@posthog/nextjs-config";

// Content-Security-Policy in *Report-Only* mode — logs violations to the
// browser console / report endpoint but does NOT block anything. Lets us
// confirm we've enumerated every domain we actually load from over a week
// or two of real traffic, then we can flip to enforcing later by changing
// the header name to "Content-Security-Policy".
//
// Sources whitelisted:
// - self: our own origin
// - inline scripts: 'unsafe-inline' is required because Next.js streams
//   inline runtime config + we ship inline JSON-LD scripts. The
//   alternative is per-request nonces which is a bigger refactor.
// - PostHog: eu-assets/eu.i for SDK + ingest
// - Supabase: project subdomain for auth + DB
// - Vercel: live feedback + analytics
// - Image CDNs we already whitelist for next/image
// - YouTube: for the embedded player iframe on song pages
// Optional pull CDN for static files — see lib/asset-url.ts.
const assetPrefix = (process.env.NEXT_PUBLIC_ASSET_PREFIX ?? "").replace(/\/+$/, "");
const cdn = assetPrefix ? ` ${assetPrefix}` : "";

const cspReportOnly = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' 'unsafe-eval' https://eu-assets.i.posthog.com https://us-assets.i.posthog.com https://va.vercel-scripts.com https://www.googletagmanager.com${cdn}`,
  `style-src 'self' 'unsafe-inline'${cdn}`,
  `img-src 'self' data: blob: https://upload.wikimedia.org https://*.supabase.co https://*.mzstatic.com https://i.ytimg.com https://i.scdn.co https://*.dzcdn.net https://*.musify.club https://*.posthog.com https://www.google-analytics.com https://*.google-analytics.com${cdn}`,
  `font-src 'self' data:${cdn}`,
  "connect-src 'self' https://*.supabase.co https://eu.i.posthog.com https://us.i.posthog.com https://eu-assets.i.posthog.com https://us-assets.i.posthog.com https://vitals.vercel-insights.com https://www.googletagmanager.com https://www.google-analytics.com https://*.google-analytics.com https://*.analytics.google.com",
  "frame-src https://www.youtube.com https://www.youtube-nocookie.com",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "base-uri 'self'",
  "object-src 'none'",
].join("; ");

const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(self), geolocation=()" },
  // HSTS — tell browsers to refuse plain-HTTP for 2 years. Vercel already
  // 301s http→https but HSTS removes that round-trip and protects against
  // SSL-strip attacks on first visit (for repeat visitors).
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  // Report-Only — violations log but don't block. Flip name to
  // "Content-Security-Policy" once we've verified clean traffic.
  { key: "Content-Security-Policy-Report-Only", value: cspReportOnly },
];

const nextConfig: NextConfig = {
  ...(assetPrefix ? { assetPrefix } : {}),
  experimental: {
    // NOT enabling `inlineCss` — tried 12.09.2026 to kill the one
    // render-blocking request (PSI: 270 ms). Measured A/B (3×3 Lighthouse,
    // same machine): FCP unchanged, LCP +130 ms, because Next ships the
    // inlined CSS twice — in <style> AND again inside the RSC payload — and
    // the HTML grew 158 → 364 KB, eating far more than the saved round trip.
    serverActions: {
      // Artist photo uploads go through a server action as multipart form
      // data; the action-level validator allows up to 5 MB, so the transport
      // limit must sit above that (default is 1 MB → uploads >1 MB would 500).
      bodySizeLimit: "6mb",
    },
  },
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "upload.wikimedia.org" },
      { protocol: "https", hostname: "**.supabase.co" },
      { protocol: "https", hostname: "**.mzstatic.com" },
      { protocol: "https", hostname: "i.ytimg.com" },
      { protocol: "https", hostname: "yt3.googleusercontent.com" },
      { protocol: "https", hostname: "i.scdn.co" },
      { protocol: "https", hostname: "**.dzcdn.net" },
      { protocol: "https", hostname: "**.musify.club" },
    ],
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: securityHeaders,
      },
      // Cloudflare test deployment (diez.<account>.workers.dev) renders with
      // the production NEXT_PUBLIC_SITE_URL, so its robots.txt would allow
      // crawling. Keep it out of every index; canonicals already point at
      // diez.net.ua.
      {
        source: "/:path*",
        has: [{ type: "host", value: "(.*)\\.workers\\.dev" }],
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
      // The asset CDN fetches these from us and hands them to pages on
      // diez.net.ua — cross-origin, so fonts (and preloads with
      // crossorigin) need CORS. Harmless when no CDN is configured.
      ...["/_next/static/:path*", "/fonts/:file*", "/_covers/:file*"].map((source) => ({
        source,
        headers: [{ key: "Access-Control-Allow-Origin", value: "*" }],
      })),
      // Build-time image snapshot (tools/prefetch-covers.ts): filenames carry
      // a content hash, so the bytes behind a URL can never change — cache
      // forever instead of Vercel's default max-age=0 revalidation.
      {
        source: "/_covers/:file*",
        headers: [
          { key: "Cache-Control", value: "public, max-age=31536000, immutable" },
        ],
      },
      // Site icons (favicon, apple-touch, PWA). Only the versioned URLs
      // (`?v=N`, written by app/layout.tsx and app/manifest.ts) are
      // immutable; a bare /favicon.ico keeps the default revalidation, so a
      // changed icon can always be shipped by bumping the version.
      {
        source: "/:icon(icon\\.svg|favicon\\.ico|apple-icon\\.png|icon-192\\.png|icon-512\\.png)",
        has: [{ type: "query", key: "v" }],
        headers: [
          { key: "Cache-Control", value: "public, max-age=31536000, immutable" },
        ],
      },
      // Program and model for /admin/tabs transcription: changed files get a
      // new folder (features/song/transcribe/transcribe.ts).
      {
        source: "/transcribe/:path*",
        headers: [
          { key: "Cache-Control", value: "public, max-age=31536000, immutable" },
          // Internal tool files: nothing here belongs in a search index.
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      // The admin is internal. The pages carry meta robots too (app/admin/layout.tsx)
      // and robots.ts disallows the path; the header covers non-HTML answers.
      {
        source: "/admin/:path*",
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }],
      },
      // Brand fonts. Vercel's default for public/ is max-age=0 + revalidate,
      // which costs every returning visitor a 304 round-trip BEFORE any text
      // paints — three of these are <link rel="preload">ed, so they sit right
      // on the render path. The files change maybe once a year.
      //
      // Filenames carry no content hash, so `immutable` is a contract: when a
      // face is re-cut (e.g. the Aug 2026 subsetting pass), the new file MUST
      // get a new name — `e-Ukraine-Regular.v2.woff2` — or returning visitors
      // keep the old bytes for a year. Renaming means updating @font-face in
      // globals.css and the preloads in app/layout.tsx.
      {
        source: "/fonts/:file*",
        headers: [
          { key: "Cache-Control", value: "public, max-age=31536000, immutable" },
        ],
      },
      // Guitar notes for the tab player: a re-cut set gets a new folder name.
      {
        source: "/audio/:file*",
        headers: [
          { key: "Cache-Control", value: "public, max-age=31536000, immutable" },
        ],
      },
    ];
  },
  // /songs is cached (force-static); a search or a sort order needs a fresh
  // render, so those requests go to app/songs-search instead. beforeFiles:
  // must win over the static /songs route. The URL in the browser stays
  // /songs?…, and the query string is passed through.
  async rewrites() {
    return {
      beforeFiles: ["q", "sort"].map((key) => ({
        source: "/songs",
        has: [{ type: "query" as const, key }],
        destination: "/songs-search",
      })),
      afterFiles: [],
      fallback: [],
    };
  },
  async redirects() {
    return [
      // 301 every request to the auto-generated Vercel deployment URL onto
      // the canonical domain. Without this, Google indexes both hosts and
      // treats them as duplicates — canonical tags mitigate but a hard
      // permanent redirect is strictly better. `redirects()` runs before
      // proxy middleware, so the auth check never fires for these requests.
      {
        source: "/:path*",
        has: [{ type: "host", value: "diez-ten.vercel.app" }],
        destination: "https://diez.net.ua/:path*",
        permanent: true,
      },
      // Preview deployments (diez-<hash>-shevchenko-ivans-projects.vercel.app)
      // are short-lived per-branch URLs — fine for testing, but if Google
      // ever stumbles on one we want it on the canonical domain too.
      {
        source: "/:path*",
        has: [{ type: "host", value: "(.*).shevchenko-ivans-projects.vercel.app" }],
        destination: "https://diez.net.ua/:path*",
        permanent: true,
      },
      // «Народні» merged into «Українська класика» (June 2026) — keep the
      // old topic URL alive for inbound links and Google's index.
      {
        source: "/songs/topic/folk",
        destination: "/songs/topic/ukrainian",
        permanent: true,
      },
      // Old query-string topic URLs → path-based canonical. Path URLs
      // rank better than query strings (Google docs + every SEO audit).
      // The `has` matcher captures the `topic` query param via the named
      // group `slug`; the destination then references `:slug`. Permanent
      // = 301 so any existing inbound links consolidate to the new URL.
      {
        source: "/songs",
        has: [{ type: "query", key: "topic", value: "(?<slug>.+)" }],
        destination: "/songs/topic/:slug",
        permanent: true,
      },
    ];
  },
};

// Sourcemap upload to PostHog Error Tracking. On production builds the
// plugin turns on `productionBrowserSourceMaps`, injects chunk ids into the
// emitted JS, uploads the .map files to PostHog via the bundled posthog-cli,
// then strips them from the deploy output (`deleteAfterUpload`) so maps are
// never publicly served. Requires POSTHOG_API_KEY — a *personal* API key
// (phx_…) with the "Error tracking: write" scope, NOT the public phc_…
// project key — set in Vercel env vars and .env.local. When the key is
// absent (e.g. a plain local build) sourcemap upload is disabled and the
// build behaves exactly as before.
export default withPostHogConfig(nextConfig, {
  personalApiKey: process.env.POSTHOG_API_KEY ?? "",
  projectId: process.env.POSTHOG_ENV_ID ?? "167492",
  host: "https://eu.posthog.com",
  sourcemaps: {
    enabled: !!process.env.POSTHOG_API_KEY,
    deleteAfterUpload: true,
  },
});
