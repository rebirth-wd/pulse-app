/**
 * Error reports to Sentry (D49). Plain `fetch` of one envelope, no SDK: nothing is added to the bundle or to the
 * 10 ms CPU budget on the happy path. Off until the secret SENTRY_DSN is set.
 *
 * What is sent: the error's type and message (cut to 500 characters), its stack, and tags naming where it
 * happened (a route pattern such as "GET /v1/dashboard/enquiries/:id", a cron job or a queue job type).
 * Never the request's address, query, headers or body, and never a tenant's data.
 */
import type { Bindings } from "../types";

export interface ReportContext {
  /** "http" | "cron" | "queue", or a short name for another place. */
  where: string;
  tags?: Record<string, string>;
}

const MAX_MESSAGE = 500;
const MAX_STACK = 4000;

/** https://<public key>@<host>/<numeric project id> -> the envelope endpoint and the key. Null when it is not a DSN. */
export function parseDsn(dsn: string | undefined): { key: string; url: string } | null {
  if (!dsn) return null;
  let u: URL;
  try {
    u = new URL(dsn);
  } catch {
    return null;
  }
  const project = u.pathname.replace(/^\/+|\/+$/g, "");
  if (u.protocol !== "https:" || !u.username || !/^\d+$/.test(project)) return null;
  return { key: u.username, url: `https://${u.host}/api/${project}/envelope/` };
}

/** Sends one error. Resolves whatever happens: a report must never break, or slow, the thing it reports on. */
export async function reportError(env: Bindings, err: unknown, context: ReportContext): Promise<void> {
  const dsn = parseDsn(env.SENTRY_DSN);
  if (!dsn) return;
  try {
    const e = err instanceof Error ? err : new Error(typeof err === "string" ? err : "non-error thrown");
    const eventId = crypto.randomUUID().replace(/-/g, "");
    const now = new Date();
    const event = {
      event_id: eventId,
      timestamp: now.getTime() / 1000,
      platform: "javascript",
      level: "error",
      server_name: "rebirth-pulse-api",
      tags: { where: context.where, ...context.tags },
      exception: { values: [{ type: e.name || "Error", value: e.message.slice(0, MAX_MESSAGE) }] },
      extra: { stack: (e.stack ?? "").slice(0, MAX_STACK) },
    };
    const body = [JSON.stringify({ event_id: eventId, sent_at: now.toISOString() }), JSON.stringify({ type: "event" }), JSON.stringify(event)].join("\n");
    await fetch(dsn.url, {
      method: "POST",
      headers: { "content-type": "application/x-sentry-envelope", "x-sentry-auth": `Sentry sentry_version=7, sentry_client=pulse-api/1.0, sentry_key=${dsn.key}` },
      body,
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    // Reporting is best effort. The error itself is already in the Worker's logs.
  }
}

/** Sends in the background when there is an ExecutionContext to keep the Worker alive for it, else waits. */
export async function reportInBackground(ctx: Pick<ExecutionContext, "waitUntil"> | undefined, env: Bindings, err: unknown, context: ReportContext): Promise<void> {
  const sent = reportError(env, err, context);
  try {
    if (!ctx) throw new Error("no context");
    ctx.waitUntil(sent);
  } catch {
    await sent;
  }
}
