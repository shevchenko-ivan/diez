import { ASSET_PREFIX, assetUrl } from "@/lib/asset-url";
import type { Metadata, Viewport } from "next";
import "./globals.css";
import { siteUrl, jsonLdScript } from "@/lib/utils";
import { CookieBanner } from "@/shared/components/CookieBanner";
import { ThemeProvider } from "@/shared/components/ThemeProvider";
import { Toaster } from "@/shared/components/Toaster";
import { PostHogProvider } from "@/shared/components/PostHogProvider";
import { AnonymousPageviews } from "@/shared/components/AnonymousPageviews";
import { LiteModeProvider } from "@/shared/components/LiteModeProvider";
import { SavedSlugsProvider } from "@/shared/components/SavedSlugsProvider";
import { ScrollbarAutoHide } from "@/shared/components/ScrollbarAutoHide";
import { GoogleAnalytics } from "@/shared/components/GoogleAnalytics";

// Version of the icon files in /public — see `icons` below.
const ICON_V = 1;

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: "Diez — Акорди для гітари",
  description:
    "Дієз — українська платформа гітарних акордів. Шукайте акорди для гітари, тексти пісень з акордами, підбір акордів українських та зарубіжних пісень.",
  keywords: [
    "акорди",
    "гітарні акорди",
    "акорди для гітари",
    "акорди для укулеле",
    "акорди для піаніно",
    "акорди для фортепіано",
    "пісні з акордами",
    "тексти пісень",
    "українські пісні",
    "гітара",
    "Дієз",
    "підбір акордів",
    "табулатури",
    "музика",
    "guitar chords",
  ],
  twitter: {
    card: "summary_large_image",
    title: "Diez — Акорди для гітари",
    description: "Дієз — українська платформа гітарних акордів. Пісні з акордами, підбір акордів, тексти пісень.",
  },
  // Icons are plain files in /public with a manual `?v=` version, cached for
  // a year (see the icon rule in next.config.ts). They used to be Next
  // file-convention routes (app/icon.svg …), which are served with
  // max-age=0: the browser re-requested the favicon on EVERY page view —
  // half of a returning visitor's requests (document + icon). Same order and
  // attributes as the generated tags had, so the SVG still wins where
  // supported. When an icon changes, bump ICON_V — the old URL is immutable.
  icons: {
    icon: [
      { url: `/favicon.ico?v=${ICON_V}`, sizes: "16x16", type: "image/x-icon" },
      { url: `/icon.svg?v=${ICON_V}`, sizes: "any", type: "image/svg+xml" },
    ],
    apple: [{ url: `/apple-icon.png?v=${ICON_V}`, sizes: "180x180", type: "image/png" }],
  },
  manifest: "/manifest.webmanifest",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // viewport-fit=cover lets the layout extend under the iOS Safari bottom
  // toolbar so `position: fixed; bottom: 0` lands at the physical screen
  // bottom and `env(safe-area-inset-bottom)` returns the home-indicator inset.
  viewportFit: "cover",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Lite mode is decided on the client only (LiteModeProvider reads
  // navigator.connection.saveData / effectiveType). It used to ALSO read the
  // `Save-Data` request header here — but `headers()` in the root layout opts
  // EVERY route into dynamic rendering, so the whole site (learn articles,
  // legal pages, the tuner, the chord dictionary…) was re-rendered on each
  // request and never cached at the edge. That was the bulk of the Fluid CPU
  // that tripped Vercel's Hobby fair-use block on 17.09.2026. The price of
  // dropping the header: a Save-Data visitor downloads the three eager
  // homepage covers (~35 KB) before the client flips to lite.
  const initialLite = false;

  // PostHog ships from two origins: a separate `-assets` CDN that serves the
  // heavy SDK bundles (array config + recorder + surveys, ~370 KB) and the
  // ingest host for events / feature flags. Resolve both from env so the
  // resource hints point at the right region (eu vs us); fall back to the EU
  // default that matches PostHogProvider's own fallback.
  const phIngest = new URL(
    process.env.NEXT_PUBLIC_POSTHOG_HOST || "https://eu.i.posthog.com",
  );
  const phAssetsHost = phIngest.hostname.replace(/^([^.]+)\./, "$1-assets.");

  return (
    <html lang="uk" suppressHydrationWarning>
      <head>
        {/* Static files come from the asset CDN when one is configured — open
            the connection early, it serves the CSS, JS and these fonts. */}
        {ASSET_PREFIX && <link rel="preconnect" href={ASSET_PREFIX} crossOrigin="anonymous" />}
        {/* Preload the two e-Ukraine weights used above the fold (Regular 400
            for body/UI text, Bold 700 for h1 + nav). Without these the browser
            only discovers them after parsing the CSS, by which time it has
            already rendered fallback text — then a swap shifts everything below
            it. Was a primary contributor to CLS 0.45 on the home page. */}
        <link
          rel="preload"
          href={assetUrl("/fonts/e-Ukraine-Regular.woff2")}
          as="font"
          type="font/woff2"
          crossOrigin="anonymous"
        />
        <link
          rel="preload"
          href={assetUrl("/fonts/e-Ukraine-Bold.woff2")}
          as="font"
          type="font/woff2"
          crossOrigin="anonymous"
        />
        {/* Heading display cut — hero h1 is the largest above-the-fold text. */}
        <link
          rel="preload"
          href={assetUrl("/fonts/e-UkraineHead-Bold.woff2")}
          as="font"
          type="font/woff2"
          crossOrigin="anonymous"
        />

        {/* PostHog loads lazily (only after idle + cookie consent), so a full
            preconnect would sit unused on the critical path — Lighthouse flags
            it as wasted. dns-prefetch is the lighter, honest hint: it resolves
            DNS for both PostHog origins — the `-assets` CDN that serves the
            heavy SDK bundles and the ingest host for events — so when a
            consented visitor's idle callback fires, only the TLS handshake
            remains.
            No hint for Vercel Analytics / Speed Insights: on Vercel they are
            served first-party from this same origin (obfuscated /<hash>/script.js
            + /_vercel/* beacons), so the connection already exists. The old
            preconnects to va.vercel-scripts.com / vitals.vercel-insights.com
            were 100% unused here (confirmed via prod network trace). */}
        <link rel="dns-prefetch" href={`https://${phAssetsHost}`} />
        <link rel="dns-prefetch" href={phIngest.origin} />

        {/* Full preconnect for the cover CDN: the LCP element on the home page
            is a song-card cover served from Deezer's CDN, so DNS+TLS to it sit
            directly on the LCP critical path (~300-500ms on slow mobile).
            Unlike the lazy PostHog origins above, this connection is used by
            the very first paint of the card grid — preconnect is honest here. */}
        <link rel="preconnect" href="https://cdn-images.dzcdn.net" />

        {/* dns-prefetch (lighter than preconnect — only DNS, no TLS) for
            YouTube. The iframe API is only loaded when the user taps play
            on a song page, so a full preconnect would waste a handshake on
            home/index views. DNS resolution alone shaves ~20-100ms when the
            user does click play. */}
        <link rel="dns-prefetch" href="https://www.youtube-nocookie.com" />

        {/* NO hreflang tags on purpose: rendered from the root layout they
            declared the HOMEPAGE as the «alternate» of every page, which
            conflicts with each page's self-canonical and feeds GSC's
            duplicate/alternate buckets. hreflang must be self-referencing
            per-URL; a single-language site gets nothing from it — <html
            lang="uk"> already carries the language signal. */}
      </head>
      <body className="antialiased" suppressHydrationWarning>
        {/* WebSite schema with SearchAction makes Google show a sitelinks
            search box under our brand result. Rendered inline in SSR (not via
            next/script afterInteractive) so it lands in the initial HTML — many
            crawlers don't execute JS reliably enough for structured data. */}
        <script
          type="application/ld+json"
          // eslint-disable-next-line react/no-danger
          dangerouslySetInnerHTML={{
            __html: jsonLdScript({
              "@context": "https://schema.org",
              "@type": "WebSite",
              name: "Diez",
              alternateName: "Дієз",
              url: siteUrl,
              description: "Українська платформа гітарних акордів — пісні з акордами, підбір акордів, тексти пісень.",
              inLanguage: "uk",
              potentialAction: {
                "@type": "SearchAction",
                target: {
                  "@type": "EntryPoint",
                  urlTemplate: `${siteUrl}/songs?q={search_term_string}`,
                },
                "query-input": "required name=search_term_string",
              },
            }),
          }}
        />
        <ScrollbarAutoHide />
        <PostHogProvider>
          <LiteModeProvider initialLite={initialLite}>
            <SavedSlugsProvider>
            <ThemeProvider>
              {/* Skip link — first focusable element on every page (WCAG 2.4.1).
                  Visually hidden until focused, then anchored to the top-left. */}
              <a href="#main-content" className="skip-to-content">
                Перейти до основного вмісту
              </a>
              {children}
              <Toaster />
              <CookieBanner />
            </ThemeProvider>
            </SavedSlugsProvider>
          </LiteModeProvider>
        </PostHogProvider>
        <AnonymousPageviews />
        <GoogleAnalytics />
      </body>
    </html>
  );
}
