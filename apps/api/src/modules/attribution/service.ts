/**
 * Attribution: works out where an enquiry came from, once, from the first-party journey the widget sent with
 * it (D9: no page-view beacons, nothing extra stored about visitors who never enquire).
 */
import type { NewAttribution, PeriodStats } from "@rebirth-wd/db";
import type { SourceStat } from "@rebirth-wd/shared";
import { esc, money } from "../../lib/html";
import { duration, periodLabel } from "../../lib/time";

interface JourneyLike {
  landing?: string;
  referrer?: string;
  utm?: Record<string, string>;
  pages?: Array<{ path: string; at: number }>;
}

const SEARCH = ["google", "bing", "duckduckgo", "yahoo", "ecosia", "brave", "baidu", "yandex"];
const SOCIAL: Record<string, string> = {
  "facebook.com": "facebook",
  "fb.com": "facebook",
  "fb.me": "facebook",
  "instagram.com": "instagram",
  "l.instagram.com": "instagram",
  "t.co": "x",
  "twitter.com": "x",
  "x.com": "x",
  "linkedin.com": "linkedin",
  "lnkd.in": "linkedin",
  "pinterest.com": "pinterest",
  "pinterest.com.au": "pinterest",
  "tiktok.com": "tiktok",
  "youtube.com": "youtube",
  "reddit.com": "reddit",
  "houzz.com": "houzz",
  "houzz.com.au": "houzz",
};

const clean = (v: string | undefined, max = 80) => {
  const s = v?.trim().toLowerCase().slice(0, max);
  return s ? s : undefined;
};

function host(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url).hostname.toLowerCase().replace(/^(www|m|l|lm|mobile)\./, "");
  } catch {
    return undefined;
  }
}

/** Query-string click ids on the landing page, for visits where the ad platform stripped or never set UTMs. */
function clickId(landing: string | undefined): { source: string; medium: string } | undefined {
  const q = landing?.split("?")[1]?.split("#")[0];
  if (!q) return undefined;
  const p = new URLSearchParams(q);
  if (p.has("gclid") || p.has("gbraid") || p.has("wbraid")) return { source: "google", medium: "cpc" };
  if (p.has("fbclid")) return { source: "facebook", medium: "social" };
  if (p.has("msclkid")) return { source: "bing", medium: "cpc" };
  return undefined;
}

/** Source and medium, by precedence: UTM tags, ad click ids, the referring site, otherwise direct. */
export function classify(journey: JourneyLike | null | undefined): { source: string; medium: string; campaign: string | null } {
  const utm = journey?.utm ?? {};
  const campaign = utm.utm_campaign?.trim().slice(0, 200) || null;
  const utmSource = clean(utm.utm_source);
  if (utmSource) return { source: utmSource, medium: clean(utm.utm_medium, 40) ?? "campaign", campaign };
  const click = clickId(journey?.landing);
  if (click) return { ...click, campaign };
  const h = host(journey?.referrer);
  if (h) {
    const engine = SEARCH.find((s) => h === `${s}.com` || h.startsWith(`${s}.`) || h.includes(`.${s}.`));
    if (engine) return { source: engine, medium: "organic", campaign };
    const social = SOCIAL[h] ?? Object.entries(SOCIAL).find(([d]) => h.endsWith(`.${d}`))?.[1];
    if (social) return { source: social, medium: "social", campaign };
    return { source: h.slice(0, 80), medium: "referral", campaign };
  }
  return { source: "direct", medium: "none", campaign };
}

const NAMES: Record<string, string> = { google: "Google", bing: "Bing", duckduckgo: "DuckDuckGo", yahoo: "Yahoo", facebook: "Facebook", instagram: "Instagram", x: "X (Twitter)", linkedin: "LinkedIn", pinterest: "Pinterest", tiktok: "TikTok", youtube: "YouTube", reddit: "Reddit", houzz: "Houzz" };

/** A name a business owner recognises: "Google search", "Google ads", "Facebook", "Direct", "example.com.au". */
export function sourceLabel(source: string, medium: string): string {
  if (source === "direct") return "Direct (typed the address or a bookmark)";
  if (source === "unknown") return "Not recorded";
  const name = NAMES[source] ?? source;
  if (medium === "organic") return `${name} search`;
  if (medium === "cpc" || medium === "ppc" || medium === "paid") return `${name} ads`;
  if (medium === "email") return `${name} (email)`;
  if (medium === "referral") return `${name} (link from another site)`;
  return name;
}

/** The row to store. Pages viewed are kept only when the visitor allowed website tracking. */
export function attributionFor(enquiryId: string, journey: unknown, trackingConsent: boolean): NewAttribution {
  const j = (journey && typeof journey === "object" ? journey : null) as JourneyLike | null;
  const c = classify(j);
  const utm = j?.utm && Object.keys(j.utm).length ? j.utm : null;
  return {
    enquiryId,
    source: c.source,
    medium: c.medium,
    campaign: c.campaign,
    referrer: j?.referrer?.slice(0, 500) || null,
    landingPage: j?.landing?.slice(0, 500) || null,
    utm,
    pages: trackingConsent ? (j?.pages ?? []).map((p) => p.path) : null,
    trackingConsent,
  };
}

export const withLabel = (s: { source: string; medium: string; enquiries: number; won: number; wonValue: number }): SourceStat => ({ ...s, label: sourceLabel(s.source, s.medium) });

// ---------- Monthly report email ("what your site did for you") ----------

const shell = (body: string) =>
  `<!doctype html><html><body style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;color:#030620;line-height:1.5;max-width:560px;margin:0 auto;padding:24px">${body}</body></html>`;

export function monthlyReport(tenantName: string, period: string, kind: "scheduled" | "manual", s: PeriodStats) {
  const month = periodLabel(period);
  const when = kind === "manual" ? `${month} so far` : month;
  const subject = `What your website did for you in ${when}`;
  const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const facts: Array<[string, string]> = [
    ["Enquiries", String(s.enquiries)],
    ["Replied to", `${s.clock.repliedCount} of ${s.enquiries}`],
    ["Average time to first reply", s.clock.averageSeconds == null ? "No replies recorded yet" : duration(s.clock.averageSeconds)],
    ["Still waiting for a reply", String(s.clock.waitingCount)],
    ["Jobs won", s.won ? `${s.won}${s.wonValue ? ` worth ${money(s.wonValue)}` : ""}` : "0"],
  ];
  const sources = s.sources.slice(0, 8).map(withLabel);
  const intro =
    s.enquiries === 0
      ? `Your website brought in no enquiries in ${when}.`
      : `Your website brought in ${plural(s.enquiries, "enquiry", "enquiries")} in ${when}${s.won ? `, and ${plural(s.won, "job")} from them ${s.won === 1 ? "is" : "are"} marked won` : ""}.`;
  const td = 'style="padding:4px 12px 4px 0;vertical-align:top"';
  const html = shell(
    `<h1 style="font-size:20px">${esc(subject)}</h1><p>Hi ${esc(tenantName)}, ${esc(intro)}</p><table style="border-collapse:collapse">${facts
      .map(([k, v]) => `<tr><th align="left" ${td}>${esc(k)}</th><td ${td}>${esc(v)}</td></tr>`)
      .join("")}</table>${
      sources.length
        ? `<h2 style="font-size:16px;margin-top:24px">Where they came from</h2><table style="border-collapse:collapse"><tr><th align="left" ${td}>Source</th><th align="right" ${td}>Enquiries</th><th align="right" ${td}>Won</th></tr>${sources
            .map((x) => `<tr><td ${td}>${esc(x.label)}</td><td align="right" ${td}>${x.enquiries}</td><td align="right" ${td}>${x.won}</td></tr>`)
            .join("")}</table>`
        : ""
    }<p style="color:#5a5d6b;font-size:13px">Won jobs are the enquiries from this period that you have marked won in Pulse. Keep statuses and job values up to date and this report gets more useful.</p>`,
  );
  const text = `${subject}\n\n${intro}\n\n${facts.map(([k, v]) => `${k}: ${v}`).join("\n")}${
    sources.length ? `\n\nWhere they came from\n${sources.map((x) => `- ${x.label}: ${plural(x.enquiries, "enquiry", "enquiries")}, ${x.won} won`).join("\n")}` : ""
  }`;
  return { subject, html, text };
}
