/**
 * Cloudflare Web Analytics through the GraphQL Analytics API (dataset `rumPageloadEventsAdaptiveGroups`).
 * Reads sites in the Cloudflare account named by CF_ANALYTICS_ACCOUNT_ID with a token that has
 * Account > Account Analytics > Read. Cookie-free on the visitor's side. "Visitors" are Cloudflare visits.
 */
import type { AnalyticsValue } from "@rebirth-wd/db";
import { addDays, startOfDay } from "../dates";
import { count, errorForStatus, ProviderError, TOP_PER_DAY, type AnalyticsProviderClient } from "./types";

export const CLOUDFLARE_GRAPHQL = "https://api.cloudflare.com/client/v4/graphql";

const group = (alias: string, dimension: string) =>
  `${alias}: rumPageloadEventsAdaptiveGroups(limit: ${TOP_PER_DAY}, filter: $filter, orderBy: [count_DESC]) { count dimensions { value: ${dimension} } }`;

const QUERY = `query PulseDay($accountTag: string!, $filter: AccountRumPageloadEventsAdaptiveGroupsFilter_InputObject!) {
  viewer { accounts(filter: { accountTag: $accountTag }) {
    totals: rumPageloadEventsAdaptiveGroups(limit: 1, filter: $filter) { count sum { visits } }
    ${group("page", "requestPath")}
    ${group("referrer", "refererHost")}
    ${group("device", "deviceType")}
    ${group("country", "countryName")}
  } }
}`;

type Group = { count?: number; sum?: { visits?: number }; dimensions?: { value?: string } };
type Account = Record<"totals" | "page" | "referrer" | "device" | "country", Group[] | undefined>;

export function cloudflareProvider(cfg: { token: string; accountId: string }, fetchImpl: typeof fetch = (...a) => fetch(...a)): AnalyticsProviderClient {
  return {
    async fetchDay(source, date) {
      const filter = {
        AND: [{ datetime_geq: startOfDay(date, source.timezone).toISOString(), datetime_lt: startOfDay(addDays(date, 1), source.timezone).toISOString() }, { siteTag: source.externalId }, { bot: 0 }],
      };
      let res: Response;
      try {
        res = await fetchImpl(CLOUDFLARE_GRAPHQL, {
          method: "POST",
          headers: { authorization: `Bearer ${cfg.token}`, "content-type": "application/json" },
          body: JSON.stringify({ query: QUERY, variables: { accountTag: cfg.accountId, filter } }),
        });
      } catch {
        throw new ProviderError("provider_error");
      }
      if (!res.ok) throw errorForStatus(res.status);
      const body = (await res.json().catch(() => null)) as { data?: { viewer?: { accounts?: Account[] } } | null; errors?: { message?: string }[] | null } | null;
      if (!body || body.errors?.length) {
        const denied = body?.errors?.some((e) => /not authori[sz]ed|authz|permission|access/i.test(e.message ?? ""));
        throw new ProviderError(denied ? "forbidden" : "provider_error");
      }
      const account = body.data?.viewer?.accounts?.[0];
      if (!account) throw new ProviderError("not_found");
      const totals = account.totals?.[0];
      const out: AnalyticsValue[] = [
        { metric: "visitors", dimension: "", value: count(totals?.sum?.visits) },
        { metric: "pageviews", dimension: "", value: count(totals?.count) },
      ];
      for (const metric of ["page", "referrer", "device", "country"] as const)
        for (const g of account[metric] ?? []) {
          const dimension = (g.dimensions?.value ?? "").trim();
          // An empty referrer is a direct visit; other empty values carry no information.
          if (dimension || metric === "referrer") out.push({ metric, dimension: dimension || "(direct)", value: count(g.count) });
        }
      return out;
    },
  };
}
