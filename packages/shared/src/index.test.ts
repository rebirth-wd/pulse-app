import { describe, expect, it, vi } from "vitest";
import { API_VERSION, EnquiryCreate, HealthResponse, SiteFormConfig, createPulseClient, estimateFor, fieldErrors, PulseApiError } from "./index";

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
