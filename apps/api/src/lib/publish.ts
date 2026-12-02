/**
 * "Publish now" (D70): a website's rebuild, started from the dashboard. The site's own deploy workflow on GitHub
 * is what rebuilds it (it already reads the owner's published content before building), so starting a publish is
 * one `workflow_dispatch`. Off until both exist:
 *
 *   PUBLISH_TARGETS       var: which workflow rebuilds which site, `siteKey=owner/repo:workflow.yml[@ref]`, comma-separated.
 *                         The operator sets it; a website cannot name its own target, so a site can only ever start its own rebuild.
 *   PUBLISH_GITHUB_TOKEN  secret: a fine-grained GitHub token for those site repositories only (Actions: read and write).
 */
import type { Bindings } from "../types";

export interface PublishTarget {
  repo: string;
  workflow: string;
  ref: string;
}

const ENTRY = /^(pk_[a-z0-9_]{8,64})=([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+):([A-Za-z0-9_.-]+\.ya?ml)(?:@([A-Za-z0-9_./-]+))?$/;

/** The targets in PUBLISH_TARGETS by site key. An entry that does not parse is left out. */
export function publishTargets(raw: string | undefined): Map<string, PublishTarget> {
  const out = new Map<string, PublishTarget>();
  for (const part of (raw ?? "").split(",")) {
    const m = ENTRY.exec(part.trim());
    if (m) out.set(m[1]!, { repo: m[2]!, workflow: m[3]!, ref: m[4] ?? "main" });
  }
  return out;
}

/** Whether a site with these keys can be published now, and if not, why (for the operator). */
export function publishState(env: Pick<Bindings, "PUBLISH_TARGETS" | "PUBLISH_GITHUB_TOKEN">, siteKeys: readonly string[]): { target: PublishTarget | null; on: boolean; note: string | null } {
  const targets = publishTargets(env.PUBLISH_TARGETS);
  const target = siteKeys.map((k) => targets.get(k)).find((t) => t !== undefined) ?? null;
  if (!target) return { target, on: false, note: "This site has no entry in PUBLISH_TARGETS, so changes reach it at its next scheduled check." };
  if (!env.PUBLISH_GITHUB_TOKEN) return { target, on: false, note: "Pulse has no PUBLISH_GITHUB_TOKEN yet, so changes reach this site at its next scheduled check." };
  return { target, on: true, note: null };
}

/** Starts the site's deploy workflow. True when GitHub accepted it. Never throws. */
export async function startPublish(env: Pick<Bindings, "PUBLISH_GITHUB_TOKEN" | "PUBLISH_GITHUB_URL">, target: PublishTarget, fetchImpl: typeof fetch = (...a) => fetch(...a)): Promise<boolean> {
  try {
    const res = await fetchImpl(`${(env.PUBLISH_GITHUB_URL ?? "https://api.github.com").replace(/\/+$/, "")}/repos/${target.repo}/actions/workflows/${target.workflow}/dispatches`, {
      method: "POST",
      headers: { authorization: `Bearer ${env.PUBLISH_GITHUB_TOKEN}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "pulse-publish", "content-type": "application/json" },
      body: JSON.stringify({ ref: target.ref }),
      signal: AbortSignal.timeout(8000),
    });
    return res.status === 204 || res.ok;
  } catch {
    return false;
  }
}
