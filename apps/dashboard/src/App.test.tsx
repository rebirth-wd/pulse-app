import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { App } from "./App";
import { AuthContext, type Auth } from "./auth/context";
import { features } from "./features/registry";
import { formatRange, initials, parseDollars, timeAgo } from "./lib/format";

const auth = (over: Partial<Auth>): Auth => ({
  status: "signed-in",
  orgId: "org_1",
  getToken: async () => "t",
  SignIn: () => <p>SIGN-IN</p>,
  ChooseOrg: () => <p>CHOOSE-ORG</p>,
  AccountControls: () => null,
  ...over,
});

const render = (a: Auth) =>
  renderToStaticMarkup(
    <AuthContext.Provider value={a}>
      <App apiBase="https://api.example" />
    </AuthContext.Provider>,
  );

describe("App auth gate", () => {
  it("shows sign-in when signed out, inside a main landmark", () => {
    const html = render(auth({ status: "signed-out", orgId: null }));
    expect(html).toContain("<main");
    expect(html).toContain("SIGN-IN");
    expect(html).toContain("pulse-auth");
  });
  it("asks for an organisation when signed in without one", () => {
    const html = render(auth({ orgId: null }));
    expect(html).toContain("CHOOSE-ORG");
    expect(html).toContain("pulse-auth");
  });
  it("shows a status while auth loads", () => {
    expect(render(auth({ status: "loading" }))).toContain('role="status"');
  });
});

describe("feature registry", () => {
  it("has unique paths and a home page", () => {
    const paths = features.map((f) => f.path);
    expect(new Set(paths).size).toBe(paths.length);
    expect(paths).toContain("/");
  });
});

describe("format", () => {
  it("parses dollar input", () => {
    expect(parseDollars("$48,000")).toBe(48000);
    expect(parseDollars("48k")).toBe(48000);
    expect(parseDollars("  ")).toBeNull();
    expect(parseDollars("lots")).toBeUndefined();
    expect(parseDollars("-5")).toBeUndefined();
  });
  it("formats ranges, initials and ages", () => {
    expect(formatRange({ min: 35000, max: 90000 })).toBe("$35k to $90k");
    expect(initials("sam de lead")).toBe("SL");
    expect(initials("Cher")).toBe("C");
    const now = Date.parse("2026-11-29T10:00:00Z");
    expect(timeAgo("2026-11-29T09:59:30Z", now)).toBe("just now");
    expect(timeAgo("2026-11-29T07:00:00Z", now)).toBe("3 h ago");
    expect(timeAgo("2026-11-28T10:00:00Z", now)).toBe("1 day ago");
  });
});
