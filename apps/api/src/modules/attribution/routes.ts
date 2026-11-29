import { inTenant, operatorFeatureRepo, tenantFeatures } from "@rebirth-wd/db";
import type { EnquiryAttributionState, MonthlyReportQueued, SourcesReport } from "@rebirth-wd/shared";
import { withClient } from "../../lib/db";
import { sendEmail } from "../../lib/email";
import { requireFeature } from "../../lib/features";
import { UUID } from "../../lib/http";
import { tenantSender } from "../../lib/tenant-email";
import { currentPeriod, periodRange } from "../../lib/time";
import type { PulseModule } from "../../types";
import { queueMonthlyReports } from "./jobs";
import { attributionFor, monthlyReport, sourceLabel, withLabel } from "./service";

const FEATURE = "attribution" as const;
const on = requireFeature(FEATURE);

/**
 * Attribution and reporting (toggle `attribution`): source, referrer, UTM and landing page on every enquiry,
 * pages viewed only with the visitor's tracking consent, a sources report, and the monthly email to the owner.
 * Pipeline status and job value are the existing inbox fields; this module only reads them.
 */
export const attribution: PulseModule = {
  name: "attribution",
  jobs: [queueMonthlyReports],
  on: {
    async "enquiry.created"(job, env, deps) {
      if (!job.features.includes(FEATURE)) return;
      await withClient(deps, env, (c) =>
        inTenant(c, job.tenantId, async (r) => {
          const e = await r.enquiries.get(job.enquiryId);
          // Without the consent banner there is no way to ask, so pages are not kept (trackingConsent is null).
          if (e) await r.attribution.record(attributionFor(e.id, e.journey, job.trackingConsent === true));
        }),
      );
    },
  },
  queues: {
    async "email.monthly_report"(job, env, deps) {
      if (job.type !== "email.monthly_report") return;
      await withClient(deps, env, async (c) => {
        // Switched off since the job was queued: nothing runs.
        if (!(await tenantFeatures(c, job.tenantId)).includes(FEATURE)) return;
        const range = periodRange(job.period);
        const to = job.kind === "manual" ? new Date(Math.min(Date.now(), range.to.getTime())) : range.to;
        await inTenant(c, job.tenantId, async (r) => {
          const t = await r.tenant.get();
          if (!t?.notifyEmail) return;
          const stats = await r.reports.stats(range.from, to);
          // Logged before sending, in one transaction: a second scheduled job for the month stops here, and a
          // failed send rolls the log back so the retry sends it.
          if (!(await r.reports.log(job.period, job.kind, stats))) return;
          await sendEmail(env, { audience: "business", to: t.notifyEmail, ...monthlyReport(t.name, job.period, job.kind, stats) }, await tenantSender(env, r, t));
        });
      });
    },
  },
  routes(app) {
    app.get("/dashboard/attribution/sources", on, async (c) => {
      const days = Math.min(Math.max(Number(c.req.query("days")) || 90, 1), 730);
      const to = new Date();
      const rows = await inTenant(await c.var.db(), c.var.auth.tenantId, (r) => r.attribution.sources(new Date(to.getTime() - days * 86400_000), to));
      return c.json<SourcesReport>({ days, total: rows.reduce((n, s) => n + s.enquiries, 0), sources: rows.map(withLabel) });
    });

    app.get("/dashboard/attribution/enquiries/:id", on, async (c) => {
      const id = c.req.param("id");
      if (!UUID.test(id)) return c.json({ error: "not_found" }, 404);
      const out = await inTenant(await c.var.db(), c.var.auth.tenantId, async (r) => {
        if (!(await r.enquiries.get(id))) return null;
        return { a: await r.attribution.get(id) };
      });
      if (!out) return c.json({ error: "not_found" }, 404);
      const a = out.a;
      return c.json<EnquiryAttributionState>({
        attribution: a
          ? {
              source: a.source,
              medium: a.medium,
              label: sourceLabel(a.source, a.medium),
              campaign: a.campaign,
              referrer: a.referrer,
              landingPage: a.landingPage,
              pages: Array.isArray(a.pages) ? (a.pages as unknown[]).filter((p): p is string => typeof p === "string") : [],
              trackingConsent: a.trackingConsent,
            }
          : null,
      });
    });

    // Operator "send now": the report for this month so far, for testing. Logged as `manual`, so the scheduled
    // report on the 1st still goes out.
    app.post("/operator/tenants/:id/monthly-report", async (c) => {
      const id = c.req.param("id");
      if (!UUID.test(id)) return c.json({ error: "tenant_not_found" }, 404);
      const repo = operatorFeatureRepo(await c.var.db(), c.var.operator.userId);
      const s = await repo.settings(id);
      if (!s) return c.json({ error: "tenant_not_found" }, 404);
      if (!s.features.includes(FEATURE)) return c.json({ error: "feature_off", feature: FEATURE }, 409);
      const period = currentPeriod(new Date());
      await repo.logReport(id, period);
      await c.env.EMAIL_QUEUE.send({ type: "email.monthly_report", tenantId: id, period, kind: "manual" });
      return c.json<MonthlyReportQueued>({ queued: true, period }, 202);
    });
  },
};
