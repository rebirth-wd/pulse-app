/**
 * Dashboard API (Phase 6) through the Hono app against real Postgres as pulse_app. Clerk is replaced by a
 * local RSA issuer (src/test/clerk.ts): no network, no real orgs. Proves the tenant comes only from the
 * verified token's org, and that org A can never read or change tenant B's data.
 */
import { generateKeyPair, SignJWT } from "jose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DashboardEnquiry, DashboardMe, DashboardSummary, EnquiryList } from "@rebirth-wd/shared";
import { createApp } from "./app";
import { issuerFromPublishableKey } from "./lib/auth";
import { modules } from "./registry";
import { DASHBOARD_ORIGIN, TEST_CLERK_ISSUER, TEST_CLERK_PK, testIssuer, type TokenOpts } from "./test/clerk";
import { demoSite, harness, provisionSite, serverUrl, type Harness } from "./test/harness";

describe("issuerFromPublishableKey", () => {
  it("decodes the Frontend API host from a publishable key", () => {
    expect(issuerFromPublishableKey(TEST_CLERK_PK)).toBe(TEST_CLERK_ISSUER);
    expect(issuerFromPublishableKey("pk_test_dW5jb21tb24tY3JhbmUtNDc5NC5jbGVyay5hY2NvdW50cy5kZXYk")).toBe("https://uncommon-crane-4794.clerk.accounts.dev");
    expect(() => issuerFromPublishableKey("sk_test_abc")).toThrow();
    expect(() => issuerFromPublishableKey(`pk_test_${btoa("evil.example/path$")}`)).toThrow();
  });
});

describe.skipIf(!serverUrl)("dashboard API (real Postgres, local Clerk stand-in)", () => {
  let h: Harness;
  let app: ReturnType<typeof createApp>;
  let issuer: Awaited<ReturnType<typeof testIssuer>>;
  let A: { tenantId: string; siteId: string };
  let B: { tenantId: string; siteId: string };
  let leadA: string;
  let leadB: string;

  const call = async (path: string, opts: { method?: string; body?: unknown; token?: string | null; tok?: TokenOpts; origin?: string } = {}) => {
    const token = opts.token === undefined ? await issuer.token(opts.tok) : opts.token;
    const headers: Record<string, string> = { origin: opts.origin ?? DASHBOARD_ORIGIN };
    if (token) headers.authorization = `Bearer ${token}`;
    if (opts.body !== undefined) headers["content-type"] = "application/json";
    return app.request(`/v1/dashboard${path}`, { method: opts.method ?? "GET", headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) }, h.env);
  };

  const insertLead = async (t: { tenantId: string; siteId: string }, name: string, over: Record<string, unknown> = {}) => {
    const v = { status: "new", suburb: "Paddington", value: null, estimate_min: 35000, estimate_max: 90000, created_at: new Date(), ...over };
    const { rows } = await h.owner.query<{ id: string }>(
      `INSERT INTO enquiries (tenant_id, site_id, project, project_label, name, email, suburb, status, value, estimate_min, estimate_max, consent_text, consented_at, created_at, journey)
       VALUES ($1,$2,'kitchen','Kitchen',$3,$4,$5,$6,$7,$8,$9,'I agree.',now(),$10,'{"landing":"/","pages":[]}') RETURNING id`,
      [t.tenantId, t.siteId, name, `${name.replace(/\W/g, "").toLowerCase()}@lead.example`, v.suburb, v.status, v.value, v.estimate_min, v.estimate_max, v.created_at],
    );
    return rows[0]!.id;
  };

  beforeAll(async () => {
    h = await harness("pulse_test_dashboard");
    issuer = await testIssuer();
    Object.assign(h.env, { CLERK_PUBLISHABLE_KEY: TEST_CLERK_PK, CLERK_JWT_KEY: issuer.pem, DASHBOARD_ORIGINS: `${DASHBOARD_ORIGIN}, https://dash.pulse.example` });
    app = createApp(modules, h.deps);
  });
  afterAll(() => h?.close());
  beforeEach(async () => {
    await h.reset();
    A = await provisionSite(h.owner, { ...demoSite("pk_dash_tenant_a"), tenant: { name: "Alpha Kitchens", notifyEmail: "a@a.example", clerkOrgId: "org_test_a" } });
    B = await provisionSite(h.owner, { ...demoSite("pk_dash_tenant_b"), tenant: { name: "Bravo Baths", notifyEmail: "b@b.example", clerkOrgId: "org_test_b" } });
    leadA = await insertLead(A, "Alice A");
    leadB = await insertLead(B, "Bob B");
  });

  describe("authentication", () => {
    it("rejects missing, malformed and forged tokens with 401", async () => {
      expect((await call("/me", { token: null })).status).toBe(401);
      expect((await call("/me", { token: "not.a.jwt" })).status).toBe(401);
      const other = await generateKeyPair("RS256");
      expect((await call("/me", { tok: { key: other.privateKey } })).status).toBe(401);
      const hs = await new SignJWT({ azp: DASHBOARD_ORIGIN, o: { id: "org_test_a", rol: "admin" } })
        .setProtectedHeader({ alg: "HS256" })
        .setSubject("user_x")
        .setIssuer(TEST_CLERK_ISSUER)
        .setExpirationTime("1m")
        .sign(new TextEncoder().encode("guessable-secret-guessable-secret"));
      expect((await call("/me", { token: hs })).status).toBe(401);
      const res = await call("/me", { token: null });
      expect(res.headers.get("www-authenticate")).toMatch(/Bearer/);
    });

    it("rejects expired tokens, a foreign issuer and an unknown or missing azp", async () => {
      expect((await call("/me", { tok: { expiresIn: -60 } })).status).toBe(401);
      expect((await call("/me", { tok: { iss: "https://evil.clerk.accounts.dev" } })).status).toBe(401);
      expect((await call("/me", { tok: { azp: "https://evil.example" } })).status).toBe(401);
      expect((await call("/me", { tok: { azp: null } })).status).toBe(401);
    });

    it("needs an active org that is linked to a tenant", async () => {
      const none = await call("/me", { tok: { org: null } });
      expect(none.status).toBe(403);
      expect(await none.json()).toEqual({ error: "org_required" });
      expect((await call("/me", { tok: { sts: "pending" } })).status).toBe(403);
      const unlinked = await call("/me", { tok: { org: "org_not_in_pulse" } });
      expect(unlinked.status).toBe(403);
      expect(await unlinked.json()).toEqual({ error: "org_not_linked", orgId: "org_not_in_pulse" });
    });

    it("accepts v1 claims too", async () => {
      const res = await call("/me", { tok: { v1: true, role: "member" } });
      expect(res.status).toBe(200);
      expect(DashboardMe.parse(await res.json()).role).toBe("member");
    });

    it("answers CORS preflight for dashboard origins only, and never caches responses", async () => {
      const ok = await app.request("/v1/dashboard/enquiries/x", { method: "OPTIONS", headers: { origin: "https://dash.pulse.example", "access-control-request-method": "PATCH" } }, h.env);
      expect(ok.status).toBe(204);
      expect(ok.headers.get("access-control-allow-origin")).toBe("https://dash.pulse.example");
      expect(ok.headers.get("access-control-allow-headers")).toContain("authorization");
      const bad = await app.request("/v1/dashboard/me", { method: "OPTIONS", headers: { origin: "https://evil.example" } }, h.env);
      expect(bad.headers.get("access-control-allow-origin")).toBeNull();
      const me = await call("/me");
      expect(me.headers.get("access-control-allow-origin")).toBe(DASHBOARD_ORIGIN);
      expect(me.headers.get("cache-control")).toBe("private, no-store");
    });
  });

  describe("tenant isolation (org A vs tenant B)", () => {
    it("/me returns only the token org's tenant and sites", async () => {
      const me = DashboardMe.parse(await (await call("/me")).json());
      expect(me.tenant).toEqual({ id: A.tenantId, name: "Alpha Kitchens", hasNotifyEmail: true });
      expect(me.role).toBe("admin");
      expect(me.sites.map((s) => [s.id, s.keys])).toEqual([[A.siteId, ["pk_dash_tenant_a"]]]);
    });

    it("lists only own leads; B's lead is 404 for read, update and notes", async () => {
      const list = EnquiryList.parse(await (await call("/enquiries?view=all")).json());
      expect(list.items.map((e) => e.name)).toEqual(["Alice A"]);
      expect((await call(`/enquiries/${leadB}`)).status).toBe(404);
      expect((await call(`/enquiries/${leadB}`, { method: "PATCH", body: { status: "won", value: 1 } })).status).toBe(404);
      expect((await call(`/enquiries/${leadB}/notes`, { method: "POST", body: { body: "sneaky" } })).status).toBe(404);
      const { rows } = await h.owner.query("SELECT status, value FROM enquiries WHERE id = $1", [leadB]);
      expect(rows[0]).toEqual({ status: "new", value: null });
      expect((await h.owner.query("SELECT 1 FROM enquiry_notes")).rowCount).toBe(0);
    });

    it("a request body or query cannot pick the tenant", async () => {
      const res = await call(`/enquiries?view=all&tenantId=${B.tenantId}&tenant_id=${B.tenantId}`);
      expect(EnquiryList.parse(await res.json()).items.map((e) => e.name)).toEqual(["Alice A"]);
      const patch = await call(`/enquiries/${leadA}`, { method: "PATCH", body: { status: "contacted", tenantId: B.tenantId } });
      expect(patch.status).toBe(200);
      const { rows } = await h.owner.query("SELECT tenant_id FROM enquiries WHERE id = $1", [leadA]);
      expect(rows[0].tenant_id).toBe(A.tenantId);
    });

    it("cannot edit B's site form; members cannot edit their own", async () => {
      const cfg = { projects: [{ value: "bath", label: "Bathroom", priceMin: 20000, priceMax: 40000 }], budgets: [], timings: [] };
      expect((await call(`/sites/${B.siteId}/form-config`, { method: "PUT", body: cfg })).status).toBe(404);
      expect((await call(`/sites/${A.siteId}/form-config`, { method: "PUT", body: cfg, tok: { role: "member" } })).status).toBe(403);
      const { rows } = await h.owner.query("SELECT form_config FROM sites WHERE id = $1", [B.siteId]);
      expect(rows[0].form_config.projects[0].value).toBe("kitchen");
    });
  });

  describe("inbox", () => {
    it("filters by view, searches, and pages with a cursor", async () => {
      const base = Date.now() - 60_000;
      for (let i = 0; i < 4; i++) await insertLead(A, `Page ${i}`, { created_at: new Date(base + i * 1000), status: i % 2 ? "quoted" : "won", suburb: i === 3 ? "Bulimba" : "Ascot" });
      const todo = EnquiryList.parse(await (await call("/enquiries")).json());
      expect(todo.items.map((e) => e.name)).toEqual(["Alice A", "Page 3", "Page 1"]);
      const won = EnquiryList.parse(await (await call("/enquiries?view=won")).json());
      expect(won.items.map((e) => e.name)).toEqual(["Page 2", "Page 0"]);
      const q = EnquiryList.parse(await (await call("/enquiries?view=all&q=bulimba")).json());
      expect(q.items.map((e) => e.name)).toEqual(["Page 3"]);
      const p1 = EnquiryList.parse(await (await call("/enquiries?view=all&limit=2")).json());
      expect(p1.items.map((e) => e.name)).toEqual(["Alice A", "Page 3"]);
      const p2 = EnquiryList.parse(await (await call(`/enquiries?view=all&limit=2&cursor=${p1.nextCursor}`)).json());
      expect(p2.items.map((e) => e.name)).toEqual(["Page 2", "Page 1"]);
      const p3 = EnquiryList.parse(await (await call(`/enquiries?view=all&limit=2&cursor=${p2.nextCursor}`)).json());
      expect(p3).toEqual({ items: [expect.objectContaining({ name: "Page 0" })], nextCursor: null });
      expect((await call("/enquiries?cursor=garbage")).status).toBe(422);
      expect((await call("/enquiries?view=nope")).status).toBe(422);
    });

    it("sales pitches stay out of every lead view and the Today tiles; the business can move one either way (D63)", async () => {
      const pitch = await insertLead(A, "Pat Pitch", { status: "sales", estimate_min: null, estimate_max: null, created_at: new Date(Date.now() - 30 * 3600_000) });
      const names = async (view: string) => EnquiryList.parse(await (await call(`/enquiries?view=${view}`)).json()).items.map((e) => e.name);
      expect(await names("todo")).toEqual(["Alice A"]);
      expect(await names("all")).toEqual(["Alice A"]);
      expect(await names("sales")).toEqual(["Pat Pitch"]);
      expect(EnquiryList.parse(await (await call("/enquiries?view=sales")).json()).items[0]).toMatchObject({ status: "sales", overdue: false });
      expect(DashboardSummary.parse(await (await call("/summary")).json())).toMatchObject({ newCount: 1, overdueCount: 0, openCount: 1 });
      // Marking a real lead as a sales pitch is not a reply, so it gets no "contacted" time.
      const marked = DashboardEnquiry.parse(await (await call(`/enquiries/${leadA}`, { method: "PATCH", body: { status: "sales" } })).json());
      expect(marked).toMatchObject({ status: "sales", contactedAt: null });
      // A pitch that turns out to be a customer goes back to New.
      const back = DashboardEnquiry.parse(await (await call(`/enquiries/${pitch}`, { method: "PATCH", body: { status: "new" } })).json());
      expect(back.status).toBe("new");
      expect(await names("todo")).toEqual(["Pat Pitch"]);
      expect(await names("sales")).toEqual(["Alice A"]);
    });

    it("flags overdue leads and sums the Today tiles", async () => {
      await insertLead(A, "Old Olive", { created_at: new Date(Date.now() - 25 * 3600_000) });
      await insertLead(A, "Quoted Quinn", { status: "quoted", value: 50000 });
      const list = EnquiryList.parse(await (await call("/enquiries")).json());
      expect(Object.fromEntries(list.items.map((e) => [e.name, e.overdue]))).toEqual({ "Alice A": false, "Quoted Quinn": false, "Old Olive": true });
      const s = DashboardSummary.parse(await (await call("/summary")).json());
      expect(s).toEqual({ newCount: 2, overdueCount: 1, openCount: 3, pipelineValue: 62500 + 62500 + 50000 });
    });

    it("updates status and value, validates input, and returns detail with notes and journey", async () => {
      const bad = await call(`/enquiries/${leadA}`, { method: "PATCH", body: { status: "maybe" } });
      expect(bad.status).toBe(422);
      expect((await call(`/enquiries/${leadA}`, { method: "PATCH", body: {} })).status).toBe(422);
      const res = await call(`/enquiries/${leadA}`, { method: "PATCH", body: { status: "quoted", value: 48000 } });
      const updated = DashboardEnquiry.parse(await res.json());
      expect(updated).toMatchObject({ status: "quoted", value: 48000 });
      expect(updated.contactedAt).not.toBeNull();
      expect((await call(`/enquiries/${leadA}/notes`, { method: "POST", body: { body: "  " } })).status).toBe(422);
      const note = await call(`/enquiries/${leadA}/notes`, { method: "POST", body: { body: "Site visit Tuesday 9am" }, tok: { sub: "user_amy" } });
      expect(note.status).toBe(201);
      const detail = await (await call(`/enquiries/${leadA}`)).json();
      expect(detail).toMatchObject({ consentText: "I agree.", journey: { landing: "/" }, notes: [{ authorId: "user_amy", body: "Site visit Tuesday 9am" }] });
      expect((await call("/enquiries/not-a-uuid")).status).toBe(404);
    });

    it("admins edit the site's form; the widget config serves it", async () => {
      const cfg = { projects: [{ value: "bath", label: "Bathroom", priceMin: 20000, priceMax: 40000 }], budgets: ["Under $30k"], timings: [], reassurance: "Most bathrooms take 3 weeks." };
      const bad = await call(`/sites/${A.siteId}/form-config`, { method: "PUT", body: { ...cfg, projects: [{ value: "bath", label: "Bathroom", priceMin: 9, priceMax: 1 }] } });
      expect(bad.status).toBe(422);
      expect(((await bad.json()) as { fields: unknown }).fields).toEqual({ "projects.0.priceMax": "The top of the range must be at least the bottom." });
      const ok = await call(`/sites/${A.siteId}/form-config`, { method: "PUT", body: cfg });
      expect(ok.status).toBe(200);
      expect(((await ok.json()) as { formConfig: unknown }).formConfig).toEqual(cfg);
      const widget = await app.request("/v1/widget/config?key=pk_dash_tenant_a", { headers: { origin: "https://calder.example" } }, h.env);
      expect(((await widget.json()) as { form: unknown }).form).toEqual(cfg);
    });
  });
});
