/**
 * <pulse-enquiry site-key="pk_..." api-base="https://..."> (D6, D14).
 *
 * Open Shadow DOM. The light-DOM children (the site's own no-JS <form>, posting to its /api/contact) stay
 * visible through the default slot until the Pulse config loads, and come back if the API fails, so a
 * lead is never lost. Flow: one question per screen, answers as editable chips, saved to localStorage between
 * visits.
 *
 * Two ways in (D66). A quote: the visitor says what the job is and the business prices it. Or a supply-only
 * order request: the page hands over its fixed price list in the `items` attribute as JSON
 * (`[{"value":"base-600","label":"600 mm base cabinet","price":389}]`), the visitor picks a line and asks to buy
 * it at that price. Nothing is charged: the business confirms by hand. With a price list the form first asks
 * which of the two the visitor wants, unless `path="quote"` or `path="supply"` settles it.
 *
 * `floating` (D66): the form lives in a window over the page instead of in it. Anything on the page with a
 * `data-pulse-open` attribute opens it (`data-pulse-open="supply"` or `"quote"` picks the path,
 * `data-pulse-project` / `data-pulse-item` answer the first question), and `launcher="Get a quote"` adds a
 * button fixed to the corner. Give each opener a real `href` to a page with the plain form: that is where it
 * goes without JavaScript or when Pulse cannot be reached. Config is fetched when the window is first opened.
 *
 * The business's own questions (D69, `form.questions`) come straight after the project, one per screen: buttons,
 * or a drop-down for a long list. They are not asked on a supply-only order or a sales pitch.
 */
import { createPulseClient, isRequired, PulseApiError, questionsFor, SALES_PROJECT, salesGateOn, SUPPLY_PROJECT, type EnquiryCreate, type EnquiryCreated, type FormQuestion, type PulseClient, type RequirableField, type WidgetConfig } from "@rebirth-wd/shared/client";
import { consentAllows, onConsentChange, submitConsent } from "./consent-state";
import { clearJourney, readJourney } from "./journey";
import { css } from "./styles";

export const TAG_NAME = "pulse-enquiry";
export const DEFAULT_API_BASE = "https://pulse-app-api.alexharris0079.workers.dev";

type FixedStep = "path" | "project" | "item" | "budget" | "timing" | "suburb" | "contact";
/** `q:<id>` is one of the business's own questions (D69). */
type StepId = FixedStep | `q:${string}`;
const isCustom = (s: string): s is `q:${string}` => s.startsWith("q:");
/** One line of the page's fixed price list. `price` is whole dollars. */
export interface SupplyItem {
  value: string;
  label: string;
  price: number;
}
type Path = "quote" | "supply";
/** What an opener on the page asked for. */
export interface OpenOptions {
  path?: string;
  project?: string;
  item?: string;
  /** Where to send the visitor when the form cannot be shown. */
  href?: string | null;
}
type Answers = Partial<Record<"path" | "project" | "item" | "budget" | "timing" | "suburb" | "name" | "email" | "phone" | "message" | `q:${string}`, string>>;
type Mode = "loading" | "widget" | "fallback" | "done";

const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const money = (n: number) => "$" + Math.round(n).toLocaleString("en-AU");

const QUESTIONS: Record<FixedStep, string> = {
  project: "What's the project?",
  budget: "Roughly what budget do you have in mind?",
  timing: "When would you like to start?",
  suburb: "Which suburb is the job in?",
  contact: "Where should we send your quote?",
  item: "What would you like to order?",
  path: "How can we help?",
};
const PATHS: Array<{ value: Path; label: string; note: string }> = [
  { value: "quote", label: "Get a quote", note: "Tell us about the job and we price it for you." },
  { value: "supply", label: "Order supply only", note: "Pick from the price list and fit it yourself." },
];
/** The same two screens when the visitor is ordering a listed item. */
const SUPPLY_QUESTIONS: Partial<Record<FixedStep, string>> = { suburb: "Which suburb is it going to?", contact: "Who is the order for?" };

/** Reads the `items` attribute. Anything that is not a named, priced line is dropped. */
export function parseItems(json: string | null): SupplyItem[] {
  if (!json) return [];
  try {
    const list: unknown = JSON.parse(json);
    if (!Array.isArray(list)) return [];
    return list
      .filter((i): i is SupplyItem => !!i && typeof i.value === "string" && !!i.value && typeof i.label === "string" && !!i.label.trim() && Number.isInteger(i.price) && i.price >= 0)
      .slice(0, 40)
      .map((i) => ({ value: i.value, label: i.label.trim().slice(0, 100), price: i.price }));
  } catch {
    return [];
  }
}
/** What the sales-pitch door is called on the form and on its answer chip (D63). */
const SALES_DOOR = "Not a customer? I'm offering a product or service";
const SALES_CHIP = "Offering a product or service";
const SALES_QUESTION = "What are you offering?";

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
  private sentSales = false;
  private sentItem?: SupplyItem;
  /** The page's price list. Not empty = this form takes supply-only order requests (D66). */
  private items: SupplyItem[] = [];
  private started = false;
  /** When this visitor first saw the form (ms since epoch). Sent as a duration: scripts answer in no time (D63). */
  private shownAt = 0;
  private stopConsent?: () => void;
  /** Floating mode: the window, built once so a new step does not close it. */
  private dialog?: HTMLDialogElement;
  private opener?: (e: MouseEvent) => void;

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
    if (this.floating) {
      // Nothing is fetched until someone opens the window: most page views never call the API (D9).
      this.opener = (e) => this.onOpener(e);
      document.addEventListener("click", this.opener);
      return;
    }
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
    if (this.opener) document.removeEventListener("click", this.opener);
    this.opener = undefined;
    if (this.dialog?.open) this.unlockPage();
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
    this.items = parseItems(this.getAttribute("items"));
    this.answers = this.restore();
    this.shownAt ||= Date.now();
    const params = new URL(location.href).searchParams;
    this.preset({ project: params.get("project") ?? undefined, item: params.get("item") ?? undefined });
    this.step = this.firstOpenStep();
    this.setMode("widget");
  }

  /** Answers the first questions for the visitor: from the address (`?project=`, `?item=`) or from an opener. */
  private preset(o: OpenOptions) {
    if (!this.config) return;
    const item = o.item && this.items.find((i) => i.value === o.item);
    if (this.asksPath && (o.path === "quote" || o.path === "supply")) this.answers.path = o.path;
    if (item) {
      if (this.asksPath) this.answers.path = "supply";
      this.answers.item = item.value;
    } else if (this.answers.item && !this.picked) delete this.answers.item;
    if (o.project && this.config.form.projects.some((p) => p.value === o.project)) {
      if (this.asksPath) this.answers.path = "quote";
      this.answers.project = o.project;
    }
  }

  private firstOpenStep(): StepId {
    return this.steps().find((s) => !this.isAnswered(s)) ?? "contact";
  }

  // ---------- floating window ----------

  private get floating() {
    return this.hasAttribute("floating");
  }

  private onOpener(e: MouseEvent) {
    const t = (e.target as Element | null)?.closest?.<HTMLElement>("[data-pulse-open]");
    // A click that opens a new tab, or a form that already failed to load: the link does its own job.
    if (!t || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || this.mode === "fallback") return;
    e.preventDefault();
    void this.open({ path: t.dataset.pulseOpen, project: t.dataset.pulseProject, item: t.dataset.pulseItem, href: t.getAttribute("href") });
  }

  /** Opens the floating window, answering the first questions when the opener says what the visitor wants. */
  async open(o: OpenOptions = {}): Promise<void> {
    if (!this.floating || !this.siteKey) return;
    if (this.mode === "done") this.reset();
    this.render();
    const d = this.dialog!;
    if (!d.open) {
      if (typeof d.showModal === "function") d.showModal();
      else d.setAttribute("open", "");
      // The page behind a modal window must not scroll under the visitor's finger.
      document.documentElement.style.setProperty("overflow", "hidden");
    }
    await this.start();
    if (this.mode === "fallback") {
      // Pulse cannot be reached: the page with the plain form takes it from here.
      this.close();
      const href = o.href || this.getAttribute("fallback-href");
      if (href) location.assign(href);
      return;
    }
    this.preset(o);
    this.save();
    this.go(this.firstOpenStep());
  }

  close(): void {
    const d = this.dialog;
    if (!d?.open) return;
    if (typeof d.close === "function") d.close();
    else d.removeAttribute("open");
    this.unlockPage();
  }

  private unlockPage() {
    document.documentElement.style.removeProperty("overflow");
    // A sent form starts fresh the next time the window opens.
    if (this.mode === "done") this.reset();
  }

  private reset() {
    this.answers = {};
    this.errors = {};
    this.alert = "";
    this.consent = false;
    this.result = undefined;
    this.sentSales = false;
    this.sentItem = undefined;
    this.shownAt = Date.now();
    this.step = this.firstOpenStep();
    this.mode = "widget";
    this.dataset.state = "widget";
  }

  private setMode(m: Mode) {
    this.mode = m;
    this.dataset.state = m;
    this.render();
  }

  // ---------- state ----------

  /** The visitor took the sales-pitch door: they are not asked a customer's questions. */
  private get sales() {
    return this.answers.project === SALES_PROJECT;
  }

  /** The form asks which way in the visitor wants: the page gave a price list and did not settle it. */
  private get asksPath() {
    const fixed = this.getAttribute("path");
    return this.items.length > 0 && fixed !== "quote" && fixed !== "supply";
  }
  /** The visitor is ordering a listed item, not asking for a quote. Needs a price list from the page. */
  private get supply() {
    if (!this.items.length || this.sales) return false;
    return (this.asksPath ? this.answers.path : this.getAttribute("path")) === "supply";
  }
  private get picked() {
    return this.items.find((i) => i.value === this.answers.item);
  }
  /** The business's own questions for the project chosen so far (D69). */
  private get custom(): FormQuestion[] {
    return this.config && !this.sales && !this.supply ? questionsFor(this.config.form, this.answers.project) : [];
  }
  private customFor(s: StepId) {
    return isCustom(s) ? this.custom.find((q) => `q:${q.id}` === s) : undefined;
  }
  private question(s: StepId) {
    if (isCustom(s)) return this.customFor(s)?.label ?? "";
    return (this.supply && SUPPLY_QUESTIONS[s]) || QUESTIONS[s];
  }

  private required(field: RequirableField) {
    return !!this.config && isRequired(this.config.form, field);
  }

  private steps(): StepId[] {
    const f = this.config?.form;
    const out: StepId[] = this.asksPath ? ["path"] : [];
    if (this.supply) return [...out, "item", "suburb", "contact"];
    out.push("project");
    if (this.sales) return [...out, "contact"];
    for (const q of this.custom) out.push(`q:${q.id}`);
    if (f?.budgets.length) out.push("budget");
    if (f?.timings.length) out.push("timing");
    out.push("suburb", "contact");
    return out;
  }

  private isAnswered(s: StepId) {
    if (s === "contact") return false;
    // A skipped question is answered with ""; a compulsory one needs a real answer.
    if (s === "item") return !!this.picked;
    if (s === "path") return this.answers.path === "quote" || this.answers.path === "supply";
    if (isCustom(s)) {
      const q = this.customFor(s);
      // An answer that is no longer on the list (the business changed it) is asked again.
      const a = this.answers[s];
      return !!q && (a ? q.options.includes(a) : a === "" && !q.required);
    }
    return s !== "project" && this.required(s) ? !!this.answers[s]?.trim() : this.answers[s] !== undefined;
  }

  /** With a consent banner on the page, answers are kept on the device only if the visitor allowed "Cookies". */
  private restore(): Answers {
    if (!consentAllows("cookies")) return {};
    try {
      const { _t, ...answers } = JSON.parse(localStorage.getItem(this.storeKey) ?? "{}") as Answers & { _t?: unknown };
      // A returning visitor's time on the form started on their first visit.
      if (typeof _t === "number" && _t > 0 && _t <= Date.now()) this.shownAt = _t;
      if (answers.project === SALES_PROJECT && this.config && !salesGateOn(this.config.form)) delete answers.project;
      return answers;
    } catch {
      return {};
    }
  }
  private save() {
    if (!consentAllows("cookies")) return;
    try {
      localStorage.setItem(this.storeKey, JSON.stringify({ ...this.answers, _t: this.shownAt }));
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
    if (action === "open") return void this.open();
    if (action === "close") return this.close();
    if (action === "choose" && step) {
      this.answers[step as "project"] = value ?? "";
      this.save();
      this.next();
    } else if (action === "sales") {
      this.answers.project = SALES_PROJECT;
      this.errors = {};
      this.save();
      this.go("contact");
    } else if (action === "edit" && step) {
      // Going back from the sales-pitch door starts again as a customer.
      if (this.sales && step === "project") delete this.answers.project;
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
      const input = form.elements.namedItem("suburb") as HTMLInputElement;
      this.answers.suburb = input.value.trim();
      this.save();
      if (this.required("suburb") && !this.answers.suburb) {
        this.errors = { suburb: "Enter the suburb." };
        this.render();
        this.root.querySelector<HTMLElement>("#suburb")?.focus();
        return;
      }
      this.errors = {};
      return this.next();
    }
    const step = form.dataset.step ?? "";
    if (isCustom(step)) {
      const q = this.customFor(step);
      const value = (form.elements.namedItem("answer") as HTMLSelectElement).value;
      this.answers[step] = value;
      this.save();
      if (q?.required && !value) {
        this.errors = { [step]: "Choose an answer." };
        this.render();
        this.root.querySelector<HTMLElement>("#answer")?.focus();
        return;
      }
      this.errors = {};
      return this.next();
    }
    if (form.dataset.step === "contact") void this.send(form);
  }

  private validate(): Record<string, string> {
    const a = this.answers;
    const errs: Record<string, string> = {};
    if (!a.name?.trim()) errs.name = "Enter your name.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a.email?.trim() ?? "")) errs.email = "Enter an email address like name@example.com.";
    const phoneNeeded = !this.sales && this.required("phone");
    if (phoneNeeded && !a.phone?.trim()) errs.phone = "Enter a phone number.";
    else if (a.phone?.trim() && !/^[+\d][\d\s()-]{7,}$/.test(a.phone.trim())) errs.phone = phoneNeeded ? "Enter a phone number like 0400 000 000." : "Enter a phone number, or leave it blank.";
    if (this.sales && !a.message?.trim()) errs.message = "Tell us what you are offering.";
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
    const sales = this.sales;
    const item = this.picked;
    // The business's own questions: what was answered, by question id (D69).
    const own = Object.fromEntries(this.custom.flatMap((q) => (a[`q:${q.id}`] ? [[q.id, a[`q:${q.id}`]!]] : [])));
    const body: EnquiryCreate = {
      siteKey: this.siteKey,
      project: item ? SUPPLY_PROJECT : (a.project ?? ""),
      ...(item
        ? { kind: "supply" as const, item: item.label, itemPrice: item.price, suburb: a.suburb || undefined }
        : sales
          ? { kind: "sales" as const }
          : { budget: a.budget || undefined, timing: a.timing || undefined, suburb: a.suburb || undefined, ...(Object.keys(own).length ? { answers: own } : {}) }),
      elapsedMs: Math.max(0, Date.now() - this.shownAt),
      name: a.name ?? "",
      email: a.email ?? "",
      phone: a.phone || undefined,
      message: a.message || undefined,
      consent: true,
      page: location.pathname,
      // The pages a customer viewed help the business quote. A sales pitch is not a visit worth keeping.
      journey: sales ? undefined : readJourney(),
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
      if (!sales) clearJourney();
      this.sentSales = sales;
      this.sentItem = item;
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
          this.errors = {};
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
    if (this.floating) this.renderFloating(body);
    else this.root.innerHTML = `<style>${css}</style>${body}<div ${showSlot ? "" : "hidden"}><slot></slot></div>`;
    if (this.mode === "widget" && this.step === "contact") this.mountTurnstile();
  }

  /** The window and its launcher are built once; a new step only replaces what is inside the window. */
  private renderFloating(body: string) {
    const launcher = this.getAttribute("launcher");
    const title = launcher || "Get a quote";
    if (!this.dialog) {
      this.root.innerHTML = `<style>${css}</style>${
        launcher ? `<button type="button" class="btn launcher" part="launcher" data-action="open" aria-haspopup="dialog">${esc(launcher)}</button>` : ""
      }<dialog class="window" aria-label="${esc(title)}"><div class="bar"><span class="title">${esc(title)}</span><button type="button" class="x" data-action="close" aria-label="Close">Close</button></div><div class="inner"></div></dialog><div hidden><slot></slot></div>`;
      this.dialog = this.root.querySelector("dialog")!;
      // Esc and the backdrop close a modal window by themselves; the page must be let go either way.
      this.dialog.addEventListener("close", () => this.unlockPage());
      this.dialog.addEventListener("click", (e) => {
        if (e.target === this.dialog) this.close();
      });
    }
    // The window is named for what the visitor is doing in it.
    const now = this.supply ? "Order supply only" : this.sales ? "Send a message" : title;
    this.dialog.setAttribute("aria-label", now);
    this.dialog.querySelector(".title")!.textContent = now;
    const loading = `<section class="card" aria-busy="true"><div class="step"><h2 tabindex="-1">One moment…</h2></div></section>`;
    this.dialog.querySelector(".inner")!.innerHTML = this.mode === "loading" ? loading : body;
    // Once the form cannot load, the corner button has nothing to open.
    const btn = this.root.querySelector<HTMLElement>(".launcher");
    if (btn) btn.hidden = this.mode === "fallback";
  }

  private label(step: StepId) {
    const v = this.answers[step as "project"];
    if (step === "item") return this.picked ? `${this.picked.label}, ${money(this.picked.price)}` : v;
    if (step === "path") return PATHS.find((x) => x.value === v)?.label ?? v;
    if (step === "project") return v === SALES_PROJECT ? SALES_CHIP : (this.config?.form.projects.find((p) => p.value === v)?.label ?? v);
    return v || "Skipped";
  }

  private renderStep() {
    const steps = this.steps();
    const idx = steps.indexOf(this.step);
    const done = steps.filter((s) => s !== this.step && this.isAnswered(s));
    const chips = done.length
      ? `<ul class="chips" aria-label="Your answers">${done
          .map((s) => `<li><button type="button" class="chip" data-action="edit" data-step="${s}" aria-label="${esc(`${this.question(s)} ${this.label(s)}. Edit`)}">${esc(this.label(s))}</button></li>`)
          .join("")}</ul>`
      : "";
    const dots = steps.map((_, i) => `<span class="dot"${i <= idx ? " data-on" : ""}></span>`).join("");
    const top = `<div class="top"><span aria-live="polite">${idx + 1} of ${steps.length}</span><span class="dots" aria-hidden="true">${dots}</span></div>`;
    const alert = this.alert && this.alert !== "fail" ? `<p class="alert bad" role="alert" tabindex="-1">${esc(this.alert)}</p>` : "";
    return `<section class="card" aria-label="${this.sales ? "Send a message" : this.supply ? "Order request" : "Get a quote"}">${top}${chips}<div class="step">${alert}${this.stepBody(this.step)}</div></section>`;
  }

  private choices(step: "path" | "project" | "item" | "budget" | "timing" | `q:${string}`, items: Array<{ value: string; label: string; price?: number; note?: string }>, skip: boolean) {
    const cur = this.answers[step];
    const opts = items
      .map(
        (o) =>
          `<li><button type="button" class="opt" data-action="choose" data-step="${step}" data-value="${esc(o.value)}" aria-pressed="${cur === o.value}">${esc(o.label)}${
            o.price == null ? "" : ` <span class="price">${money(o.price)}</span>`
          }${o.note ? `<span class="note">${esc(o.note)}</span>` : ""}</button></li>`,
      )
      .join("");
    const door = step === "project" && salesGateOn(this.config!.form) ? `<div class="actions"><button type="button" class="link" data-action="sales">${esc(SALES_DOOR)}</button></div>` : "";
    const skipBtn = door ? door : skip ? `<div class="actions"><button type="button" class="link" data-action="choose" data-step="${step}" data-value="">Skip this question</button></div>` : "";
    return `<h2 tabindex="-1" id="q">${esc(this.question(step))}</h2><ul class="options" aria-labelledby="q">${opts}</ul>${skipBtn}`;
  }

  private stepBody(step: StepId) {
    const f = this.config!.form;
    const q = this.customFor(step);
    if (q) {
      if (q.type === "buttons") return this.choices(step as `q:${string}`, q.options.map((o) => ({ value: o, label: o })), !q.required);
      const cur = this.answers[step as `q:${string}`];
      const err = this.errors[step];
      const hint = q.required ? "" : "Optional.";
      const desc = [hint ? "answer-hint" : "", err ? "answer-error" : ""].filter(Boolean).join(" ");
      return `<form data-step="${esc(step)}" novalidate><h2 tabindex="-1">${esc(q.label)}</h2><div class="field"><label for="answer">Choose one${q.required ? ` <span aria-hidden="true">*</span>` : ""}</label><select id="answer" name="answer" ${q.required ? "required" : ""} ${err ? 'aria-invalid="true"' : ""} ${desc ? `aria-describedby="${desc}"` : ""}><option value="">Please choose</option>${q.options
        .map((o) => `<option value="${esc(o)}"${cur === o ? " selected" : ""}>${esc(o)}</option>`)
        .join("")}</select>${hint ? `<p class="hint" id="answer-hint">${hint}</p>` : ""}${err ? `<p class="error" id="answer-error">${esc(err)}</p>` : ""}</div><div class="actions"><button class="btn" type="submit">Next</button></div></form>`;
    }
    if (step === "path") return this.choices("path", PATHS, false);
    if (step === "item") return this.choices("item", this.items, false);
    if (step === "project") return this.choices("project", f.projects, false);
    if (step === "budget") return this.choices("budget", f.budgets.map((b) => ({ value: b, label: b })), !this.required("budget"));
    if (step === "timing") return this.choices("timing", f.timings.map((b) => ({ value: b, label: b })), !this.required("timing"));
    if (step === "suburb") {
      const must = this.required("suburb");
      const err = this.errors.suburb;
      const hint = f.reassurance ?? (must ? "" : "Optional.");
      const desc = [hint ? "suburb-hint" : "", err ? "suburb-error" : ""].filter(Boolean).join(" ");
      return `<form data-step="suburb" novalidate><h2 tabindex="-1">${esc(this.question("suburb"))}</h2><div class="field"><label for="suburb">Suburb${must ? ` <span aria-hidden="true">*</span>` : ""}</label><input type="text" id="suburb" name="suburb" autocomplete="address-level2" enterkeyhint="next" value="${esc(this.answers.suburb ?? "")}" ${must ? "required" : ""} ${err ? 'aria-invalid="true"' : ""} ${desc ? `aria-describedby="${desc}"` : ""}>${
        hint ? `<p class="hint" id="suburb-hint">${esc(hint)}</p>` : ""
      }${err ? `<p class="error" id="suburb-error">${esc(err)}</p>` : ""}</div><div class="actions"><button class="btn" type="submit">Next</button></div></form>`;
    }
    return this.contactBody();
  }

  /** What a supply-only order is for, shown above the contact details and again once it is sent. */
  private orderHtml(note: string) {
    const i = this.picked ?? this.sentItem;
    return i ? `<p class="alert ok estimate">${esc(i.label)}<strong>${money(i.price)}</strong><span class="hint">${esc(note)}</span></p>` : "";
  }

  private estimateHtml() {
    const p = this.config!.form.projects.find((o) => o.value === this.answers.project);
    if (!p || p.priceMin == null || p.priceMax == null) return "";
    return `<p class="alert ok estimate">Ballpark for a ${esc(p.label.toLowerCase())}<strong>${money(p.priceMin)} to ${money(p.priceMax)}</strong><span class="hint">Based on recent jobs. We firm it up once we have seen the space.</span></p>`;
  }

  private field(name: "name" | "email" | "phone", label: string, type: string, auto: string, extra = "") {
    const err = this.errors[name];
    const must = name !== "phone" || this.required("phone");
    const hint = name === "phone" && !must ? `<p class="hint" id="phone-hint">Optional. Handy if you would rather we call.</p>` : "";
    const desc = [hint ? "phone-hint" : "", err ? `${name}-error` : ""].filter(Boolean).join(" ");
    return `<div class="field"><label for="${name}">${label}${must ? ` <span aria-hidden="true">*</span>` : ""}</label><input type="${type}" id="${name}" name="${name}" autocomplete="${auto}" ${extra} value="${esc(this.answers[name] ?? "")}" ${must ? "required" : ""} ${err ? 'aria-invalid="true"' : ""} ${desc ? `aria-describedby="${desc}"` : ""}>${hint}${err ? `<p class="error" id="${name}-error">${esc(err)}</p>` : ""}</div>`;
  }

  /** The message box. A customer may leave it empty; a sales pitch is nothing but its message. */
  private messageField() {
    const err = this.errors.message;
    const sales = this.sales;
    const hint = sales
      ? "Sales messages go to a separate list. They are read when there is time and do not get a reply by default."
      : this.supply
        ? "Optional. How many, colour or finish, delivery or pick-up."
        : "Optional. Size of the room, what you want to change.";
    return `<div class="field"><label for="message">${sales ? `Your message <span aria-hidden="true">*</span>` : "Anything else we should know?"}</label><textarea id="message" name="message" rows="${sales ? 5 : 3}" ${sales ? "required" : ""} ${err ? 'aria-invalid="true"' : ""} aria-describedby="message-hint${err ? " message-error" : ""}">${esc(this.answers.message ?? "")}</textarea><p class="hint" id="message-hint">${hint}</p>${err ? `<p class="error" id="message-error">${esc(err)}</p>` : ""}</div>`;
  }

  private contactBody() {
    const c = this.config!;
    const err = this.errors;
    const fail =
      this.alert === "fail"
        ? `<div class="alert bad" role="alert" tabindex="-1">Sorry, that did not send. Please try again, or <button type="button" class="link" data-action="fallback">use the simple form</button>.</div>`
        : "";
    const sales = this.sales;
    return `<form data-step="contact" novalidate>${fail}<h2 tabindex="-1">${esc(sales ? SALES_QUESTION : this.question("contact"))}</h2>${
      sales ? "" : this.supply ? this.orderHtml("Supply only: you arrange the fitting. Nothing is charged now. We confirm stock, delivery and payment with you first.") : this.estimateHtml()
    }
<div class="row">${this.field("name", "Your name", "text", "name", 'enterkeyhint="next"')}${this.field("email", "Email", "email", "email", 'inputmode="email" enterkeyhint="next"')}</div>
${sales ? "" : this.field("phone", "Phone", "tel", "tel", 'inputmode="tel" enterkeyhint="next"')}
${this.messageField()}
<div class="hp" aria-hidden="true"><label for="company_website">Leave this empty</label><input type="text" id="company_website" name="company_website" tabindex="-1" autocomplete="off"></div>
<div class="field"><div class="check"><input type="checkbox" id="consent" name="consent" ${this.consent ? "checked" : ""} required ${err.consent ? 'aria-invalid="true"' : ""} aria-describedby="consent-text${err.consent ? " consent-error" : ""}"><label for="consent" id="consent-text">${esc(c.consentText)} <a href="${esc(/^https?:\/\//.test(c.privacyUrl) ? c.privacyUrl : "#")}">Read our privacy policy</a>.</label></div>${err.consent ? `<p class="error" id="consent-error">${esc(err.consent)}</p>` : ""}</div>
${c.turnstileSiteKey ? `<div class="field"><slot name="turnstile"></slot>${err.turnstile ? `<p class="error">${esc(err.turnstile)}</p>` : ""}</div>` : ""}
<div class="actions"><button class="btn" type="submit" ${this.sending ? "disabled" : ""}>${this.sending ? "Sending…" : sales ? "Send my message" : this.supply ? "Send my order request" : "Send my enquiry"}</button></div></form>`;
  }

  private renderDone() {
    if (this.sentSales)
      return `<section class="card" aria-label="Message sent"><div class="step"><h2 tabindex="-1">Thanks, your message is filed</h2><p>${esc(`It is in ${this.config?.siteName ?? "the business"}'s sales list, apart from customer enquiries. If it is of interest, they will be in touch.`)}</p></div></section>`;
    if (this.sentItem)
      return `<section class="card" aria-label="Order request sent"><div class="step"><h2 tabindex="-1">Thanks, we have your order request</h2>${this.orderHtml("Supply only. Nothing has been charged.")}<p>We will be in touch within one business day to confirm stock, delivery and how to pay. Check your inbox for a copy.</p></div></section>`;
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
