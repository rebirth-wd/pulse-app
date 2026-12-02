/**
 * Plain HTML + text templates (no runtime React rendering: 10 ms CPU, D10). All values are escaped.
 * Lead-facing mail carries a one-click unsubscribe link (Spam Act).
 */
import type { EnquiryRow, TenantRow } from "@rebirth-wd/db";
import { SUPPLY_PROJECT, SUPPLY_PROJECT_LABEL } from "@rebirth-wd/shared";
import { esc, money } from "../../lib/html";

/** A supply-only order request: a listed item at its fixed price, not a job to quote (D66). */
const isSupply = (e: EnquiryRow) => e.project === SUPPLY_PROJECT;
const range = (e: EnquiryRow) =>
  e.estimateMin == null || e.estimateMax == null ? null : e.estimateMin === e.estimateMax ? money(e.estimateMin) : `${money(e.estimateMin)} to ${money(e.estimateMax)}`;
/** What was ordered, without the "Supply only: " in front. */
const item = (e: EnquiryRow) => e.projectLabel.replace(`${SUPPLY_PROJECT_LABEL}: `, "");

function rows(e: EnquiryRow): Array<[string, string | null]> {
  return [
    isSupply(e) ? ["Order (supply only)", item(e)] : ["Project", e.projectLabel],
    // The business's own questions, in the order they were asked (D69).
    ...(e.details ?? []).map((d): [string, string] => [d.question, d.answer]),
    ["Budget", e.budget],
    ["Start", e.timing],
    ["Suburb", e.suburb],
    ["Name", e.name],
    ["Email", e.email],
    ["Phone", e.phone],
    [isSupply(e) ? "Listed price" : "Ballpark shown", range(e)],
    ["Message", e.message],
  ];
}

const shell = (body: string) =>
  `<!doctype html><html><body style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;color:#030620;line-height:1.5;max-width:560px;margin:0 auto;padding:24px">${body}</body></html>`;

export function businessAlert(e: EnquiryRow) {
  const list = rows(e).filter(([, v]) => v);
  const title = isSupply(e) ? "New supply-only order request" : "New enquiry";
  const subject = `${title}: ${isSupply(e) ? item(e) : e.projectLabel}${e.suburb ? `, ${e.suburb}` : ""} (${e.name})`;
  const html = shell(
    `<h1 style="font-size:20px">${title}</h1><table style="border-collapse:collapse">${list
      .map(([k, v]) => `<tr><th align="left" style="padding:4px 12px 4px 0;vertical-align:top">${esc(k)}</th><td style="padding:4px 0;white-space:pre-wrap">${esc(v)}</td></tr>`)
      .join("")}</table><p style="color:#5a5d6b;font-size:13px">Reply to this email to answer ${esc(e.name)} directly. Consent recorded ${esc(e.consentedAt.toISOString())}.</p>`,
  );
  const text = `${title}\n\n${list.map(([k, v]) => `${k}: ${v}`).join("\n")}\n\nReply to this email to answer ${e.name} directly.`;
  return { subject, html, text };
}

export function leadConfirmation(e: EnquiryRow, t: TenantRow, unsubscribeUrl: string) {
  if (isSupply(e)) return orderConfirmation(e, t, unsubscribeUrl);
  const r = range(e);
  const subject = `Thanks, ${e.name.split(" ")[0]}. ${t.name} has your enquiry`;
  const html = shell(
    `<h1 style="font-size:20px">Thanks, we have your enquiry</h1><p>Hi ${esc(e.name)}, thanks for asking ${esc(t.name)} about your ${esc(e.projectLabel.toLowerCase())}. We will be in touch within one business day.</p>${
      r ? `<p>The ballpark we showed you was <strong>${esc(r)}</strong>. We will firm that up once we have seen the space.</p>` : ""
    }<p>Just reply to this email if you want to add anything.</p><hr style="border:0;border-top:1px solid #c7c8ce;margin:24px 0"><p style="color:#5a5d6b;font-size:12px">You are getting this because you sent an enquiry to ${esc(t.name)}. <a href="${esc(unsubscribeUrl)}">Unsubscribe</a> from emails from ${esc(t.name)}.</p>`,
  );
  const text = `Hi ${e.name}, thanks for asking ${t.name} about your ${e.projectLabel.toLowerCase()}. We will be in touch within one business day.${
    r ? `\n\nThe ballpark we showed you was ${r}.` : ""
  }\n\nJust reply to this email if you want to add anything.\n\nUnsubscribe from emails from ${t.name}: ${unsubscribeUrl}`;
  return { subject, html, text };
}

/** To someone who asked to buy a listed item. Nothing has been charged: the business confirms it by hand. */
function orderConfirmation(e: EnquiryRow, t: TenantRow, unsubscribeUrl: string) {
  const r = range(e);
  const subject = `Thanks, ${e.name.split(" ")[0]}. ${t.name} has your order request`;
  const what = `${item(e)}${r ? ` at the listed price of ${r}` : ""}`;
  const next = "This is a request, not a payment: nothing has been charged. We will be in touch within one business day to confirm stock, delivery and how to pay.";
  const html = shell(
    `<h1 style="font-size:20px">Thanks, we have your order request</h1><p>Hi ${esc(e.name)}, you asked ${esc(t.name)} for <strong>${esc(what)}</strong>, supply only.</p><p>${next}</p><p>Just reply to this email if you want to add anything.</p><hr style="border:0;border-top:1px solid #c7c8ce;margin:24px 0"><p style="color:#5a5d6b;font-size:12px">You are getting this because you sent an order request to ${esc(t.name)}. <a href="${esc(unsubscribeUrl)}">Unsubscribe</a> from emails from ${esc(t.name)}.</p>`,
  );
  const text = `Hi ${e.name}, you asked ${t.name} for ${what}, supply only.\n\n${next}\n\nJust reply to this email if you want to add anything.\n\nUnsubscribe from emails from ${t.name}: ${unsubscribeUrl}`;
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
