/**
 * docs/SECTIONS.md is what a new client site's config is copied from, so every block in it must be a config Pulse
 * accepts. This reads the blocks out of the file and checks them.
 */
import { describe, expect, it } from "vitest";
import doc from "../../../docs/SECTIONS.md?raw";
import { SiteConfig } from "./site-config";

const blocks = [...doc.matchAll(/```ts\n([\s\S]*?)```/g)].map((m) => m[1]!);
// The blocks are plain object literals (data only), written the way a site's config file writes them.
const literal = (source: string) => new Function(`return (${source});`)() as unknown;

describe("the section catalogue (docs/SECTIONS.md)", () => {
  it("has a block of slots and a block of collections", () => {
    expect(blocks).toHaveLength(2);
  });

  it("is one config Pulse accepts, with every section the catalogue promises", () => {
    const slots = literal(`{ ${blocks[0]} }`) as { groups: unknown; slots: unknown };
    const collections = literal(`[ ${blocks[1]} ]`);
    const parsed = SiteConfig.safeParse({ version: 1, ...slots, collections });
    expect(parsed.error?.issues ?? []).toEqual([]);
    expect(parsed.data!.collections.map((c) => c.key)).toEqual(["blog", "services", "team", "testimonials", "faqs", "gallery", "menu", "specials", "events", "jobs", "downloads"]);
    expect(parsed.data!.slots.some((s) => s.type === "hours")).toBe(true);
    expect(parsed.data!.slots.every((s) => !s.group || parsed.data!.groups.some((g) => g.key === s.group))).toBe(true);
  });
});
