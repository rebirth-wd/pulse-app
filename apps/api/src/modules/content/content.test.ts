/**
 * Site content (D38) through the Hono app against real Postgres as pulse_app. R2 is an in-memory stand-in for
 * the bucket binding: no Cloudflare account, nothing is uploaded anywhere.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CONTENT_IMAGE_MAX_BYTES, ContentItem, ContentList, PublicContent } from "@rebirth-wd/shared";
import { createApp } from "../../app";
import { modules } from "../../registry";
import { DASHBOARD_ORIGIN, TEST_CLERK_PK, testIssuer, type TokenOpts } from "../../test/clerk";
import { demoSite, harness, provisionSite, serverUrl, type Harness } from "../../test/harness";
import { sniffImage } from "../../lib/images";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 1, 0, 0, 1]);
const text = (s: string) => new TextEncoder().encode(s.padEnd(16, " "));

describe("sniffImage", () => {
  it("goes by the bytes: JPEG, PNG, WebP and AVIF only", () => {
    expect(sniffImage(JPEG)).toBe("image/jpeg");
    expect(sniffImage(PNG)).toBe("image/png");
    expect(sniffImage(text("RIFF\0\0\0\0WEBPVP8 "))).toBe("image/webp");
    expect(sniffImage(text("\0\0\0\x1cftypavif"))).toBe("image/avif");
    expect(sniffImage(text("<svg xmlns='http://www.w3.org/2000/svg'>"))).toBeUndefined();
    expect(sniffImage(text("<!doctype html>"))).toBeUndefined();
    expect(sniffImage(text("GIF89a"))).toBeUndefined();
    expect(sniffImage(new Uint8Array(4))).toBeUndefined();
  });
});

/** The parts of an R2 bucket the module uses. */
function fakeBucket() {
  const objects = new Map<string, { body: ArrayBuffer; contentType?: string; tenantId?: string }>();
  const bucket = {
    async put(key: string, body: ArrayBuffer, opts?: { httpMetadata?: { contentType?: string }; customMetadata?: Record<string, string> }) {
      objects.set(key, { body, contentType: opts?.httpMetadata?.contentType, tenantId: opts?.customMetadata?.tenantId });
      return {};
    },
    async get(key: string) {
      const o = objects.get(key);
      return o ? { body: new Blob([o.body]).stream() } : null;
    },
  };
  return { objects, bucket: bucket as unknown as R2Bucket };
}

describe.skipIf(!serverUrl)("site content (real Postgres, in-memory bucket)", () => {
  let h: Harness;
  let app: ReturnType<typeof createApp>;
  let issuer: Awaited<ReturnType<typeof testIssuer>>;
  let A: { tenantId: string };
  let r2: ReturnType<typeof fakeBucket>;
  const KEY_A = "pk_content_tenant_a";
  const KEY_B = "pk_content_tenant_b";
  const orgB: TokenOpts = { org: "org_test_b" };

  const call = async (path: string, opts: { method?: string; body?: unknown; raw?: BodyInit; type?: string; tok?: TokenOpts } = {}) => {
    const headers: Record<string, string> = { origin: DASHBOARD_ORIGIN, authorization: `Bearer ${await issuer.token(opts.tok)}` };
    if (opts.body !== undefined) headers["content-type"] = "application/json";
    if (opts.type) headers["content-type"] = opts.type;
    return app.request(`/v1/dashboard/content${path}`, { method: opts.method ?? "GET", headers, body: opts.raw ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body)) }, h.env);
  };
  const pub = (query: string) => app.request(`/v1/content?${query}`, {}, h.env);
  const create = async (body: Record<string, unknown>, tok?: TokenOpts) => {
    const res = await call("", { method: "POST", body, tok });
    expect(res.status).toBe(201);
    return ContentItem.parse(await res.json());
  };
  const photo = (title: string, over: Record<string, unknown> = {}) => ({ kind: "gallery", title, imageUrl: "https://img.example/a.jpg", imageAlt: "A finished kitchen", status: "published", ...over });
  const list = async (kind: string, tok?: TokenOpts) => ContentList.parse(await (await call(`?kind=${kind}`, { tok })).json());

  beforeAll(async () => {
    h = await harness("pulse_test_api_content");
    issuer = await testIssuer();
    Object.assign(h.env, { CLERK_PUBLISHABLE_KEY: TEST_CLERK_PK, CLERK_JWT_KEY: issuer.pem, DASHBOARD_ORIGINS: DASHBOARD_ORIGIN });
    app = createApp(modules, h.deps);
  });
  afterAll(() => h?.close());
  beforeEach(async () => {
    await h.reset();
    r2 = fakeBucket();
    Object.assign(h.env, { CONTENT_BUCKET: r2.bucket });
    // Provisioned tenants are Managed: every module on.
    A = await provisionSite(h.owner, { ...demoSite(KEY_A), tenant: { name: "Alpha Kitchens", notifyEmail: "a@a.example", clerkOrgId: "org_test_a" } });
    await provisionSite(h.owner, { ...demoSite(KEY_B), tenant: { name: "Bravo Baths", notifyEmail: "b@b.example", clerkOrgId: "org_test_b" } });
  });

  describe("editing", () => {
    it("creates items with a slug made from the title, and numbers a repeat", async () => {
      const a = await create({ kind: "post", title: "Summer Opening Hours!", body: "We open at **7**." });
      expect(a).toMatchObject({ slug: "summer-opening-hours", status: "draft", publishedAt: null, body: "We open at **7**." });
      expect((await create({ kind: "post", title: "Summer opening hours" })).slug).toBe("summer-opening-hours-2");
      expect((await create({ kind: "post", title: "Summer opening hours", slug: "my-own" })).slug).toBe("my-own");
      const taken = await call("", { method: "POST", body: { kind: "post", title: "x", slug: "my-own" } });
      expect(taken.status).toBe(422);
      expect(await taken.json()).toEqual({ error: "validation", fields: { slug: "Another item already uses that address. Choose a different one." } });
      expect((await call("", { method: "POST", body: { kind: "post", title: "!!!" } })).status).toBe(422);
    });
    it("explains what is wrong, field by field", async () => {
      const cases: Array<[Record<string, unknown>, Record<string, string>]> = [
        [{ kind: "gallery", title: "No image" }, { imageUrl: "A gallery photo needs an image." }],
        [{ kind: "gallery", title: "No alt", imageUrl: "https://img.example/a.jpg" }, { imageAlt: "Describe the image in a few words, for people who can't see it." }],
        [{ kind: "gallery", title: "Plain http", imageUrl: "http://img.example/a.jpg", imageAlt: "x" }, { imageUrl: "Enter a full address starting with https://" }],
        [{ kind: "post", title: "Priced post", priceCents: 500 }, { priceCents: "Only products have a price." }],
        [{ kind: "post", title: "" }, { title: "Add a title." }],
      ];
      for (const [body, fields] of cases) {
        const res = await call("", { method: "POST", body });
        expect(res.status).toBe(422);
        expect(await res.json()).toEqual({ error: "validation", fields });
      }
      expect((await list("gallery")).items).toEqual([]);
    });
    it("edits, publishes and unpublishes; rules are checked on the item as it would be", async () => {
      const p = await create({ kind: "product", title: "Flat white", priceCents: 550 });
      const live = ContentItem.parse(await (await call(`/${p.id}`, { method: "PATCH", body: { status: "published", summary: "Double shot" } })).json());
      expect(live).toMatchObject({ status: "published", summary: "Double shot", priceCents: 550 });
      expect(live.publishedAt).not.toBeNull();
      const noAlt = await call(`/${p.id}`, { method: "PATCH", body: { imageUrl: "https://img.example/mug.jpg" } });
      expect(noAlt.status).toBe(422);
      expect(Object.keys(((await noAlt.json()) as { fields: object }).fields)).toEqual(["imageAlt"]);
      expect((await call(`/${p.id}`, { method: "PATCH", body: { imageUrl: "https://img.example/mug.jpg", imageAlt: "A flat white" } })).status).toBe(200);
      expect((await call(`/${p.id}`, { method: "PATCH", body: {} })).status).toBe(422);
      expect((await call(`/${p.id}`, { method: "PATCH", body: { kind: "post", title: "Kind is ignored" } })).status).toBe(200);
      expect((await list("product")).items.map((i) => [i.kind, i.title])).toEqual([["product", "Kind is ignored"]]);
    });
    it("reorders and deletes", async () => {
      const [a, b, c] = [await create(photo("A")), await create(photo("B")), await create(photo("C"))];
      expect((await call(`/${c.id}/move`, { method: "POST", body: { direction: "up" } })).status).toBe(204);
      expect((await call(`/${a.id}/move`, { method: "POST", body: { direction: "up" } })).status).toBe(204); // already first: fine
      expect((await call(`/${a.id}/move`, { method: "POST", body: { direction: "sideways" } })).status).toBe(422);
      expect((await list("gallery")).items.map((i) => i.title)).toEqual(["A", "C", "B"]);
      expect((await call(`/${b.id}`, { method: "DELETE" })).status).toBe(204);
      expect((await call(`/${b.id}`, { method: "DELETE" })).status).toBe(404);
      expect((await list("gallery")).items.map((i) => i.title)).toEqual(["A", "C"]);
    });
    it("one business cannot see, change, move or delete another's content", async () => {
      const a = await create(photo("Alpha's photo"));
      expect((await list("gallery", orgB)).items).toEqual([]);
      expect((await call(`/${a.id}`, { method: "PATCH", body: { title: "Taken" }, tok: orgB })).status).toBe(404);
      expect((await call(`/${a.id}/move`, { method: "POST", body: { direction: "down" }, tok: orgB })).status).toBe(404);
      expect((await call(`/${a.id}`, { method: "DELETE", tok: orgB })).status).toBe(404);
      expect((await list("gallery")).items.map((i) => i.title)).toEqual(["Alpha's photo"]);
    });
    it("is locked on a plan without site content, for editing and for the public read", async () => {
      await create(photo("Before the downgrade"));
      await h.owner.query("UPDATE subscriptions SET plan = 'leads', source = 'stripe' WHERE tenant_id = $1", [A.tenantId]);
      for (const res of [await call("?kind=gallery"), await call("", { method: "POST", body: photo("x") }), await call("/images", { method: "POST", raw: PNG, type: "image/png" })]) {
        expect(res.status).toBe(402);
        expect(await res.json()).toEqual({ error: "module_locked", module: "content" });
      }
      const res = await pub(`key=${KEY_A}&kind=gallery`);
      expect(res.status).toBe(402);
      // Nothing is deleted: back on a plan with content, it is all still there.
      await h.owner.query("UPDATE subscriptions SET plan = 'site' WHERE tenant_id = $1", [A.tenantId]);
      expect((await list("gallery")).items).toHaveLength(1);
    });
  });

  describe("public read", () => {
    it("returns only published items of the site's own business, without ids or drafts", async () => {
      await create(photo("Shown"));
      await create(photo("Hidden", { status: "draft" }));
      await create(photo("Bravo's", {}), orgB);
      const res = await pub(`key=${KEY_A}&kind=gallery`);
      expect(res.status).toBe(200);
      expect(res.headers.get("access-control-allow-origin")).toBe("*");
      expect(res.headers.get("cache-control")).toBe("public, max-age=300");
      const body = PublicContent.parse(await res.json());
      expect(body.kind).toBe("gallery");
      expect(body.items.map((i) => i.title)).toEqual(["Shown"]);
      expect(Object.keys(body.items[0]!).sort()).toEqual(["body", "imageAlt", "imageUrl", "priceCents", "publishedAt", "slug", "summary", "title", "updatedAt"]);
      expect(PublicContent.parse(await (await pub(`key=${KEY_B}&kind=gallery`)).json()).items.map((i) => i.title)).toEqual(["Bravo's"]);
      expect(PublicContent.parse(await (await pub(`key=${KEY_A}&kind=post`)).json()).items).toEqual([]);
    });
    it("rejects bad keys and kinds", async () => {
      expect((await pub("key=nope&kind=gallery")).status).toBe(400);
      expect((await pub(`key=${KEY_A}&kind=pages`)).status).toBe(400);
      expect((await pub("key=pk_unknown_site_000&kind=gallery")).status).toBe(404);
    });
  });

  describe("image uploads", () => {
    it("stores a real image under a random name and serves it back", async () => {
      const res = await call("/images", { method: "POST", raw: PNG, type: "image/png" });
      expect(res.status).toBe(201);
      const { url } = (await res.json()) as { url: string };
      expect(url).toMatch(/^https:\/\/api\.pulse\.example\/v1\/content\/media\/[0-9a-f-]{36}\.png$/);
      expect(url).not.toContain(A.tenantId);
      const [key, stored] = [...r2.objects][0]!;
      expect(key).toBe(`content/${url.split("/").pop()}`);
      expect(stored).toMatchObject({ contentType: "image/png", tenantId: A.tenantId });
      const media = await app.request(new URL(url).pathname, {}, h.env);
      expect(media.status).toBe(200);
      expect(media.headers.get("content-type")).toBe("image/png");
      expect(media.headers.get("x-content-type-options")).toBe("nosniff");
      expect(new Uint8Array(await media.arrayBuffer())).toEqual(PNG);
      // The address can be used on an item straight away.
      expect((await create(photo("Uploaded", { imageUrl: url }))).imageUrl).toBe(url);
    });
    it("goes by the bytes, not the label: a script named .png is refused, a JPEG labelled png is stored as jpg", async () => {
      const bad = await call("/images", { method: "POST", raw: text("<svg onload=alert(1)>"), type: "image/png" });
      expect(bad.status).toBe(415);
      expect(await bad.json()).toEqual({ error: "not_an_image" });
      expect(r2.objects.size).toBe(0);
      const ok = await call("/images", { method: "POST", raw: JPEG, type: "image/png" });
      expect(((await ok.json()) as { url: string }).url).toMatch(/\.jpg$/);
    });
    it("refuses files over the limit", async () => {
      const big = new Uint8Array(CONTENT_IMAGE_MAX_BYTES + 1);
      big.set(PNG);
      const res = await call("/images", { method: "POST", raw: big, type: "image/png" });
      expect(res.status).toBe(413);
      expect(r2.objects.size).toBe(0);
    });
    it("is off without a bucket: the list says so, uploads are refused, media is not found", async () => {
      Object.assign(h.env, { CONTENT_BUCKET: undefined });
      expect((await list("gallery")).uploads).toEqual({ enabled: false, maxBytes: CONTENT_IMAGE_MAX_BYTES });
      const res = await call("/images", { method: "POST", raw: PNG, type: "image/png" });
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: "uploads_off" });
      expect((await app.request("/v1/content/media/00000000-0000-4000-8000-000000000000.png", {}, h.env)).status).toBe(404);
    });
    it("media paths cannot reach other keys in the bucket", async () => {
      await r2.bucket.put("secret.txt", new ArrayBuffer(4));
      for (const path of ["secret.txt", "..%2Fsecret.txt", "x.png", "00000000-0000-4000-8000-000000000000.svg"]) expect((await app.request(`/v1/content/media/${path}`, {}, h.env)).status).toBe(404);
    });
  });
});
