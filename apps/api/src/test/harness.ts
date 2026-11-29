/** Integration-test harness: real Postgres as pulse_app (RLS on), in-memory queue, mocked fetch for Resend/Turnstile. */
import { provisionSite, type ProvisionInput } from "@rebirth-wd/db/admin";
import { connect, type PgClient } from "@rebirth-wd/db";
import { resetTestDatabase, testDatabaseUrl } from "@rebirth-wd/db/testing";
import type { Job } from "../lib/jobs";
import type { Bindings, Deps } from "../types";

export const serverUrl = testDatabaseUrl();

export const ORIGIN = "https://calder.example";

export const demoSite = (key = "pk_demo_site_001", over: Partial<ProvisionInput["site"]> = {}): ProvisionInput => ({
  tenant: { name: "Calder + Vale", notifyEmail: "owner@calder.example", replyToEmail: "hello@calder.example" },
  site: {
    key,
    name: "Calder + Vale",
    allowedOrigins: [ORIGIN],
    privacyUrl: `${ORIGIN}/privacy/`,
    consentText: "I agree to Calder + Vale using my details to reply.",
    formConfig: {
      projects: [
        { value: "kitchen", label: "Kitchen", priceMin: 35000, priceMax: 90000 },
        { value: "other", label: "Something else" },
      ],
      budgets: ["Under $30k", "$30k to $50k"],
      timings: ["As soon as possible", "Just planning"],
    },
    ...over,
  },
});

export interface Harness {
  owner: PgClient;
  deps: Deps;
  env: Bindings;
  queue: Job[];
  reset(): Promise<void>;
  close(): Promise<void>;
}

export async function harness(dbName: string): Promise<Harness> {
  const urls = await resetTestDatabase(serverUrl!, dbName);
  const owner = await connect(urls.ownerUrl);
  const queue: Job[] = [];
  const deps: Deps = { connect: () => connect(urls.appUrl) };
  const env = {
    HYPERDRIVE: {} as Hyperdrive,
    EMAIL_QUEUE: {
      async send(body: Job) {
        queue.push(body);
      },
      async sendBatch(msgs: Iterable<{ body: Job }>) {
        for (const m of msgs) queue.push(m.body);
      },
    } as unknown as Queue<Job>,
    EMAIL_MODE: "live",
    RESEND_API_KEY: "re_test_never_real",
    UNSUBSCRIBE_SECRET: "test-unsubscribe-secret",
    PUBLIC_API_URL: "https://api.pulse.example",
    TURNSTILE_SECRET_KEY: "1x0000000000000000000000000000000AA",
  } satisfies Bindings;
  return {
    owner,
    deps,
    env,
    queue,
    async reset() {
      queue.length = 0;
      await owner.query("TRUNCATE tenants CASCADE");
    },
    close: () => owner.end(),
  };
}

/** Records outbound fetches and answers Resend / Turnstile. Any other host fails the test. */
export function fakeFetch(opts: { resendStatus?: number; turnstile?: boolean } = {}) {
  const calls: Array<{ url: string; body: unknown }> = [];
  const impl = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url === "https://api.resend.com/emails") {
      calls.push({ url, body: JSON.parse(String(init?.body)) });
      const status = opts.resendStatus ?? 200;
      return status === 200 ? Response.json({ id: `email_${calls.length}` }) : new Response("nope", { status });
    }
    if (url.startsWith("https://challenges.cloudflare.com/turnstile/")) {
      const form = init?.body as FormData;
      calls.push({ url, body: Object.fromEntries(form.entries()) });
      return Response.json({ success: opts.turnstile ?? true });
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  return { calls, impl: impl as typeof fetch };
}

export { provisionSite };
