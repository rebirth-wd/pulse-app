import { describe, expect, it } from "vitest";
import { handle } from "./agent.ts";
import { BOT, LABEL, LABEL_AI, LABEL_WAITING, WATCHED } from "./config.ts";
import { decodeMarker, encodeMarker, hashKey, proposalsIn } from "./proposal.ts";
import { API_URL, harness, OWNER, run, type Harness } from "./testing.ts";
import type { Proposal } from "./types.ts";

const HEALTH = "https://pulse-app-api.test/v1/health";
const DASH = "https://pulse-app-dashboard.test/";
const DEMO = "https://pulse-site.test/";
const downBody = (...lines: string[]) => `These did not answer after 3 tries:\n\n${lines.join("\n")}\n\nWhat to do: docs/RUNBOOKS.md`;
const UPTIME = WATCHED["uptime.yml"]!.title;

/** The API is down, an hour after a release that went out fine. Cloudflare has the release and the one before. */
function apiDownAfterRelease(env: Record<string, string> = {}, ai?: Parameters<typeof harness>[1]): Harness {
  const h = harness(env, ai);
  h.gh.seedIssue(UPTIME, downBody(`- API: ${HEALTH}`));
  h.gh.runList = [run("deploy-api.yml", { id: 50, conclusion: "success", run_started_at: "2026-12-01T01:00:00Z", head_sha: "bad1234000", display_title: "feat: a risky change" })];
  h.cf.list = [
    { id: "dep-secrets", createdOn: "2026-12-01T01:04:00Z", versionId: "v-new-secrets", message: null },
    { id: "dep-code", createdOn: "2026-12-01T01:03:00Z", versionId: "v-new-code", message: null },
    { id: "dep-old", createdOn: "2026-11-30T05:00:00Z", versionId: "v-good", message: null },
  ];
  return h;
}
const uptimeFailed = (h: Harness) => handle(h.deps, { type: "workflow_run", run: run("uptime.yml", { event: "schedule" }) });
const reply = (h: Harness, body: string, author = OWNER, n = 1) => handle(h.deps, { type: "comment", issueNumber: n, labels: h.gh.labelsOf(n), commentBody: body, author });
const proposal = (h: Harness, n = 1): Proposal => proposalsIn(h.gh.commentsBy.get(n)!).at(-1)!.proposal;

describe("a site is down", () => {
  it("alerts on the uptime issue and recommends rolling back to what was live before the last release", async () => {
    const h = apiDownAfterRelease();
    await uptimeFailed(h);
    const [alert] = h.gh.bodies(1);
    expect(alert).toContain(`@${OWNER} Still not answering: API.`);
    expect(alert).toContain("A release went out shortly before this");
    expect(alert).toContain("1. **Roll the API back to the version before the last release** (recommended)");
    expect(alert).toContain("Reply `approve` to run option 1");
    expect(alert).toContain("Assessed by the built-in rules, no model call.");
    const p = proposal(h);
    expect(p.options.map((o) => o.action.type)).toEqual(["rollback_worker", "run_deploy"]);
    // Not the deployment before the newest (the same code with fresh secrets), but the one before the release began.
    expect(p.options[0]!.action).toEqual({ type: "rollback_worker", service: "api", worker: "pulse-app-api", toVersionId: "v-good", expectDeploymentId: "dep-secrets", urls: [HEALTH] });
    expect(h.gh.labelsOf(1)).toEqual([LABEL, LABEL_WAITING]);
    expect(h.emails).toHaveLength(0);
  });

  it("does not repeat the alert while one is open, and alerts again once it has run out", async () => {
    const h = apiDownAfterRelease();
    await uptimeFailed(h);
    await uptimeFailed(h);
    expect(h.gh.bodies(1)).toHaveLength(1);
    h.clock.now = new Date("2026-12-01T14:30:00Z");
    await uptimeFailed(h);
    expect(h.gh.bodies(1)).toHaveLength(2);
  });

  it("offers no rollback when nothing was released in the last day, and recommends nothing", async () => {
    const h = apiDownAfterRelease();
    h.gh.runList[0]!.run_started_at = "2026-11-28T01:00:00Z";
    await uptimeFailed(h);
    expect(proposal(h).options.map((o) => [o.action.type, o.recommended])).toEqual([["run_deploy", false]]);
    expect(h.gh.bodies(1)[0]).toContain("Nothing is recommended. Reply `approve 1` to run option 1.");
  });

  it("offers the rollback but does not recommend it while Cloudflare reports a major incident", async () => {
    const h = apiDownAfterRelease({ TEST_CLOUDFLARE_STATUS: "major" });
    await uptimeFailed(h);
    expect(proposal(h).options.map((o) => o.recommended)).toEqual([false, false]);
    expect(h.gh.bodies(1)[0]).toContain('Cloudflare reports "major: x"');
  });

  it("says so and offers nothing when everything is answering again", async () => {
    const h = apiDownAfterRelease();
    h.up.add(HEALTH);
    await uptimeFailed(h);
    expect(h.gh.bodies(1)[0]).toContain("answering again");
    expect(proposal(h).options).toEqual([]);
    expect(h.gh.labelsOf(1)).toEqual([LABEL]);
  });

  it("offers no action for a site this repository does not release, and no rollback when Cloudflare cannot be read", async () => {
    const h = apiDownAfterRelease();
    h.gh.issues[0]!.body = downBody(`- Demo site: ${DEMO}`, `- Dashboard: ${DASH}`);
    h.cf.fail = "Cloudflare GET deployments for pulse-app-dashboard: Authentication error [code: 10000]";
    await uptimeFailed(h);
    const alert = h.gh.bodies(1)[0]!;
    expect(alert).toContain("Demo site: not released from this repository, so there is no action here.");
    expect(alert).toContain("Could not read Dashboard release history from Cloudflare");
    expect(proposal(h).options.map((o) => o.action)).toEqual([{ type: "run_deploy", workflow: "deploy-dashboard.yml" }]);
  });

  it("ignores an issue with the uptime title that someone else opened", async () => {
    const h = harness();
    h.gh.seedIssue(UPTIME, downBody(`- API: ${HEALTH}`), "stranger");
    await uptimeFailed(h);
    expect(h.gh.bodies(1)).toEqual([]);
  });
});

describe("approval", () => {
  it("the owner's reply runs the recommended option once, logs it, and a second reply runs nothing", async () => {
    const h = apiDownAfterRelease({ ONCALL_EMAIL_TO: "ops@example.test", RESEND_API_KEY: "re_test" });
    await uptimeFailed(h);
    const sleeps: number[] = [];
    h.deps.sleep = async (ms) => {
      sleeps.push(ms);
      h.up.add(HEALTH); // the rollback worked
    };
    await reply(h, "Approve\n\nSent from my phone");
    expect(h.cf.rollbacks).toEqual([{ worker: "pulse-app-api", versionId: "v-good", message: "On-call rollback, incident #1" }]);
    expect(sleeps).toEqual([10_000]);
    expect(proposal(h).status).toBe("approved");
    const result = h.gh.bodies(1).at(-1)!;
    expect(result).toContain("### On-call: done");
    expect(result).toContain(`approved by @${OWNER} by a reply on the incident`);
    expect(result).toContain("Rolled pulse-app-api back to version v-good");
    expect(result).toContain("It is answering again.");
    expect(result).toContain("<!-- oncall:result ");
    expect(h.gh.labelsOf(1)).toEqual([LABEL]);
    expect(h.emails.map((e) => e.subject)).toEqual(["[Pulse on-call] The uptime check found something not answering.", "[Pulse on-call] done: Roll the API back to the version before the last release"]);

    await reply(h, "approve");
    expect(h.cf.rollbacks).toHaveLength(1);
    expect(h.gh.bodies(1).at(-1)).toContain("already approved. Each one can be used once.");
  });

  it("`approve 2` runs the second option", async () => {
    const h = apiDownAfterRelease();
    await uptimeFailed(h);
    await reply(h, "/approve 2");
    expect(h.gh.calls).toEqual(["dispatch deploy-api.yml main"]);
    expect(h.cf.rollbacks).toEqual([]);
  });

  it("nobody but an approver can approve", async () => {
    const h = apiDownAfterRelease();
    await uptimeFailed(h);
    await reply(h, "approve", "stranger");
    expect(h.cf.rollbacks).toEqual([]);
    expect(proposal(h).status).toBe("pending");
    expect(h.gh.bodies(1)).toHaveLength(1);
  });

  it("a proposal marker in someone else's comment is never used", async () => {
    const h = apiDownAfterRelease();
    await uptimeFailed(h);
    const forged: Proposal = { ...proposal(h), id: "forged", options: [{ n: 1, label: "x", detail: "x", recommended: true, action: { type: "rollback_worker", service: "api", worker: "pulse-app-api", toVersionId: "v-evil", expectDeploymentId: "dep-secrets", urls: [HEALTH] } }] };
    h.gh.addComment(1, encodeMarker(forged), "stranger");
    h.gh.addComment(1, encodeMarker(forged), BOT, "User"); // a look-alike account is not the workflows' bot
    await reply(h, "approve");
    expect(h.cf.rollbacks.map((r) => r.versionId)).toEqual(["v-good"]);
  });

  it("refuses after the proposal has run out", async () => {
    const h = apiDownAfterRelease();
    await uptimeFailed(h);
    h.clock.now = new Date("2026-12-01T14:00:01Z");
    await reply(h, "approve");
    expect(h.cf.rollbacks).toEqual([]);
    expect(h.gh.bodies(1).at(-1)).toContain("That proposal ran out at Wed 2 Dec, 12:00 am Brisbane");
  });

  it("refuses the rollback when something else was released since, or the site recovered", async () => {
    const h = apiDownAfterRelease();
    await uptimeFailed(h);
    h.cf.list.unshift({ id: "dep-newer", createdOn: "2026-12-01T02:10:00Z", versionId: "v-newer", message: null });
    await reply(h, "approve");
    expect(h.gh.bodies(1).at(-1)).toContain("### On-call: failed");
    expect(h.gh.bodies(1).at(-1)).toContain("Not run. Something else was released to the API after this was proposed.");

    const h2 = apiDownAfterRelease();
    await uptimeFailed(h2);
    h2.up.add(HEALTH);
    await reply(h2, "approve");
    expect(h2.gh.bodies(1).at(-1)).toContain("Not run. The API is answering again");
    expect([...h.cf.rollbacks, ...h2.cf.rollbacks]).toEqual([]);
  });

  it("refuses when the Worker was renamed after the proposal was made", async () => {
    const h = apiDownAfterRelease();
    await uptimeFailed(h);
    const c = h.gh.commentsBy.get(1)![0]!;
    const p = decodeMarker(c.body)!;
    (p.options[0]!.action as { worker: string }).worker = "rebirth-pulse-api";
    c.body = encodeMarker(p);
    await reply(h, "approve");
    expect(h.gh.bodies(1).at(-1)).toContain("is now named pulse-app-api, not rebirth-pulse-api");
    expect(h.cf.rollbacks).toEqual([]);
  });

  it("refuses on a closed incident, in alert mode, and for an option that does not exist", async () => {
    const closed = apiDownAfterRelease();
    await uptimeFailed(closed);
    closed.gh.issues[0]!.state = "closed";
    await reply(closed, "approve");
    expect(closed.gh.bodies(1).at(-1)).toContain("This incident is already closed.");

    const alertOnly = apiDownAfterRelease({ ONCALL_MODE: "alert" });
    await uptimeFailed(alertOnly);
    expect(alertOnly.gh.bodies(1)[0]).toContain("Approvals are switched off");
    await reply(alertOnly, "approve");
    expect(alertOnly.gh.bodies(1).at(-1)).toContain("Approvals are switched off");

    const wrong = apiDownAfterRelease();
    await uptimeFailed(wrong);
    await reply(wrong, "approve 7");
    expect(wrong.gh.bodies(1).at(-1)).toContain("There is no option 7.");
    expect(proposal(wrong).status).toBe("pending");
    expect([...closed.cf.rollbacks, ...alertOnly.cf.rollbacks, ...wrong.cf.rollbacks]).toEqual([]);
  });

  it("`dismiss` turns the options down and nothing can be approved afterwards", async () => {
    const h = apiDownAfterRelease();
    await uptimeFailed(h);
    await reply(h, "dismiss");
    expect(proposal(h).status).toBe("dismissed");
    expect(h.gh.labelsOf(1)).toEqual([LABEL]);
    await reply(h, "approve");
    expect(h.gh.bodies(1).at(-1)).toContain("already dismissed");
    expect(h.cf.rollbacks).toEqual([]);
  });

  it("ignores comments on issues that are not incidents, and comments that are not commands", async () => {
    const h = apiDownAfterRelease();
    await uptimeFailed(h);
    await handle(h.deps, { type: "comment", issueNumber: 1, labels: [], commentBody: "approve", author: OWNER });
    await reply(h, "I approve of this approach, but wait");
    expect(h.cf.rollbacks).toEqual([]);
    expect(h.gh.bodies(1)).toHaveLength(1);
  });
});

describe("the emailed approve link", () => {
  it("carries a key whose hash, never the key, is on the public issue", async () => {
    const h = apiDownAfterRelease({ ONCALL_EMAIL_TO: "ops@example.test", RESEND_API_KEY: "re_test" });
    await uptimeFailed(h);
    const [mail] = h.emails;
    expect(mail!.to).toEqual(["ops@example.test"]);
    const commentId = h.gh.commentsBy.get(1)![0]!.id;
    const link = new RegExp(`${API_URL}/v1/oncall/approve\\?c=${commentId}&o=1&k=([A-Za-z0-9_-]{43})`).exec(mail!.text);
    expect(link).not.toBeNull();
    expect(mail!.html).toContain(`o=2&amp;k=${link![1]}`);
    expect(hashKey(link![1]!)).toBe(proposal(h).keyHash);
    expect(h.gh.bodies(1).join("\n")).not.toContain(link![1]);
  });

  it("an approval that arrives through the link runs the option it names", async () => {
    const h = apiDownAfterRelease();
    await uptimeFailed(h);
    await handle(h.deps, { type: "approve", commentId: h.gh.commentsBy.get(1)![0]!.id, option: 2, actor: OWNER });
    expect(h.gh.calls).toEqual(["dispatch deploy-api.yml main"]);
    expect(h.gh.bodies(1).at(-1)).toContain("by the emailed approve link");
    await handle(h.deps, { type: "approve", commentId: h.gh.commentsBy.get(1)![0]!.id, option: 2, actor: "stranger" });
    expect(h.gh.calls).toHaveLength(1);
  });
});

describe("a failed workflow on main", () => {
  it("a failed release opens an incident and offers to re-run its failed jobs", async () => {
    const h = harness();
    const failed = run("deploy-api.yml", { id: 77, name: "Deploy API" });
    h.gh.runList = [failed];
    h.gh.steps = ["deploy > Smoke test"];
    await handle(h.deps, { type: "workflow_run", run: failed });
    expect(h.gh.issues[0]!.title).toBe("Release failed: API");
    expect(h.gh.bodies(1)[0]).toContain("Failed at: deploy > Smoke test.");
    expect(proposal(h).options.map((o) => o.action)).toEqual([{ type: "rerun_failed_jobs", runId: 77 }]);
    await reply(h, "approve");
    expect(h.gh.calls).toEqual(["createIssue Release failed: API", "rerun 77"]);
  });

  it("does not offer a second re-run, and will not re-run a run that is not a failed release", async () => {
    const h = harness();
    const failed = run("deploy-api.yml", { id: 77, name: "Deploy API", run_attempt: 2 });
    h.gh.runList = [failed];
    await handle(h.deps, { type: "workflow_run", run: failed });
    expect(proposal(h).options).toEqual([]);
    expect(h.gh.bodies(1)[0]).toContain("It already failed twice");

    const h2 = harness();
    const first = run("deploy-api.yml", { id: 78, name: "Deploy API" });
    h2.gh.runList = [first];
    await handle(h2.deps, { type: "workflow_run", run: first });
    first.conclusion = "success"; // someone re-ran it by hand meanwhile
    await reply(h2, "approve");
    expect(h2.gh.bodies(1).at(-1)).toContain("no longer in a failed state");
    expect(h2.gh.calls).not.toContain("rerun 78");
  });

  it("closes its own incident when the workflow passes again, and nobody else's issue", async () => {
    const h = harness();
    const failed = run("deploy-api.yml", { id: 77, name: "Deploy API" });
    h.gh.runList = [failed];
    await handle(h.deps, { type: "workflow_run", run: failed });
    h.gh.seedIssue("Release failed: API", "", "stranger", [LABEL]);
    await handle(h.deps, { type: "workflow_run", run: run("deploy-api.yml", { id: 79, name: "Deploy API", conclusion: "success" }) });
    expect(h.gh.issues.map((i) => i.state)).toEqual(["closed", "open"]);
    expect(h.gh.bodies(1).at(-1)).toContain("### On-call: resolved");
  });

  it.each([
    ["backup.yml", "Database backup failed", "Never fixed automatically: a backup touches the whole database."],
    ["security.yml", "Security check failed on main", "Never fixed automatically."],
    ["ci.yml", "Checks failed on main", "this change was not released"],
  ])("%s is alert-only", async (file, title, text) => {
    const h = harness();
    await handle(h.deps, { type: "workflow_run", run: run(file) });
    expect(h.gh.issues[0]!.title).toBe(title);
    expect(h.gh.bodies(1)[0]).toContain(text);
    expect(h.gh.bodies(1)[0]).toContain("**No action offered.**");
    expect(proposal(h).options).toEqual([]);
    expect(h.gh.labelsOf(1)).toEqual([LABEL]);
    await reply(h, "approve 1");
    expect(h.gh.bodies(1).at(-1)).toContain("There is no option 1.");
  });

  it("ignores pull request runs, other branches, cancelled runs and workflows it does not watch", async () => {
    const h = harness();
    for (const r of [run("ci.yml", { event: "pull_request" }), run("ci.yml", { head_branch: "feature" }), run("ci.yml", { conclusion: "cancelled" }), run("release.yml"), run("oncall.yml")]) await handle(h.deps, { type: "workflow_run", run: r });
    expect(h.gh.issues).toEqual([]);
  });
});

describe("switches", () => {
  it("does nothing at all when ONCALL_MODE is off", async () => {
    const h = apiDownAfterRelease({ ONCALL_MODE: "off" });
    await uptimeFailed(h);
    expect(h.gh.bodies(1)).toEqual([]);
  });

  it("a drill raises an incident whose only action changes nothing", async () => {
    const h = harness();
    await handle(h.deps, { type: "drill" });
    expect(h.gh.issues[0]!.title).toBe("On-call drill");
    await reply(h, "approve");
    expect(h.gh.bodies(1).at(-1)).toContain("Drill action ran. Nothing was changed.");
    expect(h.gh.calls).toEqual(["createIssue On-call drill"]);
  });
});

describe("the model", () => {
  const answer = (recommended: number | null) => () => ({
    called: true,
    recommended,
    assessment: { source: "ai" as const, summary: "The API stopped answering after a release.", likelyCause: "The release.", nextSteps: ["Check the logs."], usage: { model: "claude-haiku-5-5", inputTokens: 3000, outputTokens: 400, costUsd: 0.0005 } },
  });
  const AI_ON = { ONCALL_AI: "on", ANTHROPIC_API_KEY: "sk-test" };

  it("is not called unless it is switched on and has a key", async () => {
    for (const env of [{}, { ONCALL_AI: "on" }, { ANTHROPIC_API_KEY: "sk-test" }] as Array<Record<string, string>>) {
      const h = apiDownAfterRelease(env, answer(1));
      await uptimeFailed(h);
      expect(h.aiCalls).toHaveLength(0);
      expect(h.gh.labelsOf(1)).not.toContain(LABEL_AI);
    }
  });

  it("writes the assessment, may move the recommendation, and never changes the options", async () => {
    const h = apiDownAfterRelease(AI_ON, answer(2));
    await uptimeFailed(h);
    expect(h.aiCalls).toHaveLength(1);
    expect(h.aiCalls[0]!.runbooks).toContain("Roll back a bad release");
    const alert = h.gh.bodies(1)[0]!;
    expect(alert).toContain("The API stopped answering after a release.");
    expect(alert).toContain("Assessed by claude-haiku-5-5 (3000 tokens in, 400 out, about US$0.0005).");
    expect(proposal(h).options.map((o) => [o.action.type, o.recommended])).toEqual([["rollback_worker", false], ["run_deploy", true]]);
    expect(h.gh.labelsOf(1)).toContain(LABEL_AI);
  });

  it("falls back to the rules when the model's answer cannot be used, and still counts the call", async () => {
    const h = apiDownAfterRelease(AI_ON, () => ({ assessment: null, called: true }));
    await uptimeFailed(h);
    expect(h.gh.bodies(1)[0]).toContain("Assessed by the built-in rules, no model call (the model's answer could not be used).");
    expect(proposal(h).options[0]!.recommended).toBe(true);
    expect(h.gh.labelsOf(1)).toContain(LABEL_AI);
  });

  it("is called once per incident and never past the monthly limit", async () => {
    const h = apiDownAfterRelease({ ...AI_ON, ONCALL_AI_MAX_PER_MONTH: "2" }, answer(1));
    await uptimeFailed(h);
    h.clock.now = new Date("2026-12-01T14:30:00Z");
    await uptimeFailed(h);
    expect(h.aiCalls).toHaveLength(1);
    expect(h.gh.bodies(1)[1]).toContain("this incident already had its one model assessment");

    h.gh.seedIssue("Database backup failed", "", BOT, [LABEL, LABEL_AI]); // a second assessed incident this month
    h.gh.issues[1]!.created_at = "2026-12-01T01:00:00Z";
    h.gh.issues[0]!.created_at = "2026-12-01T01:00:00Z";
    await handle(h.deps, { type: "workflow_run", run: run("ci.yml") });
    expect(h.aiCalls).toHaveLength(1);
    expect(h.gh.bodies(3)[0]).toContain("the monthly limit of 2 model assessments is used up");
  });
});
