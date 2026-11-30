/**
 * <pulse-consent site-key="pk_..." api-base="https://..."> : the privacy-choices banner (Phase 1 prototype).
 *
 * Shows only when the business has the consent banner switched on in Pulse; otherwise it renders nothing and
 * the page behaves exactly as before. Two choices, both off until the visitor turns them on:
 *   - Cookies: remember on this device how they found the site and a half-finished enquiry.
 *   - Website tracking: record the pages they view, used to personalise follow-ups if they enquire.
 * Nothing optional is stored, and no optional script should run, before the visitor chooses. The choice is
 * kept per site in the browser, sent to Pulse to be logged with a timestamp, and announced to the page as a
 * `pulse:consent` event so the site can hold back its own optional scripts.
 *
 * Any element with a `data-pulse-consent` attribute (a footer link) reopens the banner. Give it the `hidden`
 * attribute in the page's HTML: it is revealed only when the banner is on.
 */
import { CONSENT_BANNER_VERSION, createConsentClient, type ConsentAction, type ConsentClient, type ConsentConfig, type VisitorConsent } from "@rebirth-wd/shared/client";
import { consentCss } from "./consent-styles";
import { markConsentManaged, readStoredConsent, setConsentState, storeConsent } from "./consent-state";

export const CONSENT_TAG_NAME = "pulse-consent";
export const CONSENT_EVENT = "pulse:consent";
const DEFAULT_API_BASE = "https://rebirth-pulse-api.alexharris0079.workers.dev";

const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export interface ConsentEventDetail extends VisitorConsent {
  action: ConsentAction;
  /** False when this is a saved choice being applied on page load, true when the visitor just chose. */
  fresh: boolean;
}

declare global {
  interface HTMLElementTagNameMap {
    "pulse-consent": PulseConsent;
  }
  interface DocumentEventMap {
    "pulse:consent": CustomEvent<ConsentEventDetail>;
  }
}

export class PulseConsent extends HTMLElement {
  /** Injected in tests. */
  client?: ConsentClient;
  config?: ConsentConfig;
  private root!: ShadowRoot;
  private draft: VisitorConsent = { cookies: false, tracking: false };
  private opener: HTMLElement | null = null;
  private started = false;
  private readonly onDocClick = (e: Event) => {
    const t = (e.target as HTMLElement | null)?.closest?.<HTMLElement>("[data-pulse-consent]");
    if (!t) return;
    e.preventDefault();
    void this.open(t);
  };

  get siteKey() {
    return this.getAttribute("site-key") ?? "";
  }
  get isOpen() {
    return this.hasAttribute("open");
  }

  connectedCallback(): void {
    if (!this.shadowRoot) {
      this.root = this.attachShadow({ mode: "open" });
      this.root.addEventListener("click", (e) => this.onClick(e));
      this.root.addEventListener("change", (e) => this.onChange(e));
      this.root.addEventListener("keydown", (e) => this.onKey(e as KeyboardEvent));
    }
    document.addEventListener("click", this.onDocClick);
    if (!this.siteKey) return;
    // From here until the choice is known, the widget writes nothing optional to storage.
    markConsentManaged();
    queueMicrotask(() => void this.start()); // after the current task, so callers can inject `client`
  }

  disconnectedCallback(): void {
    document.removeEventListener("click", this.onDocClick);
  }

  private api(): ConsentClient {
    return (this.client ??= createConsentClient(this.getAttribute("api-base") || DEFAULT_API_BASE));
  }

  private async start() {
    if (this.started) return;
    this.started = true;
    const saved = readStoredConsent(this.siteKey);
    if (saved) {
      // A current choice exists: apply it without asking again, and without a request to Pulse.
      this.draft = { cookies: saved.cookies, tracking: saved.tracking };
      this.apply(this.draft, saved.cookies && saved.tracking ? "all" : saved.cookies || saved.tracking ? "custom" : "necessary", false);
      this.revealLinks(true);
      return;
    }
    if (!(await this.loadConfig())) return;
    this.revealLinks(true);
    this.show(false);
  }

  /** True when the business has the banner on. Off: behave as if this element were not on the page. */
  private async loadConfig(): Promise<boolean> {
    if (this.config) return this.config.enabled;
    try {
      this.config = await this.api().getConsentConfig(this.siteKey, { signal: AbortSignal.timeout(8000) });
    } catch (err) {
      // Could not find out: stay cautious. Nothing optional is stored on this page view.
      console.warn("[pulse] consent settings unavailable; nothing optional will be stored on this page", err);
      return false;
    }
    if (!this.config.enabled) {
      setConsentState("off");
      this.revealLinks(false);
      return false;
    }
    return true;
  }

  /** Opens the banner again (the footer link). Focus moves into it and returns to `opener` on close. */
  async open(opener: HTMLElement | null = null): Promise<void> {
    if (!this.siteKey || !(await this.loadConfig())) return;
    this.opener = opener;
    const saved = readStoredConsent(this.siteKey);
    this.draft = saved ? { cookies: saved.cookies, tracking: saved.tracking } : { cookies: false, tracking: false };
    this.show(true);
  }

  private show(focus: boolean) {
    this.render();
    this.setAttribute("open", "");
    if (focus) this.root.querySelector<HTMLElement>("h2")?.focus();
  }

  private close() {
    this.removeAttribute("open");
    this.root.innerHTML = "";
    const back = this.opener;
    this.opener = null;
    if (back?.isConnected) back.focus();
  }

  private revealLinks(on: boolean) {
    for (const el of document.querySelectorAll<HTMLElement>("[data-pulse-consent]")) el.hidden = !on;
  }

  private apply(c: VisitorConsent, action: ConsentAction, fresh: boolean) {
    setConsentState("decided", c);
    const detail: ConsentEventDetail = { cookies: c.cookies, tracking: c.tracking, action, fresh };
    this.dataset.cookies = String(c.cookies);
    this.dataset.tracking = String(c.tracking);
    document.dispatchEvent(new CustomEvent(CONSENT_EVENT, { detail }));
  }

  private choose(action: ConsentAction) {
    const c: VisitorConsent = action === "all" ? { cookies: true, tracking: true } : action === "necessary" ? { cookies: false, tracking: false } : { ...this.draft };
    storeConsent(this.siteKey, c);
    if (!c.cookies) this.forgetSavedForm();
    this.apply(c, action, true);
    // Logged with a server timestamp. Best-effort: the choice already applies in this browser.
    void this.api()
      .recordConsent({ siteKey: this.siteKey, cookies: c.cookies, tracking: c.tracking, action, version: this.config?.version ?? CONSENT_BANNER_VERSION })
      .catch((err: unknown) => console.warn("[pulse] consent choice was not logged", err));
    this.close();
  }

  /** "Cookies" withdrawn: drop the half-finished enquiry kept on this device. */
  private forgetSavedForm() {
    try {
      localStorage.removeItem(`pulse:form:${this.siteKey}`);
    } catch {
      /* ignore */
    }
  }

  // ---------- events ----------

  private onClick(e: Event) {
    const t = (e.target as HTMLElement).closest<HTMLElement>("[data-action]");
    if (!t) return;
    const a = t.dataset.action;
    if (a === "necessary" || a === "custom" || a === "all") this.choose(a);
  }

  private onChange(e: Event) {
    const el = e.target as HTMLInputElement;
    if (el.name === "cookies" || el.name === "tracking") this.draft[el.name] = el.checked;
  }

  private onKey(e: KeyboardEvent) {
    // Escape closes without changing anything, but only once a choice exists: the first visit needs an answer.
    if (e.key === "Escape" && readStoredConsent(this.siteKey)) {
      e.preventDefault();
      this.close();
    }
  }

  // ---------- rendering ----------

  private toggle(name: "cookies" | "tracking", label: string, help: string) {
    return `<div class="choice"><input type="checkbox" role="switch" id="${name}" name="${name}" ${this.draft[name] ? "checked" : ""} aria-describedby="${name}-help"><div><label for="${name}">${label}</label><p id="${name}-help">${help}</p></div></div>`;
  }

  private render() {
    const c = this.config;
    const name = esc(c?.siteName || "This site");
    const privacy = c && /^https?:\/\//.test(c.privacyUrl) ? ` <a href="${esc(c.privacyUrl)}">Read our privacy policy</a>.` : "";
    this.root.innerHTML = `<style>${consentCss}</style>
<section class="banner" role="region" aria-labelledby="title">
  <h2 id="title" tabindex="-1">Your privacy choices</h2>
  <p class="intro">${name} only uses what is needed to make this site work, unless you allow more below. Both options are off until you turn them on, and you can change your mind at any time from the link at the bottom of the page.${privacy}</p>
  <div class="choices">
    ${this.toggle("cookies", "Cookies", "Remembers on this device how you found us and any enquiry you have started, so you do not have to begin again.")}
    ${this.toggle("tracking", "Website tracking", "Records the pages you view on this site. If you send us an enquiry, we use it to personalise our follow-ups based on the pages you viewed.")}
  </div>
  <div class="buttons">
    <button type="button" data-action="necessary">Necessary only</button>
    <button type="button" data-action="custom">Save my choices</button>
    <button type="button" data-action="all" class="primary">Accept both</button>
  </div>
</section>`;
  }
}

export function definePulseConsent(registry: CustomElementRegistry = customElements): void {
  if (!registry.get(CONSENT_TAG_NAME)) registry.define(CONSENT_TAG_NAME, PulseConsent);
}

/** The visitor's saved choice for a site, or null if they have not chosen (or it expired). For host-site scripts. */
export function getConsent(siteKey: string): VisitorConsent | null {
  const s = readStoredConsent(siteKey);
  return s ? { cookies: s.cookies, tracking: s.tracking } : null;
}
