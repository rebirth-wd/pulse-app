/** Exact-match check of the request Origin against a site's allowed origins. */
export function originAllowed(origin: string | undefined, allowed: string[]): origin is string {
  return !!origin && allowed.includes(origin);
}

export function corsHeaders(origin: string): Record<string, string> {
  return { "access-control-allow-origin": origin, vary: "Origin" };
}
