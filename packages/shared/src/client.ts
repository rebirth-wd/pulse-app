import { API_VERSION } from "./constants";
import type { EnquiryCreate, EnquiryCreated, WidgetConfig } from "./index";

export class PulseApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    public fields?: Record<string, string>,
  ) {
    super(`Pulse API ${status}: ${code}`);
    this.name = "PulseApiError";
  }
}

export interface PulseClient {
  getWidgetConfig(siteKey: string, init?: { signal?: AbortSignal }): Promise<WidgetConfig>;
  createEnquiry(body: EnquiryCreate, init?: { signal?: AbortSignal }): Promise<EnquiryCreated>;
}

/** Tiny fetch client for the v1 API. No runtime validation here, to keep the widget small; the API validates.
 * POST bodies are JSON sent as text/plain: a CORS simple request, so browsers skip the preflight. */
export function createPulseClient(baseUrl: string, fetchImpl: typeof fetch = (...a) => fetch(...a)): PulseClient {
  const base = `${baseUrl.replace(/\/+$/, "")}/${API_VERSION}`;
  async function call<T>(path: string, init: RequestInit): Promise<T> {
    const res = await fetchImpl(base + path, { ...init, headers: { accept: "application/json", ...(init.headers ?? {}) } });
    const body = (await res.json().catch(() => ({}))) as { error?: string; fields?: Record<string, string> };
    if (!res.ok) throw new PulseApiError(res.status, body.error ?? "http_error", body.fields);
    return body as T;
  }
  return {
    getWidgetConfig: (siteKey, init) => call(`/widget/config?key=${encodeURIComponent(siteKey)}`, { method: "GET", signal: init?.signal ?? null }),
    createEnquiry: (body, init) =>
      call("/enquiries", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "text/plain;charset=UTF-8" }, signal: init?.signal ?? null }),
  };
}

export { API_VERSION, JOURNEY_MAX_PAGES } from "./constants";
export type { EnquiryCreate, EnquiryCreated, Journey, WidgetConfig, SiteFormConfig, ProjectOption } from "./index";
