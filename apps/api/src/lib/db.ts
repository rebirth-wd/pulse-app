import { connect, type PgClient } from "@rebirth-wd/db";
import type { Bindings, Deps } from "../types";

/** D3: a new pg client per request, through Hyperdrive. */
export const hyperdriveDeps: Deps = {
  connect: (env: Bindings): Promise<PgClient> => connect(env.HYPERDRIVE.connectionString),
};

/** Opens a client, runs fn, always closes it. For cron and queue handlers. */
export async function withClient<T>(deps: Deps, env: Bindings, fn: (c: PgClient) => Promise<T>): Promise<T> {
  const client = await deps.connect(env);
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}
