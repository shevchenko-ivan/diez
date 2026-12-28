"use client";

import { useEffect, Suspense, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import type posthogJsType from "posthog-js";
import { getClient } from "@/lib/supabase/client";
import { readConsent } from "./CookieBanner";

/**
 * PostHog client-side provider.
 *
 * Initializes PostHog **lazily** — the SDK (~100 KB minified, plus the
 * session-recorder which is even heavier) is dynamically imported only
 * after the first paint / idle moment, so it doesn't enter the critical
 * JS bundle and blow up TBT (PageSpeed flagged 850ms blocking time on
 * desktop before this change).
 *
 * Captures `$pageview` manually on every route change — Next.js App Router
 * doesn't fire a full navigation event, so the SDK's auto-pageview misses
 * client-side transitions.
 *
 * Privacy:
 * - Session replay enabled, but password and email inputs are masked.
 * - Disabled in development to keep local noise out of the dashboard.
 */
type PostHogClient = typeof posthogJsType;

// Rough device-capability tier from the two hints Chrome exposes:
//   • ≤4 logical cores — weak SoCs (most current phones report 8);
//   • navigator.deviceMemory ≤ 2 — the API rounds to powers of two and caps
//     at 8, so this means "2 GB or less" (Chrome-only; Safari/iPhones never
//     report it and are fast anyway).
// Used to keep session replay off the devices that decide p75 INP, and
// registered as a super property so web vitals can be split by tier.
function deviceTier(): "low" | "ok" {
  if (typeof navigator === "undefined") return "ok";
  const cores = navigator.hardwareConcurrency ?? 0;
  const mem = (navigator as unknown as { deviceMemory?: number }).deviceMemory ?? 0;
  if ((cores > 0 && cores <= 4) || (mem > 0 && mem <= 2)) return "low";
  return "ok";
}

export function PostHogProvider({ children }: { children: React.ReactNode }) {
  const [ph, setPh] = useState<PostHogClient | null>(null);

  useEffect(() => {
    const apiKey = process.env.NEXT_PUBLIC_POSTHOG_KEY;
    const host = process.env.NEXT_PUBLIC_POSTHOG_HOST;
    if (!apiKey || process.env.NODE_ENV !== "production") return;
    // Bind to a non-nullable local for the nested closures below — TS
    // doesn't carry the early-return narrowing through the inner function.
    const key: string = apiKey;

    let cancelled = false;
    let loaded = false;
    // Teardown for the deferred session-recording starter (assigned once
    // PostHog actually inits below); called on unmount to drop its listeners.
    let recTeardown = () => {};

    function tryInit() {
      if (loaded || cancelled) return;
      // Consent gate: don't init PostHog until the user has chosen, and only
      // if they opted in. Until they click "Прийняти" in the cookie banner
      // (or toggle analytics on in settings), this returns early and the
      // SDK never enters the bundle.
      const consent = readConsent();
      if (!consent?.analytics) return;
      loaded = true;

      // Defer the actual SDK download until idle — even with consent we don't
      // want PostHog blocking the main thread during initial paint.
      const schedule =
        (typeof window !== "undefined" &&
          (window as unknown as { requestIdleCallback?: (cb: () => void) => number }).requestIdleCallback) ||
        ((cb: () => void) => setTimeout(cb, 1));

      schedule(() => {
        if (cancelled) return;
        void import("posthog-js").then(({ default: posthog }) => {
          if (cancelled) return;
          posthog.init(key, {
            api_host: host || "https://eu.i.posthog.com",
            capture_pageview: false, // captured manually below
            capture_pageleave: true,
            person_profiles: "identified_only",
            // Auto-capture uncaught exceptions and unhandled promise rejections,
            // surfacing them in PostHog's Error Tracking view. Zero perf cost
            // — only fires when an error actually throws.
            capture_exceptions: true,
            // Drop known-benign noise before it leaves the browser.
            //
            // `@view-transition { navigation: auto }` (globals.css) hands
            // navigations to the browser's cross-document View Transitions. The
            // browser skips the animation whenever a navigation is superseded —
            // a fast second tap, back/forward, a link clicked while the page is
            // still settling — and rejects the transition promise with
            // «AbortError: Skipping view transition because skipTransition() was
            // called». Nothing of ours throws it, the user sees a normal instant
            // navigation, and it is not actionable; it was simply crowding out
            // real errors in Error Tracking. The browser words it several ways
            // (skipTransition, «Navigation aborted», «Viewport size changed»),
            // and PostHog reports the type as «DOMException» with the real name
            // inside the message, so match on the message.
            before_send: (event) => {
              if (!event) return null;
              if (event.event === "$exception") {
                const list = event.properties?.$exception_list;
                const first = Array.isArray(list) ? list[0] : undefined;
                const value = typeof first?.value === "string" ? first.value : "";
                if (/^(AbortError|InvalidStateError): .*\btransition\b/i.test(value)) return null;
                // Two React errors in production could not be placed from the
                // minified stack alone. Hydration mismatches (#418) are most
                // often caused by a translator or an extension rewriting text
                // before React hydrates, so record whether the page had been
                // translated and which route it was — a cheap way to confirm
                // or kill that hypothesis on the next occurrence.
                event.properties = {
                  ...event.properties,
                  page_translated: /translated-(ltr|rtl)/.test(document.documentElement.className),
                  html_lang: document.documentElement.lang,
                  route: location.pathname,
                };
              }
              return event;
            },
            // Core Web Vitals. Google ranks on LCP/INP/CLS and this site lives
            // on organic search, yet `$web_vitals` had never once been sent —
            // performance was the one thing we had no data on at all.
            //
            // Careful: this object does NOT decide the outcome on its own. The
            // remote config PostHog serves at /array/<key>/config.js wins, and
            // it mirrors the project settings, not this file. Setting
            // `web_vitals: true` here changed nothing until
            // `autocapture_web_vitals_opt_in` was switched on for the project —
            // the SDK downloaded web-vitals.js and captured nothing.
            //
            // Same reason `network_timing: false` below is aspirational rather
            // than effective: `capture_performance_opt_in` is on at the project
            // level, so the server sends `network_timing: true` regardless. It
            // is left here to document the intent — if you want it actually
            // off, turn that project setting off too.
            capture_performance: { web_vitals: true, network_timing: false },
            // We don't use PostHog Surveys or dead-click autocapture — turning
            // them off stops surveys.js / dead-clicks-autocapture.js from ever
            // downloading (each is a separate lazy bundle fetched after init).
            disable_surveys: true,
            capture_dead_clicks: false,
            // Session replay stays on, but we start it lazily (below) so the
            // recorder bundle — the single heaviest PostHog asset — doesn't
            // pile onto the post-idle window where it dragged INP. The masking
            // config is kept here so it applies the instant recording starts.
            disable_session_recording: true,
            session_recording: {
              maskAllInputs: false,
              maskInputOptions: { password: true, email: true },
            },
          });
          setPh(posthog);

          // Device tier rides on every event as a super property, so
          // $web_vitals (INP in particular) can be split by it in PostHog.
          const tier = deviceTier();
          posthog.register({ device_tier: tier });

          // Low-end devices never start session replay. p75 INP is decided
          // by the weakest quarter of devices, and the recorder's DOM
          // serialization on every route change is the largest main-thread
          // cost we add on top of React exactly there — field INP sat at
          // 234 ms (CWV «не пройдено», PSI 12.09.2026) while every control
          // measured fast on its own. Server-side sampling (50%) still applies
          // to the devices that do record.
          if (tier === "low") return;

          // Defer the session-recorder download until the user actually
          // engages or a few seconds pass — whichever comes first — so
          // recorder.js loads in a genuine idle gap, not right after init.
          let recStarted = false;
          const startRec = () => {
            if (recStarted || cancelled) return;
            recStarted = true;
            recTeardown();
            posthog.startSessionRecording();
          };
          const recTimer = setTimeout(startRec, 4000);
          window.addEventListener("pointerdown", startRec, { passive: true });
          window.addEventListener("keydown", startRec);
          window.addEventListener("scroll", startRec, { passive: true });
          recTeardown = () => {
            clearTimeout(recTimer);
            window.removeEventListener("pointerdown", startRec);
            window.removeEventListener("keydown", startRec);
            window.removeEventListener("scroll", startRec);
          };
        });
      });
    }

    // 1. Try immediately on mount (returning users with prior consent).
    tryInit();
    // 2. Listen for the banner's accept event so a fresh accept on this page
    //    starts tracking immediately, without requiring a reload.
    const onConsentChange = () => tryInit();
    window.addEventListener("diez:consent-changed", onConsentChange);

    return () => {
      cancelled = true;
      recTeardown();
      window.removeEventListener("diez:consent-changed", onConsentChange);
    };
  }, []);

  return (
    <>
      <Suspense fallback={null}>
        <PageviewTracker posthog={ph} />
      </Suspense>
      <AuthIdentifier posthog={ph} />
      {children}
    </>
  );
}

/**
 * Bridges Supabase auth state to PostHog.
 *
 * - On login → `identify(userId, { email })` so the anonymous session merges
 *   with the named person. Also stamps the email as a Person property so the
 *   "Internal & Test users" cohort can target by email.
 * - On logout → `reset()` so the next visit gets a fresh anonymous id and
 *   doesn't leak between accounts on shared devices.
 */
function AuthIdentifier({ posthog }: { posthog: PostHogClient | null }) {
  useEffect(() => {
    if (!posthog) return;
    // The supabase chunk loads lazily — guard the subscription against an
    // unmount that lands before the import resolves.
    let disposed = false;
    let unsubscribe: (() => void) | null = null;

    (async () => {
      const sb = await getClient();
      if (disposed) return;

      sb.auth.getSession().then(({ data: { session } }) => {
        if (session?.user) {
          posthog.identify(session.user.id, { email: session.user.email });
        }
      });

      const { data: listener } = sb.auth.onAuthStateChange((event, session) => {
        if (event === "SIGNED_IN" && session?.user) {
          posthog.identify(session.user.id, { email: session.user.email });
        } else if (event === "SIGNED_OUT") {
          posthog.reset();
        }
      });
      if (disposed) { listener.subscription.unsubscribe(); return; }
      unsubscribe = () => listener.subscription.unsubscribe();
    })();

    return () => { disposed = true; unsubscribe?.(); };
  }, [posthog]);

  return null;
}

function PageviewTracker({ posthog }: { posthog: PostHogClient | null }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  useEffect(() => {
    if (!pathname || !posthog) return;
    const qs = searchParams?.toString();
    const url = qs ? `${pathname}?${qs}` : pathname;
    posthog.capture("$pageview", { $current_url: window.location.origin + url });
  }, [pathname, searchParams, posthog]);

  return null;
}
