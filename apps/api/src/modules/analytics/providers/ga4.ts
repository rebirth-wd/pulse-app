/**
 * Google Analytics 4 through the Data API (`batchRunReports`, five reports per call: the API's maximum).
 * One Google service account reads every connected property: each business adds its address as a Viewer.
 * Days follow the GA4 property's own reporting time zone.
 */
import type { AnalyticsValue } from "@rebirth-wd/db";
import { importPKCS8, SignJWT } from "jose";
import { count, errorForStatus, ProviderError, TOP_PER_DAY, type AnalyticsProviderClient } from "./types";

export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const GA4_API = "https://analyticsdata.googleapis.com/v1beta";
const SCOPE = "https://www.googleapis.com/auth/analytics.readonly";

export interface ServiceAccount {
  client_email: string;
  private_key: string;
}

/** Reads the secret GA4_SERVICE_ACCOUNT_JSON. Undefined when it is missing or not a service-account key. */
export function parseServiceAccount(raw: string | undefined): ServiceAccount | undefined {
  if (!raw) return undefined;
  try {
    const j = JSON.parse(raw) as Partial<ServiceAccount>;
    if (typeof j.client_email === "string" && typeof j.private_key === "string" && j.private_key.includes("PRIVATE KEY")) return { client_email: j.client_email, private_key: j.private_key };
  } catch {
    // fall through
  }
  return undefined;
}

let cached: { email: string; token: string; expires: number } | undefined;
/** Tests only. */
export const clearGa4TokenCache = () => void (cached = undefined);

async function accessToken(sa: ServiceAccount, fetchImpl: typeof fetch): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (cached && cached.email === sa.client_email && cached.expires - 60 > now) return cached.token;
  let res: Response;
  try {
    const key = await importPKCS8(sa.private_key, "RS256");
    const assertion = await new SignJWT({ scope: SCOPE }).setProtectedHeader({ alg: "RS256", typ: "JWT" }).setIssuer(sa.client_email).setAudience(GOOGLE_TOKEN_URL).setIssuedAt(now).setExpirationTime(now + 3600).sign(key);
    res = await fetchImpl(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
    });
  } catch {
    throw new ProviderError("not_configured");
  }
  // A key Google rejects is our set-up problem, not the business's.
  if (!res.ok) throw new ProviderError(res.status === 429 ? "rate_limited" : "not_configured");
  const body = (await res.json().catch(() => null)) as { access_token?: string; expires_in?: number } | null;
  if (!body?.access_token) throw new ProviderError("provider_error");
  cached = { email: sa.client_email, token: body.access_token, expires: now + (body.expires_in ?? 3600) };
  return cached.token;
}

type Report = { rows?: { dimensionValues?: { value?: string }[]; metricValues?: { value?: string }[] }[] };

export function ga4Provider(sa: ServiceAccount, fetchImpl: typeof fetch = (...a) => fetch(...a)): AnalyticsProviderClient {
  return {
    async fetchDay(source, date) {
      const token = await accessToken(sa, fetchImpl);
      const dateRanges = [{ startDate: date, endDate: date }];
      const top = (dimension: string, metric: string) => ({ dateRanges, dimensions: [{ name: dimension }], metrics: [{ name: metric }], orderBys: [{ metric: { metricName: metric }, desc: true }], limit: TOP_PER_DAY });
      const requests = [
        { dateRanges, metrics: [{ name: "activeUsers" }, { name: "screenPageViews" }] },
        top("pagePath", "screenPageViews"),
        top("sessionSource", "sessions"),
        top("deviceCategory", "activeUsers"),
        top("country", "activeUsers"),
      ];
      let res: Response;
      try {
        res = await fetchImpl(`${GA4_API}/properties/${encodeURIComponent(source.externalId)}:batchRunReports`, {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify({ requests }),
        });
      } catch {
        throw new ProviderError("provider_error");
      }
      if (!res.ok) throw errorForStatus(res.status);
      const body = (await res.json().catch(() => null)) as { reports?: Report[] } | null;
      const reports = body?.reports;
      if (!reports || reports.length !== requests.length) throw new ProviderError("provider_error");
      const totals = reports[0]!.rows?.[0]?.metricValues;
      const out: AnalyticsValue[] = [
        { metric: "visitors", dimension: "", value: count(totals?.[0]?.value) },
        { metric: "pageviews", dimension: "", value: count(totals?.[1]?.value) },
      ];
      (["page", "referrer", "device", "country"] as const).forEach((metric, i) => {
        for (const row of reports[i + 1]!.rows ?? []) {
          const dimension = (row.dimensionValues?.[0]?.value ?? "").trim();
          if (dimension && dimension !== "(not set)") out.push({ metric, dimension, value: count(row.metricValues?.[0]?.value) });
        }
      });
      return out;
    },
  };
}
