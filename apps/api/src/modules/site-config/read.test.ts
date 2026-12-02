/** Reading a website's site config (D67). The website is a stand-in behind `fetch`: nothing leaves the machine. */
import { describe, expect, it } from "vitest";
import { configUrl, parseSiteConfig, readSiteConfig } from "./read";

const ORIGIN = "https://calder.example";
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

describe("reading a website's config", () => {
  it("only ever asks an https origin (or this machine) for /pulse.config.json", () => {
    expect(configUrl("https://calder.example")).toBe("https://calder.example/pulse.config.json");
    expect(configUrl("https://calder.example/some/path?x=1")).toBe("https://calder.example/pulse.config.json");
    expect(configUrl("http://localhost:4321")).toBe("http://localhost:4321/pulse.config.json");
    expect(configUrl("http://calder.example")).toBeNull();
    expect(configUrl("https://user:pw@calder.example")).toBeNull();
    expect(configUrl("file:///etc/passwd")).toBeNull();
    expect(configUrl("nonsense")).toBeNull();
  });
  it("does not follow redirects, and says why a read failed", async () => {
    const ok = site(CONFIG);
    expect(await readSiteConfig([ORIGIN], ok.impl)).toMatchObject({ config: { version: 1 } });
    expect(ok.calls).toEqual([{ url: `${ORIGIN}/pulse.config.json`, redirect: "manual" }]);
    expect(await readSiteConfig([ORIGIN], site("", { status: 404 }).impl)).toMatchObject({ fail: { error: "config_not_found" } });
    expect(await readSiteConfig([ORIGIN], site("", { status: 302, headers: { location: "https://elsewhere.example/" } }).impl)).toMatchObject({ fail: { error: "config_not_found" } });
    expect(await readSiteConfig([ORIGIN], site("", { status: 500 }).impl)).toMatchObject({ fail: { error: "site_unreachable" } });
    expect(await readSiteConfig([ORIGIN], site("x".repeat(70_000)).impl)).toMatchObject({ fail: { error: "config_too_large" } });
    expect(await readSiteConfig([ORIGIN], site("<html>").impl)).toMatchObject({ fail: { error: "config_invalid" } });
    expect(await readSiteConfig(["http://calder.example"], ok.impl)).toMatchObject({ fail: { error: "site_unreachable" } });
    expect(
      await readSiteConfig([ORIGIN], (async () => {
        throw new Error("network");
      }) as unknown as typeof fetch),
    ).toMatchObject({ fail: { error: "site_unreachable" } });
  });
  it("points at the place in the file that is wrong", () => {
    expect(parseSiteConfig(JSON.stringify({ version: 1, slots: [{ key: "a", label: "A", type: "select" }] }))).toEqual({
      fail: { error: "config_invalid", message: "/pulse.config.json has a problem at slots.0.options: A select field needs its choices.", problems: { "slots.0.options": "A select field needs its choices." } },
    });
  });
});

