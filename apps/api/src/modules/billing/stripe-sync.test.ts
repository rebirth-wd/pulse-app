/**
 * `pnpm stripe:sync` (scripts/stripe-sync.mjs) against an in-memory stand-in for api.stripe.com: no network,
 * no Stripe account. Checks that it only ever runs with a test-mode key, creates what is missing, and changes
 * nothing on a second run.
 */
import { describe, expect, it } from "vitest";
import { PAID_PLAN_IDS, PLANS } from "@rebirth-wd/shared";
import { isTestKey, sync, WEBHOOK_EVENTS, type SyncPlan } from "../../../scripts/stripe-sync.mjs";
import { HANDLED_EVENTS } from "./service";

const API_URL = "https://api.example.test";
const HOOK_URL = `${API_URL}/v1/billing/stripe/webhook`;
const plans: SyncPlan[] = [{ id: "leads", name: "Leads", summary: "Enquiry tracker.", lookupKey: PLANS.leads.lookupKey!, priceAud: 29 }];

type Obj = Record<string, unknown> & { id: string };

function fakeStripeAccount(opts: { livemode?: boolean } = {}) {
  const state = { products: [] as Obj[], prices: [] as Obj[], configs: [] as Obj[], hooks: [] as Obj[], rates: [] as Obj[] };
  const writes: string[] = [];
  let n = 0;
  const list = (params: URLSearchParams, prefix: string) => [...params].filter(([k]) => k.startsWith(prefix)).map(([, v]) => v);
  const impl = async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.origin !== "https://api.stripe.com") throw new Error(`unexpected fetch ${url}`);
    if (new Headers(init?.headers).get("authorization") !== "Bearer sk_test_never_real") return Response.json({ error: { type: "invalid_request_error" } }, { status: 401 });
    const method = init?.method ?? "GET";
    const path = url.pathname.replace("/v1", "");
    const p = method === "GET" ? url.searchParams : new URLSearchParams(String(init?.body ?? ""));
    if (method !== "GET") writes.push(`${method} ${path}`);
    const notFound = () => Response.json({ error: { code: "resource_missing" } }, { status: 404 });

    if (method === "GET" && path === "/prices") {
      const key = p.get("lookup_keys[0]");
      return Response.json({ data: state.prices.filter((x) => x.lookup_key === key && x.active) });
    }
    if (method === "POST" && path === "/prices") {
      // transfer_lookup_key: the key moves to the new price, as in Stripe.
      for (const old of state.prices) if (old.lookup_key === p.get("lookup_key")) old.lookup_key = null;
      const price = {
        id: `price_${++n}`,
        active: true,
        livemode: !!opts.livemode,
        product: p.get("product"),
        currency: p.get("currency"),
        unit_amount: Number(p.get("unit_amount")),
        recurring: { interval: p.get("recurring[interval]") },
        lookup_key: p.get("lookup_key"),
      };
      state.prices.push(price);
      return Response.json(price);
    }
    if (method === "GET" && path.startsWith("/products/")) {
      const found = state.products.find((x) => x.id === path.split("/")[2]);
      return found ? Response.json(found) : notFound();
    }
    if (method === "POST" && path === "/products") {
      const product = { id: p.get("id")!, name: p.get("name") };
      state.products.push(product);
      return Response.json(product);
    }
    if (method === "GET" && path === "/billing_portal/configurations") return Response.json({ data: state.configs });
    if (method === "POST" && path.startsWith("/billing_portal/configurations")) {
      const id = path.split("/")[3];
      const fields = {
        metadata: { pulse: p.get("metadata[pulse]"), pulse_prices: p.get("metadata[pulse_prices]") },
        cancel: [p.get("features[subscription_cancel][enabled]"), p.get("features[subscription_cancel][mode]")],
        updates: list(p, "features[customer_update][allowed_updates]"),
        switching: p.get("features[subscription_update][enabled]"),
        switchProducts: [...p].filter(([k]) => /^features\[subscription_update\]\[products\]\[\d+\]\[product\]$/.test(k)).map(([, v]) => v),
        switchPrices: [...p].filter(([k]) => /^features\[subscription_update\]\[products\]\[\d+\]\[prices\]\[0\]$/.test(k)).map(([, v]) => v),
      };
      if (id) {
        const found = state.configs.find((x) => x.id === id);
        if (!found) return notFound();
        return Response.json(Object.assign(found, fields));
      }
      const config = { id: `bpc_${++n}`, ...fields };
      state.configs.push(config);
      return Response.json(config);
    }
    if (method === "GET" && path === "/webhook_endpoints") return Response.json({ data: state.hooks });
    if (method === "POST" && path === "/webhook_endpoints") {
      const hook = { id: `we_${++n}`, url: p.get("url"), status: "enabled", enabled_events: list(p, "enabled_events") };
      state.hooks.push(hook);
      return Response.json({ ...hook, secret: `whsec_fake_${n}` });
    }
    if (path.startsWith("/webhook_endpoints/")) {
      const i = state.hooks.findIndex((x) => x.id === path.split("/")[2]);
      if (i < 0) return notFound();
      if (method === "DELETE") return Response.json({ id: state.hooks.splice(i, 1)[0]!.id, deleted: true });
      Object.assign(state.hooks[i]!, { enabled_events: list(p, "enabled_events"), status: "enabled" });
      return Response.json(state.hooks[i]);
    }
    if (method === "GET" && path === "/tax_rates") return Response.json({ data: state.rates });
    if (method === "POST" && path === "/tax_rates") {
      const rate = { id: `txr_${++n}`, percentage: Number(p.get("percentage")), inclusive: p.get("inclusive") === "true", country: p.get("country"), metadata: { pulse: p.get("metadata[pulse]") } };
      state.rates.push(rate);
      return Response.json(rate);
    }
    return notFound();
  };
  return { state, writes, fetch: impl as typeof fetch };
}

describe("stripe:sync", () => {
  it("refuses anything but a test-mode key, before any request is made", async () => {
    expect(["sk_test_x", "rk_test_x"].map(isTestKey)).toEqual([true, true]);
    for (const key of ["sk_live_x", "rk_live_x", "pk_test_x", "", "whsec_x"]) {
      const account = fakeStripeAccount();
      let requests = 0;
      const counting = (async (...a: Parameters<typeof fetch>) => (requests++, account.fetch(...a))) as typeof fetch;
      await expect(sync({ key, apiUrl: API_URL, plans, fetch: counting })).rejects.toThrow("test-mode key");
      expect(requests).toBe(0);
    }
  });

  it("stops if Stripe answers with live-mode data", async () => {
    const account = fakeStripeAccount({ livemode: true });
    await sync({ key: "sk_test_never_real", apiUrl: API_URL, plans, fetch: account.fetch });
    await expect(sync({ key: "sk_test_never_real", apiUrl: API_URL, plans, fetch: account.fetch })).rejects.toThrow("live-mode data");
  });

  it("creates the product, price, portal configuration and webhook once, then changes nothing", async () => {
    const account = fakeStripeAccount();
    const first = await sync({ key: "sk_test_never_real", apiUrl: `${API_URL}/`, plans, fetch: account.fetch });
    expect(account.writes).toEqual(["POST /products", "POST /prices", "POST /billing_portal/configurations", "POST /webhook_endpoints"]);
    expect(account.state.prices).toMatchObject([{ product: "pulse_leads", currency: "aud", unit_amount: 2900, recurring: { interval: "month" }, lookup_key: "pulse_leads_monthly" }]);
    // One plan on sale: nothing to switch between, so plan switching is off in the portal.
    expect(account.state.configs).toMatchObject([{ cancel: ["true", "at_period_end"], updates: ["email", "address", "tax_id"], switching: "false", switchProducts: [] }]);
    expect(account.state.hooks).toMatchObject([{ url: HOOK_URL, enabled_events: WEBHOOK_EVENTS }]);
    expect(first.webhook).toEqual({ id: account.state.hooks[0]!.id, created: true, secret: expect.stringMatching(/^whsec_fake_/) });
    expect(first.gstTaxRate).toBeNull();
    expect(account.state.rates).toEqual([]);

    account.writes.length = 0;
    const second = await sync({ key: "sk_test_never_real", apiUrl: API_URL, plans, fetch: account.fetch });
    expect(account.writes).toEqual([]);
    expect(second).toEqual({ ...first, webhook: { id: first.webhook.id, created: false } });
  });

  it("a new price takes over the lookup key; the product is reused", async () => {
    const account = fakeStripeAccount();
    const first = await sync({ key: "sk_test_never_real", apiUrl: API_URL, plans, fetch: account.fetch });
    account.writes.length = 0;
    const second = await sync({ key: "sk_test_never_real", apiUrl: API_URL, plans: [{ ...plans[0]!, priceAud: 35 }], fetch: account.fetch });
    expect(account.writes).toEqual(["POST /prices"]);
    expect(second.prices.leads).not.toBe(first.prices.leads);
    expect(account.state.prices.filter((x) => x.lookup_key === "pulse_leads_monthly")).toMatchObject([{ unit_amount: 3500 }]);
  });

  it("lets businesses switch plans in the portal once two plans are on sale, and updates that only when the prices change", async () => {
    const account = fakeStripeAccount();
    const key = "sk_test_never_real";
    const first = await sync({ key, apiUrl: API_URL, plans, fetch: account.fetch });
    const two: SyncPlan[] = [...plans, { id: "site", name: "Site", summary: "Content.", lookupKey: PLANS.site.lookupKey!, priceAud: 59 }];
    account.writes.length = 0;
    const second = await sync({ key, apiUrl: API_URL, plans: two, fetch: account.fetch });
    expect(account.writes).toEqual(["POST /products", "POST /prices", `POST /billing_portal/configurations/${first.portalConfiguration}`]);
    expect(second.portalConfiguration).toBe(first.portalConfiguration);
    expect(account.state.configs).toMatchObject([
      { switching: "true", switchProducts: ["pulse_leads", "pulse_site"], switchPrices: [second.prices.leads, second.prices.site], cancel: ["true", "at_period_end"] },
    ]);
    account.writes.length = 0;
    await sync({ key, apiUrl: API_URL, plans: two, fetch: account.fetch });
    expect(account.writes).toEqual([]);
    // A price change replaces the price, so the portal has to learn the new one.
    await sync({ key, apiUrl: API_URL, plans: [two[0]!, { ...two[1]!, priceAud: 65 }], fetch: account.fetch });
    expect(account.writes).toEqual(["POST /prices", `POST /billing_portal/configurations/${first.portalConfiguration}`]);
    expect((account.state.configs[0] as unknown as { switchPrices: string[] }).switchPrices[1]).not.toBe(second.prices.site);
  });

  it("--recreate-webhook issues a new signing secret; --gst adds one inclusive 10% rate", async () => {
    const account = fakeStripeAccount();
    const first = await sync({ key: "sk_test_never_real", apiUrl: API_URL, plans, fetch: account.fetch });
    const again = await sync({ key: "sk_test_never_real", apiUrl: API_URL, plans, fetch: account.fetch, recreateWebhook: true, gst: true });
    expect(again.webhook.created).toBe(true);
    expect(again.webhook.secret).not.toBe(first.webhook.secret);
    expect(account.state.hooks).toHaveLength(1);
    expect(account.state.rates).toMatchObject([{ percentage: 10, inclusive: true, country: "AU" }]);
    const third = await sync({ key: "sk_test_never_real", apiUrl: API_URL, plans, fetch: account.fetch, gst: true });
    expect(third.gstTaxRate).toBe(again.gstTaxRate);
    expect(account.state.rates).toHaveLength(1);
  });

  it("subscribes the webhook to exactly the events the Worker handles, and only sells plans that are available", () => {
    expect([...WEBHOOK_EVENTS].sort()).toEqual([...HANDLED_EVENTS].sort());
    expect(PAID_PLAN_IDS.filter((id) => PLANS[id].available)).toEqual(["leads", "site"]);
  });
});
