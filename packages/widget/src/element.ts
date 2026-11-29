/**
 * <pulse-enquiry site-key="pk_..." api-base="https://..."> (D6, D14).
 *
 * Open Shadow DOM. The light-DOM children (the site's own no-JS <form>, posting to its /api/contact) stay
 * visible through the default slot until the Pulse config loads, and come back if the API fails, so a
 * lead is never lost. Flow: one question per screen, answers as editable chips, ballpark range before
 * contact details, saved to localStorage between visits.
 */
import { createPulseClient, PulseApiError, type EnquiryCreate, type EnquiryCreated, type PulseClient, type WidgetConfig } from "@rebirth-wd/shared/client";
import { consentAllows, onConsentChange, submitConsent } from "./consent-state";
import { clearJourney, readJourney } from "./journey";
import { css } from "./styles";

export const TAG_NAME = "pulse-enquiry";
export const DEFAULT_API_BASE = "https://rebirth-pulse-api.alexharris0079.workers.dev";

type StepId = "project" | "budget" | "timing" | "suburb" | "contact";
type Answers = Partial<Record<"project" | "budget" | "timing" | "suburb" | "name" | "email" | "phone" | "message", string>>;
type Mode = "loading" | "widget" | "fallback" | "done";

const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const money = (n: number) => "$" + Math.round(n).toLocaleString("en-AU");

const QUESTIONS: Record<StepId, string> = {
  project: "What's the project?",
  budget: "Roughly what budget do you have in mind?",
  timing: "When would you like to start?",
  suburb: "Which suburb is the job in?",
  contact: "Where should we send your price range?",
};

declare global {
  interface Window {
    turnstile?: { render(el: HTMLElement, opts: Record<string, unknown>): string; reset(id?: string): void };
  }
  interface HTMLElementTagNameMap {
    "pulse-enquiry": PulseEnquiry;
  }
}

export class PulseEnquiry extends HTMLElement {
  static observedAttributes = ["site-key"];

  /** Injected in tests. */
  client?: PulseClient;
  config?: WidgetConfig;
  mode: Mode = "loading";
  private root!: ShadowRoot;
  private step: StepId = "project";
  private answers: Answers = {};
  private errors: Record<string, string> = {};
  private alert = "";
  private sending = false;
  private consent = false;
  private turnstileToken?: string;
  private result?: EnquiryCreated;
  private started = false;
  private stopConsent?: () => void;

  get siteKey() {
    return this.getAttribute("site-key") ?? "";
  }
  private get storeKey() {
    return `pulse:form:${this.siteKey}`;
  }

  connectedCallback(): void {
    if (!this.shadowRoot) {
      this.root = this.attachShadow({ mode: "open" });
      this.root.addEventListener("click", (e) => this.onClick(e));
      this.root.addEventListener("submit", (e) => this.onSubmit(e));
      this.root.addEventListener("input", (e) => this.onInput(e));
    }
    this.render();
    // The visitor just allowed "Cookies": keep what they have typed so far from now on.
    this.stopConsent?.();
    this.stopConsent = onConsentChange(() => {
      if (Object.keys(this.answers).length) this.save();
    });
    if (!this.siteKey) return this.setMode("fallback");
    // Load config only when the element is close to the viewport: most page views never call the API (D9).
    if ("IntersectionObserver" in window && !this.hasAttribute("eager")) {
      const io = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting)) {
            io.disconnect();
            void this.start();
          }
        },
        { rootMargin: "400px" },
      );
      io.observe(this);
    } else queueMicrotask(() => void this.start()); // after the current task, so callers can inject `client`
  }

  disconnectedCallback(): void {
    this.stopConsent?.();
    this.stopConsent = undefined;
  }

  private async start() {
    if (this.started) return;
    this.started = true;
    const client = (this.client ??= createPulseClient(this.getAttribute("api-base") || DEFAULT_API_BASE));
    try {
      this.config = await client.getWidgetConfig(this.siteKey, { signal: AbortSignal.timeout(8000) });
    } catch (err) {
      console.warn("[pulse] widget config unavailable, using the fallback form", err);
      return this.setMode("fallback");
    }
    this.answers = this.restore();
    const preset = new URL(location.href).searchParams.get("project");
    if (preset && this.config.form.projects.some((p) => p.value === preset)) this.answers.project = preset;
    this.step = this.steps().find((s) => !this.isAnswered(s)) ?? "contact";
    this.setMode("widget");
  }

  private setMode(m: Mode) {
    this.mode = m;
    this.dataset.state = m;
    this.render();
  }

  // ---------- state ----------

  private steps(): StepId[] {
    const f = this.config?.form;
    const out: StepId[] = ["project"];
    if (f?.budgets.length) out.push("budget");
    if (f?.timings.length) out.push("timing");
    out.push("suburb", "contact");
    return out;
  }

  private isAnswered(s: StepId) {
    if (s === "contact") return false;
    return this.answers[s] !== undefined;
  }

  /** With a consent banner on the page, answers are kept on the device only if the visitor allowed "Cookies". */
  private restore(): Answers {
    if (!consentAllows("cookies")) return {};
    try {
      return JSON.parse(localStorage.getItem(this.storeKey) ?? "{}") as Answers;
    } catch {
      return {};
    }
  }
  private save() {
    if (!consentAllows("cookies")) return;
    try {
      localStorage.setItem(this.storeKey, JSON.stringify(this.answers));
    } catch {
      /* private mode */
    }
  }

  private go(s: StepId, focus = true) {
    this.step = s;
    this.alert = "";
    this.render();
    if (focus) this.root.querySelector<HTMLElement>("h2")?.focus();
  }

  private next() {
    const steps = this.steps();
    const i = steps.indexOf(this.step);
    const after = steps.slice(i + 1).find((s) => !this.isAnswered(s));
    this.go(after ?? "contact");
  }

  // ---------- events ----------

  private onClick(e: Event) {
    const t = (e.target as HTMLElement).closest<HTMLElement>("[data-action]");
    if (!t || t.getRootNode() !== this.root) return;
    const { action, value, step } = t.dataset;
    if (action === "choose" && step) {
      this.answers[step as "project"] = value ?? "";
      this.save();
      this.next();
    } else if (action === "edit" && step) {
      this.go(step as StepId);
    } else if (action === "fallback") {
      this.setMode("fallback");
      (this.querySelector("input, select, textarea") as HTMLElement | null)?.focus();
    }
  }

  private onInput(e: Event) {
    const el = e.target as HTMLInputElement;
    if (el.getRootNode() !== this.root) return;
    if (el.name === "consent") this.consent = el.checked;
    else if (["name", "email", "phone", "message", "suburb"].includes(el.name)) {
      this.answers[el.name as "name"] = el.value;
      this.save();
    }
  }

  private onSubmit(e: Event) {
    const form = e.target as HTMLFormElement;
    // Events from the slotted light-DOM fallback form also pass through this shadow root: leave them alone.
    if (form.getRootNode() !== this.root) return;
    e.preventDefault();
    if (form.dataset.step === "suburb") {
      this.answers.suburb = (form.elements.namedItem("suburb") as HTMLInputElement).value.trim();
      this.save();
      return this.next();
    }
    if (form.dataset.step === "contact") void this.send(form);
  }

  private validate(): Record<string, string> {
    const a = this.answers;
    const errs: Record<string, string> = {};
    if (!a.name?.trim()) errs.name = "Enter your name.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a.email?.trim() ?? "")) errs.email = "Enter an email address like name@example.com.";
    if (a.phone?.trim() && !/^[+\d][\d\s()-]{7,}$/.test(a.phone.trim())) errs.phone = "Enter a phone number, or leave it blank.";
    if (!this.consent) errs.consent = "Tick the box so we can use your details to reply.";
    if (this.config?.turnstileSiteKey && !this.turnstileToken) errs.turnstile = "Please complete the quick check above the button.";
    return errs;
  }

  private async send(form: HTMLFormElement) {
    if (this.sending || !this.config) return;
    this.errors = this.validate();
    if (Object.keys(this.errors).length) {
      this.alert = `Please fix ${Object.keys(this.errors).length === 1 ? "1 thing" : `${Object.keys(this.errors).length} things`} before sending.`;
      this.render();
      this.focusFirstError();
      return;
    }
    const a = this.answers;
    const body: EnquiryCreate = {
      siteKey: this.siteKey,
      project: a.project ?? "",
      budget: a.budget || undefined,
      timing: a.timing || undefined,
      suburb: a.suburb || undefined,
      name: a.name ?? "",
      email: a.email ?? "",
      phone: a.phone || undefined,
      message: a.message || undefined,
      consent: true,
      page: location.pathname,
      journey: readJourney(),
      visitorConsent: submitConsent(),
      turnstileToken: this.turnstileToken,
      company_website: (form.elements.namedItem("company_website") as HTMLInputElement | null)?.value || undefined,
    };
    this.sending = true;
    this.alert = "";
    this.render();
    try {
      this.result = await this.client!.createEnquiry(body, { signal: AbortSignal.timeout(15000) });
      try {
        localStorage.removeItem(this.storeKey);
      } catch {
        /* ignore */
      }
      clearJourney();
      this.sending = false;
      this.setMode("done");
      this.root.querySelector<HTMLElement>("h2")?.focus();
      this.dispatchEvent(new CustomEvent("pulse:submitted", { detail: this.result, bubbles: true, composed: true }));
    } catch (err) {
      this.sending = false;
      if (err instanceof PulseApiError && err.status === 422 && err.fields) {
        this.errors = err.fields;
        const early = this.steps().find((s) => s !== "contact" && err.fields![s]);
        if (early) {
          delete this.answers[early as "project"];
          this.go(early);
          this.alert = err.fields[early]!;
          this.render();
          return;
        }
        this.alert = "Please check the highlighted fields.";
      } else {
        this.alert = "fail";
        window.turnstile?.reset();
        this.turnstileToken = undefined;
      }
      this.render();
      this.focusFirstError();
    }
  }

  private focusFirstError() {
    const first = Object.keys(this.errors)[0];
    const el = first && this.root.querySelector<HTMLElement>(`[name="${first}"]`);
    (el || this.root.querySelector<HTMLElement>(".alert"))?.focus();
  }

  // ---------- Turnstile (light-DOM slot: its iframe must not live in our shadow root) ----------

  private mountTurnstile() {
    const sitekey = this.config?.turnstileSiteKey;
    if (!sitekey || this.querySelector('[slot="turnstile"]')) return;
    const host = document.createElement("div");
    host.slot = "turnstile";
    this.append(host);
    const render = () =>
      window.turnstile?.render(host, {
        sitekey,
        callback: (t: string) => (this.turnstileToken = t),
        "expired-callback": () => (this.turnstileToken = undefined),
      });
    if (window.turnstile) return void render();
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    s.async = true;
    s.onload = render;
    document.head.append(s);
  }

  // ---------- rendering ----------

  private render() {
    if (!this.root) return;
    const showSlot = this.mode === "loading" || this.mode === "fallback";
    const body = this.mode === "widget" ? this.renderStep() : this.mode === "done" ? this.renderDone() : "";
    this.root.innerHTML = `<style>${css}</style>${body}<div ${showSlot ? "" : "hidden"}><slot></slot></div>`;
    if (this.mode === "widget" && this.step === "contact") this.mountTurnstile();
  }

  private label(step: StepId) {
    const v = this.answers[step as "project"];
    if (step === "project") return this.config?.form.projects.find((p) => p.value === v)?.label ?? v;
    return v || "Skipped";
  }

  private renderStep() {
    const steps = this.steps();
    const idx = steps.indexOf(this.step);
    const done = steps.filter((s) => s !== this.step && this.isAnswered(s));
    const chips = done.length
      ? `<ul class="chips" aria-label="Your answers">${done
          .map((s) => `<li><button type="button" class="chip" data-action="edit" data-step="${s}" aria-label="${esc(`${QUESTIONS[s]} ${this.label(s)}. Edit`)}">${esc(this.label(s))}</button></li>`)
          .join("")}</ul>`
      : "";
    const dots = steps.map((_, i) => `<span class="dot"${i <= idx ? " data-on" : ""}></span>`).join("");
    const top = `<div class="top"><span aria-live="polite">${idx + 1} of ${steps.length}</span><span class="dots" aria-hidden="true">${dots}</span></div>`;
    const alert = this.alert && this.alert !== "fail" ? `<p class="alert bad" role="alert" tabindex="-1">${esc(this.alert)}</p>` : "";
    return `<section class="card" aria-label="Get a price range">${top}${chips}<div class="step">${alert}${this.stepBody(this.step)}</div></section>`;
  }

  private choices(step: "project" | "budget" | "timing", items: Array<{ value: string; label: string }>, skip: boolean) {
    const cur = this.answers[step];
    const opts = items
      .map((o) => `<li><button type="button" class="opt" data-action="choose" data-step="${step}" data-value="${esc(o.value)}" aria-pressed="${cur === o.value}">${esc(o.label)}</button></li>`)
      .join("");
    const skipBtn = skip ? `<div class="actions"><button type="button" class="link" data-action="choose" data-step="${step}" data-value="">Skip this question</button></div>` : "";
    return `<h2 tabindex="-1" id="q">${esc(QUESTIONS[step])}</h2><ul class="options" aria-labelledby="q">${opts}</ul>${skipBtn}`;
  }

  private stepBody(step: StepId) {
    const f = this.config!.form;
    if (step === "project") return this.choices("project", f.projects, false);
    if (step === "budget") return this.choices("budget", f.budgets.map((b) => ({ value: b, label: b })), true);
    if (step === "timing") return this.choices("timing", f.timings.map((b) => ({ value: b, label: b })), true);
    if (step === "suburb")
      return `<form data-step="suburb" novalidate><h2 tabindex="-1">${esc(QUESTIONS.suburb)}</h2><div class="field"><label for="suburb">Suburb</label><input type="text" id="suburb" name="suburb" autocomplete="address-level2" enterkeyhint="next" value="${esc(this.answers.suburb ?? "")}" aria-describedby="suburb-hint">${
        f.reassurance ? `<p class="hint" id="suburb-hint">${esc(f.reassurance)}</p>` : `<p class="hint" id="suburb-hint">Optional.</p>`
      }</div><div class="actions"><button class="btn" type="submit">Next</button></div></form>`;
    return this.contactBody();
  }

  private estimateHtml() {
    const p = this.config!.form.projects.find((o) => o.value === this.answers.project);
    if (!p || p.priceMin == null || p.priceMax == null) return "";
    return `<p class="alert ok estimate">Ballpark for a ${esc(p.label.toLowerCase())}<strong>${money(p.priceMin)} to ${money(p.priceMax)}</strong><span class="hint">Based on recent jobs. We firm it up once we have seen the space.</span></p>`;
  }

  private field(name: "name" | "email" | "phone", label: string, type: string, auto: string, extra = "") {
    const err = this.errors[name];
    const hint = name === "phone" ? `<p class="hint" id="phone-hint">Optional. Handy if you would rather we call.</p>` : "";
    const desc = [name === "phone" ? "phone-hint" : "", err ? `${name}-error` : ""].filter(Boolean).join(" ");
    return `<div class="field"><label for="${name}">${label}${name === "phone" ? "" : ` <span aria-hidden="true">*</span>`}</label><input type="${type}" id="${name}" name="${name}" autocomplete="${auto}" ${extra} value="${esc(this.answers[name] ?? "")}" ${name === "phone" ? "" : "required"} ${err ? 'aria-invalid="true"' : ""} ${desc ? `aria-describedby="${desc}"` : ""}>${hint}${err ? `<p class="error" id="${name}-error">${esc(err)}</p>` : ""}</div>`;
  }

  private contactBody() {
    const c = this.config!;
    const err = this.errors;
    const fail =
      this.alert === "fail"
        ? `<div class="alert bad" role="alert" tabindex="-1">Sorry, that did not send. Please try again, or <button type="button" class="link" data-action="fallback">use the simple form</button>.</div>`
        : "";
    return `<form data-step="contact" novalidate>${fail}<h2 tabindex="-1">${esc(QUESTIONS.contact)}</h2>${this.estimateHtml()}
<div class="row">${this.field("name", "Your name", "text", "name", 'enterkeyhint="next"')}${this.field("email", "Email", "email", "email", 'inputmode="email" enterkeyhint="next"')}</div>
${this.field("phone", "Phone", "tel", "tel", 'inputmode="tel" enterkeyhint="next"')}
<div class="field"><label for="message">Anything else we should know?</label><textarea id="message" name="message" rows="3" aria-describedby="message-hint">${esc(this.answers.message ?? "")}</textarea><p class="hint" id="message-hint">Optional. Size of the room, what you want to change.</p></div>
<div class="hp" aria-hidden="true"><label for="company_website">Leave this empty</label><input type="text" id="company_website" name="company_website" tabindex="-1" autocomplete="off"></div>
<div class="field"><div class="check"><input type="checkbox" id="consent" name="consent" ${this.consent ? "checked" : ""} required ${err.consent ? 'aria-invalid="true"' : ""} aria-describedby="consent-text${err.consent ? " consent-error" : ""}"><label for="consent" id="consent-text">${esc(c.consentText)} <a href="${esc(/^https?:\/\//.test(c.privacyUrl) ? c.privacyUrl : "#")}">Read our privacy policy</a>.</label></div>${err.consent ? `<p class="error" id="consent-error">${esc(err.consent)}</p>` : ""}</div>
${c.turnstileSiteKey ? `<div class="field"><slot name="turnstile"></slot>${err.turnstile ? `<p class="error">${esc(err.turnstile)}</p>` : ""}</div>` : ""}
<div class="actions"><button class="btn" type="submit" ${this.sending ? "disabled" : ""}>${this.sending ? "Sending…" : "Send my enquiry"}</button></div></form>`;
  }

  private renderDone() {
    const t = this.config?.form.thanks;
    const est = this.result?.estimate;
    return `<section class="card" aria-label="Enquiry sent"><div class="step"><h2 tabindex="-1">${esc(t?.title ?? "Thanks, we have your enquiry")}</h2>${
      est ? `<p class="alert ok estimate">Your ballpark<strong>${money(est.min)} to ${money(est.max)}</strong></p>` : ""
    }<p>${esc(t?.body ?? "We will be in touch within one business day. Check your inbox for a copy.")}</p></div></section>`;
  }
}

export function definePulseEnquiry(registry: CustomElementRegistry = customElements): void {
  if (!registry.get(TAG_NAME)) registry.define(TAG_NAME, PulseEnquiry);
}
