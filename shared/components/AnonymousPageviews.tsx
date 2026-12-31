"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { readConsent } from "./CookieBanner";

/**
 * Counts pageviews of visitors who have not answered the cookie banner.
 *
 * PostHogProvider starts only after consent, so most of the audience was
 * invisible. This sends one minimal event per page in PostHog's cookieless
 * mode: nothing is written to the browser, and PostHog counts visitors with a
 * hash (IP + user agent + domain) whose salt is deleted daily. So unique
 * visitors are right per day and inflated over longer ranges.
 *
 * - A plain request, not posthog-js: the ~100 KB SDK would otherwise load for
 *   everyone. The wire format mirrors the SDK's `cookieless_mode`, which needs
 *   «Cookieless tracking» enabled in the PostHog project.
 * - Its own event name, not `$pageview`: daily-changing ids would inflate every
 *   existing MAU and retention number.
 * - Stops on any answer: «accept» hands over to PostHogProvider, «reject» means
 *   nothing is sent.
 */
const EVENT = "anonymous_pageview";
const PRIVATE_PATHS = /^\/(admin|profile|auth)(\/|$)/;
const BOTS = /bot|crawl|spider|headless|lighthouse|inspect/i;

function pageUrl(): string {
  // Drop the query (search text, auth codes), keep campaign tags only.
  const utm = new URLSearchParams();
  new URLSearchParams(location.search).forEach((value, key) => {
    if (key.startsWith("utm_")) utm.set(key, value);
  });
  const qs = utm.toString();
  return location.origin + location.pathname + (qs ? `?${qs}` : "");
}

function referringDomain(): string {
  try {
    return new URL(document.referrer).hostname;
  } catch {
    return "$direct";
  }
}

export function AnonymousPageviews() {
  const pathname = usePathname();

  useEffect(() => {
    const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
    if (!key || process.env.NODE_ENV !== "production") return;
    if (readConsent() !== null || PRIVATE_PATHS.test(pathname)) return;
    if (navigator.webdriver || BOTS.test(navigator.userAgent)) return;

    const host = process.env.NEXT_PUBLIC_POSTHOG_HOST || "https://eu.i.posthog.com";
    fetch(`${host}/i/v0/e/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "omit",
      keepalive: true,
      body: JSON.stringify({
        api_key: key,
        event: EVENT,
        distinct_id: "$posthog_cookieless",
        properties: {
          $cookieless_mode: true,
          $process_person_profile: false,
          $raw_user_agent: navigator.userAgent,
          $host: location.host,
          $pathname: pathname,
          $current_url: pageUrl(),
          $referring_domain: referringDomain(),
        },
      }),
    }).catch(() => {});
  }, [pathname]);

  return null;
}
