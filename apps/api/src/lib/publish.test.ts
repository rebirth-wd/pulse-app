import { describe, expect, it } from "vitest";
import { publishState, publishTargets, startPublish } from "./publish";

describe("publish now (D70)", () => {
  it("reads the targets and leaves out an entry that does not parse", () => {
    const t = publishTargets("pk_site_one_0001=acme/site-one:deploy.yml, pk_site_two_0001=acme/two:build.yaml@release, nonsense, pk_bad_key_00001=acme/../x:deploy.yml@a b,pk_x=a/b:c.yml");
    expect([...t]).toEqual([
      ["pk_site_one_0001", { repo: "acme/site-one", workflow: "deploy.yml", ref: "main" }],
      ["pk_site_two_0001", { repo: "acme/two", workflow: "build.yaml", ref: "release" }],
    ]);
    expect(publishTargets(undefined).size).toBe(0);
  });
  it("is off without a target or without the token, and says which", () => {
    const targets = "pk_site_one_0001=acme/site-one:deploy.yml";
    expect(publishState({}, ["pk_site_one_0001"])).toMatchObject({ on: false, target: null });
    expect(publishState({ PUBLISH_TARGETS: targets, PUBLISH_GITHUB_TOKEN: "t" }, ["pk_other_site_01"])).toMatchObject({ on: false, target: null, note: expect.stringContaining("PUBLISH_TARGETS") });
    expect(publishState({ PUBLISH_TARGETS: targets }, ["pk_site_one_0001"])).toMatchObject({ on: false, target: { repo: "acme/site-one" }, note: expect.stringContaining("PUBLISH_GITHUB_TOKEN") });
    expect(publishState({ PUBLISH_TARGETS: targets, PUBLISH_GITHUB_TOKEN: "t" }, ["pk_older_key_0001", "pk_site_one_0001"])).toEqual({ on: true, note: null, target: { repo: "acme/site-one", workflow: "deploy.yml", ref: "main" } });
  });
  it("starts the site's workflow on GitHub and reports a refusal or an outage as false", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const github = (status: number) => (async (url: string | URL | Request, init?: RequestInit) => (calls.push({ url: String(url), init: init! }), new Response(null, { status }))) as typeof fetch;
    const target = { repo: "acme/site-one", workflow: "deploy.yml", ref: "main" };
    expect(await startPublish({ PUBLISH_GITHUB_TOKEN: "tok" }, target, github(204))).toBe(true);
    expect(calls[0]!.url).toBe("https://api.github.com/repos/acme/site-one/actions/workflows/deploy.yml/dispatches");
    expect(calls[0]!.init.method).toBe("POST");
    expect(calls[0]!.init.body).toBe('{"ref":"main"}');
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe("Bearer tok");
    expect(await startPublish({ PUBLISH_GITHUB_TOKEN: "tok" }, target, github(403))).toBe(false);
    expect(await startPublish({ PUBLISH_GITHUB_TOKEN: "tok" }, target, (async () => Promise.reject(new TypeError("network"))) as typeof fetch)).toBe(false);
  });
});
