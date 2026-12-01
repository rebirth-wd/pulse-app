import { readSetting, SERVICES } from "./config.ts";
import type { Cloudflare } from "./cloudflare.ts";
import { probe } from "./facts.ts";
import type { Fetch, GitHub } from "./github.ts";
import type { Action } from "./types.ts";

export interface ActionDeps {
  gh: GitHub;
  cf: Cloudflare | null;
  fetch: Fetch;
  readFile(path: string): Promise<string>;
  sleep(ms: number): Promise<void>;
}

export interface Outcome {
  ok: boolean;
  /** Plain sentences for the incident log. */
  text: string;
}

const refuse = (text: string): Outcome => ({ ok: false, text: `Not run. ${text}` });

/**
 * Runs one approved action. Everything in the stored proposal is checked again here against the allowlist and
 * against the world as it is now, because hours can pass between the alert and the approval.
 */
export async function execute(deps: ActionDeps, action: Action, incident: number): Promise<Outcome> {
  switch (action.type) {
    case "drill_noop":
      return { ok: true, text: "Drill action ran. Nothing was changed." };

    case "run_deploy": {
      if (!SERVICES.some((s) => s.deployWorkflow === action.workflow)) return refuse(`${action.workflow} is not a release this agent may start.`);
      await deps.gh.dispatch(action.workflow, "main");
      return { ok: true, text: `Started ${action.workflow} on main. Its result will show on the Actions tab; a failure raises its own alert.` };
    }

    case "rerun_failed_jobs": {
      const run = await deps.gh.run(action.runId);
      const file = run.path.split("/").pop() ?? "";
      if (!SERVICES.some((s) => s.deployWorkflow === file)) return refuse(`Run ${action.runId} is not a release run.`);
      if (run.status !== "completed" || run.conclusion !== "failure") return refuse(`That run is no longer in a failed state (it is ${run.conclusion ?? run.status}).`);
      await deps.gh.rerunFailedJobs(action.runId);
      return { ok: true, text: `Re-running the failed jobs of ${run.html_url}. A failure raises its own alert.` };
    }

    case "rollback_worker": {
      const svc = SERVICES.find((s) => s.id === action.service);
      if (!svc) return refuse(`"${action.service}" is not a service this agent may roll back.`);
      const worker = readSetting(await deps.readFile(svc.wranglerConfig), "name");
      if (worker !== action.worker) return refuse(`The ${svc.label} Worker is now named ${worker}, not ${action.worker}: the proposal is out of date.`);
      if (!deps.cf) return refuse("This run has no Cloudflare token.");
      const probes = await Promise.all(action.urls.map((url) => probe(deps.fetch, { name: svc.label, url })));
      if (probes.length && probes.every((p) => p.up)) return refuse(`The ${svc.label} is answering again, so there is nothing to roll back from.`);
      const list = await deps.cf.deployments(worker);
      if (list[0]?.id !== action.expectDeploymentId) return refuse(`Something else was released to the ${svc.label} after this was proposed. Wait for the next alert, which will reflect it.`);
      if (!list.some((d) => d.versionId === action.toVersionId)) return refuse(`Version ${action.toVersionId.slice(0, 8)} is no longer in the ${svc.label}'s release history.`);
      const made = await deps.cf.rollback(worker, action.toVersionId, `On-call rollback, incident #${incident}`);
      let after = probes;
      for (let i = 0; i < 6; i++) {
        await deps.sleep(10_000);
        after = await Promise.all(action.urls.map((url) => probe(deps.fetch, { name: svc.label, url })));
        if (after.every((p) => p.up)) break;
      }
      const up = after.length > 0 && after.every((p) => p.up);
      return {
        ok: true,
        text: `Rolled ${worker} back to version ${action.toVersionId.slice(0, 8)} (deployment ${made.id.slice(0, 8)}). ${
          up ? "It is answering again." : "It is still not answering a minute later, so the release was probably not the cause: check the Worker's logs in Cloudflare."
        } The code on main is unchanged: revert the bad change, or the next merge releases it again. To undo this rollback, run ${svc.deployWorkflow}.`,
      };
    }
  }
}
