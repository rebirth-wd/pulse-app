import { ROLLBACK_OFFER_HOURS, ROLLBACK_RECOMMEND_HOURS, SERVICES } from "./config.ts";
import type { Assessment, Facts, Option, Signal } from "./types.ts";

const HOUR = 3_600_000;
const short = (id: string) => id.slice(0, 8);

/**
 * Turns the facts into the options a person may approve. This is the only place options are made: the model
 * (ai.ts) can describe the incident and pick among these, never add one. Every option is undone by a deploy.
 */
export function proposeOptions(signal: Signal, facts: Facts, now: Date): Option[] {
  const out: Array<Omit<Option, "n">> = [];
  if (signal.kind === "drill") {
    out.push({ label: "Run the drill action (changes nothing)", detail: "Proves the approve step works end to end. Nothing is deployed, rolled back or re-run.", recommended: true, action: { type: "drill_noop" } });
  }
  if (signal.kind === "deploy_failed" && signal.run && signal.run.attempt <= 1) {
    out.push({
      label: "Run the failed release steps again",
      detail: "Re-runs only the jobs that failed, on the same commit. Right for a hiccup (network, a provider blip); a real fault will fail again.",
      recommended: true,
      action: { type: "rerun_failed_jobs", runId: signal.run.id },
    });
  }
  if (signal.kind === "site_down") {
    const cloudflareTrouble = facts.providers.some((p) => p.name === "Cloudflare" && /^(major|critical)/.test(p.status));
    for (const s of facts.services) {
      const urls = facts.probes.filter((p) => !p.up && SERVICES.find((x) => x.id === s.service)?.uptimeNames.includes(p.name)).map((p) => p.url);
      const good = s.lastGoodRun;
      const age = good ? now.getTime() - Date.parse(good.startedAt) : Infinity;
      const current = s.deployments?.[0];
      // What was live just before the last release began. A release makes more than one deployment (the code,
      // then its secrets), so "the one before the newest" would often be the same code.
      const before = good ? s.deployments?.find((d) => Date.parse(d.createdOn) < Date.parse(good.startedAt)) : undefined;
      if (good && age <= ROLLBACK_OFFER_HOURS * HOUR && current && before?.versionId && before.versionId !== current.versionId) {
        out.push({
          label: `Roll the ${s.label} back to the version before the last release`,
          detail: `Points ${s.worker} at version ${short(before.versionId)} (live from ${before.createdOn}), as it was before release ${good.sha} "${good.title}". Takes seconds. The database is not touched; settings stored in the Worker go back to what that version had. Undo by running the release again. The code on main stays as it is, so the next merge releases it again unless it is reverted.`,
          recommended: age <= ROLLBACK_RECOMMEND_HOURS * HOUR && !cloudflareTrouble,
          action: { type: "rollback_worker", service: s.service, worker: s.worker, toVersionId: before.versionId, expectDeploymentId: current.id, urls },
        });
      }
      if (s.latestRun?.conclusion === "failure") {
        out.push({
          label: `Run the failed ${s.label} release steps again`,
          detail: `The last ${s.label} release (${s.latestRun.sha}) failed part-way. Re-runs only its failed jobs.`,
          recommended: false,
          action: { type: "rerun_failed_jobs", runId: s.latestRun.id },
        });
      }
      out.push({
        label: `Release the ${s.label} again from main`,
        detail: `Runs ${s.deployWorkflow} on the current main. Use when nothing was released lately and the Worker itself looks wrong.`,
        recommended: false,
        action: { type: "run_deploy", workflow: s.deployWorkflow },
      });
    }
    // One recommendation at most; with none, a part-failed release is the next most likely fix.
    const firstRec = out.findIndex((o) => o.recommended);
    out.forEach((o, i) => (o.recommended = i === firstRec));
    if (firstRec < 0 && !cloudflareTrouble) {
      const rerun = out.find((o) => o.action.type === "rerun_failed_jobs");
      if (rerun) rerun.recommended = true;
    }
  }
  return out.map((o, i) => ({ ...o, n: i + 1 }));
}

/** The assessment with no model: free, always available, and what the model's answer falls back to. */
export function ruleAssessment(signal: Signal, facts: Facts, options: Option[]): Assessment {
  const steps: string[] = [];
  let cause = "Not known yet.";
  let summary = signal.headline;
  const rec = options.find((o) => o.recommended);
  switch (signal.kind) {
    case "site_down": {
      const down = facts.probes.filter((p) => !p.up);
      const red = facts.providers.filter((p) => p.status !== "ok" && p.status !== "unknown");
      if (!down.length) {
        summary = "Everything the uptime check reported is answering again.";
        cause = "A short blip, most likely. The uptime check closes its issue on its next run.";
        break;
      }
      summary = `Still not answering: ${down.map((p) => p.name).join(", ")}.`;
      if (red.length) {
        cause = `${red.map((p) => `${p.name} reports "${p.status}"`).join("; ")}. If that is the cause, nothing here fixes it: wait for the provider.`;
      } else if (rec?.action.type === "rollback_worker") {
        cause = "A release went out shortly before this, and no provider reports trouble. The release is the likely cause.";
      } else if (rec?.action.type === "rerun_failed_jobs") {
        cause = "The last release failed part-way, which can leave the Worker without something it needs.";
      } else {
        cause = "No recent release and no provider reporting trouble. Check the Worker's logs in Cloudflare.";
      }
      if (facts.elsewhere.length) steps.push(`${facts.elsewhere.join(", ")}: not released from this repository, so there is no action here. Use the Cloudflare dashboard's "Roll back" on that Worker, or re-run that repository's Deploy.`);
      for (const s of facts.services) if (s.deploymentsError) steps.push(`Could not read ${s.label} release history from Cloudflare (${s.deploymentsError}), so no rollback is offered for it.`);
      steps.push("Enquiries are not lost on sites built from pulse-site: the plain form emails the business directly.");
      steps.push("Afterwards, write three lines here: what broke, how long, what changed.");
      break;
    }
    case "deploy_failed":
      cause = facts.failedSteps.length ? `Failed at: ${facts.failedSteps.join("; ")}.` : "The run's log has the failing step.";
      summary = `${signal.headline} The live site keeps running the previous version.`;
      if (!options.length) steps.push("It already failed twice, so running it again will not help. It needs a fix: start a thread with the run's address.");
      if (/secret|token|Hyperdrive|queue/i.test(facts.failedSteps.join(" "))) steps.push("That step usually fails on a Cloudflare token missing a permission (see CLAUDE.md, CLOUDFLARE_API_TOKEN).");
      break;
    case "backup_failed":
      cause = facts.failedSteps.length ? `Failed at: ${facts.failedSteps.join("; ")}.` : "The run's log has the failing step.";
      summary = "Last night's database backup did not complete. The live database is unaffected; the previous backups are still kept for 30 days.";
      steps.push("Never fixed automatically: a backup touches the whole database. Read the run, then docs/BACKUPS.md.");
      break;
    case "security_failed":
      cause = facts.failedSteps.length ? `Failed at: ${facts.failedSteps.join("; ")}.` : "The run's log has the failing check.";
      summary = "A security check failed on main: a package with a known high or critical vulnerability, or a code-scanning error.";
      steps.push("Never fixed automatically. For a vulnerable package, start a thread: \"update the vulnerable packages in pulse-app\".");
      break;
    case "ci_failed":
      cause = facts.failedSteps.length ? `Failed at: ${facts.failedSteps.join("; ")}.` : "The run's log has the failing step.";
      summary = "The checks failed on main, so this change was not released. The live site keeps running the previous version.";
      steps.push("Needs a code fix: start a thread with the run's address.");
      break;
    case "drill":
      summary = "This is a drill. Nothing is wrong.";
      cause = "Started by hand to test the alert and the approve step.";
      break;
  }
  return { source: "rules", summary, likelyCause: cause, nextSteps: steps };
}
