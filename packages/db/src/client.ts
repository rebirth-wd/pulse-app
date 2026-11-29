import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import { schema } from "./schema";

export type Db = NodePgDatabase<typeof schema>;
export type PgClient = pg.Client;

/**
 * D3: one `pg` client per request (Hyperdrive does the pooling). Call `end()` when the request is done,
 * e.g. `ctx.waitUntil(client.end())` in a Worker.
 */
export async function connect(connectionString: string): Promise<PgClient> {
  const client = new pg.Client({ connectionString });
  await client.connect();
  return client;
}

export function toDb(client: PgClient): Db {
  return drizzle(client, { schema });
}
