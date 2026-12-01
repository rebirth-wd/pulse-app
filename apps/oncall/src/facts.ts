import { readSetting, SERVICES, STATUS_PAGES, type Service } from "./config.ts";
import type { Cloudflare } from "./cloudflare.ts";
import type { Fetch, GitHub, Run } from "./github.ts";
import type { DeployRun, Facts, Probe, ServiceFacts, Signal } from "./types.ts";

export interface FactDeps {
  gh: GitHub;
  cf: Cloudflare | null;
  fetch: Fetch;
  readFile(path: string): Promise<string>;
}

/** The "- Name: address" lines the uptime check writes into its issue. */
export function parseDownTargets(body: string | null | undefined): Array<{ name: string; url: string }> {
  return [...(body ?? "").matchAll(/^- (.+?): (https:\/\/\S+)\s*$/gm)].map((m) => ({ name: m[1]!.trim(), url: m[2]! }));
}

export async function probe(fetchImpl: Fetch, target: { name: string; url: string }): Promise<Probe> {
  try {
    const res = await fetchImpl(target.url, { redirect: "follow", signal: AbortSignal.timeout(15_000), headers: { "user-agent": "pulse-oncall" } });
    return { ...target, up: res.ok, status: res.status };
  } catch {
    return { ...target, up: false, status: null };
  }
}

async function providerStatus(fetchImpl: Fetch): Promise<Facts["providers"]> {
  return Promise.all(
    STATUS_PAGES.map(async (p) => {
      try {
        const res = await fetchImpl(p.url, { signal: AbortSignal.timeout(8_000) });
        const json = (await res.json()) as { status?: { indicator?: string; description?: string } };
        const ind = json.status?.indicator;
        return { name: p.name, status: ind ? (ind === "none" ? "ok" : `${ind}: ${json.status?.description ?? ""}`.trim()) : "unknown" };
      } catch {
        return { name: p.name, status: "unknown" };
      }
    }),
  );
}

const toDeployRun = (r: Run): DeployRun => ({ id: r.id, conclusion: r.conclusion, startedAt: r.run_started_at, sha: r.head_sha.slice(0, 7), title: r.display_title, url: r.html_url });

export async function serviceFacts(deps: FactDeps, svc: Service): Promise<ServiceFacts> {
  const worker = readSetting(await deps.readFile(svc.wranglerConfig), "name");
  if (!worker) throw new Error(`no Worker name in ${svc.wranglerConfig}`);
  const runs = (await deps.gh.runs(svc.deployWorkflow, "main")).filter((r) => r.conclusion === "success" || r.conclusion === "failure");
  const out: ServiceFacts = {
    service: svc.id,
    label: svc.label,
    worker,
    deployWorkflow: svc.deployWorkflow,
    latestRun: runs[0] ? toDeployRun(runs[0]) : null,
    lastGoodRun: runs.find((r) => r.conclusion === "success") ? toDeployRun(runs.find((r) => r.conclusion === "success")!) : null,
    deployments: null,
  };
  if (!deps.cf) out.deploymentsError = "no Cloudflare token in this run";
  else {
    try {
      out.deployments = await deps.cf.deployments(worker);
    } catch (err) {
      out.deploymentsError = err instanceof Error ? err.message : String(err);
    }
  }
  return out;
}

/** Everything the assessment is based on. Read-only: fetches addresses, status pages, run history, deployment history. */
export async function gatherFacts(deps: FactDeps, signal: Signal, issueBody: string | null): Promise<Facts> {
  const facts: Facts = { probes: [], elsewhere: [], services: [], providers: [], failedSteps: [] };
  if (signal.kind === "site_down") {
    facts.probes = await Promise.all(parseDownTargets(issueBody).map((t) => probe(deps.fetch, t)));
    const down = facts.probes.filter((p) => !p.up).map((p) => p.name);
    const hit = SERVICES.filter((s) => s.uptimeNames.some((n) => down.includes(n)));
    facts.elsewhere = down.filter((n) => !SERVICES.some((s) => s.uptimeNames.includes(n)));
    [facts.services, facts.providers] = await Promise.all([Promise.all(hit.map((s) => serviceFacts(deps, s))), providerStatus(deps.fetch)]);
  } else if (signal.run) {
    facts.failedSteps = await deps.gh.failedSteps(signal.run.id).catch(() => []);
  }
  return facts;
}
