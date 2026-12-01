import { RUNBOOK, type Config } from "./config.ts";
import type { Fetch } from "./github.ts";
import { encodeMarker } from "./proposal.ts";
import type { Assessment, Facts, Proposal, Signal } from "./types.ts";

/** Queensland has no daylight saving: Brisbane is always UTC+10. */
export function brisbane(iso: string | Date): string {
  const d = new Date(new Date(iso).getTime() + 10 * 3_600_000);
  const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getUTCDay()];
  const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()];
  const h = d.getUTCHours();
  return `${day} ${d.getUTCDate()} ${mon}, ${h % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, "0")} ${h < 12 ? "am" : "pm"} Brisbane`;
}

export function factLines(signal: Signal, facts: Facts): string[] {
  const out: string[] = [];
  for (const p of facts.probes) out.push(`${p.name}: ${p.up ? "answering" : `not answering (${p.status ? `HTTP ${p.status}` : "no reply"})`} ${p.url}`);
  for (const s of facts.services) {
    if (s.latestRun) out.push(`Last ${s.label} release: ${s.latestRun.conclusion === "success" ? "went out" : "failed"} ${brisbane(s.latestRun.startedAt)}, ${s.latestRun.sha} "${s.latestRun.title}"`);
    else out.push(`Last ${s.label} release: none found`);
  }
  if (facts.providers.length) out.push(`Provider status pages: ${facts.providers.map((p) => `${p.name} ${p.status}`).join(", ")}`);
  for (const f of facts.failedSteps) out.push(`Failed step: ${f}`);
  if (signal.run) out.push(`Run: ${signal.run.url}`);
  return out;
}

export function assessedBy(a: Assessment): string {
  if (a.source === "ai" && a.usage) return `Assessed by ${a.usage.model} (${a.usage.inputTokens} tokens in, ${a.usage.outputTokens} out, about US$${a.usage.costUsd.toFixed(4)}).`;
  return `Assessed by the built-in rules, no model call${a.aiNote ? ` (${a.aiNote})` : ""}.`;
}

export interface AlertParts {
  signal: Signal;
  facts: Facts;
  assessment: Assessment;
  proposal: Proposal;
  cfg: Config;
}

/** The comment on the incident issue: the alert, the options, how to approve, and the hidden proposal marker. */
export function renderComment(a: AlertParts): string {
  const { signal, assessment, proposal, cfg } = a;
  const lines = [`### On-call: ${signal.headline}`, "", `@${cfg.notify} ${assessment.summary}`, "", `**Likely cause.** ${assessment.likelyCause}`, "", "**What was checked**", ...factLines(signal, a.facts).map((l) => `- ${l}`), ""];
  if (proposal.options.length) {
    lines.push("**Options.** Nothing runs until you approve one.");
    for (const o of proposal.options) lines.push(`${o.n}. **${o.label}**${o.recommended ? " (recommended)" : ""}. ${o.detail}`);
    const rec = proposal.options.find((o) => o.recommended);
    lines.push("");
    if (cfg.mode === "alert") lines.push("Approvals are switched off (`ONCALL_MODE` is `alert`), so this is information only.");
    else {
      const how = rec ? `Reply \`approve\` to run option ${rec.n}` : "Nothing is recommended. Reply `approve 1` to run option 1";
      lines.push(`${how}${proposal.options.length > 1 ? ", or `approve 2` and so on for another" : ""}. Reply \`dismiss\` to turn them all down. Replying to the notification email works too. Open until ${brisbane(proposal.expiresAt)}.`);
    }
  } else {
    lines.push("**No action offered.** This kind of problem is never fixed automatically.");
  }
  if (assessment.nextSteps.length) lines.push("", "**Next steps**", ...assessment.nextSteps.map((s) => `- ${s}`));
  lines.push("", `<sub>${assessedBy(assessment)} Runbook: ${RUNBOOK[signal.kind]}.</sub>`, encodeMarker(proposal));
  return lines.join("\n");
}

const esc = (v: string) => v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export const approveUrl = (apiUrl: string, commentId: number, option: number, key: string) =>
  `${apiUrl.replace(/\/$/, "")}/v1/oncall/approve?c=${commentId}&o=${option}&k=${key}`;

export interface Email {
  subject: string;
  text: string;
  html: string;
}

/** The email version. Each option carries its own approve link; the key in it is in this email and nowhere else. */
export function renderEmail(a: AlertParts, issueUrl: string, links: Map<number, string>): Email {
  const { signal, assessment, proposal } = a;
  const facts = factLines(signal, a.facts);
  const canApprove = proposal.options.length > 0 && a.cfg.mode === "on";
  const text = [
    assessment.summary,
    "",
    `Likely cause: ${assessment.likelyCause}`,
    "",
    ...facts.map((l) => `- ${l}`),
    "",
    ...(proposal.options.length
      ? proposal.options.flatMap((o) => [`${o.n}. ${o.label}${o.recommended ? " (recommended)" : ""}`, `   ${o.detail}`, ...(canApprove && links.get(o.n) ? [`   Approve: ${links.get(o.n)}`] : []), ""])
      : ["No action offered: this kind of problem is never fixed automatically.", ""]),
    ...(canApprove ? [`Nothing runs until you approve. The links work until ${brisbane(proposal.expiresAt)} and ask you to confirm first.`, ""] : []),
    ...assessment.nextSteps.map((s) => `- ${s}`),
    "",
    `Incident: ${issueUrl}`,
    assessedBy(assessment),
  ].join("\n");
  const html = [
    `<p>${esc(assessment.summary)}</p>`,
    `<p><strong>Likely cause.</strong> ${esc(assessment.likelyCause)}</p>`,
    `<ul>${facts.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>`,
    proposal.options.length
      ? `<ol>${proposal.options
          .map((o) => `<li><p><strong>${esc(o.label)}</strong>${o.recommended ? " (recommended)" : ""}<br>${esc(o.detail)}</p>${canApprove && links.get(o.n) ? `<p><a href="${esc(links.get(o.n)!)}">Approve option ${o.n}</a></p>` : ""}</li>`)
          .join("")}</ol>`
      : "<p>No action offered: this kind of problem is never fixed automatically.</p>",
    canApprove ? `<p>Nothing runs until you approve. The links work until ${esc(brisbane(proposal.expiresAt))} and ask you to confirm first.</p>` : "",
    assessment.nextSteps.length ? `<ul>${assessment.nextSteps.map((s) => `<li>${esc(s)}</li>`).join("")}</ul>` : "",
    `<p><a href="${esc(issueUrl)}">Open the incident</a></p>`,
    `<p style="color:#666;font-size:12px">${esc(assessedBy(assessment))}</p>`,
  ].join("\n");
  return { subject: `[Pulse on-call] ${signal.headline}`, text, html };
}

/** Sends through Resend. Returns why not, when it does not send; an alert never fails because its email did. */
export async function sendEmail(fetchImpl: Fetch, cfg: Config["email"], email: Email): Promise<{ sent: boolean; note: string }> {
  if (!cfg.to) return { sent: false, note: "no email address is set (ONCALL_EMAIL_TO)" };
  if (!cfg.apiKey) return { sent: false, note: "no RESEND_API_KEY in this run" };
  try {
    const res = await fetchImpl("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${cfg.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({ from: cfg.from, to: [cfg.to], subject: email.subject, text: email.text, html: email.html }),
    });
    return res.ok ? { sent: true, note: `emailed ${cfg.to}` } : { sent: false, note: `Resend answered ${res.status}` };
  } catch {
    return { sent: false, note: "Resend could not be reached" };
  }
}
