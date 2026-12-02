/**
 * Site config and config-driven site data (D67) through the Hono app against real Postgres as pulse_app. The
 * client website is a stand-in behind `fetch`: nothing leaves the machine.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DashboardMe, PublicSiteData, SiteConfigRefreshed, SiteEntry, SiteEntryList } from "@rebirth-wd/shared";
import { createApp } from "../../app";
import { modules } from "../../registry";
import { DASHBOARD_ORIGIN, TEST_CLERK_PK, testIssuer, type TokenOpts } from "../../test/clerk";
import { demoSite, harness, ORIGIN, provisionSite, serverUrl, type Harness } from "../../test/harness";

const CONFIG = {
  version: 1,
  features: ["enquiries", "analytics", "bookings"],
  collections: [
    {
      key: "blog",
      label: { one: "Blog post", many: "Blog" },
      order: "newest",
      fields: [
        { key: "title", label: "Title", type: "text", required: true },
        { key: "body", label: "Body", type: "markdown" },
      ],
    },
    { key: "team", label: { one: "Person", many: "Team" }, max: 2, fields: [{ key: "name", label: "Name", type: "text", required: true }] },
  ],
  slots: [
    { key: "phone", label: "Phone", type: "phone" },
    { key: "banner", label: "Banner message", type: "text" },
  ],
};

/** A website that serves `body` at /pulse.config.json. Any other address fails the test. */
function site(body: unknown, init: ResponseInit = {}) {
  const calls: Array<{ url: string; redirect?: string }> = [];
  const impl = async (input: string | URL | Request, req?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    calls.push({ url, redirect: req?.redirect });
    if (url !== `${ORIGIN}/pulse.config.json`) throw new Error(`unexpected fetch ${url}`);
    return new Response(typeof body === "string" ? body : JSON.stringify(body), init);
  };
  return { calls, impl: impl as typeof fetch };
}

describe.skipIf(!serverUrl)("site config and site data (real Postgres, stand-in website)", () => {
  let h: Harness;
  let app: ReturnType<typeof createApp>;
  let issuer: Awaited<ReturnType<typeof testIssuer>>;
  let A: { tenantId: string; siteId: string };
  let B: { tenantId: string; siteId: string };
  const KEY_A = "pk_sitedata_tenant_a";
  const KEY_B = "pk_sitedata_tenant_b";
  const orgB: TokenOpts = { org: "org_test_b" };
  const member: TokenOpts = { role: "member" };

  const call = async (path: string, opts: { method?: string; body?: unknown; tok?: TokenOpts } = {}) => {
    const headers: Record<string, string> = { origin: DASHBOARD_ORIGIN, authorization: `Bearer ${await issuer.token(opts.tok)}` };
    if (opts.body !== undefined) headers["content-type"] = "application/json";
    return app.request(`/v1/dashboard${path}`, { method: opts.method ?? "GET", headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) }, h.env);
  };
  const pub = (key: string) => app.request(`/v1/site-data?key=${key}`, {}, h.env);
  const ping = (key: string) => app.request(`/v1/site-config/refresh?key=${key}`, { method: "POST" }, h.env);
  const sync = async (config: unknown = CONFIG, key = KEY_A) => {
    vi.stubGlobal("fetch", site(config).impl);
    const res = await ping(key);
    vi.unstubAllGlobals();
    return res;
  };
  const add = async (collection: string, values: Record<string, unknown>, status = "published", tok?: TokenOpts) => {
    const res = await call(`/sites/${A.siteId}/collections/${collection}/entries`, { method: "POST", body: { values, status }, tok });
    expect(res.status).toBe(201);
    return SiteEntry.parse(await res.json());
  };
  const entries = async (collection: string) => SiteEntryList.parse(await (await call(`/sites/${A.siteId}/collections/${collection}/entries`)).json());

  beforeAll(async () => {
    h = await harness("pulse_test_api_site_data");
    issuer = await testIssuer();
    Object.assign(h.env, { CLERK_PUBLISHABLE_KEY: TEST_CLERK_PK, CLERK_JWT_KEY: issuer.pem, DASHBOARD_ORIGINS: DASHBOARD_ORIGIN });
    app = createApp(modules, h.deps);
  });
  afterAll(() => h?.close());
  afterEach(() => vi.unstubAllGlobals());
  beforeEach(async () => {
    await h.reset();
    // Provisioned tenants are Managed: every module on.
    A = await provisionSite(h.owner, { ...demoSite(KEY_A), tenant: { name: "Alpha Kitchens", notifyEmail: "a@a.example", clerkOrgId: "org_test_a" } });
    B = await provisionSite(h.owner, { ...demoSite(KEY_B), tenant: { name: "Bravo Baths", notifyEmail: "b@b.example", clerkOrgId: "org_test_b" } });
  });

  describe("sync", () => {
    it("reads the config from the website and hands it to the dashboard", async () => {
      const before = DashboardMe.parse(await (await call("/me")).json());
      expect(before.sites[0]!.siteConfig).toEqual({ config: null, syncedAt: null, error: null });
      const res = await sync();
      expect(res.status).toBe(200);
      expect(SiteConfigRefreshed.parse(await res.json())).toEqual({ status: "synced", version: 1, collections: 2, slots: 2, features: ["enquiries", "analytics", "bookings"] });
      const me = DashboardMe.parse(await (await call("/me")).json());
      expect(me.sites[0]!.siteConfig).toMatchObject({ error: null, config: { collections: [{ key: "blog", order: "newest" }, { key: "team", order: "manual" }], slots: [{ key: "phone" }, { key: "banner" }] } });
      expect(me.sites[0]!.siteConfig!.syncedAt).not.toBeNull();
      // The other business is untouched.
      expect(DashboardMe.parse(await (await call("/me", { tok: orgB })).json()).sites[0]!.siteConfig!.config).toBeNull();
    });
    it("keeps the last good config when a later read fails, and says why", async () => {
      await sync();
      const bad = await sync({ version: 1, slots: [{ key: "a", label: "A", type: "select" }] });
      expect(bad.status).toBe(422);
      expect(await bad.json()).toMatchObject({ error: "config_invalid", problems: { "slots.0.options": "A select field needs its choices." } });
      const state = DashboardMe.parse(await (await call("/me")).json()).sites[0]!.siteConfig!;
      expect(state.config?.collections).toHaveLength(2);
      expect(state.error).toBe("/pulse.config.json has a problem at slots.0.options: A select field needs its choices.");
      // A good read clears the message.
      await sync();
      expect(DashboardMe.parse(await (await call("/me")).json()).sites[0]!.siteConfig!.error).toBeNull();
    });
    it("refuses a bad or unknown key without fetching anything", async () => {
      const web = site(CONFIG);
      vi.stubGlobal("fetch", web.impl);
      expect((await ping("nope")).status).toBe(400);
      expect((await ping("pk_nobody_has_this_key")).status).toBe(404);
      expect(web.calls).toEqual([]);
    });
    it("is rate limited before the database is opened", async () => {
      const connect = vi.fn(h.deps.connect);
      const limited = createApp(modules, { connect });
      const res = await limited.request(`/v1/site-config/refresh?key=${KEY_A}`, { method: "POST" }, { ...h.env, SITE_CONFIG_LIMITER: { limit: async () => ({ success: false }) } as unknown as RateLimit });
      expect(res.status).toBe(429);
      expect(connect).not.toHaveBeenCalled();
    });
    it("an org admin can ask from the dashboard; a member or another business cannot", async () => {
      vi.stubGlobal("fetch", site(CONFIG).impl);
      expect((await call(`/sites/${A.siteId}/config/refresh`, { method: "POST", tok: member })).status).toBe(403);
      expect((await call(`/sites/${A.siteId}/config/refresh`, { method: "POST", tok: orgB })).status).toBe(404);
      const res = await call(`/sites/${A.siteId}/config/refresh`, { method: "POST" });
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ status: "synced", collections: 2 });
    });
  });

  describe("entries", () => {
    beforeEach(async () => {
      expect((await sync()).status).toBe(200);
    });
    it("stores only the fields the site declared, and explains what is wrong", async () => {
      const post = await add("blog", { title: "  Summer hours ", body: "We open at **7**.", secret: "x" }, "draft");
      expect(post).toMatchObject({ collection: "blog", status: "draft", publishedAt: null, values: { title: "Summer hours", body: "We open at **7**." } });
      const stored = await h.owner.query("SELECT values FROM site_entries WHERE id = $1", [post.id]);
      expect(stored.rows[0].values).toEqual({ title: "Summer hours", body: "We open at **7**." });
      const bad = await call(`/sites/${A.siteId}/collections/blog/entries`, { method: "POST", body: { values: { body: 7 } } });
      expect(bad.status).toBe(422);
      expect(await bad.json()).toEqual({ error: "validation", fields: { title: "Add title.", body: "Enter some text." } });
      expect((await call(`/sites/${A.siteId}/collections/shop/entries`, { method: "POST", body: { values: { title: "x" } } })).status).toBe(404);
      expect((await call(`/sites/${A.siteId}/collections/shop/entries`)).status).toBe(404);
    });
    it("edits, publishes, orders and deletes", async () => {
      const sam = await add("team", { name: "Sam" });
      const kim = await add("team", { name: "Kim" }, "draft");
      expect((await entries("team")).items.map((e) => e.values.name)).toEqual(["Sam", "Kim"]);
      expect((await entries("team")).max).toBe(2);
      expect((await call(`/sites/${A.siteId}/collections/team/entries`, { method: "POST", body: { values: { name: "Lee" } } })).status).toBe(409);
      expect((await call(`/sites/${A.siteId}/entries/${kim.id}/move`, { method: "POST", body: { direction: "up" } })).status).toBe(204);
      expect((await entries("team")).items.map((e) => e.values.name)).toEqual(["Kim", "Sam"]);
      const patched = await call(`/sites/${A.siteId}/entries/${kim.id}`, { method: "PATCH", body: { values: { name: "Kim Lee" }, status: "published" } });
      expect(SiteEntry.parse(await patched.json())).toMatchObject({ status: "published", values: { name: "Kim Lee" } });
      expect((await call(`/sites/${A.siteId}/entries/${kim.id}`, { method: "PATCH", body: { values: { name: "" } } })).status).toBe(422);
      expect((await call(`/sites/${A.siteId}/entries/${kim.id}`, { method: "PATCH", body: {} })).status).toBe(422);
      expect((await call(`/sites/${A.siteId}/entries/${sam.id}`, { method: "DELETE" })).status).toBe(204);
      expect((await call(`/sites/${A.siteId}/entries/${sam.id}`, { method: "DELETE" })).status).toBe(404);
      expect((await entries("team")).items.map((e) => e.values.name)).toEqual(["Kim Lee"]);
    });
    it("a required field added to the config later must be filled in before publishing", async () => {
      const post = await add("blog", { title: "Old post" }, "draft");
      const stricter = structuredClone(CONFIG);
      stricter.collections[0]!.fields[1] = { key: "body", label: "Body", type: "markdown", required: true } as never;
      await sync(stricter);
      const res = await call(`/sites/${A.siteId}/entries/${post.id}`, { method: "PATCH", body: { status: "published" } });
      expect(res.status).toBe(422);
      expect(await res.json()).toEqual({ error: "validation", fields: { body: "Add body." } });
    });
    it("another business cannot read, change, move or delete them", async () => {
      const post = await add("blog", { title: "Ours" });
      await sync(CONFIG, KEY_B);
      for (const siteId of [A.siteId, B.siteId]) {
        expect((await call(`/sites/${siteId}/entries/${post.id}`, { method: "PATCH", body: { values: { title: "Theirs" } }, tok: orgB })).status).toBe(404);
        expect((await call(`/sites/${siteId}/entries/${post.id}/move`, { method: "POST", body: { direction: "up" }, tok: orgB })).status).toBe(404);
        expect((await call(`/sites/${siteId}/entries/${post.id}`, { method: "DELETE", tok: orgB })).status).toBe(404);
      }
      expect((await call(`/sites/${A.siteId}/collections/blog/entries`, { tok: orgB })).status).toBe(404);
      expect((await call(`/sites/${A.siteId}/collections/blog/entries`, { method: "POST", body: { values: { title: "x" } }, tok: orgB })).status).toBe(404);
      expect((await entries("blog")).items.map((e) => e.values.title)).toEqual(["Ours"]);
    });
    it("is part of the content module: a plan without it gets 402", async () => {
      await h.owner.query("UPDATE subscriptions SET plan = 'leads' WHERE tenant_id = $1", [A.tenantId]);
      const res = await call(`/sites/${A.siteId}/collections/blog/entries`);
      expect(res.status).toBe(402);
      expect(await res.json()).toEqual({ error: "module_locked", module: "content" });
      expect((await call(`/sites/${A.siteId}/slots`)).status).toBe(402);
      expect((await pub(KEY_A)).status).toBe(402);
    });
  });

  describe("slots", () => {
    beforeEach(async () => {
      expect((await sync()).status).toBe(200);
    });
    it("saves the ones sent, leaves the others, and checks each against its type", async () => {
      expect(await (await call(`/sites/${A.siteId}/slots`)).json()).toEqual({ values: { phone: null, banner: null } });
      const saved = await call(`/sites/${A.siteId}/slots`, { method: "PUT", body: { values: { phone: "07 5550 1234", banner: "Closed Monday", other: "x" } } });
      expect(await saved.json()).toEqual({ values: { phone: "07 5550 1234", banner: "Closed Monday" } });
      expect(await (await call(`/sites/${A.siteId}/slots`, { method: "PUT", body: { values: { banner: "" } } })).json()).toEqual({ values: { phone: "07 5550 1234", banner: null } });
      const bad = await call(`/sites/${A.siteId}/slots`, { method: "PUT", body: { values: { phone: "call me" } } });
      expect(bad.status).toBe(422);
      expect(await bad.json()).toEqual({ error: "validation", fields: { phone: "Enter a phone number." } });
      expect((await call(`/sites/${A.siteId}/slots`, { method: "PUT", body: { values: { phone: "x" } }, tok: orgB })).status).toBe(404);
      expect((await call(`/sites/${B.siteId}/slots`, { tok: orgB })).status).toBe(404); // B's site has no config yet
    });
  });

  describe("what the website reads", () => {
    it("gets slots and published entries only, in the collection's order, with no ids", async () => {
      await sync();
      await add("blog", { title: "First" });
      await new Promise((r) => setTimeout(r, 15));
      await add("blog", { title: "Second", body: "Hello" });
      await add("blog", { title: "Draft" }, "draft");
      await add("team", { name: "Sam" });
      await call(`/sites/${A.siteId}/slots`, { method: "PUT", body: { values: { phone: "07 5550 1234" } } });
      const res = await pub(KEY_A);
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("public, max-age=300");
      expect(res.headers.get("access-control-allow-origin")).toBe("*");
      const data = PublicSiteData.parse(await res.json());
      expect(data.slots).toEqual({ phone: "07 5550 1234", banner: null });
      expect(data.collections.blog!.map((e) => e.values)).toEqual([
        { title: "Second", body: "Hello" },
        { title: "First", body: null },
      ]);
      expect(data.collections.team!.map((e) => e.values)).toEqual([{ name: "Sam" }]);
      expect(JSON.stringify(data)).not.toMatch(/"id"|tenant|draft/i);
    });
    it("stops returning a collection or field the site dropped from its config, and keeps the data", async () => {
      await sync();
      await add("blog", { title: "Post", body: "Hello" });
      await add("team", { name: "Sam" });
      await sync({ version: 1, collections: [{ key: "blog", label: { one: "Post", many: "Blog" }, fields: [{ key: "title", label: "Title", type: "text" }] }] });
      expect(PublicSiteData.parse(await (await pub(KEY_A)).json())).toEqual({ slots: {}, collections: { blog: [{ values: { title: "Post" }, publishedAt: expect.any(String) }] } });
      await sync();
      const back = PublicSiteData.parse(await (await pub(KEY_A)).json());
      expect(back.collections.blog![0]!.values).toEqual({ title: "Post", body: "Hello" });
      expect(back.collections.team).toHaveLength(1);
    });
    it("answers plainly for a bad key, an unknown site and a site without a config", async () => {
      expect((await pub("nope")).status).toBe(400);
      expect((await pub("pk_nobody_has_this_key")).status).toBe(404);
      const none = await pub(KEY_B);
      expect(none.status).toBe(404);
      expect(await none.json()).toEqual({ error: "no_site_config" });
    });
  });
});
