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
  SiteCreate,
} from "./dashboard";
import type {
  LinkOrgBody,
  LinkState,
  ModuleOverrideMode,
  OperatorAuditEntry,
  OperatorMe,
  OperatorNotifications,
  OperatorOverview,
  TenantCreate,
  TenantCreated,
} from "./operator";
import type { ContentCreate, ContentImage, ContentItem, ContentKind, ContentList, ContentUpdate, PublicContent } from "./content";
import type { AiDraft, AiDraftRequest, AiStatus } from "./ai";
import type { AnalyticsOverview, AnalyticsReport, AnalyticsSource, AnalyticsSourceCreate } from "./analytics";
import type { BillingOverview, BillingRedirect, ModuleKey, OnboardingPlans, PaidPlanId, PlanId } from "./plans";

export class PulseApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    public fields?: Record<string, string>,
    /** Set on 402 `module_locked`: the module the tenant's plan does not include. */
    public module?: string,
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

/**
 * Published site content for a website (D38), for example in an Astro build: `await fetchPublishedContent(api, key, "gallery")`.
 * Meant for build time or a cached server call, not for every page view.
 */
export async function fetchPublishedContent(baseUrl: string, siteKey: string, kind: ContentKind, fetchImpl: typeof fetch = (...a) => fetch(...a)): Promise<PublicContent> {
  const res = await fetchImpl(`${baseUrl.replace(/\/+$/, "")}/${API_VERSION}/content?key=${encodeURIComponent(siteKey)}&kind=${kind}`, { headers: { accept: "application/json" } });
  const body = (await res.json().catch(() => ({}))) as { error?: string; module?: string };
  if (!res.ok) throw new PulseApiError(res.status, body.error ?? "http_error", undefined, body.module);
  return body as PublicContent;
}

export interface DashboardClient {
  me(): Promise<DashboardMe>;
  summary(): Promise<DashboardSummary>;
  listEnquiries(query?: EnquiryListQuery): Promise<EnquiryList>;
  getEnquiry(id: string): Promise<DashboardEnquiryDetail>;
  updateEnquiry(id: string, patch: EnquiryUpdate): Promise<DashboardEnquiry>;
  addNote(id: string, body: string): Promise<EnquiryNote>;
  updateFormConfig(siteId: string, config: SiteFormConfig): Promise<DashboardSite>;
  /** Add your website (D42): a new site with its key and a starter form. Org admins only. */
  createSite(body: SiteCreate): Promise<DashboardSite>;
  billing(): Promise<BillingOverview>;
  /** Starts Stripe Checkout for a paid plan. Send the browser to the returned URL. */
  checkout(plan: PaidPlanId): Promise<BillingRedirect>;
  /** Opens the Stripe Customer Portal (change plan, card, cancel, invoices). */
  billingPortal(): Promise<BillingRedirect>;
  /** Connected analytics sources and which providers this deployment can read. */
  analytics(): Promise<AnalyticsOverview>;
  analyticsReport(sourceId: string, days: number): Promise<AnalyticsReport>;
  addAnalyticsSource(body: AnalyticsSourceCreate): Promise<AnalyticsSource>;
  /** Pulls the newest day again, for after access was fixed at the provider. At most once a minute. */
  syncAnalyticsSource(sourceId: string): Promise<AnalyticsSource>;
  removeAnalyticsSource(sourceId: string): Promise<void>;
  /** Site content (D38): every item of one kind, drafts included. */
  listContent(kind: ContentKind): Promise<ContentList>;
  createContent(body: ContentCreate): Promise<ContentItem>;
  updateContent(id: string, patch: ContentUpdate): Promise<ContentItem>;
  moveContent(id: string, direction: "up" | "down"): Promise<void>;
  deleteContent(id: string): Promise<void>;
  /** Uploads an image and returns its public address. Fails with `uploads_off` when storage is not set up. */
  uploadContentImage(file: Blob): Promise<ContentImage>;
  /** AI drafts (D39). 402 `module_locked` without the `ai` module. */
  aiStatus(): Promise<AiStatus>;
  /** Asks for a draft. Fails with `ai_off`, `vision_off`, `limit_reached` or `ai_failed`. */
  aiDraft(body: AiDraftRequest): Promise<AiDraft>;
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
    if (init.body) headers["content-type"] = (init.headers as Record<string, string> | undefined)?.["content-type"] ?? "application/json";
    const res = await fetchImpl(base + path, { ...init, headers });
    const body = (await res.json().catch(() => ({}))) as { error?: string; fields?: Record<string, string>; module?: string };
    if (!res.ok) throw new PulseApiError(res.status, body.error ?? "http_error", body.fields, body.module);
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
    createSite: (body) => call("/sites", json("POST", body)),
    billing: () => call("/billing"),
    checkout: (plan) => call("/billing/checkout", json("POST", { plan })),
    billingPortal: () => call("/billing/portal", { method: "POST" }),
    analytics: () => call("/analytics"),
    analyticsReport: (sourceId, days) => call(`/analytics/sources/${encodeURIComponent(sourceId)}/report?days=${days}`),
    addAnalyticsSource: (body) => call("/analytics/sources", json("POST", body)),
    syncAnalyticsSource: (sourceId) => call(`/analytics/sources/${encodeURIComponent(sourceId)}/sync`, { method: "POST" }),
    removeAnalyticsSource: (sourceId) => call(`/analytics/sources/${encodeURIComponent(sourceId)}`, { method: "DELETE" }),
    listContent: (kind) => call(`/content?kind=${kind}`),
    createContent: (body) => call("/content", json("POST", body)),
    updateContent: (id, patch) => call(`/content/${encodeURIComponent(id)}`, json("PATCH", patch)),
    moveContent: (id, direction) => call(`/content/${encodeURIComponent(id)}/move`, json("POST", { direction })),
    deleteContent: (id) => call(`/content/${encodeURIComponent(id)}`, { method: "DELETE" }),
    uploadContentImage: (file) => call("/content/images", { method: "POST", body: file, headers: { "content-type": file.type } }),
    aiStatus: () => call("/ai"),
    aiDraft: (body) => call("/ai/draft", json("POST", body)),
  };
}

export { API_VERSION, JOURNEY_MAX_PAGES } from "./constants";
export type { EnquiryCreate, EnquiryCreated, Journey, WidgetConfig, SiteFormConfig, ProjectOption } from "./core";

/** Authenticated JSON caller shared by the dashboard, operator and onboarding clients. */
function authedCaller(base: string, getToken: () => Promise<string | null>, fetchImpl: typeof fetch) {
  return async function call<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
    const token = await getToken();
    const headers: Record<string, string> = { accept: "application/json" };
    if (token) headers.authorization = `Bearer ${token}`;
    const req: RequestInit = { method: init.method ?? "GET", headers };
    if (init.body !== undefined) {
      headers["content-type"] = "application/json";
      req.body = JSON.stringify(init.body);
    }
    const res = await fetchImpl(base + path, req);
    const body = (await res.json().catch(() => ({}))) as { error?: string; fields?: Record<string, string> };
    if (!res.ok) throw new PulseApiError(res.status, body.error ?? "http_error", body.fields);
    return body as T;
  };
}

/** Operator (super-admin) client: /v1/operator/* (D28). */
export interface OperatorClient {
  me(): Promise<OperatorMe>;
  overview(): Promise<OperatorOverview>;
  notifications(): Promise<OperatorNotifications>;
  audit(): Promise<{ items: OperatorAuditEntry[] }>;
  createTenant(body: TenantCreate): Promise<TenantCreated>;
  linkOrg(tenantId: string, orgId: LinkOrgBody["orgId"]): Promise<{ ok: true }>;
  unlinkOrg(tenantId: string): Promise<{ ok: true }>;
  setSuspended(tenantId: string, suspended: boolean): Promise<{ ok: true }>;
  declineRequest(orgId: string): Promise<{ ok: true }>;
  /** Set a business's plan by hand (D41). Rejects with 409 `stripe_subscription_active` while Stripe bills it. */
  setPlan(tenantId: string, plan: PlanId): Promise<{ ok: true }>;
  setModule(tenantId: string, module: ModuleKey, mode: ModuleOverrideMode): Promise<{ ok: true }>;
}

export function createOperatorClient(
  baseUrl: string,
  getToken: () => Promise<string | null>,
  fetchImpl: typeof fetch = (...a) => fetch(...a),
): OperatorClient {
  const call = authedCaller(`${baseUrl.replace(/\/+$/, "")}/${API_VERSION}/operator`, getToken, fetchImpl);
  const t = (id: string) => `/tenants/${encodeURIComponent(id)}`;
  return {
    me: () => call("/me"),
    overview: () => call("/overview"),
    notifications: () => call("/notifications"),
    audit: () => call("/audit"),
    createTenant: (body) => call("/tenants", { method: "POST", body }),
    linkOrg: (id, orgId) => call(`${t(id)}/org`, { method: "PUT", body: { orgId } }),
    unlinkOrg: (id) => call(`${t(id)}/unlink`, { method: "POST", body: {} }),
    setSuspended: (id, suspended) => call(`${t(id)}/suspend`, { method: "POST", body: { suspended } }),
    declineRequest: (orgId) => call(`/link-requests/${encodeURIComponent(orgId)}/decline`, { method: "POST", body: {} }),
    setPlan: (id, plan) => call(`${t(id)}/plan`, { method: "PUT", body: { plan } }),
    setModule: (id, module, mode) => call(`${t(id)}/modules/${encodeURIComponent(module)}`, { method: "PUT", body: { mode } }),
  };
}

/** "Link this business" for a signed-in org that is not linked yet: /v1/onboarding/link-request (D30). */
export interface OnboardingClient {
  linkState(): Promise<LinkState>;
  requestLink(orgName: string): Promise<LinkState>;
  /** Self-serve signup (D35): a new tenant on the Free plan for the session's org. Org admins only. */
  startFree(orgName: string): Promise<LinkState>;
  /** The plans and prices for the plan step, before the org has a Pulse account. */
  plans(): Promise<OnboardingPlans>;
}

export function createOnboardingClient(
  baseUrl: string,
  getToken: () => Promise<string | null>,
  fetchImpl: typeof fetch = (...a) => fetch(...a),
): OnboardingClient {
  const call = authedCaller(`${baseUrl.replace(/\/+$/, "")}/${API_VERSION}/onboarding`, getToken, fetchImpl);
  return {
    linkState: () => call("/link-request"),
    requestLink: (orgName) => call("/link-request", { method: "POST", body: { orgName } }),
    startFree: (orgName) => call("/start-free", { method: "POST", body: { orgName } }),
    plans: () => call("/plans"),
  };
}
