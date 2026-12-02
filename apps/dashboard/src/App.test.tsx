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
  OperatorSignIn: () => <p>OPERATOR-SIGN-IN</p>,
  signOut: () => {},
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
    // The client sign-in never offers the operator one (D65).
    expect(html).not.toContain("OPERATOR-SIGN-IN");
    expect(html).not.toContain("/operator");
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
  it("gates the enquiry pages on the enquiries module and leaves the plan page open to every plan", () => {
    const by = Object.fromEntries(features.map((f) => [f.path, f.requires]));
    expect(by).toEqual({ "/": "enquiries", "/analytics": "analytics", "/content": "content", "/settings": "enquiries", "/billing": undefined });
  });
});

describe("invite a client's login (D72)", () => {
  it("writes the invitation with the dashboard's sign-up address and the business name, and addresses the email", async () => {
    const { inviteMailto, inviteText, signUpAddress } = await import("./features/operator/InviteLogin");
    expect(signUpAddress("https://dash.example/")).toBe("https://dash.example/sign-up");
    const text = inviteText("Calder + Vale", "https://dash.example");
    expect(text).toContain("1. Open https://dash.example/sign-up and create your login");
    expect(text).toContain("type: Calder + Vale");
    expect(text).toContain('Press "Link this business"');
    const url = new URL(inviteMailto(" owner@calder.example ", "Calder + Vale", "https://dash.example"));
    expect(url.protocol).toBe("mailto:");
    expect(decodeURIComponent(url.pathname)).toBe("owner@calder.example");
    expect(url.searchParams.get("subject")).toBe("Your website dashboard for Calder + Vale");
    expect(url.searchParams.get("body")).toBe(text);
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

describe("operator helpers", () => {
  it("counts unseen bell items: newer leads plus every pending request", async () => {
    const { unseenCount } = await import("./features/operator/Bell");
    const lead = (createdAt: string) => ({ id: crypto.randomUUID(), tenantId: crypto.randomUUID(), tenantName: "A", projectLabel: "Kitchen", suburb: null, status: "new", createdAt });
    const n = {
      leads: [lead("2026-11-29T10:00:00Z"), lead("2026-11-29T08:00:00Z")],
      pendingRequests: [{ orgId: "org_x", orgName: "X", status: "pending" as const, requestedAt: "2026-11-29T07:00:00Z" }],
      overdue: [],
    };
    expect(unseenCount(undefined, 0)).toBe(0);
    expect(unseenCount(n, 0)).toBe(3);
    expect(unseenCount(n, Date.parse("2026-11-29T09:00:00Z"))).toBe(2);
    expect(unseenCount({ ...n, pendingRequests: [] }, Date.parse("2026-11-29T11:00:00Z"))).toBe(0);
  });
  it("describes audit entries in plain words", async () => {
    const { describeAudit } = await import("./features/operator/Operator");
    expect(describeAudit("link", { orgId: "org_1", previousOrgId: null }, "Calder + Vale")).toBe("Linked Calder + Vale");
    expect(describeAudit("link", { previousOrgId: "org_0" }, "Calder + Vale")).toBe("Linked Calder + Vale (replacing its previous link)");
    expect(describeAudit("create_tenant", { name: "Gamma", orgId: "org_g" })).toBe("Added Gamma and linked it");
    expect(describeAudit("suspend", {}, "Gamma")).toBe("Suspended Gamma");
    expect(describeAudit("add_site", { name: "Cafe website", siteKey: "pk_cafe_website_abc123" }, "Corner Cafe")).toBe("Corner Cafe added its website (Cafe website)");
  });
});
