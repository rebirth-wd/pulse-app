import { openProblemReportCount, problemReports, reportProblem, resolveProblemReport, SupportError } from "@rebirth-wd/db";
import { ProblemReportCreate, ProblemReportResolve, type ProblemReportList, type ProblemReportSent } from "@rebirth-wd/shared";
import { inTenant } from "@rebirth-wd/db";
import { withClient } from "../../lib/db";
import { sendEmail } from "../../lib/email";
import { esc } from "../../lib/html";
import type { PulseModule } from "../../types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Small JSON bodies only; anything else fails validation. */
const json = async (req: { text(): Promise<string> }): Promise<unknown> => {
  const raw = await req.text();
  if (raw.length > 16 * 1024) return undefined;
  try {
    return JSON.parse(raw || "{}");
  } catch {
    return undefined;
  }
};

/**
 * "Report a problem" (D57). A support channel, not a product feature: no plan gates it. The report is stored first; when
 * `SUPPORT_EMAIL` is set a queue job then emails it to Pulse support (D59), never from the request.
 * Anyone signed in to a linked business can send a report; the tenant and the user come from the session token,
 * never from the request. The operator reads and closes reports. Reports are typed by the business's own staff,
 * so they are shown to the operator as written; the form tells people not to paste customer details.
 */
export const support: PulseModule = {
  name: "support",
  routes(app) {
    app.post("/dashboard/support/reports", async (c) => {
      const parsed = ProblemReportCreate.safeParse(await json(c.req));
      if (!parsed.success) return c.json({ error: "validation" }, 422);
      const { tenantId, userId } = c.var.auth;
      try {
        await reportProblem(await c.var.db(), { tenantId, userId, page: parsed.data.page, message: parsed.data.message });
      } catch (e) {
        if (e instanceof SupportError && e.code === "too_many_reports") return c.json({ error: "too_many_reports" }, 429);
        throw e;
      }
      // The report is already stored, so a queue hiccup must not fail the request: the operator console has it.
      if (c.env.SUPPORT_EMAIL) {
        await c.env.EMAIL_QUEUE.send({ type: "email.problem_report", tenantId, page: parsed.data.page, message: parsed.data.message }).catch((e: unknown) =>
          console.error("problem report email not queued", e),
        );
      }
      return c.json<ProblemReportSent>({ ok: true }, 201);
    });

    app.get("/operator/problem-reports", async (c) => {
      const db = await c.var.db();
      const [rows, open] = [await problemReports(db, 50), await openProblemReportCount(db)];
      return c.json<ProblemReportList>({
        open,
        items: rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString(), resolvedAt: r.resolvedAt ? r.resolvedAt.toISOString() : null })),
      });
    });

    app.post("/operator/problem-reports/:id/resolve", async (c) => {
      const id = c.req.param("id");
      const parsed = ProblemReportResolve.safeParse(await json(c.req));
      if (!UUID.test(id) || !parsed.success) return c.json({ error: "validation" }, 422);
      try {
        await resolveProblemReport(await c.var.db(), c.var.operator.userId, id, parsed.data.resolved);
      } catch (e) {
        if (e instanceof SupportError && e.code === "report_not_found") return c.json({ error: "report_not_found" }, 404);
        throw e;
      }
      return c.json({ ok: true as const });
    });
  },
  queues: {
    async "email.problem_report"(job, env, deps) {
      if (job.type !== "email.problem_report" || !env.SUPPORT_EMAIL) return;
      const name = (await withClient(deps, env, (c) => inTenant(c, job.tenantId, (r) => r.tenant.get())))?.name ?? "A business";
      const consoleUrl = `${(env.DASHBOARD_ORIGINS ?? "").split(",")[0]!.trim()}/operator`;
      await sendEmail(env, {
        audience: "business",
        to: env.SUPPORT_EMAIL,
        subject: `Problem report: ${name}`,
        html: `<!doctype html><html><body style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;color:#1d2a24;line-height:1.5;max-width:560px;margin:0 auto;padding:24px"><h1 style="font-size:20px">Problem report</h1><p><strong>${esc(name)}</strong> on page ${esc(job.page)}</p><p style="white-space:pre-wrap">${esc(job.message)}</p><p style="color:#55645c;font-size:13px">Close it in the operator console: ${esc(consoleUrl)}</p></body></html>`,
        text: `Problem report\n\n${name} on page ${job.page}\n\n${job.message}\n\nClose it in the operator console: ${consoleUrl}`,
      });
    },
  },
};
