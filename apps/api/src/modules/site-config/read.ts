/**
 * Reads a website's site config (D67) from the website itself. The only address ever fetched is
 * `<an allowed origin of the site>/pulse.config.json`: the origin is the trust anchor (whoever can publish a file
 * there already controls the site), so no secret changes hands. Redirects are not followed and the body is capped.
 */
import { SITE_CONFIG_MAX_BYTES, SITE_CONFIG_PATH, SiteConfig, type SiteConfigRefreshFailed } from "@rebirth-wd/shared";

const TIMEOUT_MS = 5000;
/** At most this many of a site's origins are tried, in order. */
const MAX_ORIGINS = 3;

/** https only. Plain http is for a site on this machine (local runs and E2E); a Worker cannot reach it in production. */
export function configUrl(origin: string): string | null {
  let u: URL;
  try {
    u = new URL(origin);
  } catch {
    return null;
  }
  const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) return null;
  if (u.username || u.password) return null;
  return `${u.origin}${SITE_CONFIG_PATH}`;
}

const fail = (error: SiteConfigRefreshFailed["error"], message: string, problems?: Record<string, string>): { fail: SiteConfigRefreshFailed } => ({ fail: { error, message, ...(problems ? { problems } : {}) } });

/** Checks the text of a config file. */
export function parseSiteConfig(text: string): { config: SiteConfig } | { fail: SiteConfigRefreshFailed } {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return fail("config_invalid", `${SITE_CONFIG_PATH} is not valid JSON.`);
  }
  const parsed = SiteConfig.safeParse(json);
  if (parsed.success) return { config: parsed.data };
  const problems: Record<string, string> = {};
  for (const i of parsed.error.issues.slice(0, 20)) problems[i.path.join(".") || "_"] ??= i.message;
  const [where, what] = Object.entries(problems)[0]!;
  return fail("config_invalid", `${SITE_CONFIG_PATH} has a problem at ${where}: ${what}`, problems);
}

export async function readSiteConfig(allowedOrigins: readonly string[], fetchImpl: typeof fetch = (...a) => fetch(...a)): Promise<{ config: SiteConfig } | { fail: SiteConfigRefreshFailed }> {
  const urls = allowedOrigins.map(configUrl).filter((u): u is string => u !== null).slice(0, MAX_ORIGINS);
  if (urls.length === 0) return fail("site_unreachable", "This website has no https address Pulse can read.");
  let last = fail("site_unreachable", "Pulse could not reach the website.");
  for (const url of urls) {
    let res: Response;
    try {
      res = await fetchImpl(url, { redirect: "manual", headers: { accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      continue;
    }
    if (res.status === 404 || (res.status >= 300 && res.status < 400)) {
      last = fail("config_not_found", `The website has no ${SITE_CONFIG_PATH} yet.`);
      continue;
    }
    if (!res.ok) {
      last = fail("site_unreachable", `The website answered ${res.status} for ${SITE_CONFIG_PATH}.`);
      continue;
    }
    if (Number(res.headers.get("content-length") ?? 0) > SITE_CONFIG_MAX_BYTES) return fail("config_too_large", `${SITE_CONFIG_PATH} is over ${SITE_CONFIG_MAX_BYTES / 1024} KB.`);
    const bytes = await res.arrayBuffer();
    if (bytes.byteLength > SITE_CONFIG_MAX_BYTES) return fail("config_too_large", `${SITE_CONFIG_PATH} is over ${SITE_CONFIG_MAX_BYTES / 1024} KB.`);
    return parseSiteConfig(new TextDecoder().decode(bytes));
  }
  return last;
}
