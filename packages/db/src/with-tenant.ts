/**
 * D2: the only place the tenant is set. Runs `fn` inside one transaction with a
 * transaction-local `app.tenant_id` (set_config(..., true) == SET LOCAL), so it is
 * safe with Hyperdrive's transaction-mode pooling. Never set session state.
 */
export interface QueryClient {
  query(text: string, values?: unknown[]): Promise<unknown>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function withTenant<T>(
  client: QueryClient,
  tenantId: string,
  fn: (tx: QueryClient) => Promise<T>,
): Promise<T> {
  if (!UUID.test(tenantId)) throw new Error("withTenant: tenantId must be a UUID");
  await client.query("BEGIN");
  try {
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  }
}
