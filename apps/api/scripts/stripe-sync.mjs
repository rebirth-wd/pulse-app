// Sets up Stripe TEST MODE for Pulse billing (D34). Safe to run again and again: it only creates what is missing.
//
//   STRIPE_SECRET_KEY=sk_test_... pnpm --filter @rebirth-wd/api stripe:sync [--api-url https://...] [--gst]
//       [--recreate-webhook] [--out file.json]
//
// It makes sure these exist in the Stripe account the key belongs to:
//   1. one Product and one monthly AUD Price per plan that is on sale, found by lookup key (pulse_<plan>_monthly)
//   2. a Customer Portal configuration (card update, invoices, cancel at period end, and switching
//      between plans once two or more are on sale)
//   3. the webhook endpoint <api-url>/v1/billing/stripe/webhook for the three subscription events
//   4. with --gst: a fixed "GST 10% inclusive" tax rate (only for a GST-registered seller, D40)
//
// It refuses any key that is not a test-mode key. Live mode is set up by hand, once, by Alex.
// The webhook signing secret is only ever written to the --out file (never printed), because Stripe shows it
// once, when the endpoint is created. The deploy workflow stores it as the Worker secret STRIPE_WEBHOOK_SECRET.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const STRIPE = "https://api.stripe.com/v1";
export const WEBHOOK_EVENTS = ["customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted"];
const PORTAL_TAG = "pulse-portal-v1";

export function isTestKey(key) {
  return /^(sk|rk)_test_/.test(key ?? "");
}

/** "leads:29,site:59" -> { leads: 29, site: 59 }. Whole dollars only. */
export function parsePrices(text) {
  const out = {};
  for (const part of (text ?? "").split(",")) {
    const [plan, amount] = part.split(":").map((s) => s.trim());
    if (plan && /^\d+$/.test(amount ?? "")) out[plan] = Number(amount);
  }
  return out;
}

function client(key, fetchImpl) {
  return async function call(method, path, params = []) {
    const body = new URLSearchParams(params);
    const headers = { authorization: `Bearer ${key}` };
    let url = STRIPE + path;
    const init = { method, headers };
    if (method === "GET") {
      if ([...body].length) url += `?${body}`;
    } else if (method === "POST") {
      headers["content-type"] = "application/x-www-form-urlencoded";
      init.body = body.toString();
    }
    const res = await fetchImpl(url, init);
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(`Stripe ${method} ${path}: ${res.status} ${json?.error?.code ?? json?.error?.type ?? ""} ${json?.error?.message ?? ""}`.trim());
      err.status = res.status;
      throw err;
    }
    return json;
  };
}

/**
 * @param {{ key: string, apiUrl: string, plans: { id: string, name: string, summary: string, lookupKey: string, priceAud: number }[],
 *           gst?: boolean, recreateWebhook?: boolean, fetch?: typeof fetch, log?: (line: string) => void }} o
 */
export async function sync(o) {
  if (!isTestKey(o.key)) throw new Error("STRIPE_SECRET_KEY must be a test-mode key (sk_test_ or rk_test_). This script never touches live mode.");
  const call = client(o.key, o.fetch ?? fetch);
  const log = o.log ?? (() => {});
  const result = { livemode: false, prices: {}, portalConfiguration: "", webhook: { id: "", created: false }, gstTaxRate: null };

  // 1. Products and Prices. A Price cannot be edited, so a new amount means a new Price that takes over the lookup key.
  for (const plan of o.plans) {
    const amount = plan.priceAud * 100;
    const found = await call("GET", "/prices", [["lookup_keys[0]", plan.lookupKey], ["active", "true"], ["limit", "1"]]);
    const price = found.data?.[0];
    if (price?.livemode) throw new Error("Stripe answered with live-mode data. Stopping.");
    if (price && price.unit_amount === amount && price.currency === "aud" && price.recurring?.interval === "month") {
      result.prices[plan.id] = price.id;
      log(`price ${plan.lookupKey}: ok (${price.id})`);
      continue;
    }
    const productId = `pulse_${plan.id}`;
    try {
      await call("GET", `/products/${productId}`);
    } catch (e) {
      if (e.status !== 404) throw e;
      await call("POST", "/products", [["id", productId], ["name", `Rebirth Pulse ${plan.name}`], ["description", plan.summary], ["metadata[plan]", plan.id]]);
      log(`product ${productId}: created`);
    }
    const created = await call("POST", "/prices", [
      ["product", productId],
      ["currency", "aud"],
      ["unit_amount", String(amount)],
      ["recurring[interval]", "month"],
      ["lookup_key", plan.lookupKey],
      ["transfer_lookup_key", "true"],
      ["nickname", `${plan.name} monthly`],
    ]);
    result.prices[plan.id] = created.id;
    log(`price ${plan.lookupKey}: created at A$${plan.priceAud} (${created.id})`);
  }

  // 2. Customer Portal. Ours is found by its metadata tag; the Worker passes its id, so no Dashboard step is needed.
  // With two or more plans on sale the portal also lets a business switch between them (prorated). The price ids
  // it may switch between are kept in metadata, so the configuration is only updated when that list changes.
  const switchable = o.plans.length >= 2 ? o.plans.map((p) => [`pulse_${p.id}`, result.prices[p.id]]) : [];
  const fingerprint = switchable.map(([, price]) => price).join(",");
  const features = [
    ["features[invoice_history][enabled]", "true"],
    ["features[payment_method_update][enabled]", "true"],
    ["features[customer_update][enabled]", "true"],
    ["features[customer_update][allowed_updates][0]", "email"],
    ["features[customer_update][allowed_updates][1]", "address"],
    ["features[customer_update][allowed_updates][2]", "tax_id"],
    ["features[subscription_cancel][enabled]", "true"],
    ["features[subscription_cancel][mode]", "at_period_end"],
    ["features[subscription_update][enabled]", switchable.length ? "true" : "false"],
    ...(switchable.length
      ? [
          ["features[subscription_update][default_allowed_updates][0]", "price"],
          ["features[subscription_update][proration_behavior]", "create_prorations"],
          ...switchable.flatMap(([product, price], i) => [
            [`features[subscription_update][products][${i}][product]`, product],
            [`features[subscription_update][products][${i}][prices][0]`, price],
          ]),
        ]
      : []),
    ["metadata[pulse]", PORTAL_TAG],
    ["metadata[pulse_prices]", fingerprint],
  ];
  const configs = await call("GET", "/billing_portal/configurations", [["active", "true"], ["limit", "100"]]);
  const ours = configs.data?.find((c) => c.metadata?.pulse === PORTAL_TAG);
  if (ours) {
    result.portalConfiguration = ours.id;
    if ((ours.metadata?.pulse_prices ?? "") === fingerprint) log(`portal configuration: ok (${ours.id})`);
    else {
      await call("POST", `/billing_portal/configurations/${ours.id}`, features);
      log(`portal configuration: updated, ${switchable.length ? `plan switching between ${o.plans.map((p) => p.name).join(", ")}` : "plan switching off"} (${ours.id})`);
    }
  } else {
    const made = await call("POST", "/billing_portal/configurations", [["name", "Rebirth Pulse"], ...features]);
    result.portalConfiguration = made.id;
    log(`portal configuration: created (${made.id})`);
  }

  // 3. Webhook endpoint. Stripe shows the signing secret only at creation, so "recreate" is how to get a new one.
  const url = `${o.apiUrl.replace(/\/+$/, "")}/v1/billing/stripe/webhook`;
  const hooks = await call("GET", "/webhook_endpoints", [["limit", "100"]]);
  let hook = hooks.data?.find((h) => h.url === url);
  if (hook && o.recreateWebhook) {
    await call("DELETE", `/webhook_endpoints/${hook.id}`);
    log(`webhook ${hook.id}: deleted to issue a new signing secret`);
    hook = undefined;
  }
  const events = WEBHOOK_EVENTS.map((e, i) => [`enabled_events[${i}]`, e]);
  if (hook) {
    const same = hook.status === "enabled" && WEBHOOK_EVENTS.every((e) => hook.enabled_events?.includes(e)) && hook.enabled_events.length === WEBHOOK_EVENTS.length;
    if (!same) await call("POST", `/webhook_endpoints/${hook.id}`, [...events, ["disabled", "false"]]);
    result.webhook = { id: hook.id, created: false };
    log(`webhook ${url}: ${same ? "ok" : "updated"} (${hook.id})`);
  } else {
    const made = await call("POST", "/webhook_endpoints", [["url", url], ["description", "Rebirth Pulse subscriptions"], ...events]);
    result.webhook = { id: made.id, created: true, secret: made.secret };
    log(`webhook ${url}: created (${made.id})`);
  }

  // 4. GST (D40): only when asked for.
  if (o.gst) {
    const rates = await call("GET", "/tax_rates", [["active", "true"], ["inclusive", "true"], ["limit", "100"]]);
    const rate = rates.data?.find((r) => r.metadata?.pulse === "gst" && r.percentage === 10 && r.country === "AU");
    if (rate) result.gstTaxRate = rate.id;
    else {
      const made = await call("POST", "/tax_rates", [["display_name", "GST"], ["percentage", "10"], ["inclusive", "true"], ["country", "AU"], ["jurisdiction", "AU"], ["metadata[pulse]", "gst"]]);
      result.gstTaxRate = made.id;
    }
    log(`GST tax rate: ${result.gstTaxRate} (set BILLING_GST_TAX_RATE_ID to this)`);
  }
  return result;
}

/** Strips // and /* comments that are outside strings, so wrangler.jsonc can be read with JSON.parse. */
function parseJsonc(text) {
  return JSON.parse(text.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m, str) => str ?? "").replace(/,(\s*[}\]])/g, "$1"));
}

async function main(argv) {
  const flag = (name) => argv.includes(name);
  const value = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const { PLANS, PAID_PLAN_IDS } = await import("@rebirth-wd/shared");
  const wrangler = parseJsonc(readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8"));
  const prices = parsePrices(process.env.BILLING_PRICES_AUD ?? wrangler.vars?.BILLING_PRICES_AUD);
  // Only plans that are on sale: a plan whose module is not built yet gets no Price, so it cannot be bought.
  const plans = PAID_PLAN_IDS.filter((id) => PLANS[id].available && prices[id] > 0).map((id) => ({
    id,
    name: PLANS[id].name,
    summary: PLANS[id].summary,
    lookupKey: PLANS[id].lookupKey,
    priceAud: prices[id],
  }));
  const apiUrl = value("--api-url") ?? process.env.PULSE_API_URL ?? "https://rebirth-pulse-api.alexharris0079.workers.dev";
  const result = await sync({ key: process.env.STRIPE_SECRET_KEY, apiUrl, plans, gst: flag("--gst"), recreateWebhook: flag("--recreate-webhook"), log: console.log });
  const out = value("--out");
  if (out) writeFileSync(out, JSON.stringify(result));
  else if (result.webhook.created) console.log("A new webhook signing secret was issued but not saved. Run again with --recreate-webhook --out <file> to capture it.");
  console.log("Stripe test mode is in sync.");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
