import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PulseApiError, type PulseClient, type WidgetConfig } from "@rebirth-wd/shared/client";
import { definePulseEnquiry, JOURNEY_KEY, readJourney, TAG_NAME, trackJourney, type PulseEnquiry } from "./index";

const config: WidgetConfig = {
  siteName: "Demo",
  privacyUrl: "https://site.example/privacy/",
  consentText: "I agree to Demo using my details.",
  turnstileSiteKey: null,
  form: { projects: [{ value: "kitchen", label: "Kitchen", priceMin: 35000, priceMax: 90000 }], budgets: ["Under $30k"], timings: [] },
};

function mount(client: Partial<PulseClient>, form: Partial<WidgetConfig["form"]> = {}) {
  const cfg = { ...config, form: { ...config.form, ...form } };
  definePulseEnquiry();
  document.body.innerHTML = `<${TAG_NAME} site-key="pk_demo_12345678" eager><form id="fallback"><input name="name"></form></${TAG_NAME}>`;
  const el = document.querySelector(TAG_NAME) as PulseEnquiry;
  // Element upgraded synchronously on insertion; inject the client before start() resolves.
  el.client = { getWidgetConfig: vi.fn(async () => cfg), createEnquiry: vi.fn(), ...client } as PulseClient;
  return el;
}
const flush = () => new Promise((r) => setTimeout(r, 0));
const sr = (el: PulseEnquiry) => el.shadowRoot!;

describe("<pulse-enquiry>", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it("registers once, opens a shadow root and keeps the fallback form slotted until config loads", () => {
    definePulseEnquiry();
    definePulseEnquiry();
    document.body.innerHTML = `<${TAG_NAME}><form id="fallback"></form></${TAG_NAME}>`;
    const el = document.querySelector(TAG_NAME)!;
    expect(el.shadowRoot!.mode).toBe("open");
    expect(el.shadowRoot!.querySelector("slot:not([name])")).not.toBeNull();
    expect(el.dataset.state).toBe("fallback"); // no site key
  });

  it("falls back to the light-DOM form when the API is down", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const el = mount({ getWidgetConfig: vi.fn(async () => Promise.reject(new Error("offline"))) });
    await flush();
    expect(el.dataset.state).toBe("fallback");
    expect(sr(el).querySelector("slot")!.parentElement!.hidden).toBe(false);
  });

  it("walks project > budget > suburb > contact and sends the answers with the journey", async () => {
    trackJourney();
    const createEnquiry = vi.fn(async () => ({ id: "00000000-0000-4000-8000-000000000000", estimate: { min: 35000, max: 90000 } }));
    const el = mount({ createEnquiry });
    await flush();
    expect(el.dataset.state).toBe("widget");
    expect(sr(el).querySelector("slot")!.parentElement!.hidden).toBe(true);
    expect(sr(el).querySelector("h2")!.textContent).toBe("What's the project?");
    sr(el).querySelector<HTMLButtonElement>('[data-value="kitchen"]')!.click();
    expect(sr(el).querySelector("h2")!.textContent).toMatch(/budget/);
    sr(el).querySelector<HTMLButtonElement>('[data-value="Under $30k"]')!.click();
    expect(sr(el).querySelector("h2")!.textContent).toMatch(/suburb/);
    sr(el).querySelector<HTMLInputElement>("#suburb")!.value = "Paddington";
    sr(el).querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    expect(sr(el).querySelector(".estimate")!.textContent).toContain("$35,000 to $90,000");
    expect([...sr(el).querySelectorAll(".chip")].map((c) => c.textContent)).toEqual(["Kitchen", "Under $30k", "Paddington"]);

    const type = (name: string, v: string) => {
      const i = sr(el).querySelector<HTMLInputElement>(`[name="${name}"]`)!;
      i.value = v;
      i.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const submit = () => sr(el).querySelector<HTMLFormElement>('form[data-step="contact"]')!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    submit(); // empty: client-side errors, nothing sent
    expect(createEnquiry).not.toHaveBeenCalled();
    expect(sr(el).querySelector("#name-error")!.textContent).toBe("Enter your name.");
    expect(sr(el).querySelector("#consent")!.getAttribute("aria-invalid")).toBe("true");

    type("name", "Sam Lead");
    type("email", "sam@lead.example");
    const consent = sr(el).querySelector<HTMLInputElement>("#consent")!;
    consent.checked = true;
    consent.dispatchEvent(new Event("input", { bubbles: true }));
    const done = new Promise((r) => el.addEventListener("pulse:submitted", r));
    submit();
    await done;
    expect(createEnquiry).toHaveBeenCalledOnce();
    const sent = (createEnquiry.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(sent).toMatchObject({ siteKey: "pk_demo_12345678", project: "kitchen", budget: "Under $30k", suburb: "Paddington", name: "Sam Lead", consent: true });
    expect((sent.journey as { pages: unknown[] }).pages.length).toBe(1);
    expect(el.dataset.state).toBe("done");
    expect(localStorage.getItem("pulse:form:pk_demo_12345678")).toBeNull();
    expect(localStorage.getItem(JOURNEY_KEY)).toBeNull();
  });

  describe("compulsory questions, the sales-pitch door and time on the form (D63)", () => {
    const submit = (el: PulseEnquiry) => sr(el).querySelector<HTMLFormElement>("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    const type = (el: PulseEnquiry, name: string, v: string) => {
      const i = sr(el).querySelector<HTMLInputElement>(`[name="${name}"]`)!;
      i.value = v;
      i.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const tick = (el: PulseEnquiry) => {
      const consent = sr(el).querySelector<HTMLInputElement>("#consent")!;
      consent.checked = true;
      consent.dispatchEvent(new Event("input", { bubbles: true }));
    };

    it("a compulsory question cannot be skipped, by button, by empty box or by an old saved skip", async () => {
      // "" is how a skipped question was saved before the business made it compulsory.
      localStorage.setItem("pulse:form:pk_demo_12345678", JSON.stringify({ project: "kitchen", budget: "", suburb: "" }));
      const createEnquiry = vi.fn();
      const el = mount({ createEnquiry }, { required: ["budget", "suburb", "phone"] });
      await flush();
      expect(sr(el).querySelector("h2")!.textContent).toMatch(/budget/);
      expect(sr(el).querySelector('[data-action="choose"][data-value=""]')).toBeNull();
      sr(el).querySelector<HTMLButtonElement>('[data-value="Under $30k"]')!.click();
      expect(sr(el).querySelector("h2")!.textContent).toMatch(/suburb/);
      expect(sr(el).querySelector<HTMLInputElement>("#suburb")!.required).toBe(true);
      submit(el);
      expect(sr(el).querySelector("h2")!.textContent).toMatch(/suburb/);
      expect(sr(el).querySelector("#suburb-error")!.textContent).toBe("Enter the suburb.");
      expect(sr(el).querySelector("#suburb")!.getAttribute("aria-describedby")).toBe("suburb-error");
      sr(el).querySelector<HTMLInputElement>("#suburb")!.value = "Ascot";
      submit(el);
      expect(sr(el).querySelector("h2")!.textContent).toMatch(/price range/);
      expect(sr(el).querySelector('label[for="phone"]')!.textContent).toBe("Phone *");
      expect(sr(el).querySelector("#phone-hint")).toBeNull();
      type(el, "name", "Sam Lead");
      type(el, "email", "sam@lead.example");
      tick(el);
      submit(el);
      expect(sr(el).querySelector("#phone-error")!.textContent).toBe("Enter a phone number.");
      expect(createEnquiry).not.toHaveBeenCalled();
    });

    it("without compulsory questions budget can be skipped and phone left blank, as before", async () => {
      const el = mount({});
      await flush();
      sr(el).querySelector<HTMLButtonElement>('[data-value="kitchen"]')!.click();
      expect(sr(el).querySelector('[data-action="choose"][data-value=""]')!.textContent).toBe("Skip this question");
      expect(sr(el).querySelector('[data-action="sales"]')).toBeNull(); // the door is only on the first question
    });

    it("the sales-pitch door asks for a message only, sends it as a pitch and promises no reply", async () => {
      trackJourney();
      const createEnquiry = vi.fn(async () => ({ id: "00000000-0000-4000-8000-000000000000", estimate: null }));
      const el = mount({ createEnquiry }, { required: ["budget", "suburb", "phone"] });
      await flush();
      const door = sr(el).querySelector<HTMLButtonElement>('[data-action="sales"]')!;
      expect(door.textContent).toMatch(/offering a product or service/);
      door.click();
      expect(sr(el).querySelector("h2")!.textContent).toBe("What are you offering?");
      expect(sr(el).querySelector(".top span")!.textContent).toBe("2 of 2");
      expect(sr(el).querySelector("#phone")).toBeNull();
      expect(sr(el).querySelector(".estimate")).toBeNull();
      expect(sr(el).querySelector("#message-hint")!.textContent).toMatch(/separate list/);
      type(el, "name", "Web Seller");
      type(el, "email", "seller@agency.example");
      tick(el);
      submit(el);
      expect(sr(el).querySelector("#message-error")!.textContent).toBe("Tell us what you are offering.");
      expect(sr(el).querySelector("#message")!.getAttribute("aria-invalid")).toBe("true");
      expect(createEnquiry).not.toHaveBeenCalled();
      type(el, "message", "We redesign websites.");
      const done = new Promise((r) => el.addEventListener("pulse:submitted", r));
      submit(el);
      await done;
      const sent = (createEnquiry.mock.calls[0] as unknown as [Record<string, unknown>])[0];
      expect(sent).toMatchObject({ kind: "sales", project: "sales-pitch", name: "Web Seller", message: "We redesign websites.", consent: true });
      expect(sent).not.toHaveProperty("budget");
      expect(sent.journey).toBeUndefined();
      expect(sr(el).querySelector("h2")!.textContent).toBe("Thanks, your message is filed");
      expect(sr(el).textContent).toContain("Demo's sales list");
      expect(localStorage.getItem(JOURNEY_KEY)).not.toBeNull(); // the visit record is a customer's, not cleared by a pitch
    });

    it("the chip takes a visitor back out of the door, and a business can shut it", async () => {
      const el = mount({});
      await flush();
      sr(el).querySelector<HTMLButtonElement>('[data-action="sales"]')!.click();
      const chip = sr(el).querySelector<HTMLButtonElement>('.chip[data-step="project"]')!;
      expect(chip.textContent).toBe("Offering a product or service");
      chip.click();
      expect(sr(el).querySelector("h2")!.textContent).toBe("What's the project?");
      sr(el).querySelector<HTMLButtonElement>('[data-value="kitchen"]')!.click();
      expect(sr(el).querySelector("h2")!.textContent).toMatch(/budget/);

      localStorage.setItem("pulse:form:pk_demo_12345678", JSON.stringify({ project: "sales-pitch" }));
      const shut = mount({}, { salesGate: false });
      await flush();
      expect(sr(shut).querySelector("h2")!.textContent).toBe("What's the project?");
      expect(sr(shut).querySelector('[data-action="sales"]')).toBeNull();
    });

    it("sends how long the form was open, counted from the first visit when answers were saved", async () => {
      const send = async (saved?: Record<string, unknown>) => {
        localStorage.clear();
        if (saved) localStorage.setItem("pulse:form:pk_demo_12345678", JSON.stringify(saved));
        const createEnquiry = vi.fn(async () => ({ id: "00000000-0000-4000-8000-000000000000", estimate: null }));
        const el = mount({ createEnquiry });
        await flush();
        if (!saved) {
          sr(el).querySelector<HTMLButtonElement>('[data-value="kitchen"]')!.click();
          sr(el).querySelector<HTMLButtonElement>('[data-value="Under $30k"]')!.click();
          submit(el);
        }
        type(el, "name", "Sam Lead");
        type(el, "email", "sam@lead.example");
        tick(el);
        const done = new Promise((r) => el.addEventListener("pulse:submitted", r));
        submit(el);
        await done;
        return (createEnquiry.mock.calls[0] as unknown as [{ elapsedMs: number }])[0].elapsedMs;
      };
      const quick = await send();
      expect(quick).toBeGreaterThanOrEqual(0);
      expect(quick).toBeLessThan(2000); // this test types in no time, as a script would
      const returning = await send({ project: "kitchen", budget: "", suburb: "", _t: Date.now() - 600_000 });
      expect(returning).toBeGreaterThanOrEqual(600_000);
      // A saved time from the future (a changed clock) is not believed.
      expect(await send({ project: "kitchen", budget: "", suburb: "", _t: Date.now() + 600_000 })).toBeLessThan(2000);
    });
  });

  it("restores saved answers and lets the visitor edit one from its chip", async () => {
    localStorage.setItem("pulse:form:pk_demo_12345678", JSON.stringify({ project: "kitchen", budget: "", suburb: "Ascot", name: "Sam" }));
    const el = mount({});
    await flush();
    expect(sr(el).querySelector("h2")!.textContent).toMatch(/send your price range/);
    expect(sr(el).querySelector<HTMLInputElement>("#name")!.value).toBe("Sam");
    sr(el).querySelector<HTMLButtonElement>('.chip[data-step="budget"]')!.click();
    expect(sr(el).querySelector("h2")!.textContent).toMatch(/budget/);
  });

  it("shows server field errors and offers the fallback form on network failure", async () => {
    localStorage.setItem("pulse:form:pk_demo_12345678", JSON.stringify({ project: "kitchen", budget: "", suburb: "", name: "Sam", email: "sam@lead.example" }));
    const createEnquiry = vi.fn().mockRejectedValueOnce(new PulseApiError(422, "validation", { email: "Enter an email address like name@example.com." })).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const el = mount({ createEnquiry });
    await flush();
    const consent = sr(el).querySelector<HTMLInputElement>("#consent")!;
    consent.checked = true;
    consent.dispatchEvent(new Event("input", { bubbles: true }));
    sr(el).querySelector<HTMLFormElement>("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await flush();
    expect(sr(el).querySelector("#email-error")!.textContent).toMatch(/email address/);
    sr(el).querySelector<HTMLFormElement>("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await flush();
    sr(el).querySelector<HTMLButtonElement>('[data-action="fallback"]')!.click();
    expect(el.dataset.state).toBe("fallback");
    expect(sr(el).querySelector("slot")!.parentElement!.hidden).toBe(false);
  });
});

describe("journey (D9)", () => {
  beforeEach(() => localStorage.clear());
  it("records pages locally, de-duplicates reloads and caps at 50", () => {
    for (let i = 0; i < 60; i++) trackJourney({ ...location, pathname: `/p${i}`, search: i === 0 ? "?utm_source=google" : "" } as Location);
    trackJourney({ ...location, pathname: "/p59", search: "" } as Location);
    const j = readJourney()!;
    expect(j.pages).toHaveLength(50);
    expect(j.pages.at(-1)!.path).toBe("/p59");
    expect(j.landing).toBe("/p0");
    expect(j.utm).toEqual({ utm_source: "google" });
  });
});
