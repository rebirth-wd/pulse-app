import { EnquiryCreate, fieldErrors, MIN_FILL_MS, type EnquiryCreated, type ModuleLocked } from "@rebirth-wd/shared";
import { loadSite } from "../../lib/site";
import { corsHeaders, originAllowed } from "../../lib/origin";
import { withinLimit } from "../../lib/rate-limit";
import { reportError } from "../../lib/report";
import { verifyTurnstile } from "../../lib/turnstile";
import type { PulseModule } from "../../types";
import { createEnquiry, createSalesPitch, createSupplyOrder, MissingAnswersError, UnknownProjectError } from "./service";

const MAX_BODY = 64 * 1024;

export const enquiries: PulseModule = {
  name: "enquiries",
  routes(app) {
    // The widget posts text/plain JSON (a CORS "simple request": no preflight, half the requests).
    // A preflight is still answered for clients that send application/json.
    app.options("/enquiries", (c) => {
      const origin = c.req.header("origin");
      if (!origin) return c.body(null, 204);
      return c.body(null, 204, {
        ...corsHeaders(origin),
        "access-control-allow-methods": "POST",
        "access-control-allow-headers": "content-type",
        "access-control-max-age": "86400",
      });
    });

    app.post("/enquiries", async (c) => {
      const origin = c.req.header("origin");
      const raw = await c.req.text();
      if (raw.length > MAX_BODY) return c.json({ error: "too_large" }, 413);
      let json: unknown;
      try {
        json = JSON.parse(raw);
      } catch {
        return c.json({ error: "invalid_json" }, 400);
      }
      const parsed = EnquiryCreate.safeParse(json);
      if (!parsed.success) {
        const fields = fieldErrors(parsed.error);
        // Unknown origin gets no CORS header, so the browser hides the body anyway.
        return c.json({ error: "validation", fields }, 422, origin ? corsHeaders(origin) : {});
      }
      const input = parsed.data;
      // Flood protection (D46), before the database is opened: a script can fake the Origin header, and every
      // stored enquiry queues two emails. Checked per website + visitor first, then per website in total.
      const ip = c.req.header("cf-connecting-ip") ?? "unknown";
      if (!(await withinLimit(c.env, c.env.ENQUIRY_VISITOR_LIMITER, `${input.siteKey}:${ip}`)) || !(await withinLimit(c.env, c.env.ENQUIRY_SITE_LIMITER, input.siteKey))) {
        // No site has been loaded, so the Origin is unchecked. Echoing it exposes nothing: the body has no data.
        return c.json({ error: "rate_limited" }, 429, { ...(origin ? corsHeaders(origin) : {}), "retry-after": "60" });
      }
      const client = await c.var.db();
      const site = await loadSite(client, input.siteKey);
      if (!site) return c.json({ error: "unknown_site" }, 404);
      if (!originAllowed(origin, site.allowedOrigins)) return c.json({ error: "origin_not_allowed" }, 403);
      const cors = corsHeaders(origin);
      // Plan without the enquiry tracker (D33). The widget then offers the site's own form (D6).
      if (!site.modules.includes("enquiries")) return c.json<ModuleLocked>({ error: "module_locked", module: "enquiries" }, 402, cors);

      // Honeypot, or sent faster than a person can fill it in (D63): look successful to the bot, store nothing.
      // A sender that gives no time (the site's own no-JavaScript form) is not judged on it.
      if (input.company_website || (input.elapsedMs !== undefined && input.elapsedMs < MIN_FILL_MS)) return c.json<EnquiryCreated>({ id: crypto.randomUUID(), estimate: null }, 201, cors);

      if (site.config.turnstileSiteKey) {
        const secret = c.env.TURNSTILE_SECRET_KEY;
        if (!secret) {
          console.error("site requires Turnstile but TURNSTILE_SECRET_KEY is not set");
          return c.json({ error: "unavailable" }, 503, cors);
        }
        const ok = await verifyTurnstile(secret, input.turnstileToken, c.req.header("cf-connecting-ip"));
        if (!ok) return c.json({ error: "challenge_failed" }, 403, cors);
      }

      // A sales pitch is stored and nothing else happens: no alert, no reply to the sender, no feature jobs.
      if (input.kind === "sales") {
        try {
          const pitch = await createSalesPitch(client, site, input);
          return c.json<EnquiryCreated>({ id: pitch.id, estimate: null }, 201, cors);
        } catch (err) {
          if (err instanceof MissingAnswersError) return c.json({ error: "validation", fields: err.fields }, 422, cors);
          throw err;
        }
      }

      let row;
      try {
        row = input.kind === "supply" ? await createSupplyOrder(client, site, input) : await createEnquiry(client, site, input);
      } catch (err) {
        if (err instanceof MissingAnswersError) return c.json({ error: "validation", fields: err.fields }, 422, cors);
        if (err instanceof UnknownProjectError) return c.json({ error: "validation", fields: { project: "Choose the type of project." } }, 422, cors);
        throw err;
      }

      // D10: two email jobs per enquiry. A queue failure must not lose the lead: it is already stored.
      try {
        await c.env.EMAIL_QUEUE.sendBatch([
          { body: { type: "email.business_alert", tenantId: site.tenantId, enquiryId: row.id } },
          { body: { type: "email.lead_confirmation", tenantId: site.tenantId, enquiryId: row.id } },
        ]);
      } catch (err) {
        console.error("enqueue failed; lead stored without alerts", row.id, err);
        // The business is not told about this lead, so a person must be (D49).
        await reportError(c.env, err, { where: "enqueue", tags: { job: "email.business_alert" } });
      }
      // Phase 1 features listen for new enquiries (see `on` in PulseModule). Nothing is sent for a business with
      // no feature switched on, so its flow is exactly what it was.
      if (site.features.length) {
        try {
          await c.env.EMAIL_QUEUE.send({
            type: "enquiry.created",
            tenantId: site.tenantId,
            enquiryId: row.id,
            features: site.features,
            trackingConsent: site.features.includes("consent-banner") ? input.visitorConsent?.tracking === true : null,
          });
        } catch (err) {
          console.error("enqueue failed; lead stored without feature jobs", row.id, err);
        }
      }

      const estimate = row.estimateMin != null && row.estimateMax != null ? { min: row.estimateMin, max: row.estimateMax } : null;
      return c.json<EnquiryCreated>({ id: row.id, estimate }, 201, cors);
    });
  },
};
