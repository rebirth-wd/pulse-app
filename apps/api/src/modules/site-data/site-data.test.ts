/**
 * Site config and config-driven site data (D67) through the Hono app against real Postgres as pulse_app. The
 * client website is a stand-in behind `fetch`: nothing leaves the machine.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DashboardMe, OperatorSiteConfigs, PublicSiteData, SiteConfigRefreshed, SiteEntry, SiteEntryList } from "@rebirth-wd/shared";
import { createApp } from "../../app";
import { modules } from "../../registry";
import { DASHBOARD_ORIGIN, TEST_CLERK_PK, testIssuer, type TokenOpts } from "../../test/clerk";
import { OPERATOR } from "../../test/features";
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

  describe("publish now (D70)", () => {
    const TARGETS = `${KEY_A}=acme/alpha-site:deploy.yml`;
    const publish = (siteId: string, tok?: TokenOpts) => call(`/sites/${siteId}/publish`, { method: "POST", tok });
    /** A stand-in GitHub. Any other address fails the test. */
    const github = (status = 204) => {
      const calls: string[] = [];
      vi.stubGlobal("fetch", (async (input: string | URL | Request) => {
        const url = String(input instanceof Request ? input.url : input);
        if (!url.startsWith("https://api.github.com/")) throw new Error(`unexpected fetch ${url}`);
        calls.push(url);
        return new Response(null, { status });
      }) as typeof fetch);
      return calls;
    };
    afterEach(() => {
      delete h.env.PUBLISH_TARGETS;
      delete h.env.PUBLISH_GITHUB_TOKEN;
    });

    it("is off, and says so on each site, until a target and the token both exist", async () => {
      const calls = github();
      expect(DashboardMe.parse(await (await call("/me")).json()).sites[0]!.publishNow).toBe(false);
      expect((await publish(A.siteId)).status).toBe(409);
      h.env.PUBLISH_TARGETS = TARGETS;
      const off = await publish(A.siteId);
      expect(off.status).toBe(409);
      expect(await off.json()).toEqual({ error: "publish_off" });
      expect(DashboardMe.parse(await (await call("/me")).json()).sites[0]!.publishNow).toBe(false);
      expect(calls).toEqual([]);
    });
    it("starts that site's own workflow for any member, and never another business's", async () => {
      Object.assign(h.env, { PUBLISH_TARGETS: TARGETS, PUBLISH_GITHUB_TOKEN: "test-token" });
      const calls = github();
      expect(DashboardMe.parse(await (await call("/me")).json()).sites[0]!.publishNow).toBe(true);
      const res = await publish(A.siteId, member);
      expect(res.status).toBe(202);
      expect(await res.json()).toEqual({ status: "started" });
      expect(calls).toEqual(["https://api.github.com/repos/acme/alpha-site/actions/workflows/deploy.yml/dispatches"]);
      // Business B has no target, and cannot publish A's site by naming it.
      expect(DashboardMe.parse(await (await call("/me", { tok: orgB })).json()).sites[0]!.publishNow).toBe(false);
      expect((await publish(B.siteId, orgB)).status).toBe(409);
      expect((await publish(A.siteId, orgB)).status).toBe(404);
      expect((await publish("not-a-site")).status).toBe(404);
      expect(calls).toHaveLength(1);
    });
    it("says so when GitHub refuses", async () => {
      Object.assign(h.env, { PUBLISH_TARGETS: TARGETS, PUBLISH_GITHUB_TOKEN: "test-token" });
      github(403);
      const res = await publish(A.siteId);
      expect(res.status).toBe(502);
      expect(await res.json()).toEqual({ error: "publish_failed" });
    });
  });

  describe("rich text and uploads (D73)", () => {
      const BLOG = {
        version: 1,
        collections: [
          {
            key: "blog",
            label: { one: "Blog post", many: "Blog" },
            order: "newest",
            fields: [
              { key: "title", label: "Title", type: "text", required: true },
              { key: "slug", label: "Address", type: "slug" },
              { key: "body", label: "Post", type: "richtext", required: true },
              { key: "cover", label: "Cover picture", type: "image" },
            ],
          },
        ],
      };
      const PNG = new Uint8Array([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68,
        82,
      ]);
      /** The parts of an R2 bucket the module uses: nothing is uploaded anywhere. */
      function fakeBucket() {
        const objects = new Map<
          string,
          { body: ArrayBuffer; tenantId?: string }
        >();
        const bucket = {
          async put(
            key: string,
            body: ArrayBuffer,
            opts?: { customMetadata?: Record<string, string> },
          ) {
            objects.set(key, {
              body,
              tenantId: opts?.customMetadata?.tenantId,
            });
            return {};
          },
          async get(key: string) {
            const o = objects.get(key);
            return o ? { body: new Blob([o.body]).stream() } : null;
          },
        };
        return { objects, bucket: bucket as unknown as R2Bucket };
      }
      const upload = async (
        siteId: string,
        bytes: Uint8Array,
        tok?: TokenOpts,
      ) =>
        app.request(
          `/v1/dashboard/sites/${siteId}/images`,
          {
            method: "POST",
            headers: {
              origin: DASHBOARD_ORIGIN,
              authorization: `Bearer ${await issuer.token(tok)}`,
              "content-type": "image/png",
            },
            body: bytes,
          },
          h.env,
        );
      afterEach(() => {
        delete h.env.CONTENT_BUCKET;
      });

      it("stores a post as a cleaned document and gives the website the same", async () => {
        await sync(BLOG);
        const body = {
          type: "doc",
          content: [
            {
              type: "paragraph",
              content: [
                {
                  type: "text",
                  text: "Hello <b>",
                  marks: [{ type: "bold" }, { type: "highlight" }],
                },
              ],
            },
            { type: "codeBlock", content: [{ type: "text", text: "dropped" }] },
          ],
        };
        const made = await add("blog", { title: "First", slug: "first", body });
        const cleaned = {
          type: "doc",
          content: [
            {
              type: "paragraph",
              content: [
                { type: "text", text: "Hello <b>", marks: [{ type: "bold" }] },
              ],
            },
          ],
        };
        expect(made.values).toMatchObject({
          title: "First",
          slug: "first",
          body: cleaned,
        });
        const out = PublicSiteData.parse(await (await pub(KEY_A)).json());
        expect(out.collections.blog?.[0]?.values).toMatchObject({
          slug: "first",
          body: cleaned,
        });
      });

      it("refuses an unsafe link, an empty required post and a bad slug", async () => {
        await sync(BLOG);
        const post = (values: Record<string, unknown>) =>
          call(`/sites/${A.siteId}/collections/blog/entries`, {
            method: "POST",
            body: { values },
          });
        const link = await post({
          title: "x",
          body: {
            type: "doc",
            content: [
              {
                type: "paragraph",
                content: [
                  {
                    type: "text",
                    text: "x",
                    marks: [
                      { type: "link", attrs: { href: "javascript:alert(1)" } },
                    ],
                  },
                ],
              },
            ],
          },
        });
        expect(link.status).toBe(422);
        expect(
          ((await link.json()) as { fields: Record<string, string> }).fields
            .body,
        ).toContain("A link must start with https://");
        const empty = await post({
          title: "x",
          slug: "Bad Slug",
          body: { type: "doc", content: [{ type: "paragraph" }] },
        });
        expect(await empty.json()).toEqual({
          error: "validation",
          fields: {
            slug: "Use lower-case letters, numbers and hyphens, like our-new-showroom.",
            body: "Add post.",
          },
        });
      });

      it("says uploads are off until storage exists", async () => {
        await sync(BLOG);
        const me = DashboardMe.parse(await (await call("/me")).json());
        expect(me.sites[0]?.uploads).toEqual({
          enabled: false,
          maxBytes: 5 * 1024 * 1024,
        });
        expect((await upload(A.siteId, PNG)).status).toBe(409);
        expect(
          (
            await app.request(
              "/v1/site-media/00000000-0000-4000-8000-000000000000.png",
              {},
              h.env,
            )
          ).status,
        ).toBe(404);
      });

      it("uploads an image for the business's own website and serves it publicly", async () => {
        await sync(BLOG);
        const r2 = fakeBucket();
        h.env.CONTENT_BUCKET = r2.bucket;
        expect(
          DashboardMe.parse(await (await call("/me")).json()).sites[0]?.uploads
            ?.enabled,
        ).toBe(true);
        const res = await upload(A.siteId, PNG);
        expect(res.status).toBe(201);
        const { url } = (await res.json()) as { url: string };
        expect(url).toMatch(
          /^https:\/\/api\.pulse\.example\/v1\/site-media\/[0-9a-f-]{36}\.png$/,
        );
        expect([...r2.objects.values()][0]?.tenantId).toBe(A.tenantId);
        const got = await app.request(new URL(url).pathname, {}, h.env);
        expect(got.status).toBe(200);
        expect(got.headers.get("content-type")).toBe("image/png");
        expect(got.headers.get("cache-control")).toContain("immutable");
        expect(new Uint8Array(await got.arrayBuffer())).toEqual(PNG);
        // The address goes straight into an image field.
        const made = await add("blog", {
          title: "With a cover",
          body: {
            type: "doc",
            content: [
              { type: "paragraph", content: [{ type: "text", text: "Hi" }] },
            ],
          },
          cover: { url, alt: "The showroom" },
        });
        expect(made.values.cover).toEqual({ url, alt: "The showroom" });
      });

      it("refuses what is not an image, another business's website and a site with no config", async () => {
        await sync(BLOG);
        const r2 = fakeBucket();
        h.env.CONTENT_BUCKET = r2.bucket;
        expect(
          (
            await upload(
              A.siteId,
              new TextEncoder().encode(
                "<svg xmlns='http://www.w3.org/2000/svg'/>",
              ),
            )
          ).status,
        ).toBe(415);
        expect((await upload(B.siteId, PNG)).status).toBe(404);
        expect((await upload(B.siteId, PNG, orgB)).status).toBe(404);
        expect((await upload("nope", PNG)).status).toBe(404);
        expect(r2.objects.size).toBe(0);
      });
    });

    describe("operator view (D70)", () => {
    beforeAll(() => {
      h.env.OPERATOR_USER_IDS = OPERATOR;
    });
    const op = async (path: string, tok: TokenOpts = { sub: OPERATOR, org: null }) => app.request(`/v1/operator${path}`, { headers: { origin: DASHBOARD_ORIGIN, authorization: `Bearer ${await issuer.token(tok)}` } }, h.env);
    it("shows what each of a business's sites declared and why publish now is off", async () => {
      await sync();
      const res = await op(`/tenants/${A.tenantId}/site-configs`);
      expect(res.status).toBe(200);
      const { sites } = OperatorSiteConfigs.parse(await res.json());
      expect(sites).toHaveLength(1);
      expect(sites[0]).toMatchObject({ siteId: A.siteId, keys: [KEY_A], allowedOrigins: [ORIGIN], error: null, publishNow: false, publishNote: expect.stringContaining("PUBLISH_TARGETS") });
      expect(sites[0]!.config?.collections.map((x) => x.key)).toEqual(["blog", "team"]);
      const b = OperatorSiteConfigs.parse(await (await op(`/tenants/${B.tenantId}/site-configs`)).json());
      expect(b.sites[0]).toMatchObject({ siteId: B.siteId, config: null, syncedAt: null });
    });
    it("reads a site's config again when the operator asks, for that business's own site only", async () => {
      const check = async (tenantId: string, siteId: string) => app.request(`/v1/operator/tenants/${tenantId}/sites/${siteId}/config/refresh`, { method: "POST", headers: { origin: DASHBOARD_ORIGIN, authorization: `Bearer ${await issuer.token({ sub: OPERATOR, org: null })}` } }, h.env);
      vi.stubGlobal("fetch", site(CONFIG).impl);
      const res = await check(A.tenantId, A.siteId);
      expect(res.status).toBe(200);
      expect(SiteConfigRefreshed.parse(await res.json())).toMatchObject({ status: "synced", collections: 2 });
      expect((await check(A.tenantId, B.siteId)).status).toBe(404);
      const { sites } = OperatorSiteConfigs.parse(await (await op(`/tenants/${A.tenantId}/site-configs`)).json());
      expect(sites[0]!.config?.slots.map((x) => x.key)).toEqual(["phone", "banner"]);
      expect(OperatorSiteConfigs.parse(await (await op(`/tenants/${B.tenantId}/site-configs`)).json()).sites[0]!.config).toBeNull();
    });
    it("is for operators only", async () => {
      expect((await op(`/tenants/${A.tenantId}/site-configs`, {})).status).toBe(403);
      expect((await op("/tenants/nope/site-configs")).status).toBe(404);
    });
  });
});
