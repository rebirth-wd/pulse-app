import { execute, type Outcome } from "./actions.ts";
import type { AiInput, AiResult } from "./ai.ts";
import { approveUrl, brisbane, renderComment, renderEmail, sendEmail } from "./alert.ts";
import { BOT, LABEL, LABEL_AI, LABEL_WAITING, readSetting, WATCHED, type Config } from "./config.ts";
import type { Cloudflare } from "./cloudflare.ts";
import { gatherFacts } from "./facts.ts";
import type { Fetch, GitHub, Issue, Run } from "./github.ts";
import { isLive, newKey, parseCommand, proposalsIn, replaceMarker } from "./proposal.ts";
import { proposeOptions, ruleAssessment } from "./rules.ts";
import type { Proposal, Signal } from "./types.ts";

export interface Deps {
  cfg: Config;
  gh: GitHub;
  cf: Cloudflare | null;
  fetch: Fetch;
  now(): Date;
  readFile(path: string): Promise<string>;
  sleep(ms: number): Promise<void>;
  /** The model call, replaceable in tests. Only used when cfg.ai.on. */
  assess(input: AiInput): Promise<AiResult>;
  log(line: string): void;
}

export type AgentEvent =
  | { type: "workflow_run"; run: Run }
  | { type: "comment"; issueNumber: number; labels: string[]; commentBody: string; author: string }
  | { type: "drill" }
  | { type: "approve"; commentId: number; option: number; actor: string };

const labelNames = (i: Issue) => i.labels.map((l) => (typeof l === "string" ? l : l.name));
const workflowFile = (path: string) => path.split("/").pop() ?? "";

export async function handle(deps: Deps, event: AgentEvent): Promise<void> {
  if (deps.cfg.mode === "off") return deps.log("ONCALL_MODE is off: nothing done.");
  switch (event.type) {
    case "workflow_run":
      return onRun(deps, event.run);
    case "drill":
      return raise(deps, { kind: "drill", title: "On-call drill", headline: "On-call drill: nothing is wrong." });
    case "comment": {
      if (!event.labels.includes(LABEL)) return deps.log("Not an on-call incident: ignored.");
      const cmd = parseCommand(event.commentBody);
      if (!cmd) return deps.log("Comment is not a command: ignored.");
      if (!deps.cfg.approvers.includes(event.author.toLowerCase())) return deps.log(`${event.author} is not an approver: ignored.`);
      if (cmd.verb === "dismiss") return dismiss(deps, event.issueNumber, event.author);
      return approve(deps, { issueNumber: event.issueNumber, option: cmd.option, actor: event.author, via: "a reply on the incident" });
    }
    case "approve": {
      if (!deps.cfg.approvers.includes(event.actor.toLowerCase())) return deps.log(`${event.actor} is not an approver: ignored.`);
      const { issueNumber } = await deps.gh.commentById(event.commentId);
      return approve(deps, { issueNumber, option: event.option, actor: event.actor, via: "the emailed approve link", commentId: event.commentId });
    }
  }
}

async function onRun(deps: Deps, run: Run): Promise<void> {
  const file = workflowFile(run.path);
  const watched = WATCHED[file];
  if (!watched || run.head_branch !== "main" || run.event === "pull_request") return deps.log(`Run of ${file} on ${run.head_branch} (${run.event}): not watched.`);
  if (run.conclusion === "success") return resolve(deps, watched.title, run);
  if (run.conclusion !== "failure") return deps.log(`Run concluded ${run.conclusion}: nothing to do.`);
  const headline: Record<Signal["kind"], string> = {
    site_down: "The uptime check found something not answering.",
    deploy_failed: `The "${run.name}" release failed.`,
    backup_failed: "The nightly database backup failed.",
    security_failed: "A security check failed on main.",
    ci_failed: "The checks failed on main.",
    drill: "",
  };
  await raise(deps, { kind: watched.kind, title: watched.title, headline: headline[watched.kind], run: { id: run.id, attempt: run.run_attempt, url: run.html_url, name: run.name, path: run.path } });
}

/** A watched workflow passed again: close the incident this agent opened for it. The uptime check closes its own. */
async function resolve(deps: Deps, title: string, run: Run): Promise<void> {
  if (WATCHED[workflowFile(run.path)]?.kind === "site_down") return;
  for (const issue of await deps.gh.openIssuesTitled(title)) {
    if (issue.user?.login !== BOT || !labelNames(issue).includes(LABEL)) continue;
    await deps.gh.comment(issue.number, `### On-call: resolved\n"${run.name}" passed again (${run.html_url}). Closing.`);
    await deps.gh.removeLabel(issue.number, LABEL_WAITING);
    await deps.gh.closeIssue(issue.number);
    deps.log(`Closed incident #${issue.number}.`);
  }
}

async function findIncident(deps: Deps, signal: Signal): Promise<Issue | null> {
  // Only an issue the workflows' bot opened counts: the repository is public and anyone can open one with this title.
  const existing = (await deps.gh.openIssuesTitled(signal.title)).find((i) => i.user?.login === BOT);
  if (existing) return existing;
  if (signal.kind === "site_down") return null; // the uptime check opens it; no issue means it recovered meanwhile
  return deps.gh.createIssue(signal.title, `${signal.headline}\n\nOpened by the on-call agent (docs/ONCALL.md). Everything it finds and does is logged below.`, [LABEL]);
}

async function aiAllowed(deps: Deps, issue: Issue): Promise<string | null> {
  if (!deps.cfg.ai.on) return null; // off: no note needed
  if (labelNames(issue).includes(LABEL_AI)) return "this incident already had its one model assessment";
  const now = deps.now();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
  const used = (await deps.gh.issuesLabelled(LABEL_AI, monthStart)).filter((i) => i.created_at >= monthStart).length;
  return used >= deps.cfg.ai.maxPerMonth ? `the monthly limit of ${deps.cfg.ai.maxPerMonth} model assessments is used up` : "";
}

async function raise(deps: Deps, signal: Signal): Promise<void> {
  const { cfg, gh } = deps;
  const issue = await findIncident(deps, signal);
  if (!issue) return deps.log("No open incident issue for this signal: nothing to do.");
  const now = deps.now();
  if (proposalsIn(await gh.comments(issue.number)).some((p) => isLive(p.proposal, now))) return deps.log(`Incident #${issue.number} already has an open alert: not repeated.`);

  const facts = await gatherFacts(deps, signal, issue.body);
  const options = proposeOptions(signal, facts, now);
  let assessment = ruleAssessment(signal, facts, options);
  let aiCalled = false;
  const blocked = await aiAllowed(deps, issue);
  if (blocked === "") {
    const ai = await deps.assess({ signal, facts, options, runbooks: await deps.readFile("docs/RUNBOOKS.md") });
    aiCalled = ai.called;
    if (ai.assessment) {
      // Keep the rule-made steps that state hard limits (no rollback offered, not from this repo) under the model's own.
      assessment = { ...ai.assessment, nextSteps: [...ai.assessment.nextSteps, ...assessment.nextSteps.filter((s) => /no rollback is offered|no action here|Never fixed automatically/.test(s))] };
      if (ai.recommended !== undefined) options.forEach((o) => (o.recommended = o.n === ai.recommended));
    } else assessment.aiNote = ai.called ? "the model's answer could not be used" : "the facts were too long for the model's spend limit";
  } else if (blocked) assessment.aiNote = blocked;

  const { key, keyHash } = newKey();
  const proposal: Proposal = {
    v: 1,
    id: `${issue.number}-${now.getTime().toString(36)}`,
    kind: signal.kind,
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + cfg.approvalHours * 3_600_000).toISOString(),
    status: "pending",
    keyHash,
    options,
  };
  const parts = { signal, facts, assessment, proposal, cfg };
  const posted = await gh.comment(issue.number, renderComment(parts));
  await gh.addLabels(issue.number, [LABEL, ...(options.length ? [LABEL_WAITING] : []), ...(aiCalled ? [LABEL_AI] : [])]);

  const apiUrl = readSetting(await deps.readFile("apps/api/wrangler.jsonc").catch(() => ""), "PUBLIC_API_URL");
  const links = new Map(apiUrl ? options.map((o) => [o.n, approveUrl(apiUrl, posted.id, o.n, key)] as const) : []);
  const mail = await sendEmail(deps.fetch, cfg.email, renderEmail(parts, issue.html_url, links));
  deps.log(`Alert posted on #${issue.number} (${options.length} option(s), ${assessment.source}). Email: ${mail.note}.`);
}

async function dismiss(deps: Deps, issueNumber: number, actor: string): Promise<void> {
  const open = proposalsIn(await deps.gh.comments(issueNumber)).filter((p) => isLive(p.proposal, deps.now()));
  if (!open.length) return deps.log("Nothing open to dismiss.");
  for (const p of open) await deps.gh.editComment(p.comment.id, replaceMarker(p.comment.body ?? "", { ...p.proposal, status: "dismissed" }));
  await deps.gh.removeLabel(issueNumber, LABEL_WAITING);
  await deps.gh.comment(issueNumber, `### On-call: dismissed\n@${actor} turned the options down at ${brisbane(deps.now())}. Nothing was run.`);
}

interface Approval {
  issueNumber: number;
  option: number | null;
  actor: string;
  via: string;
  commentId?: number;
}

async function approve(deps: Deps, a: Approval): Promise<void> {
  const { gh, cfg } = deps;
  const say = (text: string) => gh.comment(a.issueNumber, `### On-call: not run\n@${a.actor} approved by ${a.via} at ${brisbane(deps.now())}, but nothing was run. ${text}`).then(() => deps.log(`Refused: ${text}`));
  if (cfg.mode !== "on") return say("Approvals are switched off (`ONCALL_MODE` is `alert`).");
  const all = proposalsIn(await gh.comments(a.issueNumber));
  const found = a.commentId ? all.find((p) => p.comment.id === a.commentId) : all[all.length - 1];
  if (!found) return say("There is no proposal on this incident.");
  const { proposal, comment } = found;
  if (proposal.status !== "pending") return say(`That proposal was already ${proposal.status}. Each one can be used once.`);
  if (Date.parse(proposal.expiresAt) <= deps.now().getTime()) return say(`That proposal ran out at ${brisbane(proposal.expiresAt)}. Things may have changed since; the next alert will carry fresh options.`);
  const issue = await gh.issue(a.issueNumber);
  if (issue.state !== "open") return say("This incident is already closed.");
  const option = a.option === null ? proposal.options.find((o) => o.recommended) : proposal.options.find((o) => o.n === a.option);
  if (!option) return say(a.option === null ? "No option is recommended here, so say which: `approve 1`." : `There is no option ${a.option}.`);

  // Use the proposal up before acting: a second approval, or a re-delivered event, then finds nothing to run.
  await gh.editComment(comment.id, replaceMarker(comment.body ?? "", { ...proposal, status: "approved" }));
  await gh.removeLabel(a.issueNumber, LABEL_WAITING);
  let outcome: Outcome;
  try {
    outcome = await execute(deps, option.action, a.issueNumber);
  } catch (err) {
    outcome = { ok: false, text: `It failed: ${err instanceof Error ? err.message : String(err)}` };
  }
  const head = outcome.ok ? "done" : "failed";
  const body = [`### On-call: ${head}`, `Option ${option.n}, "${option.label}", approved by @${a.actor} by ${a.via} at ${brisbane(deps.now())}.`, "", outcome.text].join("\n");
  await gh.comment(a.issueNumber, `${body}\n${resultMarker({ proposal: proposal.id, option: option.n, action: option.action.type, ok: outcome.ok, by: a.actor, at: deps.now().toISOString() })}`);
  const mail = await sendEmail(deps.fetch, cfg.email, { subject: `[Pulse on-call] ${head}: ${option.label}`, text: `${outcome.text}\n\nIncident: ${issue.html_url}`, html: `<p>${outcome.text.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!)}</p><p><a href="${issue.html_url}">Open the incident</a></p>` });
  deps.log(`Option ${option.n} (${option.action.type}): ${head}. Email: ${mail.note}.`);
}

/** A machine-readable line under each result, so the log of what was run can be listed without reading prose. */
const resultMarker = (r: Record<string, unknown>) => `<!-- oncall:result ${Buffer.from(JSON.stringify(r)).toString("base64url")} -->`;

