/**
 * Site config contract (D67). A client website describes itself in one small file in its own repository: which
 * collections it has (blog posts, team members, menu items), which single values the owner may change (opening
 * hours, phone, a banner message) and which Pulse features it uses. Pulse reads that file from the website and the
 * dashboard draws the matching screens. A new site means a new config, never a new back end.
 *
 * The website publishes the config at `SITE_CONFIG_PATH`; Pulse fetches it from the site's allowed origin
 * (`POST /v1/site-config/refresh?key=<site key>` after each deploy), so no secret is involved.
 *
 * Versioned: `version` is the shape of this file. A breaking change to the shape is a new version number, read
 * alongside the old one.
 */
import { z } from "zod";
import { MODULE_KEYS, type ModuleKey } from "./plans";
import { checkHours, isHoursValue, type HoursValue } from "./hours";
import { checkRichText, isRichTextDoc, RICH_TEXT_MAX_CHARS, type RichTextDoc } from "./rich-text";

export const SITE_CONFIG_VERSION = 1;
/** Where a website serves its config. */
export const SITE_CONFIG_PATH = "/pulse.config.json";
/** The largest config Pulse reads, in bytes. */
export const SITE_CONFIG_MAX_BYTES = 64 * 1024;

/**
 * Add-on modules: features the generic screens cannot cover. Each is built once, as its own module, and switched
 * on per site (D67). None is built yet: a site may ask for one in its config and the dashboard says it is planned.
 * A new add-on is a key here, a label, and (once built) an entry in `LIVE_ADDONS`.
 */
export const ADDON_KEYS = ["bookings", "catalogue", "members"] as const;
export const AddonKey = z.enum(ADDON_KEYS);
export type AddonKey = z.infer<typeof AddonKey>;
export const ADDON_LABELS: Record<AddonKey, string> = { bookings: "Bookings", catalogue: "Product catalogue", members: "Members area" };
/** Add-ons that exist today. */
export const LIVE_ADDONS: readonly AddonKey[] = [];

export const FIELD_TYPES = ["text", "longtext", "markdown", "richtext", "slug", "date", "number", "price", "boolean", "select", "image", "url", "phone", "email", "hours"] as const;
export const FieldType = z.enum(FIELD_TYPES);
export type FieldType = z.infer<typeof FieldType>;

/** Names used in addresses and stored data: lower-case, starting with a letter. */
const Key = z
  .string()
  .regex(/^[a-z][a-z0-9_-]{0,39}$/, "Use a short lower-case name: letters, numbers, hyphens or underscores, starting with a letter.");
const Label = z.string().trim().min(1).max(60);

export const SiteField = z.object({
  key: Key,
  label: Label,
  type: FieldType,
  /** The owner must fill it in before saving. */
  required: z.boolean().default(false),
  /** One line under the field, in plain words. */
  help: z.string().trim().max(200).optional(),
  /** `select` only: the choices. */
  options: z
    .array(z.object({ value: z.string().trim().min(1).max(60), label: Label }))
    .min(1)
    .max(40)
    .optional(),
  /** Most characters, for text fields. Defaults by type. */
  max: z.number().int().min(1).max(RICH_TEXT_MAX_CHARS).optional(),
  /** A slot only: the group it is shown under (a key from the config's `groups`). */
  group: Key.optional(),
});
export type SiteField = z.infer<typeof SiteField>;

/** A heading that slots are gathered under, such as "Business details" or "Search engines". */
export const SiteSlotGroup = z.object({
  key: Key,
  label: Label,
  /** One line under the heading, in plain words. */
  help: z.string().trim().max(200).optional(),
});
export type SiteSlotGroup = z.infer<typeof SiteSlotGroup>;

/** The most single values a site declares. */
export const SITE_MAX_SLOTS = 120;

export const SiteCollection = z.object({
  key: Key,
  label: z.object({ one: Label, many: Label }),
  fields: z.array(SiteField).min(1).max(30),
  /** The field shown as each entry's name in lists. Defaults to the first text field. */
  title: Key.optional(),
  /** `manual`: the owner orders entries. `newest`: newest published first. */
  order: z.enum(["manual", "newest"]).default("manual"),
  /** Most entries the owner may keep (the platform's own limit still applies). */
  max: z.number().int().min(1).max(200).optional(),
});
export type SiteCollection = z.infer<typeof SiteCollection>;

export const SiteConfig = z
  .object({
    version: z.literal(SITE_CONFIG_VERSION),
    /**
     * Pulse features this site uses: plan modules (`enquiries`, `analytics`, `content`, `ai`) and add-ons
     * (`bookings`...). A name Pulse does not know is kept and shown as unknown, so a newer site never breaks an
     * older Pulse. A site with collections or slots uses `content` whether or not it is listed.
     */
    features: z.array(Key).max(30).default([]),
    collections: z.array(SiteCollection).max(24).default([]),
    /** Single values the owner may change: opening hours, a phone number, a banner message. */
    slots: z.array(SiteField).max(SITE_MAX_SLOTS).default([]),
    /** Headings for the slots, in the order they are shown. A slot without a group comes first, under none. */
    groups: z.array(SiteSlotGroup).max(20).default([]),
  })
  .superRefine((cfg, ctx) => {
    const unique = (keys: string[], path: (string | number)[], what: string) => {
      const seen = new Set<string>();
      keys.forEach((k, i) => {
        if (seen.has(k)) ctx.addIssue({ code: "custom", path: [...path, i, "key"], message: `Two ${what} are called "${k}". Each needs its own name.` });
        seen.add(k);
      });
    };
    const checkFields = (fields: SiteField[], path: (string | number)[]) => {
      unique(
        fields.map((f) => f.key),
        path,
        "fields",
      );
      fields.forEach((f, i) => {
        if (f.type === "select" && !f.options) ctx.addIssue({ code: "custom", path: [...path, i, "options"], message: "A select field needs its choices." });
        if (f.type !== "select" && f.options) ctx.addIssue({ code: "custom", path: [...path, i, "options"], message: "Only a select field has choices." });
      });
    };
    unique(
      cfg.collections.map((c) => c.key),
      ["collections"],
      "collections",
    );
    checkFields(cfg.slots, ["slots"]);
    unique(
      cfg.groups.map((g) => g.key),
      ["groups"],
      "groups",
    );
    const groups = new Set(cfg.groups.map((g) => g.key));
    cfg.slots.forEach((f, i) => {
      if (f.group && !groups.has(f.group)) ctx.addIssue({ code: "custom", path: ["slots", i, "group"], message: `There is no group called "${f.group}". Add it to groups.` });
    });
    cfg.collections.forEach((c, i) => {
      checkFields(c.fields, ["collections", i, "fields"]);
      const title = c.title ? c.fields.find((f) => f.key === c.title) : c.fields.find((f) => f.type === "text");
      c.fields.forEach((f, j) => {
        if (f.group) ctx.addIssue({ code: "custom", path: ["collections", i, "fields", j, "group"], message: "Only a slot has a group." });
      });
      if (!title || title.type !== "text") ctx.addIssue({ code: "custom", path: ["collections", i, "title"], message: "A collection needs a text field for each entry's name." });
    });
  });
export type SiteConfig = z.infer<typeof SiteConfig>;
/** What a site author writes: defaults may be left out. */
export type SiteConfigInput = z.input<typeof SiteConfig>;

/**
 * The slots in the order the dashboard shows them: ungrouped first, then each group that has a slot.
 */
export function slotSections(config: Pick<SiteConfig, "slots" | "groups">): Array<{ group: SiteSlotGroup | null; fields: SiteField[] }> {
  const out: Array<{ group: SiteSlotGroup | null; fields: SiteField[] }> = [];
  // A config stored before groups existed has none.
  const groups = config.groups ?? [];
  const loose = config.slots.filter((f) => !f.group || !groups.some((g) => g.key === f.group));
  if (loose.length) out.push({ group: null, fields: loose });
  for (const g of groups) {
    const fields = config.slots.filter((f) => f.group === g.key);
    if (fields.length) out.push({ group: g, fields });
  }
  return out;
}

/** For a site's config file: checks the types as you write and returns the config unchanged. */
export const defineSiteConfig = (config: SiteConfigInput): SiteConfigInput => config;

/** The field that names an entry in lists. */
export function titleField(c: SiteCollection): SiteField {
  return (c.title ? c.fields.find((f) => f.key === c.title) : undefined) ?? c.fields.find((f) => f.type === "text") ?? c.fields[0]!;
}

/**
 * The plan modules a business's dashboard shows: what its plan allows (operator overrides included) and its
 * website uses. Without a config the plan decides alone, as before.
 */
export function siteModules(planModules: readonly ModuleKey[], config: Pick<SiteConfig, "features" | "collections" | "slots"> | null | undefined): ModuleKey[] {
  if (!config) return [...planModules];
  const wants = new Set<string>(config.features);
  if (config.collections.length > 0 || config.slots.length > 0) wants.add("content");
  return planModules.filter((m) => wants.has(m));
}

/** How the config's feature names sort out: plan modules, add-ons Pulse knows, and names it does not. */
export function sortFeatures(features: readonly string[]): { modules: ModuleKey[]; addons: AddonKey[]; unknown: string[] } {
  const modules = MODULE_KEYS.filter((m) => features.includes(m));
  const addons = ADDON_KEYS.filter((a) => features.includes(a));
  const known = new Set<string>([...MODULE_KEYS, ...ADDON_KEYS]);
  return { modules, addons, unknown: [...new Set(features.filter((f) => !known.has(f)))] };
}

// ---------- Values ----------

/** An image value: where it is and what it shows. */
export const ImageValue = z.object({ url: z.string(), alt: z.string() });
export type ImageValue = z.infer<typeof ImageValue>;
export type FieldValue = string | number | boolean | ImageValue | RichTextDoc | HoursValue | null;
export type FieldValues = Record<string, FieldValue>;

const TEXT_MAX: Partial<Record<FieldType, number>> = { text: 200, slug: 80, longtext: 2000, markdown: 20_000, url: 600, phone: 40, email: 200 };
const HTTPS = /^https:\/\/[^\s]+$/;
const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);

/** A slug: the last part of a page's address. Lower-case letters, numbers and single hyphens. */
export const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
/** `stored`: the value was checked when it was saved, so a read does not walk a long document again. */
function checkOne(f: SiteField, raw: unknown, stored = false): { value: FieldValue } | { problem: string } {
  const empty = raw === undefined || raw === null || raw === "" || (f.type === "image" && typeof raw === "object" && !(raw as { url?: unknown }).url);
  if (empty) return f.required && f.type !== "boolean" ? { problem: `Add ${f.label.toLowerCase()}.` } : { value: f.type === "boolean" ? false : null };
  switch (f.type) {
    case "boolean":
      return typeof raw === "boolean" ? { value: raw } : { problem: "Choose yes or no." };
    case "number":
      return typeof raw === "number" && Number.isFinite(raw) && Math.abs(raw) <= 1e12 ? { value: raw } : { problem: "Enter a number." };
    case "price":
      return typeof raw === "number" && Number.isInteger(raw) && raw >= 0 && raw <= 100_000_000 ? { value: raw } : { problem: "Enter a price, like 49 or 49.50." };
    case "image": {
      const img = ImageValue.safeParse(raw);
      if (!img.success) return { problem: "Add an image." };
      const url = img.data.url.trim();
      const alt = img.data.alt.trim();
      if (!HTTPS.test(url) || url.length > 600) return { problem: "Enter the image's full address, starting with https://" };
      if (!alt) return { problem: "Describe the image in a few words, for people who can't see it." };
      if (alt.length > 200) return { problem: "Keep the description under 200 characters." };
      return { value: { url, alt } };
    }
    case "richtext": {
      if (stored) return { value: isRichTextDoc(raw) ? raw : null };
      const r = checkRichText(raw, f.max);
      if ("problem" in r) return r;
      return r.doc === null && f.required ? { problem: `Add ${f.label.toLowerCase()}.` } : { value: r.doc };
    }
    case "hours": {
      if (stored) return { value: isHoursValue(raw) ? raw : null };
      const r = checkHours(raw);
      if ("problem" in r) return r;
      return r.hours === null && f.required ? { problem: `Add ${f.label.toLowerCase()}.` } : { value: r.hours };
    }
    default: {
      if (typeof raw !== "string") return { problem: "Enter some text." };
      // Markdown and long text keep their line breaks and leading spaces; one-line fields are trimmed.
      const v = f.type === "markdown" || f.type === "longtext" ? raw : raw.trim();
      const max = Math.min(f.max ?? Infinity, TEXT_MAX[f.type] ?? 200);
      if (v.length > max) return { problem: `Keep it under ${max} characters.` };
      if (f.type === "slug" && !SLUG.test(v)) return { problem: "Use lower-case letters, numbers and hyphens, like our-new-showroom." };
      if (f.type === "date" && !isDate(v)) return { problem: "Choose a date." };
      if (f.type === "url" && !HTTPS.test(v)) return { problem: "Enter a full address starting with https://" };
      if (f.type === "email" && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(v)) return { problem: "Enter an email address." };
      if (f.type === "phone" && !/^[0-9+() -]{6,40}$/.test(v)) return { problem: "Enter a phone number." };
      if (f.type === "select" && !f.options?.some((o) => o.value === v)) return { problem: "Choose one from the list." };
      return { value: v };
    }
  }
}

/**
 * Checks values against the fields a site declared. Returns the cleaned values (every declared field, nothing
 * else) or a message per field. With `partial`, only the fields sent are checked and returned.
 */
export function checkValues(fields: readonly SiteField[], input: Record<string, unknown>, opts: { partial?: boolean } = {}): { values: FieldValues; problems: Record<string, string> } {
  const values: FieldValues = {};
  const problems: Record<string, string> = {};
  for (const f of fields) {
    if (opts.partial && !(f.key in input)) continue;
    const r = checkOne(f, input[f.key]);
    if ("problem" in r) problems[f.key] = r.problem;
    else values[f.key] = r.value;
  }
  return { values, problems };
}

/** Stored values as a site with these fields should see them: declared fields only, missing ones empty. */
export function shapeValues(fields: readonly SiteField[], stored: Record<string, unknown>): FieldValues {
  const out: FieldValues = {};
  for (const f of fields) {
    const r = checkOne({ ...f, required: false }, stored[f.key], true);
    out[f.key] = "value" in r ? r.value : f.type === "boolean" ? false : null;
  }
  return out;
}

// ---------- API: sync ----------

/** What the dashboard knows about a site's config. */
export const SiteConfigState = z.object({
  /** Null until the website's config has been read once. */
  config: SiteConfig.nullable(),
  /** ISO time the config was last read successfully. */
  syncedAt: z.string().nullable(),
  /** Why the last read failed, in plain words. Null when it worked. The last good config stays in use. */
  error: z.string().nullable(),
});
export type SiteConfigState = z.infer<typeof SiteConfigState>;

/** POST /v1/site-config/refresh?key=pk_... (public) and POST /v1/dashboard/sites/:id/config/refresh (org admins). */
export const SiteConfigRefreshed = z.object({ status: z.literal("synced"), version: z.number().int(), collections: z.number().int(), slots: z.number().int(), features: z.array(z.string()) });
export type SiteConfigRefreshed = z.infer<typeof SiteConfigRefreshed>;
export const SiteConfigRefreshFailed = z.object({
  error: z.enum(["config_not_found", "config_too_large", "config_invalid", "site_unreachable"]),
  message: z.string(),
  /** `config_invalid`: one message per place in the file, e.g. "collections.0.fields.2.options". */
  problems: z.record(z.string(), z.string()).optional(),
});
export type SiteConfigRefreshFailed = z.infer<typeof SiteConfigRefreshFailed>;

/**
 * POST /v1/dashboard/sites/:id/publish (D70): starts a rebuild of the website so published changes show now instead
 * of at the site's next scheduled check. 409 `publish_off` when this site has no publish target or Pulse has no
 * token for it, 502 `publish_failed` when the host refused, 429 `rate_limited`.
 */
export const SitePublishStarted = z.object({ status: z.literal("started") });
export type SitePublishStarted = z.infer<typeof SitePublishStarted>;

/** GET /v1/operator/tenants/:id/site-configs (D70): what each of a business's websites declared, for the operator. */
export const OperatorSiteConfig = SiteConfigState.extend({
  siteId: z.string().uuid(),
  name: z.string(),
  keys: z.array(z.string()),
  allowedOrigins: z.array(z.string()),
  /** True when "Publish now" can start a rebuild of this site. */
  publishNow: z.boolean(),
  /** Why "Publish now" is off, in plain words. Null when it is on. */
  publishNote: z.string().nullable(),
});
export type OperatorSiteConfig = z.infer<typeof OperatorSiteConfig>;
export const OperatorSiteConfigs = z.object({ sites: z.array(OperatorSiteConfig) });
export type OperatorSiteConfigs = z.infer<typeof OperatorSiteConfigs>;

// ---------- API: entries and slots (dashboard, plan module `content`) ----------

export const EntryStatus = z.enum(["draft", "published"]);
export type EntryStatus = z.infer<typeof EntryStatus>;
export type SiteEntryStatusInput = EntryStatus;

const Values = z.record(z.string(), z.unknown());

export const SiteEntry = z.object({
  id: z.string().uuid(),
  collection: z.string(),
  values: z.record(z.string(), z.unknown()),
  status: EntryStatus,
  publishedAt: z.string().nullable(),
  updatedAt: z.string(),
});
export type SiteEntry = Omit<z.infer<typeof SiteEntry>, "values"> & { values: FieldValues };

/** GET /v1/dashboard/sites/:siteId/collections/:key/entries */
export const SiteEntryList = z.object({ items: z.array(SiteEntry), max: z.number().int() });
export type SiteEntryList = { items: SiteEntry[]; max: number };

/** POST /v1/dashboard/sites/:siteId/collections/:key/entries */
export const SiteEntryCreate = z.object({ values: Values, status: EntryStatus.default("draft") });
export type SiteEntryCreate = z.input<typeof SiteEntryCreate>;
/** PATCH /v1/dashboard/sites/:siteId/entries/:id. Only the values sent change. */
export const SiteEntryUpdate = z.object({ values: Values.optional(), status: EntryStatus.optional() }).refine((v) => v.values !== undefined || v.status !== undefined, "Nothing to change.");
export type SiteEntryUpdate = z.infer<typeof SiteEntryUpdate>;
export const SiteEntryMove = z.object({ direction: z.enum(["up", "down"]) });

/** GET and PUT /v1/dashboard/sites/:siteId/slots. PUT changes only the slots sent. */
export const SiteSlotValues = z.object({ values: Values });
export type SiteSlotValues = { values: FieldValues };

/**
 * GET /v1/site-data?key=pk_...: what the website shows. Public, published entries only, cached for five minutes.
 * Only what the site's current config declares is returned.
 */
export const PublicSiteData = z.object({
  slots: z.record(z.string(), z.unknown()),
  collections: z.record(z.string(), z.array(z.object({ values: z.record(z.string(), z.unknown()), publishedAt: z.string().nullable() }))),
});
export type PublicSiteData = { slots: FieldValues; collections: Record<string, Array<{ values: FieldValues; publishedAt: string | null }>> };
