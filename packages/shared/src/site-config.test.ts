import { describe, expect, it } from "vitest";
import { checkValues, defineSiteConfig, shapeValues, SiteConfig, siteModules, slotSections, sortFeatures, titleField } from "./site-config";

const demo = defineSiteConfig({
  version: 1,
  features: ["enquiries", "analytics", "bookings", "loyalty"],
  collections: [
    {
      key: "blog",
      label: { one: "Blog post", many: "Blog" },
      order: "newest",
      fields: [
        { key: "title", label: "Title", type: "text", required: true },
        { key: "date", label: "Date", type: "date" },
        { key: "body", label: "Body", type: "markdown" },
        { key: "image", label: "Image", type: "image" },
        { key: "room", label: "Room", type: "select", options: [{ value: "kitchen", label: "Kitchen" }] },
        { key: "price", label: "Price", type: "price" },
      ],
    },
  ],
  slots: [
    { key: "phone", label: "Phone", type: "phone", required: true },
    { key: "banner", label: "Banner message", type: "text", max: 20 },
    { key: "open", label: "Open on Saturdays", type: "boolean" },
  ],
});

describe("SiteConfig", () => {
  it("fills in defaults and names the title field", () => {
    const cfg = SiteConfig.parse(demo);
    expect(cfg.collections[0]).toMatchObject({ order: "newest" });
    expect(cfg.slots[1]).toMatchObject({ required: false });
    expect(titleField(cfg.collections[0]!).key).toBe("title");
    expect(SiteConfig.parse({ version: 1 })).toEqual({ version: 1, features: [], collections: [], slots: [], groups: [] });
  });

  it.each([
    [{ version: 2 }, "version"],
    [{ version: 1, slots: [{ key: "Phone", label: "Phone", type: "text" }] }, "slots.0.key"],
    [{ version: 1, slots: [{ key: "a", label: "A", type: "colour" }] }, "slots.0.type"],
    [{ version: 1, slots: [{ key: "a", label: "A", type: "text" }, { key: "a", label: "B", type: "text" }] }, "slots.1.key"],
    [{ version: 1, slots: [{ key: "a", label: "A", type: "select" }] }, "slots.0.options"],
    [{ version: 1, slots: [{ key: "a", label: "A", type: "text", options: [{ value: "x", label: "X" }] }] }, "slots.0.options"],
    [{ version: 1, collections: [{ key: "team", label: { one: "Person", many: "Team" }, fields: [{ key: "photo", label: "Photo", type: "image" }] }] }, "collections.0.title"],
    [{ version: 1, collections: [{ key: "team", label: { one: "Person", many: "Team" }, title: "bio", fields: [{ key: "bio", label: "Bio", type: "markdown" }] }] }, "collections.0.title"],
    [{ version: 1, collections: [{ key: "team", label: { one: "Person", many: "Team" }, fields: [] }] }, "collections.0.fields"],
  ])("rejects %j at %s", (input, path) => {
    const r = SiteConfig.safeParse(input);
    expect(r.success).toBe(false);
    expect(r.error!.issues.map((i) => i.path.join("."))).toContain(path);
  });

  it("keeps feature names it does not know, and sorts the rest", () => {
    expect(sortFeatures(SiteConfig.parse(demo).features)).toEqual({ modules: ["analytics", "enquiries"], addons: ["bookings"], unknown: ["loyalty"] });
  });
});

describe("siteModules: what the plan allows and the website uses", () => {
  const all = ["analytics", "enquiries", "content", "ai"] as const;
  it("is the plan alone without a config", () => {
    expect(siteModules(all, null)).toEqual([...all]);
  });
  it("drops what the site does not use, and never adds what the plan lacks", () => {
    const cfg = SiteConfig.parse(demo);
    // Collections and slots mean the site uses content, listed or not.
    expect(siteModules(all, cfg)).toEqual(["analytics", "enquiries", "content"]);
    expect(siteModules(["analytics"], cfg)).toEqual(["analytics"]);
    expect(siteModules(all, SiteConfig.parse({ version: 1, features: ["enquiries"] }))).toEqual(["enquiries"]);
    expect(siteModules([], cfg)).toEqual([]);
  });
});

describe("checkValues", () => {
  const cfg = SiteConfig.parse(demo);
  const fields = cfg.collections[0]!.fields;
  it("cleans good values and leaves out anything the site did not declare", () => {
    const r = checkValues(fields, { title: "  Summer hours  ", date: "2026-12-24", body: "  **Hi**\n", image: { url: "https://img.example/a.jpg", alt: "A kitchen" }, room: "kitchen", price: 4950, secret: "x" });
    expect(r.problems).toEqual({});
    expect(r.values).toEqual({ title: "Summer hours", date: "2026-12-24", body: "  **Hi**\n", image: { url: "https://img.example/a.jpg", alt: "A kitchen" }, room: "kitchen", price: 4950 });
  });
  it("explains what is wrong, field by field", () => {
    const r = checkValues(fields, { title: "", date: "2026-02-30", image: { url: "http://img.example/a.jpg", alt: "x" }, room: "garage", price: 4.5, body: 7 });
    expect(r.problems).toEqual({
      title: "Add title.",
      date: "Choose a date.",
      image: "Enter the image's full address, starting with https://",
      room: "Choose one from the list.",
      price: "Enter a price, like 49 or 49.50.",
      body: "Enter some text.",
    });
    expect(checkValues(fields, { title: "x", image: { url: "https://img.example/a.jpg", alt: " " } }).problems).toEqual({ image: "Describe the image in a few words, for people who can't see it." });
  });
  it("checks slots: phone, length, booleans", () => {
    expect(checkValues(cfg.slots, { phone: "07 5550 1234", banner: "Closed Monday", open: true })).toEqual({ values: { phone: "07 5550 1234", banner: "Closed Monday", open: true }, problems: {} });
    expect(checkValues(cfg.slots, { phone: "call me", banner: "x".repeat(21), open: "yes" }).problems).toEqual({ phone: "Enter a phone number.", banner: "Keep it under 20 characters.", open: "Choose yes or no." });
    // Emptied optional values are stored as empty; a missing boolean is "no".
    expect(checkValues(cfg.slots, { phone: "07 5550 1234" }).values).toEqual({ phone: "07 5550 1234", banner: null, open: false });
  });
  it("with partial, checks only what was sent", () => {
    expect(checkValues(cfg.slots, { banner: "Hi" }, { partial: true })).toEqual({ values: { banner: "Hi" }, problems: {} });
    expect(checkValues(cfg.slots, { phone: "" }, { partial: true }).problems).toEqual({ phone: "Add phone." });
  });
});

describe("shapeValues", () => {
  it("returns every declared field and nothing else; a stored value that no longer fits reads as empty", () => {
    const cfg = SiteConfig.parse(demo);
    expect(shapeValues(cfg.slots, { phone: "07 5550 1234", banner: "x".repeat(50), dropped: "old" })).toEqual({ phone: "07 5550 1234", banner: null, open: false });
  });
});

describe("slot groups and opening hours (D73, stage 2)", () => {
  const cfg = SiteConfig.parse({
    version: 1,
    groups: [
      { key: "business", label: "Business details", help: "Shown in the footer and on the contact page." },
      { key: "search", label: "Search engines" },
      { key: "unused", label: "Nothing here" },
    ],
    slots: [
      { key: "banner", label: "Banner", type: "text" },
      { key: "home_title", label: "Home page title", type: "text", group: "search" },
      { key: "email", label: "Email", type: "email", group: "business" },
      { key: "hours", label: "Opening hours", type: "hours", group: "business", required: true },
    ],
  });
  const week = { mon: { open: "08:30", close: "17:00" }, tue: null, wed: null, thu: null, fri: null, sat: null, sun: null };

  it("shows slots without a group first, then each group that has a slot, in the config's order", () => {
    expect(slotSections(cfg).map((s) => [s.group?.label ?? null, s.fields.map((f) => f.key)])).toEqual([
      [null, ["banner"]],
      ["Business details", ["email", "hours"]],
      ["Search engines", ["home_title"]],
    ]);
  });

  it("reads a config stored before groups existed", () => {
    const old = { slots: cfg.slots.map((f) => ({ ...f, group: undefined })) } as unknown as Parameters<typeof slotSections>[0];
    expect(slotSections(old)).toHaveLength(1);
  });

  it("refuses a slot in a group that does not exist, two groups with one name, and a group on a collection's field", () => {
    const problems = (input: unknown) => SiteConfig.safeParse(input).error?.issues.map((i) => i.message) ?? [];
    expect(problems({ version: 1, slots: [{ key: "a", label: "A", type: "text", group: "nowhere" }] })).toEqual(['There is no group called "nowhere". Add it to groups.']);
    expect(
      problems({
        version: 1,
        groups: [
          { key: "g", label: "G" },
          { key: "g", label: "G again" },
        ],
      }),
    ).toEqual(['Two groups are called "g". Each needs its own name.']);
    expect(problems({ version: 1, groups: [{ key: "g", label: "G" }], collections: [{ key: "c", label: { one: "C", many: "Cs" }, fields: [{ key: "t", label: "T", type: "text", group: "g" }] }] })).toEqual(["Only a slot has a group."]);
  });

  it("takes up to 120 slots", () => {
    const slots = (n: number) => Array.from({ length: n }, (_, i) => ({ key: `s${i}`, label: `S ${i}`, type: "text" }));
    expect(SiteConfig.safeParse({ version: 1, slots: slots(120) }).success).toBe(true);
    expect(SiteConfig.safeParse({ version: 1, slots: slots(121) }).success).toBe(false);
  });

  it("checks opening hours on the way in and passes stored ones through", () => {
    const hours = { week, exceptions: [{ date: "2026-12-25", label: "Christmas Day" }] };
    expect(checkValues(cfg.slots, { hours }, { partial: true })).toEqual({ values: { hours }, problems: {} });
    expect(checkValues(cfg.slots, { hours: { week: { mon: { open: "17:00", close: "08:00" } }, exceptions: [] } }, { partial: true }).problems).toEqual({ hours: "On Monday the closing time must be after the opening time." });
    expect(checkValues(cfg.slots, { hours: { week: {}, exceptions: [] } }, { partial: true }).problems).toEqual({ hours: "Add opening hours." });
    expect(checkValues(cfg.slots, { hours: "9 to 5" }, { partial: true }).problems).toEqual({ hours: "Set the opening hours." });
    expect(shapeValues(cfg.slots, { hours }).hours).toEqual(hours);
    // Free text stored under the same name before the field became `hours` reads as empty.
    expect(shapeValues(cfg.slots, { hours: "Mon to Fri 9 to 5" }).hours).toBeNull();
  });
});
