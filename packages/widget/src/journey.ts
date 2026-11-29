/**
 * D9: first-party journey kept in the visitor's own browser. Nothing is sent until they submit an enquiry,
 * and then only once, inside the enquiry. No cookies, no third parties, no per-page-view requests.
 */
import { JOURNEY_MAX_PAGES, type Journey } from "@rebirth-wd/shared/client";

export const JOURNEY_KEY = "pulse:journey";
const MAX_AGE_MS = 30 * 24 * 3600_000;
const UTM = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "gclid", "fbclid"];

type Stored = Journey & { started: number };

function safeStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readJourney(storage: Storage | null = safeStorage()): Journey | undefined {
  try {
    const raw = storage?.getItem(JOURNEY_KEY);
    if (!raw) return undefined;
    const j = JSON.parse(raw) as Stored;
    if (Date.now() - j.started > MAX_AGE_MS) return undefined;
    return { landing: j.landing, referrer: j.referrer, utm: j.utm, device: j.device, pages: j.pages };
  } catch {
    return undefined;
  }
}

const device = (): Journey["device"] => {
  const w = window.innerWidth;
  return w < 640 ? "mobile" : w < 1024 ? "tablet" : "desktop";
};

/** Records this page view locally. Call once per page load. */
export function trackJourney(loc: Location = window.location, storage: Storage | null = safeStorage()): void {
  if (!storage) return;
  try {
    let j: Stored | null = null;
    const raw = storage.getItem(JOURNEY_KEY);
    if (raw) {
      j = JSON.parse(raw) as Stored;
      if (Date.now() - j.started > MAX_AGE_MS) j = null;
    }
    if (!j) {
      const params = new URLSearchParams(loc.search);
      const utm: Record<string, string> = {};
      for (const k of UTM) {
        const v = params.get(k);
        if (v) utm[k] = v.slice(0, 200);
      }
      const ref = document.referrer && new URL(document.referrer).origin !== loc.origin ? document.referrer.slice(0, 500) : undefined;
      j = { started: Date.now(), landing: loc.pathname.slice(0, 500), device: device(), pages: [], ...(ref ? { referrer: ref } : {}), ...(Object.keys(utm).length ? { utm } : {}) };
    }
    const last = j.pages[j.pages.length - 1];
    if (last?.path !== loc.pathname) j.pages.push({ path: loc.pathname.slice(0, 300), at: Math.round((Date.now() - j.started) / 1000) });
    if (j.pages.length > JOURNEY_MAX_PAGES) j.pages = j.pages.slice(-JOURNEY_MAX_PAGES);
    storage.setItem(JOURNEY_KEY, JSON.stringify(j));
  } catch {
    /* storage full or blocked: tracking is best-effort */
  }
}

export function clearJourney(storage: Storage | null = safeStorage()): void {
  try {
    storage?.removeItem(JOURNEY_KEY);
  } catch {
    /* ignore */
  }
}
