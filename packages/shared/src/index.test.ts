import { describe, expect, it, vi } from "vitest";
import { API_VERSION, EnquiryCreate, HealthResponse, SiteFormConfig, createPulseClient, estimateFor, fieldErrors, PulseApiError, ProblemReportCreate, createSupportClient } from "./index";

describe("HealthResponse", () => {
  it("accepts the v1 health shape", () => {
    expect(HealthResponse.parse({ ok: true, version: API_VERSION })).toEqual({ ok: true, version: "v1" });
  });
  it("rejects a wrong version", () => {
    expect(HealthResponse.safeParse({ ok: true, version: "v0" }).success).toBe(false);
  });
});

const valid = { siteKey: "pk_demo_12345678", project: "kitchen", name: " Sam ", email: "sam@lead.example", consent: true as const };

describe("EnquiryCreate", () => {
  it("accepts a minimal enquiry, trims and drops empty optionals", () => {
    const out = EnquiryCreate.parse({ ...valid, suburb: "  ", phone: "" });
    expect(out.name).toBe("Sam");
    expect(out.suburb).toBeUndefined();
    expect(out.phone).toBeUndefined();
  });
  it("requires consent, a real email and a project, with visitor-safe messages", () => {
    const r = EnquiryCreate.safeParse({ ...valid, consent: false, email: "nope", project: "" });
    expect(r.success).toBe(false);
    const f = fieldErrors(r.error!);
    expect(f.consent).toMatch(/Tick the box/);
    expect(f.email).toMatch(/email address/);
    expect(f.project).toMatch(/Choose/);
  });
  it("rejects a malformed site key and a bad phone", () => {
    expect(EnquiryCreate.safeParse({ ...valid, siteKey: "abc" }).success).toBe(false);
    expect(fieldErrors(EnquiryCreate.safeParse({ ...valid, phone: "call me" }).error!).phone).toMatch(/phone/);
  });
  it("caps the journey at 50 pages", () => {
    const pages = Array.from({ length: 51 }, (_, i) => ({ path: `/${i}`, at: i }));
    expect(EnquiryCreate.safeParse({ ...valid, journey: { pages } }).success).toBe(false);
    expect(EnquiryCreate.safeParse({ ...valid, journey: { pages: pages.slice(1) } }).success).toBe(true);
  });
});

describe("estimateFor", () => {
  const form = SiteFormConfig.parse({
    projects: [{ value: "kitchen", label: "Kitchen", priceMin: 35000, priceMax: 90000 }, { value: "other", label: "Other" }],
    budgets: [],
    timings: [],
  });
  it("returns the band, or null when the business set none", () => {
    expect(estimateFor(form, "kitchen")).toEqual({ min: 35000, max: 90000 });
    expect(estimateFor(form, "other")).toBeNull();
    expect(estimateFor(form, "nope")).toBeNull();
  });
});

describe("createPulseClient", () => {
  it("calls versioned routes and surfaces field errors", async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes("/v1/widget/config?key=pk_demo_12345678")) return Response.json({ siteName: "x" });
      return Response.json({ error: "validation", fields: { email: "bad" } }, { status: 422 });
    }) as unknown as typeof fetch;
    const c = createPulseClient("https://api.example/", fetchImpl);
    expect(await c.getWidgetConfig("pk_demo_12345678")).toEqual({ siteName: "x" });
    const err = await c.createEnquiry(valid).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PulseApiError);
    expect((err as PulseApiError).fields).toEqual({ email: "bad" });
    expect((err as PulseApiError).status).toBe(422);
  });
});

describe("dashboard contract", () => {
  it("EnquiryListQuery defaults to the To do view and caps the limit", async () => {
    const { EnquiryListQuery } = await import("./index");
    expect(EnquiryListQuery.parse({})).toEqual({ view: "todo", limit: 50 });
    expect(EnquiryListQuery.safeParse({ limit: "500" }).success).toBe(false);
    expect(EnquiryListQuery.safeParse({ view: "spam" }).success).toBe(false);
  });
  it("EnquiryUpdate needs something to change and a non-negative whole-dollar value", async () => {
    const { EnquiryUpdate } = await import("./index");
    expect(EnquiryUpdate.safeParse({}).success).toBe(false);
    expect(EnquiryUpdate.safeParse({ value: -1 }).success).toBe(false);
    expect(EnquiryUpdate.safeParse({ value: 1.5 }).success).toBe(false);
    expect(EnquiryUpdate.parse({ status: "won", value: null })).toEqual({ status: "won", value: null });
  });
  it("FormConfigUpdate rejects duplicate project values and half or inverted ranges", async () => {
    const { FormConfigUpdate, fieldErrors } = await import("./index");
    const base = { budgets: [], timings: [] };
    expect(FormConfigUpdate.safeParse({ ...base, projects: [{ value: "a", label: "A" }, { value: "a", label: "B" }] }).success).toBe(false);
    expect(FormConfigUpdate.safeParse({ ...base, projects: [{ value: "a", label: "A", priceMin: 5 }] }).success).toBe(false);
    const inv = FormConfigUpdate.safeParse({ ...base, projects: [{ value: "a", label: "A", priceMin: 9, priceMax: 5 }] });
    expect(fieldErrors(inv.error!).projects).toMatch(/at least the bottom/);
    expect(FormConfigUpdate.safeParse({ ...base, projects: [{ value: "a", label: "A", priceMin: 5, priceMax: 9 }] }).success).toBe(true);
  });
  it("compulsory questions and the sales-pitch door (D63)", async () => {
    const { FormConfigUpdate, isRequired, salesGateOn, SALES_PROJECT, ENQUIRY_STATUSES, InboxView } = await import("./index");
    const form = SiteFormConfig.parse({ projects: [{ value: "a", label: "A" }], budgets: ["Under $10k"], timings: [], required: ["budget", "timing", "phone"] });
    expect(isRequired(form, "budget")).toBe(true);
    expect(isRequired(form, "timing")).toBe(false); // nothing to choose from
    expect(isRequired(form, "phone")).toBe(true);
    expect(isRequired(form, "suburb")).toBe(false);
    expect(SiteFormConfig.safeParse({ ...form, required: ["email"] }).success).toBe(false);
    // The door is open unless the business shuts it; a form saved before D63 has neither setting.
    expect(salesGateOn(form)).toBe(true);
    expect(salesGateOn({ ...form, salesGate: false })).toBe(false);
    expect(isRequired(SiteFormConfig.parse({ projects: form.projects, budgets: ["x"], timings: [] }), "budget")).toBe(false);
    expect(FormConfigUpdate.safeParse({ ...form, projects: [{ value: SALES_PROJECT, label: "Mine" }] }).success).toBe(false);
    // "supply-only" marks an order for a listed item (D66), so no project may be called that either.
    expect(FormConfigUpdate.safeParse({ ...form, projects: [{ value: "supply-only", label: "Mine" }] }).success).toBe(false);
    const { EnquiryCreate } = await import("./index");
    const order = { siteKey: "pk_demo_12345678", project: "supply-only", kind: "supply", item: " 600 mm base cabinet ", itemPrice: 389, name: "Sam", email: "sam@lead.example", consent: true };
    expect(EnquiryCreate.parse(order)).toMatchObject({ kind: "supply", item: "600 mm base cabinet", itemPrice: 389 });
    expect(EnquiryCreate.safeParse({ ...order, itemPrice: 389.5 }).success).toBe(false);
    expect(EnquiryCreate.safeParse({ ...order, itemPrice: -1 }).success).toBe(false);
    expect(EnquiryCreate.safeParse({ ...valid, kind: "sales", elapsedMs: 12_000 }).success).toBe(true);
    expect(EnquiryCreate.safeParse({ ...valid, kind: "advert" }).success).toBe(false);
    expect(EnquiryCreate.safeParse({ ...valid, elapsedMs: -1 }).success).toBe(false);
    expect(ENQUIRY_STATUSES).toContain("sales");
    expect(InboxView.parse("sales")).toBe("sales");
  });
  it("a business's own questions (D69): choices only, unique keys, asked per project, answers capped", async () => {
    const { EnquiryCreate, FormConfigUpdate, MAX_FORM_QUESTIONS, questionsFor } = await import("./index");
    const projects = [
      { value: "kitchen", label: "Kitchen" },
      { value: "deck", label: "Deck" },
    ];
    const q = { id: "layout", label: "Is the layout changing?", type: "buttons", options: ["Same", "New"] };
    const form = { projects, budgets: [], timings: [] };
    const ok = FormConfigUpdate.parse({ ...form, questions: [q, { ...q, id: "home", type: "dropdown", projects: ["deck"] }] });
    expect(questionsFor(ok, "kitchen").map((x) => x.id)).toEqual(["layout"]);
    expect(questionsFor(ok, "deck").map((x) => x.id)).toEqual(["layout", "home"]);
    expect(questionsFor(ok, undefined).map((x) => x.id)).toEqual(["layout"]);
    expect(questionsFor(FormConfigUpdate.parse(form), "deck")).toEqual([]);
    const bad = (questions: unknown[]) => FormConfigUpdate.safeParse({ ...form, questions }).success;
    expect(bad([q, q])).toBe(false);
    expect(bad([{ ...q, options: ["Only one"] }])).toBe(false);
    expect(bad([{ ...q, options: ["Same", "Same"] }])).toBe(false);
    expect(bad([{ ...q, type: "text" }])).toBe(false);
    expect(bad([{ ...q, id: "Not A Key" }])).toBe(false);
    expect(bad([{ ...q, projects: ["pool"] }])).toBe(false);
    expect(bad(Array.from({ length: MAX_FORM_QUESTIONS + 1 }, (_, i) => ({ ...q, id: `q${i}` })))).toBe(false);
    const enquiry = { siteKey: "pk_demo_12345678", project: "kitchen", name: "Sam", email: "sam@lead.example", consent: true };
    expect(EnquiryCreate.parse({ ...enquiry, answers: { layout: " New " } }).answers).toEqual({ layout: "New" });
    expect(EnquiryCreate.safeParse({ ...enquiry, answers: Object.fromEntries(Array.from({ length: MAX_FORM_QUESTIONS + 1 }, (_, i) => [`q${i}`, "x"])) }).success).toBe(false);
  });
  it("createDashboardClient sends the bearer token and JSON, and maps errors", async () => {
    const { createDashboardClient, PulseApiError } = await import("./index");
    const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => Response.json({ items: [], nextCursor: null }));
    const c = createDashboardClient("https://api.example/", async () => "tok_123", fetchImpl as unknown as typeof fetch);
    await c.listEnquiries({ view: "new", q: "bulimba" });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(String(url)).toBe("https://api.example/v1/dashboard/enquiries?view=new&q=bulimba");
    expect((init!.headers as Record<string, string>).authorization).toBe("Bearer tok_123");
    fetchImpl.mockImplementationOnce(async () => Response.json({ error: "forbidden" }, { status: 403 }));
    await expect(c.updateEnquiry("x", { status: "won" })).rejects.toBeInstanceOf(PulseApiError);
    const patchInit = fetchImpl.mock.calls[1]![1]!;
    expect(patchInit.method).toBe("PATCH");
    expect((patchInit.headers as Record<string, string>)["content-type"]).toBe("application/json");
  });
});

describe("content contract", () => {
  it("slugify makes URL-safe slugs", async () => {
    const { slugify } = await import("./content");
    expect(slugify("Café Menu 2026!")).toBe("cafe-menu-2026");
    expect(slugify("  --Hello   World--  ")).toBe("hello-world");
    expect(slugify("!!!")).toBe("");
    expect(slugify("a".repeat(79) + " b")).toBe("a".repeat(79));
  });
  it("ContentCreate applies defaults and refuses unsafe image addresses and bad slugs", async () => {
    const { ContentCreate } = await import("./content");
    expect(ContentCreate.parse({ kind: "post", title: "  Hello  " })).toEqual({ kind: "post", title: "Hello", summary: "", body: "", imageUrl: null, imageAlt: "", priceCents: null, status: "draft" });
    expect(ContentCreate.safeParse({ kind: "gallery", title: "x", imageUrl: "http://plain.example/a.jpg" }).success).toBe(false);
    expect(ContentCreate.safeParse({ kind: "gallery", title: "x", imageUrl: "javascript:alert(1)" }).success).toBe(false);
    expect(ContentCreate.safeParse({ kind: "post", title: "x", slug: "Not A Slug" }).success).toBe(false);
    expect(ContentCreate.safeParse({ kind: "product", title: "x", priceCents: -1 }).success).toBe(false);
    expect(ContentCreate.safeParse({ kind: "page", title: "x" }).success).toBe(false);
  });
  it("contentProblems: a photo needs an image, an image needs a description, only products have prices", async () => {
    const { contentProblems } = await import("./content");
    expect(contentProblems({ kind: "gallery", imageUrl: null, imageAlt: "", priceCents: null })).toEqual({ imageUrl: "A gallery photo needs an image." });
    expect(Object.keys(contentProblems({ kind: "post", imageUrl: "https://x.example/a.jpg", imageAlt: " ", priceCents: 5 }))).toEqual(["imageAlt", "priceCents"]);
    expect(contentProblems({ kind: "product", imageUrl: "https://x.example/a.jpg", imageAlt: "A mug", priceCents: 2500 })).toEqual({});
  });
});

describe("support client (D57)", () => {
  it("posts a report to the dashboard route, whatever trailing slashes the base URL has", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return new Response(JSON.stringify({ ok: true }), { status: 201, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    for (const base of ["https://api.example", "https://api.example/", "https://api.example///"]) {
      const client = createSupportClient(base, async () => "tok", fetchImpl);
      expect(await client.reportProblem({ message: "Broken", page: "/settings" })).toEqual({ ok: true });
    }
    expect(calls.map((c) => c.url)).toEqual(Array(3).fill("https://api.example/v1/dashboard/support/reports"));
    expect(calls[0]!.init.method).toBe("POST");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ message: "Broken", page: "/settings" });
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe("Bearer tok");
  });

  it("validates a report: trimmed, not empty, at most 2000 characters", () => {
    expect(ProblemReportCreate.parse({ message: "  hi  ", page: "/" })).toEqual({ message: "hi", page: "/" });
    expect(ProblemReportCreate.safeParse({ message: "   ", page: "/" }).success).toBe(false);
    expect(ProblemReportCreate.safeParse({ message: "x".repeat(2001), page: "/" }).success).toBe(false);
    expect(ProblemReportCreate.safeParse({ message: "x" }).success).toBe(false);
  });
});
