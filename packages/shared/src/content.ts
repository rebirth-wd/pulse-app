/**
 * Site content contract (D38): gallery images, products and blog posts a business edits in the dashboard and
 * its website reads. Dashboard routes under /v1/dashboard/content are gated on the `content` module; the public
 * read is GET /v1/content?key=<site key>&kind=<kind> and returns published items only.
 */
import { z } from "zod";

export const CONTENT_KINDS = ["gallery", "product", "post"] as const;
export const ContentKind = z.enum(CONTENT_KINDS);
export type ContentKind = z.infer<typeof ContentKind>;
export const CONTENT_KIND_LABELS: Record<ContentKind, { one: string; many: string }> = {
  gallery: { one: "Photo", many: "Gallery" },
  product: { one: "Product", many: "Products" },
  post: { one: "Blog post", many: "Blog" },
};

export const ContentStatus = z.enum(["draft", "published"]);
export type ContentStatus = z.infer<typeof ContentStatus>;

/** Uploads accepted by POST /v1/dashboard/content/images. No SVG: it can carry scripts. */
export const CONTENT_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/avif"] as const;
export const CONTENT_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

const Slug = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Use lower-case letters, numbers and hyphens only.");
const ImageUrl = z.string().trim().max(600).regex(/^https:\/\/[^\s]+$/, "Enter a full address starting with https://");

/** A URL-safe slug from a title: "Café Menu 2026!" -> "cafe-menu-2026". Empty when nothing usable is left. */
export function slugify(title: string): string {
  return title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/, "");
}

export const ContentItem = z.object({
  id: z.string().uuid(),
  kind: ContentKind,
  slug: z.string(),
  title: z.string(),
  summary: z.string(),
  /** Markdown. */
  body: z.string(),
  imageUrl: z.string().nullable(),
  imageAlt: z.string(),
  /** Products only, in cents (AUD). */
  priceCents: z.number().int().nullable(),
  status: ContentStatus,
  publishedAt: z.string().nullable(),
  updatedAt: z.string(),
});
export type ContentItem = z.infer<typeof ContentItem>;

const fields = {
  title: z.string().trim().min(1, "Add a title.").max(140),
  /** Left out: made from the title. */
  slug: Slug.optional(),
  summary: z.string().trim().max(300).default(""),
  body: z.string().max(20_000).default(""),
  imageUrl: ImageUrl.nullable().default(null),
  imageAlt: z.string().trim().max(200).default(""),
  priceCents: z.number().int().min(0).max(100_000_000).nullable().default(null),
  status: ContentStatus.default("draft"),
};

/** POST /v1/dashboard/content */
export const ContentCreate = z.object({ kind: ContentKind, ...fields });
export type ContentCreate = z.input<typeof ContentCreate>;

/** PATCH /v1/dashboard/content/:id. Only the fields sent change. The kind never changes. */
export const ContentUpdate = z
  .object({
    title: fields.title,
    slug: Slug,
    summary: z.string().trim().max(300),
    body: z.string().max(20_000),
    imageUrl: ImageUrl.nullable(),
    imageAlt: z.string().trim().max(200),
    priceCents: z.number().int().min(0).max(100_000_000).nullable(),
    status: ContentStatus,
  })
  .partial();
export type ContentUpdate = z.infer<typeof ContentUpdate>;

/**
 * Rules that depend on more than one field, checked on the whole item (the API checks the item as it would be
 * after a change). Returns a message per field; empty when the item is fine.
 */
export function contentProblems(item: { kind: ContentKind; imageUrl: string | null; imageAlt: string; priceCents: number | null }): Record<string, string> {
  const out: Record<string, string> = {};
  if (item.kind === "gallery" && !item.imageUrl) out.imageUrl = "A gallery photo needs an image.";
  if (item.imageUrl && !item.imageAlt.trim()) out.imageAlt = "Describe the image in a few words, for people who can't see it.";
  if (item.kind !== "product" && item.priceCents !== null) out.priceCents = "Only products have a price.";
  return out;
}

/** GET /v1/dashboard/content?kind=gallery */
export const ContentList = z.object({
  items: z.array(ContentItem),
  /** Most items of one kind a business can keep. */
  max: z.number().int(),
  /** Image uploads need storage to be set up on the server; without it, images are added by address. */
  uploads: z.object({ enabled: z.boolean(), maxBytes: z.number().int() }),
});
export type ContentList = z.infer<typeof ContentList>;

export const ContentMove = z.object({ direction: z.enum(["up", "down"]) });
export const ContentImage = z.object({ url: z.string() });
export type ContentImage = z.infer<typeof ContentImage>;

/** One published item as a website receives it. */
export const PublicContentItem = ContentItem.omit({ id: true, status: true, kind: true });
export type PublicContentItem = z.infer<typeof PublicContentItem>;
/** GET /v1/content?key=...&kind=... */
export const PublicContent = z.object({ kind: ContentKind, items: z.array(PublicContentItem) });
export type PublicContent = z.infer<typeof PublicContent>;
