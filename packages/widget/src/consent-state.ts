/**
 * What the visitor allowed, for the rest of the widget package. One state per page.
 *
 * - `unmanaged`: no <pulse-consent> on the page. The widget behaves as it always has (D9).
 * - `pending`: a banner is on the page and the visitor has not chosen yet (or the banner config could not be
 *   loaded). Nothing optional is written to the browser's storage.
 * - `off`: the business does not have the banner switched on. Same as `unmanaged`.
 * - `decided`: the visitor chose. `cookies` gates remembering how they found the site and a half-finished
 *   enquiry; `tracking` gates recording the pages they view.
 */
import { CONSENT_BANNER_VERSION, type VisitorConsent } from "@rebirth-wd/shared/client";

export type ConsentStatus = "unmanaged" | "pending" | "off" | "decided";
export type ConsentKind = keyof VisitorConsent;

const NONE: VisitorConsent = { cookies: false, tracking: false };
/** Ask again after 12 months. */
export const CONSENT_MAX_AGE_MS = 365 * 24 * 3600_000;
export const consentKey = (siteKey: string) => `pulse:consent:${siteKey}`;

let status: ConsentStatus = "unmanaged";
let choice: VisitorConsent = NONE;
const listeners = new Set<() => void>();

export const consentStatus = (): ConsentStatus => status;

/** Legacy pages (no banner, or the banner switched off) allow everything the widget did before. */
export function consentAllows(kind: ConsentKind): boolean {
  if (status === "unmanaged" || status === "off") return true;
  return status === "decided" && choice[kind];
}

/** Sent with an enquiry so the server knows what was allowed. Undefined when no banner applies. */
export function submitConsent(): VisitorConsent | undefined {
  if (status === "unmanaged" || status === "off") return undefined;
  return status === "decided" ? { ...choice } : { ...NONE };
}

export function setConsentState(next: ConsentStatus, c: VisitorConsent = NONE): void {
  status = next;
  choice = next === "decided" ? { cookies: !!c.cookies, tracking: !!c.tracking } : NONE;
  for (const fn of [...listeners]) fn();
}

/** A banner exists on this page: hold everything optional until the choice is known. */
export function markConsentManaged(): void {
  if (status === "unmanaged") setConsentState("pending");
}

export function onConsentChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

interface StoredChoice extends VisitorConsent {
  v: number;
  at: number;
}

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** The saved choice for this site, if it is still current (same banner version, under 12 months old). */
export function readStoredConsent(siteKey: string): (VisitorConsent & { at: number }) | null {
  try {
    const raw = storage()?.getItem(consentKey(siteKey));
    if (!raw) return null;
    const s = JSON.parse(raw) as StoredChoice;
    if (s.v !== CONSENT_BANNER_VERSION || typeof s.at !== "number" || Date.now() - s.at > CONSENT_MAX_AGE_MS) return null;
    return { cookies: s.cookies === true, tracking: s.tracking === true, at: s.at };
  } catch {
    return null;
  }
}

/** Remembering the choice itself is necessary storage: without it the banner would ask on every page. */
export function storeConsent(siteKey: string, c: VisitorConsent): void {
  try {
    const s: StoredChoice = { v: CONSENT_BANNER_VERSION, at: Date.now(), cookies: c.cookies, tracking: c.tracking };
    storage()?.setItem(consentKey(siteKey), JSON.stringify(s));
  } catch {
    /* private mode: the choice lasts for this page only */
  }
}

/** Tests only. */
export function resetConsentState(): void {
  status = "unmanaged";
  choice = NONE;
  listeners.clear();
}
