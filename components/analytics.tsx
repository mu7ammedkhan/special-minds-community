"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

/**
 * Google Analytics 4 (G-3CNFVVQKPT), on the live site only: the preview and
 * local copies send nothing.
 *
 * Addresses can carry private things (one-time sign-in tokens, invite codes,
 * member and post numbers, search words), so Google only ever gets a cleaned
 * address such as /login/link/[token] or /members/[id], never query strings.
 * No Google signals or ad personalisation.
 *
 * The page policy (proxy.ts) lets this run: the script is added by our own
 * code, which carries the page's nonce ('strict-dynamic').
 */

const GA_ID = "G-3CNFVVQKPT";
const LIVE_HOST = "community.specialminds.app";

declare global {
  interface Window { dataLayer?: unknown[]; gtag?: (...args: unknown[]) => void }
}

/** The path with anything personal replaced by a placeholder, and no query string. */
export function cleanPath(path: string): string {
  return (path.split(/[?#]/)[0] || "/")
    .replace(/^\/login\/link\/[^/]+/, "/login/link/[token]")
    .replace(/^\/join\/(?!space(?:\/|$))[^/]+/, "/join/[code]")
    .split("/")
    .map((part) => (/^\d+$/.test(part) ? "[id]" : part))
    .join("/");
}

/**
 * Pages opened from a private link: on that visit Google's script isn't loaded at all.
 * GA's Enhanced measurement reads the browser's real address on history changes,
 * which would otherwise send the sign-in token or invite code to Google.
 */
const PRIVATE_ENTRY = /^\/(?:login\/link\/|join\/(?!space(?:\/|$))[^/]+)/;

/** Staff pages (members, moderation, audit, invites...): never tracked. */
const isAdminPath = (path: string) => path === "/admin" || path.startsWith("/admin/");

export function Analytics() {
  const pathname = usePathname();
  const admin = isAdminPath(pathname);
  // GA's own kill switch, set during render on purpose: the router pushes the new
  // address (which GA's Enhanced measurement can turn into a page_view) before any
  // effect runs. Opened directly, the script is never loaded (below); reached from
  // a member page, nothing more is sent for the rest of this visit.
  if (admin && typeof window !== "undefined") (window as unknown as Record<string, unknown>)[`ga-disable-${GA_ID}`] = true;
  useEffect(() => {
    if (window.location.hostname !== LIVE_HOST) return;
    if (admin) return;
    if (!window.gtag && PRIVATE_ENTRY.test(pathname)) return;
    const path = cleanPath(pathname);
    const page = {
      page_path: path,
      page_location: window.location.origin + path,
      page_title: path.includes("[") ? path : document.title,
    };
    if (!window.gtag) {
      window.dataLayer = window.dataLayer || [];
      window.gtag = function gtag() { window.dataLayer!.push(arguments); }; // eslint-disable-line prefer-rest-params
      const ref = document.referrer ? new URL(document.referrer) : null;
      window.gtag("js", new Date());
      window.gtag("config", GA_ID, {
        ...page,
        // Our own pages count as cleaned paths; other sites as their address only.
        page_referrer: ref ? (ref.origin === window.location.origin ? ref.origin + cleanPath(ref.pathname) : ref.origin) : undefined,
        send_page_view: false,
        allow_google_signals: false,
        allow_ad_personalization_signals: false,
      });
      const s = document.createElement("script");
      s.async = true;
      s.src = `https://www.googletagmanager.com/gtag/js?id=${GA_ID}`;
      document.head.appendChild(s);
    }
    // Every later event (scrolls, clicks) carries the cleaned address too.
    window.gtag("set", page);
    window.gtag("event", "page_view", page);
  }, [pathname, admin]);
  return null;
}
