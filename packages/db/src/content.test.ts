/**
 * Site content storage (D38) against real Postgres, as pulse_app (no BYPASSRLS). Proves tenant A cannot read,
 * change, reorder or delete tenant B's content through the repositories or raw SQL, and the ordering,
 * publishing and limit rules.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { provisionSite } from "./admin";
import { connect, type PgClient } from "./client";
import { CONTENT_MAX_PER_KIND } from "./content";
import { inTenant } from "./repositories";
import { resetTestDatabase, testDatabaseUrl } from "./testing";
import { withTenant } from "./with-tenant";

const serverUrl = testDatabaseUrl();
const site = (key: string, name: string) => ({
  tenant: { name, notifyEmail: `${key}@business.example` },
  site: { key, name, allowedOrigins: ["https://site.example"], privacyUrl: "https://site.example/privacy/", consentText: "I agree.", formConfig: { projects: [], budgets: [], timings: [] } },
});
const photo = (slug: string) => ({ kind: "gallery" as const, slug, title: `Photo ${slug}`, imageUrl: `https://img.example/${slug}.jpg`, imageAlt: "A kitchen" });

describe.skipIf(!serverUrl)("content repositories (tenant isolation, real Postgres)", () => {
  let owner: PgClient;
  let app: PgClient;
  let A: { tenantId: string };
  let B: { tenantId: string };

  beforeAll(async () => {
    const urls = await resetTestDatabase(serverUrl!, "pulse_test_content");
    owner = await connect(urls.ownerUrl);
    app = await connect(urls.appUrl);
  });
  afterAll(async () => {
    await app?.end();
    await owner?.end();
  });
  beforeEach(async () => {
    await owner.query("TRUNCATE tenants CASCADE");
    A = await provisionSite(owner, site("pk_tenant_a_123", "A"));
    B = await provisionSite(owner, site("pk_tenant_b_123", "B"));
  });
  const row = async <T>(v: Promise<T | string | undefined>) => {
    const r = await v;
    if (!r || typeof r === "string") throw new Error(`expected a row, got ${String(r)}`);
    return r;
  };

  it("content_items has RLS enabled and forced", async () => {
    const { rows } = await owner.query("SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'content_items'");
    expect(rows).toEqual([{ relrowsecurity: true, relforcerowsecurity: true }]);
  });

  it("tenant A cannot read, change, reorder or delete tenant B's content through the repositories", async () => {
    const b = await row(inTenant(app, B.tenantId, (r) => r.content.create(photo("one"))));
    await inTenant(app, B.tenantId, (r) => r.content.create(photo("two")));
    expect(await inTenant(app, A.tenantId, (r) => r.content.list("gallery"))).toEqual([]);
    expect(await inTenant(app, A.tenantId, (r) => r.content.published("gallery"))).toEqual([]);
    expect(await inTenant(app, A.tenantId, (r) => r.content.get(b.id))).toBeUndefined();
    expect(await inTenant(app, A.tenantId, (r) => r.content.update(b.id, { title: "Mine now" }))).toBeUndefined();
    expect(await inTenant(app, A.tenantId, (r) => r.content.move(b.id, 1))).toBe(false);
    expect(await inTenant(app, A.tenantId, (r) => r.content.remove(b.id))).toBe(false);
    const mine = await inTenant(app, B.tenantId, (r) => r.content.list("gallery"));
    expect(mine.map((i) => [i.slug, i.title])).toEqual([
      ["one", "Photo one"],
      ["two", "Photo two"],
    ]);
    // The same slug is free for another business.
    expect(typeof (await inTenant(app, A.tenantId, (r) => r.content.create(photo("one"))))).toBe("object");
  });

  it("raw SQL as pulse_app is confined by RLS: no cross-tenant read, insert, update or delete", async () => {
    const b = await row(inTenant(app, B.tenantId, (r) => r.content.create(photo("one"))));
    await withTenant(app, A.tenantId, async (c) => {
      expect((await c.query("SELECT 1 FROM content_items")).rowCount).toBe(0);
      expect((await c.query("UPDATE content_items SET title = 'x' WHERE id = $1", [b.id])).rowCount).toBe(0);
      expect((await c.query("DELETE FROM content_items WHERE id = $1", [b.id])).rowCount).toBe(0);
    });
    await expect(withTenant(app, A.tenantId, (c) => c.query("INSERT INTO content_items (tenant_id, kind, slug, title) VALUES ($1, 'gallery', 'sneaky', 'x')", [B.tenantId]))).rejects.toThrow(/row-level security/);
    expect((await app.query("SELECT 1 FROM content_items")).rowCount).toBe(0); // no tenant set: nothing
  });

  it("drafts stay private; publishing stamps the date once", async () => {
    const draft = await row(inTenant(app, A.tenantId, (r) => r.content.create({ kind: "post", slug: "hello", title: "Hello", body: "First post" })));
    expect(draft).toMatchObject({ status: "draft", publishedAt: null });
    expect(await inTenant(app, A.tenantId, (r) => r.content.published("post"))).toEqual([]);
    const live = await row(inTenant(app, A.tenantId, (r) => r.content.update(draft.id, { status: "published" })));
    expect(live.publishedAt).toBeInstanceOf(Date);
    await inTenant(app, A.tenantId, (r) => r.content.update(draft.id, { status: "draft" }));
    const again = await row(inTenant(app, A.tenantId, (r) => r.content.update(draft.id, { status: "published", title: "Hello again" })));
    expect(again.publishedAt).toEqual(live.publishedAt);
    expect((await inTenant(app, A.tenantId, (r) => r.content.published("post"))).map((p) => p.title)).toEqual(["Hello again"]);
  });

  it("slugs are unique per business and kind, on create and on rename", async () => {
    const one = await row(inTenant(app, A.tenantId, (r) => r.content.create(photo("one"))));
    const two = await row(inTenant(app, A.tenantId, (r) => r.content.create(photo("two"))));
    expect(await inTenant(app, A.tenantId, (r) => r.content.create(photo("one")))).toBe("slug_taken");
    expect(await inTenant(app, A.tenantId, (r) => r.content.update(two.id, { slug: "one" }))).toBe("slug_taken");
    expect((await row(inTenant(app, A.tenantId, (r) => r.content.update(one.id, { slug: "one", title: "Same slug is fine" })))).title).toBe("Same slug is fine");
    // A product may reuse a gallery slug.
    expect(typeof (await inTenant(app, A.tenantId, (r) => r.content.create({ kind: "product", slug: "one", title: "Product", priceCents: 4500 })))).toBe("object");
  });

  it("keeps the order the business sets, and posts read newest first", async () => {
    const [a, b, c] = [await row(inTenant(app, A.tenantId, (r) => r.content.create(photo("a")))), await row(inTenant(app, A.tenantId, (r) => r.content.create(photo("b")))), await row(inTenant(app, A.tenantId, (r) => r.content.create(photo("c"))))];
    const slugs = async () => (await inTenant(app, A.tenantId, (r) => r.content.list("gallery"))).map((i) => i.slug);
    expect(await slugs()).toEqual(["a", "b", "c"]);
    expect(await inTenant(app, A.tenantId, (r) => r.content.move(c.id, -1))).toBe(true);
    expect(await slugs()).toEqual(["a", "c", "b"]);
    expect(await inTenant(app, A.tenantId, (r) => r.content.move(a.id, 1))).toBe(true);
    expect(await slugs()).toEqual(["c", "a", "b"]);
    expect(await inTenant(app, A.tenantId, (r) => r.content.move(c.id, -1))).toBe(false); // already first
    expect(await inTenant(app, A.tenantId, (r) => r.content.move(b.id, 1))).toBe(false); // already last
    expect(await slugs()).toEqual(["c", "a", "b"]);

    const old = await row(inTenant(app, A.tenantId, (r) => r.content.create({ kind: "post", slug: "old", title: "Old", status: "published" })));
    await row(inTenant(app, A.tenantId, (r) => r.content.create({ kind: "post", slug: "new", title: "New", status: "published" })));
    await owner.query("UPDATE content_items SET published_at = now() - interval '3 days' WHERE id = $1", [old.id]);
    expect((await inTenant(app, A.tenantId, (r) => r.content.published("post"))).map((p) => p.slug)).toEqual(["new", "old"]);
  });

  it("the database refuses bad slugs, non-https images and negative prices", async () => {
    const insert = (cols: string, vals: string) => owner.query(`INSERT INTO content_items (tenant_id, kind, title, ${cols}) VALUES ($1, 'product', 't', ${vals})`, [A.tenantId]);
    await expect(insert("slug", "'Has Space'")).rejects.toThrow(/content_items_slug_check/);
    await expect(insert("slug, image_url", "'ok', 'http://plain.example/a.jpg'")).rejects.toThrow(/content_items_image_url_check/);
    await expect(insert("slug, price_cents", "'ok', -1")).rejects.toThrow(/content_items_price_check/);
  });

  it(`stops at ${CONTENT_MAX_PER_KIND} items of one kind`, async () => {
    await owner.query("INSERT INTO content_items (tenant_id, kind, slug, title, position) SELECT $1, 'gallery', 'p' || i, 't', i FROM generate_series(1, $2::int) i", [A.tenantId, CONTENT_MAX_PER_KIND]);
    expect(await inTenant(app, A.tenantId, (r) => r.content.create(photo("one-more")))).toBe("limit_reached");
    expect(typeof (await inTenant(app, A.tenantId, (r) => r.content.create({ kind: "post", slug: "post", title: "Other kinds are separate" })))).toBe("object");
  });
});
