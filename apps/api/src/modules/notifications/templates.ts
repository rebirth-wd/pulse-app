/**
 * Plain HTML + text templates (no runtime React rendering: 10 ms CPU, D10). All values are escaped.
 * Lead-facing mail carries a one-click unsubscribe link (Spam Act).
 */
import type { EnquiryRow, TenantRow } from "@rebirth-wd/db";
import { esc, money } from "../../lib/html";

const range = (e: EnquiryRow) => (e.estimateMin != null && e.estimateMax != null ? `${money(e.estimateMin)} to ${money(e.estimateMax)}` : null);

function rows(e: EnquiryRow): Array<[string, string | null]> {
  return [
    ["Project", e.projectLabel],
    ["Budget", e.budget],
    ["Start", e.timing],
    ["Suburb", e.suburb],
    ["Name", e.name],
    ["Email", e.email],
    ["Phone", e.phone],
    ["Ballpark shown", range(e)],
    ["Message", e.message],
  ];
}

const shell = (body: string) =>
  `<!doctype html><html><body style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;color:#1d2a24;line-height:1.5;max-width:560px;margin:0 auto;padding:24px">${body}</body></html>`;

export function businessAlert(e: EnquiryRow) {
  const list = rows(e).filter(([, v]) => v);
  const subject = `New enquiry: ${e.projectLabel}${e.suburb ? `, ${e.suburb}` : ""} (${e.name})`;
  const html = shell(
    `<h1 style="font-size:20px">New enquiry</h1><table style="border-collapse:collapse">${list
      .map(([k, v]) => `<tr><th align="left" style="padding:4px 12px 4px 0;vertical-align:top">${esc(k)}</th><td style="padding:4px 0;white-space:pre-wrap">${esc(v)}</td></tr>`)
      .join("")}</table><p style="color:#55645c;font-size:13px">Reply to this email to answer ${esc(e.name)} directly. Consent recorded ${esc(e.consentedAt.toISOString())}.</p>`,
  );
  const text = `New enquiry\n\n${list.map(([k, v]) => `${k}: ${v}`).join("\n")}\n\nReply to this email to answer ${e.name} directly.`;
  return { subject, html, text };
}

export function leadConfirmation(e: EnquiryRow, t: TenantRow, unsubscribeUrl: string) {
  const r = range(e);
  const subject = `Thanks, ${e.name.split(" ")[0]}. ${t.name} has your enquiry`;
  const html = shell(
    `<h1 style="font-size:20px">Thanks, we have your enquiry</h1><p>Hi ${esc(e.name)}, thanks for asking ${esc(t.name)} about your ${esc(e.projectLabel.toLowerCase())}. We will be in touch within one business day.</p>${
      r ? `<p>The ballpark we showed you was <strong>${esc(r)}</strong>. We will firm that up once we have seen the space.</p>` : ""
    }<p>Just reply to this email if you want to add anything.</p><hr style="border:0;border-top:1px solid #dfe5e1;margin:24px 0"><p style="color:#55645c;font-size:12px">You are getting this because you sent an enquiry to ${esc(t.name)}. <a href="${esc(unsubscribeUrl)}">Unsubscribe</a> from emails from ${esc(t.name)}.</p>`,
  );
  const text = `Hi ${e.name}, thanks for asking ${t.name} about your ${e.projectLabel.toLowerCase()}. We will be in touch within one business day.${
    r ? `\n\nThe ballpark we showed you was ${r}.` : ""
  }\n\nJust reply to this email if you want to add anything.\n\nUnsubscribe from emails from ${t.name}: ${unsubscribeUrl}`;
  return { subject, html, text };
}

export function overdueDigest(list: EnquiryRow[]) {
  const subject = list.length === 1 ? `1 enquiry has waited over 24 hours` : `${list.length} enquiries have waited over 24 hours`;
  const items = list.map((e) => `${e.name}: ${e.projectLabel}${e.suburb ? `, ${e.suburb}` : ""}${e.phone ? `, ${e.phone}` : ""}`);
  const html = shell(
    `<h1 style="font-size:20px">${esc(subject)}</h1><p>These leads are still marked new. A quick call today keeps them warm.</p><ul>${items.map((i) => `<li>${esc(i)}</li>`).join("")}</ul>`,
  );
  return { subject, html, text: `${subject}\n\n${items.map((i) => `- ${i}`).join("\n")}` };
}
