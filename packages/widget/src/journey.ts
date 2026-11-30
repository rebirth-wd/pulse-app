/**
 * D9: first-party journey kept in the visitor's own browser. Nothing is sent until they submit an enquiry,
 * and then only once, inside the enquiry. No cookies, no third parties, no per-page-view requests.
 *
 * With a consent banner on the page (<pulse-consent>) the journey follows the visitor's choices: how they
 * first found the site is remembered only with "Cookies", pages viewed only with "Website tracking", and
 * nothing is written before they choose. Without storage the enquiry still carries the current page's own
 * referrer and campaign tags, read at the moment of sending.
 */
import { JOURNEY_MAX_PAGES, type Journey } from "@rebirth-wd/shared/client";
import { consentAllows, consentStatus, markConsentManaged, onConsentChange } from "./consent-state";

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

/** True when a consent banner governs this page (whatever the visitor chose). */
const managed = () => consentStatus() === "pending" || consentStatus() === "decided";

function load(storage: Storage | null): Stored | null {
  try {
    const raw = storage?.getItem(JOURNEY_KEY);
    if (!raw) return null;
    const j = JSON.parse(raw) as Stored;
    return Date.now() - j.started > MAX_AGE_MS ? null : j;
  } catch {
    return null;
  }
}

export function readJourney(storage: Storage | null = safeStorage()): Journey | undefined {
  const j = load(storage);
  if (!managed()) return j ? { landing: j.landing, referrer: j.referrer, utm: j.utm, device: j.device, pages: j.pages } : undefined;
  // First touch only with "Cookies"; otherwise what this page view itself shows. Pages only with "Website tracking".
  const first = consentAllows("cookies") && j?.landing ? j : (thisPage ?? firstTouch(window.location));
  return { landing: first.landing, referrer: first.referrer, utm: first.utm, device: first.device ?? device(), pages: consentAllows("tracking") && j ? j.pages : [] };
}

const device = (): Journey["device"] => {
  const w = window.innerWidth;
  return w < 640 ? "mobile" : w < 1024 ? "tablet" : "desktop";
};

/** Where this visit came from, read from the current page: landing path, outside referrer, campaign tags. */
function firstTouch(loc: Location): Stored {
  const params = new URLSearchParams(loc.search);
  const utm: Record<string, string> = {};
  for (const k of UTM) {
    const v = params.get(k);
    if (v) utm[k] = v.slice(0, 200);
  }
  let ref: string | undefined;
  try {
    ref = document.referrer && new URL(document.referrer).origin !== loc.origin ? document.referrer.slice(0, 500) : undefined;
  } catch {
    ref = undefined;
  }
  return { started: Date.now(), landing: loc.pathname.slice(0, 500), device: device(), pages: [], ...(ref ? { referrer: ref } : {}), ...(Object.keys(utm).length ? { utm } : {}) };
}

function write(loc: Location, storage: Storage): void {
  try {
    const cookies = consentAllows("cookies");
    const tracking = consentAllows("tracking");
    if (consentStatus() === "pending") return; // not chosen yet: write nothing, delete nothing
    if (!cookies && !tracking) return void storage.removeItem(JOURNEY_KEY);
    const now = firstTouch(loc);
    let j = load(storage) ?? now;
    if (!cookies) j = { started: j.started, device: j.device, pages: j.pages };
    else if (!j.landing) j = { ...now, started: j.started, pages: j.pages };
    if (!tracking) j.pages = [];
    else {
      const last = j.pages[j.pages.length - 1];
      if (last?.path !== loc.pathname) j.pages.push({ path: loc.pathname.slice(0, 300), at: Math.round((Date.now() - j.started) / 1000) });
      if (j.pages.length > JOURNEY_MAX_PAGES) j.pages = j.pages.slice(-JOURNEY_MAX_PAGES);
    }
    storage.setItem(JOURNEY_KEY, JSON.stringify(j));
  } catch {
    /* storage full or blocked: tracking is best-effort */
  }
}

let stopListening: (() => void) | undefined;
/** This page load's own landing path, referrer and campaign tags. Memory only: gone on the next page. */
let thisPage: Stored | undefined;

/**
 * Records this page view locally. Call once per page load. With a consent banner on the page nothing is
 * written until the visitor has chosen, and the record is redone whenever they change their mind.
 */
export function trackJourney(loc: Location = window.location, storage: Storage | null = safeStorage()): void {
  try {
    if (document.querySelector("pulse-consent")) markConsentManaged();
  } catch {
    /* no document */
  }
  thisPage = firstTouch(loc);
  if (!storage) return;
  write(loc, storage);
  stopListening?.();
  stopListening = onConsentChange(() => write(loc, storage));
}

export function clearJourney(storage: Storage | null = safeStorage()): void {
  try {
    storage?.removeItem(JOURNEY_KEY);
  } catch {
    /* ignore */
  }
}
