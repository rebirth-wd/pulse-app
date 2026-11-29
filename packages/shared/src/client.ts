import { API_VERSION } from "./constants";
import type { EnquiryCreate, EnquiryCreated, SiteFormConfig, WidgetConfig } from "./core";
import type {
  DashboardEnquiryDetail,
  DashboardMe,
  DashboardSite,
  DashboardSummary,
  DashboardEnquiry,
  EnquiryList,
  EnquiryListQuery,
  EnquiryNote,
  EnquiryUpdate,
} from "./dashboard";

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

export interface DashboardClient {
  me(): Promise<DashboardMe>;
  summary(): Promise<DashboardSummary>;
  listEnquiries(query?: EnquiryListQuery): Promise<EnquiryList>;
  getEnquiry(id: string): Promise<DashboardEnquiryDetail>;
  updateEnquiry(id: string, patch: EnquiryUpdate): Promise<DashboardEnquiry>;
  addNote(id: string, body: string): Promise<EnquiryNote>;
  updateFormConfig(siteId: string, config: SiteFormConfig): Promise<DashboardSite>;
}

/** Dashboard client. `getToken` returns the current Clerk session token (or null when signed out). */
export function createDashboardClient(
  baseUrl: string,
  getToken: () => Promise<string | null>,
  fetchImpl: typeof fetch = (...a) => fetch(...a),
): DashboardClient {
  const base = `${baseUrl.replace(/\/+$/, "")}/${API_VERSION}/dashboard`;
  async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
    const token = await getToken();
    const headers: Record<string, string> = { accept: "application/json" };
    if (token) headers.authorization = `Bearer ${token}`;
    if (init.body) headers["content-type"] = "application/json";
    const res = await fetchImpl(base + path, { ...init, headers });
    const body = (await res.json().catch(() => ({}))) as { error?: string; fields?: Record<string, string> };
    if (!res.ok) throw new PulseApiError(res.status, body.error ?? "http_error", body.fields);
    return body as T;
  }
  const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });
  return {
    me: () => call("/me"),
    summary: () => call("/summary"),
    listEnquiries: (q = {}) => {
      const p = new URLSearchParams();
      for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== "") p.set(k, String(v));
      const qs = p.toString();
      return call(`/enquiries${qs ? `?${qs}` : ""}`);
    },
    getEnquiry: (id) => call(`/enquiries/${encodeURIComponent(id)}`),
    updateEnquiry: (id, patch) => call(`/enquiries/${encodeURIComponent(id)}`, json("PATCH", patch)),
    addNote: (id, body) => call(`/enquiries/${encodeURIComponent(id)}/notes`, json("POST", { body })),
    updateFormConfig: (siteId, config) => call(`/sites/${encodeURIComponent(siteId)}/form-config`, json("PUT", config)),
  };
}

export { API_VERSION, JOURNEY_MAX_PAGES } from "./constants";
export type { EnquiryCreate, EnquiryCreated, Journey, WidgetConfig, SiteFormConfig, ProjectOption } from "./core";
