import type { Fetch } from "./github.ts";
import type { WorkerDeployment } from "./types.ts";

/**
 * Cloudflare Workers deployments: read the history, and point all traffic at an earlier version (what the
 * dashboard's "Roll back" button and `wrangler rollback` do). Nothing else in the account is touched.
 * https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/
 */
interface RawDeployment {
  id: string;
  created_on: string;
  versions?: Array<{ version_id: string; percentage: number }>;
  annotations?: Record<string, string>;
}

export class Cloudflare {
  private token: string;
  private accountId: string;
  private fetchImpl: Fetch;
  constructor(token: string, accountId: string, fetchImpl: Fetch = fetch) {
    this.token = token;
    this.accountId = accountId;
    this.fetchImpl = fetchImpl;
  }

  private async call<T>(method: string, worker: string, body?: unknown): Promise<T> {
    const res = await this.fetchImpl(`https://api.cloudflare.com/client/v4/accounts/${this.accountId}/workers/scripts/${encodeURIComponent(worker)}/deployments`, {
      method,
      headers: { authorization: `Bearer ${this.token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json().catch(() => null)) as { success?: boolean; result?: T; errors?: Array<{ code: number; message: string }> } | null;
    if (!res.ok || !json?.success || json.result === undefined) {
      const why = json?.errors?.map((e) => `${e.message} [code: ${e.code}]`).join("; ") || `HTTP ${res.status}`;
      throw new Error(`Cloudflare ${method} deployments for ${worker}: ${why}`);
    }
    return json.result;
  }

  /** Newest first. A deployment that splits traffic between two versions has no single version (`versionId` null). */
  async deployments(worker: string): Promise<WorkerDeployment[]> {
    const r = await this.call<{ deployments: RawDeployment[] }>("GET", worker);
    return [...r.deployments]
      .sort((a, b) => Date.parse(b.created_on) - Date.parse(a.created_on))
      .map((d) => ({
        id: d.id,
        createdOn: d.created_on,
        versionId: d.versions?.length === 1 && d.versions[0]!.percentage === 100 ? d.versions[0]!.version_id : null,
        message: d.annotations?.["workers/message"] ?? null,
      }));
  }

  async rollback(worker: string, versionId: string, message: string): Promise<{ id: string }> {
    return this.call<{ id: string }>("POST", worker, {
      strategy: "percentage",
      versions: [{ version_id: versionId, percentage: 100 }],
      annotations: { "workers/message": message },
    });
  }
}
