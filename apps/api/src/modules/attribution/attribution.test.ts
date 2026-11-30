/**
 * Attribution and the monthly report. Off = no job, no row, no routes, no report. Pages viewed are stored only
 * with the visitor's tracking consent.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { EnquiryAttributionState, EnquiryCreated, MonthlyReportQueued, SourcesReport } from "@rebirth-wd/shared";
import { brisbane, currentPeriod, duration, periodLabel, periodRange, previousPeriod } from "../../lib/time";
import { serverUrl } from "../../test/harness";
import { featureFetch, kit, OPERATOR, type Kit, type Tenant } from "../../test/features";
import type { Bindings } from "../../types";
import { isReportWindow, queueMonthlyReports } from "./jobs";
import { classify, monthlyReport, sourceLabel } from "./service";

describe("classify", () => {
  it.each([
    [{ utm: { utm_source: "Newsletter", utm_medium: "Email", utm_campaign: "Spring" }, referrer: "https://www.google.com/" }, { source: "newsletter", medium: "email", campaign: "Spring" }],
    [{ landing: "/kitchens/?gclid=abc123" }, { source: "google", medium: "cpc", campaign: null }],
    [{ landing: "/?fbclid=xyz", referrer: "https://l.facebook.com/" }, { source: "facebook", medium: "social", campaign: null }],
    [{ referrer: "https://www.google.com.au/" }, { source: "google", medium: "organic", campaign: null }],
    [{ referrer: "https://www.bing.com/search?q=kitchens" }, { source: "bing", medium: "organic", campaign: null }],
    [{ referrer: "https://m.facebook.com/" }, { source: "facebook", medium: "social", campaign: null }],
    [{ referrer: "https://www.houzz.com.au/pro/x" }, { source: "houzz", medium: "social", campaign: null }],
    [{ referrer: "https://www.localdirectory.example/builders" }, { source: "localdirectory.example", medium: "referral", campaign: null }],
    [{ referrer: "not a url" }, { source: "direct", medium: "none", campaign: null }],
    [{}, { source: "direct", medium: "none", campaign: null }],
    [null, { source: "direct", medium: "none", campaign: null }],
  ])("%j", (journey, expected) => {
    expect(classify(journey)).toEqual(expected);
  });
  it("labels sources in plain words", () => {
    expect(sourceLabel("google", "organic")).toBe("Google search");
    expect(sourceLabel("google", "cpc")).toBe("Google ads");
    expect(sourceLabel("facebook", "social")).toBe("Facebook");
    expect(sourceLabel("direct", "none")).toMatch(/^Direct/);
    expect(sourceLabel("localdirectory.example", "referral")).toBe("localdirectory.example (link from another site)");
  });
});

describe("report timing (Brisbane, UTC+10)", () => {
  it("looks for due reports only on the first tick of an hour inside the window (D45)", async () => {
    const run = async (iso: string) => {
      const connect = vi.fn(() => Promise.reject(new Error("opened")));
      const outcome = await queueMonthlyReports.run({} as Bindings, {} as ExecutionContext, { connect }, new Date(iso)).then(() => "returned", () => "opened");
      return { outcome, calls: connect.mock.calls.length };
    };
    expect(await run("2026-11-30T22:00:00Z")).toEqual({ outcome: "opened", calls: 1 }); // 8:00 am on the 1st
    for (const quiet of ["2026-11-30T22:15:00Z", "2026-11-30T22:30:00Z", "2026-11-30T22:45:00Z", "2026-11-30T21:00:00Z"]) {
      expect(await run(quiet)).toEqual({ outcome: "returned", calls: 0 });
    }
  });

  it("works out months and the send window", () => {
    expect(brisbane(new Date("2026-11-30T14:30:00Z"))).toEqual({ year: 2026, month: 12, day: 1, hour: 0, minute: 30 });
    expect(previousPeriod(new Date("2026-11-30T23:00:00Z"))).toBe("2026-11");
    expect(previousPeriod(new Date("2026-12-31T23:00:00Z"))).toBe("2026-12");
    expect(currentPeriod(new Date("2026-12-31T23:00:00Z"))).toBe("2027-01");
    expect(periodRange("2026-11")).toEqual({ from: new Date("2026-10-31T14:00:00Z"), to: new Date("2026-11-30T14:00:00Z") });
    expect(periodLabel("2026-11")).toBe("November 2026");
    expect(isReportWindow(new Date("2026-11-30T21:59:00Z"))).toBe(false); // 7:59 am on the 1st
    expect(isReportWindow(new Date("2026-11-30T22:00:00Z"))).toBe(true); // 8:00 am on the 1st
    expect(isReportWindow(new Date("2026-12-03T05:00:00Z"))).toBe(true); // 3 pm on the 3rd (catch-up)
    expect(isReportWindow(new Date("2026-12-04T00:00:00Z"))).toBe(false); // the 4th
    expect(duration(45)).toBe("about a minute");
    expect(duration(240)).toBe("4 min");
    expect(duration(7800)).toBe("2 h 10 min");
    expect(duration(4 * 86400)).toBe("4 days");
  });
  it("writes the report in plain words, escaped", () => {
    const m = monthlyReport("A <b>& Co", "2026-11", "scheduled", {
      enquiries: 3,
      won: 1,
      wonValue: 42000,
      lost: 0,
      clock: { repliedCount: 2, waitingCount: 1, averageSeconds: 7800, medianSeconds: 600, oldestWaitingAt: null },
      sources: [{ source: "google", medium: "organic", enquiries: 2, won: 1, wonValue: 42000 }],
    });
    expect(m.subject).toBe("What your website did for you in November 2026");
    expect(m.text).toContain("Enquiries: 3");
    expect(m.text).toContain("Average time to first reply: 2 h 10 min");
    expect(m.text).toContain("Jobs won: 1 worth $42,000");
    expect(m.text).toContain("- Google search: 2 enquiries, 1 won");
    expect(m.html).toContain("A &lt;b&gt;&amp; Co");
    expect(monthlyReport("A", "2026-11", "manual", { enquiries: 0, won: 0, wonValue: 0, lost: 0, clock: { repliedCount: 0, waitingCount: 0, averageSeconds: null, medianSeconds: null, oldestWaitingAt: null }, sources: [] }).subject).toBe(
      "What your website did for you in November 2026 so far",
    );
  });
});

describe.skipIf(!serverUrl)("attribution (real Postgres, Resend mocked)", () => {
  let k: Kit;
  let A: Tenant;
  let B: Tenant;
  const enquire = async (over: Record<string, unknown> = {}, siteKey = "pk_feat_tenant_a") => EnquiryCreated.parse(await (await k.enquire(siteKey, over)).json()).id;
  const attr = async (id: string, org?: string) => EnquiryAttributionState.parse(await (await k.dash(`/attribution/enquiries/${id}`, { org })).json()).attribution;
  const journeyPages = async (id: string) => (await k.h.owner.query<{ journey: { pages: unknown[] } }>("SELECT journey FROM enquiries WHERE id = $1", [id])).rows[0]!.journey.pages;

  beforeAll(async () => {
    k = await kit("pulse_test_attribution");
  });
  afterAll(() => k?.close());
  beforeEach(async () => {
    k.resetEnv();
    ({ A, B } = await k.twoTenants());
    featureFetch();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("off: nothing is recorded and the routes do not exist for the business", async () => {
    const id = await enquire();
    await k.drain();
    expect((await k.h.owner.query("SELECT 1 FROM enquiry_attribution")).rowCount).toBe(0);
    for (const res of [await k.dash(`/attribution/enquiries/${id}`), await k.dash("/attribution/sources")]) {
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "feature_off", feature: "attribution" });
    }
  });

  it("on: records source, medium, campaign, referrer and landing page on every enquiry, but no pages without consent", async () => {
    await k.feature(A, "attribution");
    const id = await enquire();
    expect((await k.drain()).retried).toEqual([]);
    expect(await attr(id)).toEqual({
      source: "newsletter",
      medium: "email",
      label: "newsletter (email)",
      campaign: "spring",
      referrer: "https://www.google.com/",
      landingPage: "/kitchens/?utm_source=newsletter&utm_medium=email&utm_campaign=spring",
      pages: [],
      trackingConsent: false,
    });
    const organic = await enquire({ email: "b@lead.example", journey: { landing: "/", referrer: "https://www.google.com.au/", pages: [{ path: "/", at: 1 }] } });
    const direct = await enquire({ email: "c@lead.example", journey: undefined });
    await k.drain();
    expect(await attr(organic)).toMatchObject({ source: "google", medium: "organic", label: "Google search", pages: [] });
    expect(await attr(direct)).toMatchObject({ source: "direct", medium: "none", referrer: null, landingPage: null });
    // The job twice records once.
    k.h.queue.push({ type: "enquiry.created", tenantId: A.tenantId, enquiryId: id, features: ["attribution"], trackingConsent: true });
    await k.drain();
    expect((await attr(id))!.pages).toEqual([]);
    expect((await k.h.owner.query("SELECT 1 FROM enquiry_attribution")).rowCount).toBe(3);
  });

  it("keeps pages viewed only when the visitor allowed website tracking", async () => {
    await k.feature(A, "attribution");
    await k.feature(A, "consent-banner");
    const yes = await enquire({ email: "yes@lead.example", visitorConsent: { cookies: true, tracking: true } });
    const no = await enquire({ email: "no@lead.example", visitorConsent: { cookies: true, tracking: false } });
    const unasked = await enquire({ email: "unasked@lead.example" });
    await k.drain();
    expect(await attr(yes)).toMatchObject({ trackingConsent: true, pages: ["/", "/kitchens/"], source: "newsletter" });
    expect(await attr(no)).toMatchObject({ trackingConsent: false, pages: [], source: "newsletter" });
    expect(await attr(unasked)).toMatchObject({ trackingConsent: false, pages: [] });
    // Server-side backstop: without consent the pages are not stored on the enquiry either.
    expect(await journeyPages(yes)).toHaveLength(2);
    expect(await journeyPages(no)).toEqual([]);
    expect(await journeyPages(unasked)).toEqual([]);
  });

  it("reports sources with won jobs, per business only", async () => {
    await k.feature(A, "attribution");
    await k.feature(B, "attribution");
    const won = await enquire({ email: "w@lead.example", journey: { referrer: "https://www.google.com/", pages: [] } });
    await enquire({ email: "x@lead.example", journey: { referrer: "https://www.google.com/", pages: [] } });
    await enquire({ email: "y@lead.example", journey: { pages: [] } });
    await enquire({ email: "z@lead.example", journey: { referrer: "https://www.facebook.com/", pages: [] } }, "pk_feat_tenant_b");
    await k.drain();
    await k.h.owner.query("UPDATE enquiries SET status = 'won', value = 42000 WHERE id = $1", [won]);
    const a = SourcesReport.parse(await (await k.dash("/attribution/sources?days=30")).json());
    expect(a).toEqual({
      days: 30,
      total: 3,
      sources: [
        { source: "google", medium: "organic", label: "Google search", enquiries: 2, won: 1, wonValue: 42000 },
        { source: "direct", medium: "none", label: "Direct (typed the address or a bookmark)", enquiries: 1, won: 0, wonValue: 0 },
      ],
    });
    const b = SourcesReport.parse(await (await k.dash("/attribution/sources", { org: "org_test_b" })).json());
    expect(b.sources.map((s) => s.source)).toEqual(["facebook"]);
    expect((await k.dash(`/attribution/enquiries/${won}`, { org: "org_test_b" })).status).toBe(404);
  });

  it("monthly report: only in the window, only for businesses with the feature on, once per month", async () => {
    await k.feature(A, "attribution");
    await k.h.owner.query(
      `INSERT INTO enquiries (tenant_id, site_id, project, project_label, name, email, status, value, consent_text, consented_at, created_at, contacted_at)
       VALUES ($1,$2,'kitchen','Kitchen','Nov Lead','nov@lead.example','won',30000,'I agree.',now(),'2026-11-10T02:00:00Z','2026-11-10T03:00:00Z'),
              ($1,$2,'kitchen','Kitchen','Oct Lead','oct@lead.example','lost',null,'I agree.',now(),'2026-10-10T02:00:00Z',null)`,
      [A.tenantId, A.siteId],
    );
    const f = featureFetch();
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-30T21:45:00Z") }); // 7:45 am on 1 December
    await k.cron();
    expect(k.h.queue).toEqual([]);
    vi.setSystemTime(new Date("2026-11-30T22:15:00Z")); // 8:15 am: in the window, but not the hourly look (D45)
    await k.cron();
    expect(k.h.queue).toEqual([]);
    vi.setSystemTime(new Date("2026-11-30T23:00:00Z")); // 9:00 am
    await k.cron();
    expect(k.h.queue).toEqual([{ type: "email.monthly_report", tenantId: A.tenantId, period: "2026-11", kind: "scheduled" }]);
    const job = k.h.queue[0]!;
    expect((await k.drain()).retried).toEqual([]);
    const mail = f.emails();
    expect(mail).toHaveLength(1);
    expect(mail[0]).toMatchObject({ to: ["owner@alpha.example"], subject: "What your website did for you in November 2026" });
    expect(mail[0]!.text).toContain("Enquiries: 1");
    expect(mail[0]!.text).toContain("Replied to: 1 of 1");
    expect(mail[0]!.text).toContain("Average time to first reply: 1 h");
    expect(mail[0]!.text).toContain("Jobs won: 1 worth $30,000");
    expect(mail[0]!.text).not.toContain("lead.example"); // no contact details in the report
    // Next tick: not due. A duplicate job: no second email.
    await k.cron();
    expect(k.h.queue).toEqual([]);
    k.h.queue.push(job);
    await k.drain();
    expect(f.emails()).toHaveLength(1);
    expect((await k.h.owner.query("SELECT tenant_id, period, kind FROM monthly_reports")).rows).toEqual([{ tenant_id: A.tenantId, period: "2026-11", kind: "scheduled" }]);
  });

  it("monthly report: a failed send is retried and then sent once; switched off in between sends nothing", async () => {
    await k.feature(A, "attribution");
    vi.spyOn(console, "error").mockImplementation(() => {});
    featureFetch({ resend: 500 });
    const job = { type: "email.monthly_report", tenantId: A.tenantId, period: "2026-11", kind: "scheduled" } as const;
    k.h.queue.push(job);
    expect((await k.drain()).retried).toEqual(["email.monthly_report"]);
    expect((await k.h.owner.query("SELECT 1 FROM monthly_reports")).rowCount).toBe(0);
    await k.feature(A, "attribution", false);
    const f = featureFetch();
    k.h.queue.push(job);
    expect(await k.drain()).toEqual({ acked: ["email.monthly_report"], retried: [] });
    expect(f.emails()).toHaveLength(0);
    await k.feature(A, "attribution");
    k.h.queue.push(job);
    await k.drain();
    expect(f.emails()).toHaveLength(1);
  });

  it("operator 'send now' queues this month's report, only when the feature is on, operators only", async () => {
    const off = await k.op(`/tenants/${A.tenantId}/monthly-report`, { method: "POST", body: {} });
    expect(off.status).toBe(409);
    expect(await off.json()).toEqual({ error: "feature_off", feature: "attribution" });
    expect(k.h.queue).toEqual([]);
    await k.feature(A, "attribution");
    expect((await k.op(`/tenants/${A.tenantId}/monthly-report`, { method: "POST", body: {}, tok: { sub: "user_business_admin", org: "org_test_a" } })).status).toBe(403);
    expect((await k.op(`/tenants/99999999-9999-4999-8999-999999999999/monthly-report`, { method: "POST", body: {} })).status).toBe(404);
    await enquire();
    await k.drain();
    const f = featureFetch();
    const res = await k.op(`/tenants/${A.tenantId}/monthly-report`, { method: "POST", body: {} });
    expect(res.status).toBe(202);
    const period = MonthlyReportQueued.parse(await res.json()).period;
    expect(period).toBe(currentPeriod(new Date()));
    await k.drain();
    expect(f.emails()).toHaveLength(1);
    expect(f.emails()[0]!.subject).toMatch(/so far$/);
    expect(f.emails()[0]!.text).toContain("Enquiries: 1");
    // Manual reports do not use up the scheduled one, and can be sent again.
    await k.op(`/tenants/${A.tenantId}/monthly-report`, { method: "POST", body: {} });
    await k.drain();
    expect(f.emails()).toHaveLength(2);
    expect((await k.h.owner.query("SELECT kind FROM monthly_reports")).rows).toEqual([{ kind: "manual" }, { kind: "manual" }]);
    // Each accepted press is in the operator audit log; the refused ones (feature off, not an operator, no such tenant) are not.
    const audit = (await k.h.owner.query("SELECT actor, tenant_id, detail FROM operator_audit WHERE action = 'monthly_report'")).rows;
    expect(audit).toEqual([
      { actor: OPERATOR, tenant_id: A.tenantId, detail: { period } },
      { actor: OPERATOR, tenant_id: A.tenantId, detail: { period } },
    ]);
  });
});
