/**
 * <pulse-consent>: nothing optional is stored before the visitor chooses, the two choices gate exactly what
 * they say, the choice is kept per site and logged, and with the feature off the element does nothing.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONSENT_BANNER_VERSION, type ConsentClient, type ConsentConfig, type PulseClient, type WidgetConfig } from "@rebirth-wd/shared/client";
import { CONSENT_EVENT, CONSENT_TAG_NAME, consentAllows, consentKey, consentStatus, definePulseConsent, definePulseEnquiry, getConsent, JOURNEY_KEY, readJourney, TAG_NAME, trackJourney, type ConsentEventDetail, type PulseConsent, type PulseEnquiry } from "./index";
import { consentCss } from "./consent-styles";
import { resetConsentState } from "./consent-state";

const KEY = "pk_demo_12345678";
const cfg = (enabled: boolean): ConsentConfig => ({ enabled, siteName: "Demo Kitchens", privacyUrl: "https://site.example/privacy/", version: CONSENT_BANNER_VERSION });
const flush = () => new Promise((r) => setTimeout(r, 0));

function mount(enabled: boolean | "down" = true) {
  definePulseConsent();
  document.body.innerHTML = `<${CONSENT_TAG_NAME} site-key="${KEY}"></${CONSENT_TAG_NAME}><main><p>Page</p></main><footer><a href="#" data-pulse-consent hidden>Privacy choices</a></footer>`;
  const el = document.querySelector(CONSENT_TAG_NAME) as PulseConsent;
  const client = {
    getConsentConfig: vi.fn(async () => (enabled === "down" ? Promise.reject(new Error("offline")) : cfg(enabled))),
    recordConsent: vi.fn(async () => ({ id: "00000000-0000-4000-8000-000000000000", at: new Date().toISOString() })),
  } satisfies ConsentClient;
  el.client = client;
  return { el, client, link: document.querySelector<HTMLAnchorElement>("[data-pulse-consent]")! };
}
const sr = (el: PulseConsent) => el.shadowRoot!;
const press = (el: PulseConsent, action: string) => sr(el).querySelector<HTMLButtonElement>(`[data-action="${action}"]`)!.click();
const flip = (el: PulseConsent, name: string) => {
  const i = sr(el).querySelector<HTMLInputElement>(`#${name}`)!;
  i.checked = !i.checked;
  i.dispatchEvent(new Event("change", { bubbles: true }));
};
const page = (pathname: string, search = "") => ({ ...location, pathname, search }) as Location;

beforeEach(() => {
  localStorage.clear();
  resetConsentState();
  document.body.innerHTML = "";
});
afterEach(() => vi.restoreAllMocks());

describe("<pulse-consent> with the feature on", () => {
  it("shows the banner with both choices off and three buttons, and stores nothing before a choice", async () => {
    const { el, client, link } = mount();
    trackJourney(page("/kitchens/", "?utm_source=google"));
    await flush();
    expect(el.isOpen).toBe(true);
    expect(link.hidden).toBe(false);
    expect(consentStatus()).toBe("pending");
    const boxes = [...sr(el).querySelectorAll<HTMLInputElement>('input[role="switch"]')];
    expect(boxes.map((b) => [b.name, b.checked])).toEqual([
      ["cookies", false],
      ["tracking", false],
    ]);
    expect([...sr(el).querySelectorAll("label")].map((l) => l.textContent)).toEqual(["Cookies", "Website tracking"]);
    expect([...sr(el).querySelectorAll("button")].map((b) => [b.textContent, b.className])).toEqual([
      ["Necessary only", ""],
      ["Save my choices", ""],
      ["Accept both", "primary"],
    ]);
    // Says plainly what website tracking is used for, and links the privacy policy (Privacy Act).
    expect(sr(el).querySelector("#tracking-help")!.textContent).toContain("personalise our follow-ups based on the pages you viewed");
    expect(sr(el).querySelector<HTMLAnchorElement>(".intro a")!.href).toBe("https://site.example/privacy/");
    // Labelled region, each switch described by its help text.
    expect(sr(el).querySelector('[role="region"]')!.getAttribute("aria-labelledby")).toBe("title");
    expect(boxes.every((b) => sr(el).getElementById(b.getAttribute("aria-describedby")!))).toBe(true);
    // Nothing in storage, nothing logged, nothing allowed.
    expect(localStorage.length).toBe(0);
    expect(client.recordConsent).not.toHaveBeenCalled();
    expect(consentAllows("cookies")).toBe(false);
    expect(consentAllows("tracking")).toBe(false);
  });

  it("'Necessary only': stores the choice and nothing else, and logs it", async () => {
    const { el, client } = mount();
    trackJourney(page("/kitchens/", "?utm_source=google"));
    await flush();
    const events: ConsentEventDetail[] = [];
    document.addEventListener(CONSENT_EVENT, (e) => events.push(e.detail), { once: true });
    flip(el, "tracking"); // even with a switch on, this button means no
    press(el, "necessary");
    expect(el.isOpen).toBe(false);
    expect(Object.keys(localStorage)).toEqual([consentKey(KEY)]);
    expect(getConsent(KEY)).toEqual({ cookies: false, tracking: false });
    expect(client.recordConsent).toHaveBeenCalledWith({ siteKey: KEY, cookies: false, tracking: false, action: "necessary", version: CONSENT_BANNER_VERSION });
    expect(events).toEqual([{ cookies: false, tracking: false, action: "necessary", fresh: true }]);
    // More pages: still nothing optional stored. The enquiry would carry only this page's own referrer and tags.
    trackJourney(page("/bathrooms/"));
    expect(localStorage.getItem(JOURNEY_KEY)).toBeNull();
    expect(readJourney()).toMatchObject({ pages: [] });
  });

  it("'Save my choices' with only Cookies: remembers how they found the site, records no pages", async () => {
    const { el, client } = mount();
    trackJourney(page("/kitchens/", "?utm_source=google"));
    await flush();
    flip(el, "cookies");
    press(el, "custom");
    expect(client.recordConsent).toHaveBeenCalledWith(expect.objectContaining({ cookies: true, tracking: false, action: "custom" }));
    trackJourney(page("/bathrooms/"));
    const stored = JSON.parse(localStorage.getItem(JOURNEY_KEY)!) as { landing: string; utm: unknown; pages: unknown[] };
    expect(stored).toMatchObject({ landing: "/kitchens/", utm: { utm_source: "google" }, pages: [] });
    expect(readJourney()).toMatchObject({ landing: "/kitchens/", utm: { utm_source: "google" }, pages: [] });
  });

  it("'Save my choices' with only Website tracking: records pages, does not remember the first visit", async () => {
    const { el } = mount();
    trackJourney(page("/kitchens/", "?utm_source=google"));
    await flush();
    flip(el, "tracking");
    press(el, "custom");
    trackJourney(page("/bathrooms/"));
    const stored = JSON.parse(localStorage.getItem(JOURNEY_KEY)!) as Record<string, unknown>;
    expect(stored.landing).toBeUndefined();
    expect(stored.utm).toBeUndefined();
    expect((stored.pages as Array<{ path: string }>).map((p) => p.path)).toEqual(["/kitchens/", "/bathrooms/"]);
    expect(readJourney()!.pages.map((p) => p.path)).toEqual(["/kitchens/", "/bathrooms/"]);
  });

  it("'Accept both' allows both and starts recording from the current page", async () => {
    const { el, client } = mount();
    trackJourney(page("/kitchens/", "?utm_source=google"));
    await flush();
    press(el, "all");
    expect(getConsent(KEY)).toEqual({ cookies: true, tracking: true });
    expect(client.recordConsent).toHaveBeenCalledWith(expect.objectContaining({ cookies: true, tracking: true, action: "all" }));
    expect(el.dataset).toMatchObject({ cookies: "true", tracking: "true" });
    expect(readJourney()).toMatchObject({ landing: "/kitchens/", utm: { utm_source: "google" }, pages: [{ path: "/kitchens/" }] });
  });

  it("remembers the choice on the next page: no banner, no request, link still offered", async () => {
    let m = mount();
    await flush();
    press(m.el, "all");
    resetConsentState(); // a new page load
    m = mount();
    const events: ConsentEventDetail[] = [];
    document.addEventListener(CONSENT_EVENT, (e) => events.push(e.detail), { once: true });
    await flush();
    expect(m.el.isOpen).toBe(false);
    expect(m.client.getConsentConfig).not.toHaveBeenCalled();
    expect(m.client.recordConsent).not.toHaveBeenCalled();
    expect(consentStatus()).toBe("decided");
    expect(m.link.hidden).toBe(false);
    expect(events).toEqual([{ cookies: true, tracking: true, action: "all", fresh: false }]);
  });

  it("asks again when the choice is over 12 months old or the banner wording changed", async () => {
    localStorage.setItem(consentKey(KEY), JSON.stringify({ v: CONSENT_BANNER_VERSION, at: Date.now() - 366 * 86400_000, cookies: true, tracking: true }));
    let m = mount();
    await flush();
    expect(m.el.isOpen).toBe(true);
    expect(consentAllows("tracking")).toBe(false);
    resetConsentState();
    localStorage.setItem(consentKey(KEY), JSON.stringify({ v: CONSENT_BANNER_VERSION - 1, at: Date.now(), cookies: true, tracking: true }));
    m = mount();
    await flush();
    expect(m.el.isOpen).toBe(true);
  });

  it("the footer link reopens the banner with the saved choices; withdrawing removes what was stored", async () => {
    const { el, link, client } = mount();
    trackJourney(page("/kitchens/"));
    await flush();
    press(el, "all");
    localStorage.setItem(`pulse:form:${KEY}`, JSON.stringify({ name: "Sam" }));
    expect(localStorage.getItem(JOURNEY_KEY)).not.toBeNull();
    link.focus();
    link.click();
    await flush();
    expect(el.isOpen).toBe(true);
    expect([...sr(el).querySelectorAll<HTMLInputElement>('input[role="switch"]')].map((b) => b.checked)).toEqual([true, true]);
    expect(sr(el).activeElement?.id).toBe("title"); // focus moved into the banner
    // Escape closes without changing anything once a choice exists, and focus goes back to the link.
    sr(el).querySelector("h2")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(el.isOpen).toBe(false);
    expect(document.activeElement).toBe(link);
    expect(getConsent(KEY)).toEqual({ cookies: true, tracking: true });
    link.click();
    await flush();
    press(el, "necessary");
    expect(localStorage.getItem(JOURNEY_KEY)).toBeNull();
    expect(localStorage.getItem(`pulse:form:${KEY}`)).toBeNull();
    expect(Object.keys(localStorage)).toEqual([consentKey(KEY)]);
    expect(client.recordConsent).toHaveBeenLastCalledWith(expect.objectContaining({ action: "necessary", cookies: false, tracking: false }));
  });

  it("Escape does not dismiss the first banner: a choice is needed", async () => {
    const { el } = mount();
    await flush();
    sr(el).querySelector("h2")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(el.isOpen).toBe(true);
  });

  it("still applies the choice when logging it fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { el, client } = mount();
    client.recordConsent.mockRejectedValueOnce(new Error("offline"));
    await flush();
    press(el, "all");
    await flush();
    expect(getConsent(KEY)).toEqual({ cookies: true, tracking: true });
  });
});

describe("<pulse-consent> with the feature off", () => {
  it("renders nothing, keeps the footer link hidden and leaves the widget behaving as before", async () => {
    const { el, client, link } = mount(false);
    trackJourney(page("/kitchens/", "?utm_source=google"));
    expect(localStorage.getItem(JOURNEY_KEY)).toBeNull(); // not known yet
    await flush();
    expect(el.isOpen).toBe(false);
    expect(sr(el).innerHTML).toBe("");
    expect(link.hidden).toBe(true);
    expect(consentStatus()).toBe("off");
    expect(client.recordConsent).not.toHaveBeenCalled();
    // The page view held back while waiting is recorded now, exactly as on a site with no banner.
    expect(readJourney()).toMatchObject({ landing: "/kitchens/", utm: { utm_source: "google" }, pages: [{ path: "/kitchens/" }] });
    link.click();
    await flush();
    expect(el.isOpen).toBe(false);
  });

  it("stays cautious when Pulse cannot be reached: no banner, nothing optional stored", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { el } = mount("down");
    trackJourney(page("/kitchens/"));
    await flush();
    expect(el.isOpen).toBe(false);
    expect(consentStatus()).toBe("pending");
    expect(localStorage.length).toBe(0);
  });

  it("a page without the element is untouched", () => {
    document.body.innerHTML = "<main></main>";
    trackJourney(page("/kitchens/"));
    expect(consentStatus()).toBe("unmanaged");
    expect(readJourney()!.pages).toHaveLength(1);
  });
});

describe("<pulse-enquiry> next to a consent banner", () => {
  const wcfg: WidgetConfig = { siteName: "Demo", privacyUrl: "https://site.example/privacy/", consentText: "I agree.", turnstileSiteKey: null, form: { projects: [{ value: "kitchen", label: "Kitchen" }], budgets: [], timings: [] } };
  async function both() {
    const m = mount();
    definePulseEnquiry();
    document.body.insertAdjacentHTML("beforeend", `<${TAG_NAME} site-key="${KEY}" eager></${TAG_NAME}>`);
    const form = document.querySelector(TAG_NAME) as PulseEnquiry;
    const createEnquiry = vi.fn(async () => ({ id: "00000000-0000-4000-8000-000000000000", estimate: null }));
    form.client = { getWidgetConfig: vi.fn(async () => wcfg), createEnquiry } as unknown as PulseClient;
    trackJourney(page("/get-a-price/", "?utm_source=google"));
    await flush();
    return { ...m, form, createEnquiry };
  }
  async function fillAndSend(form: PulseEnquiry) {
    const r = form.shadowRoot!;
    r.querySelector<HTMLButtonElement>('[data-value="kitchen"]')!.click();
    r.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); // suburb, skipped
    for (const [n, v] of [["name", "Sam Lead"], ["email", "sam@lead.example"]] as const) {
      const i = r.querySelector<HTMLInputElement>(`[name="${n}"]`)!;
      i.value = v;
      i.dispatchEvent(new Event("input", { bubbles: true }));
    }
    const c = r.querySelector<HTMLInputElement>("#consent")!;
    c.checked = true;
    c.dispatchEvent(new Event("input", { bubbles: true }));
    const done = new Promise((res) => form.addEventListener("pulse:submitted", res));
    r.querySelector<HTMLFormElement>('form[data-step="contact"]')!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await done;
  }

  it("before a choice: the form works, saves nothing on the device, and sends no pages", async () => {
    const { form, createEnquiry } = await both();
    await fillAndSend(form);
    expect(localStorage.length).toBe(0);
    const sent = (createEnquiry.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(sent.visitorConsent).toEqual({ cookies: false, tracking: false });
    expect(sent.journey).toMatchObject({ landing: "/get-a-price/", utm: { utm_source: "google" }, pages: [] });
  });

  it("after 'Accept both': answers are saved as typed and the pages viewed go with the enquiry", async () => {
    const { el, form, createEnquiry } = await both();
    form.shadowRoot!.querySelector<HTMLButtonElement>('[data-value="kitchen"]')!.click();
    expect(localStorage.getItem(`pulse:form:${KEY}`)).toBeNull();
    press(el, "all");
    expect(JSON.parse(localStorage.getItem(`pulse:form:${KEY}`)!)).toMatchObject({ project: "kitchen" });
    const r = form.shadowRoot!;
    r.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    for (const [n, v] of [["name", "Sam Lead"], ["email", "sam@lead.example"]] as const) {
      const i = r.querySelector<HTMLInputElement>(`[name="${n}"]`)!;
      i.value = v;
      i.dispatchEvent(new Event("input", { bubbles: true }));
    }
    const c = r.querySelector<HTMLInputElement>("#consent")!;
    c.checked = true;
    c.dispatchEvent(new Event("input", { bubbles: true }));
    const done = new Promise((res) => form.addEventListener("pulse:submitted", res));
    r.querySelector<HTMLFormElement>('form[data-step="contact"]')!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await done;
    const sent = (createEnquiry.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(sent.visitorConsent).toEqual({ cookies: true, tracking: true });
    expect(sent.journey).toMatchObject({ pages: [{ path: "/get-a-price/" }] });
  });

  it("without a banner on the page the enquiry carries no visitorConsent (unchanged behaviour)", async () => {
    definePulseEnquiry();
    document.body.innerHTML = `<${TAG_NAME} site-key="${KEY}" eager></${TAG_NAME}>`;
    const form = document.querySelector(TAG_NAME) as PulseEnquiry;
    const createEnquiry = vi.fn(async () => ({ id: "00000000-0000-4000-8000-000000000000", estimate: null }));
    form.client = { getWidgetConfig: vi.fn(async () => wcfg), createEnquiry } as unknown as PulseClient;
    trackJourney(page("/get-a-price/"));
    await flush();
    await fillAndSend(form);
    const sent = (createEnquiry.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect("visitorConsent" in sent && sent.visitorConsent !== undefined).toBe(false);
    expect((sent.journey as { pages: unknown[] }).pages).toHaveLength(1);
  });
});

describe("banner styles", () => {
  const lum = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const contrast = (a: string, b: string) => {
    const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
    return (hi! + 0.05) / (lo! + 0.05);
  };
  const fallback = (token: string) => new RegExp(`--${token}: var\\([^,]+, (#[0-9A-Fa-f]{3,6})\\)`).exec(consentCss)![1]!.replace(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/i, "#$1$1$2$2$3$3");

  it("default colours meet WCAG AA", () => {
    expect(contrast(fallback("c-text"), fallback("c-bg"))).toBeGreaterThanOrEqual(4.5); // neutral buttons, body text
    expect(contrast(fallback("c-on-accent"), fallback("c-accent"))).toBeGreaterThanOrEqual(4.5); // "Accept both"
    expect(contrast(fallback("c-muted"), fallback("c-bg"))).toBeGreaterThanOrEqual(4.5); // help text
    expect(contrast(fallback("c-strong"), fallback("c-bg"))).toBeGreaterThanOrEqual(3); // button borders
    expect(contrast(fallback("c-link"), fallback("c-bg"))).toBeGreaterThanOrEqual(4.5);
  });
  it("lays the three buttons out as one row of equal columns, with only the primary in the brand colour", () => {
    expect(consentCss).toContain(".buttons { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr));");
    expect(consentCss).toMatch(/button \{[^}]*background: var\(--c-bg\)/);
    expect(consentCss).toMatch(/button\.primary \{[^}]*background: var\(--c-accent\)/);
    expect(consentCss).not.toMatch(/@media[^{]*max-width[^{]*\{[^}]*grid-template-columns/); // never stacks
  });
  it("has no motion outside prefers-reduced-motion: no-preference", () => {
    const outside = consentCss.replace(/@media \(prefers-reduced-motion: no-preference\) \{[\s\S]*?\n\}/, "");
    expect(outside).not.toMatch(/animation|transition/);
  });
});
