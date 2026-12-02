import { ClerkOrgId, FEATURE_LABELS, MODULE_LABELS, PLANS, PulseApiError, TenantCreate, type FeatureKey, type LinkRequest, type ModuleKey, type OperatorTenant, type PlanId, type TenantCreated } from "@rebirth-wd/shared";
import { useId, useRef, useState, type ChangeEvent, type ComponentType, type FormEvent } from "react";
import { useAuthAdapter } from "../../auth/context";
import { useAsync, useExtraClients } from "../../lib/api";
import { CopyCode } from "../../lib/CopyCode";
import { formatDateTime, timeAgo } from "../../lib/format";
import { OPERATOR_HOME, useLocation } from "../../lib/router";
import { useToast } from "../../lib/toast";
import { useNotifications } from "./Bell";
import { InviteLogin } from "./InviteLogin";
import { OperatorBar } from "./OperatorBar";
import { describePlanChanges, PlanFeaturesPage } from "./PlanFeatures";
import { FeaturesPanel } from "../tenant-features/FeaturesPanel";
import { WebsitePanel } from "../site-content/WebsitePanel";
import { PlanEditor, planSummary } from "./PlanEditor";
import { ProblemReports } from "../support/ProblemReports";

const ERRORS: Record<string, string> = {
  org_in_use: "That business is already linked to another Pulse account. Unlink it there first.",
  invalid_org_id: "That doesn't look like an org code (it starts with org_).",
  tenant_not_found: "That Pulse account is gone. Refreshing.",
  request_not_found: "That request is gone. Refreshing.",
  site_key_in_use: "That site key is taken. Try again.",
  not_operator: "Your account isn't an operator.",
  stripe_subscription_active: "This business pays by card through Stripe. It has to cancel there first.",
};
const errorText = (e: unknown) =>
  e instanceof PulseApiError ? (ERRORS[e.code] ?? (e.status === 422 ? "Check the highlighted fields." : "Something went wrong. Try again.")) : "Couldn't reach Pulse. Check your connection.";

/**
 * Operator (super-admin) dashboard at /operator (D28-D31): every business, "Link this business" requests,
 * link / suspend / unlink, onboarding and the audit trail. The API decides who is an operator.
 */
export function OperatorApp() {
  const auth = useAuthAdapter();
  const { operator } = useExtraClients();
  const me = useAsync(() => operator.me(), []);
  const { path } = useLocation();
  if (me.loading && !me.data) return <p className="ds-empty" role="status">Loading…</p>;
  if (!me.data) {
    const refused = me.error instanceof PulseApiError && me.error.code === "not_operator";
    return (
      <main id="main" className="ds-container pulse-main pulse-auth">
        <div className="ds-empty pulse-stack">
          <h1 className="ds-empty__title">Operators only</h1>
          <p>{refused ? "This page is for Rebirth Web Design." : errorText(me.error)}</p>
          {refused ? (
            <>
              {/* Says which account is signed in: an operator with two accounts can see they used the wrong one (D65). */}
              {auth.userLabel ? (
                <p>
                  You're signed in as <strong data-signed-in-as>{auth.userLabel}</strong>, which isn't an operator account.
                </p>
              ) : null}
              <button type="button" className="ds-button ds-button--accent" onClick={() => auth.signOut(OPERATOR_HOME)}>
                Sign in with a different account
              </button>
            </>
          ) : null}
          <a href="/">Back to your leads</a>
        </div>
      </main>
    );
  }
  return path === "/operator/plans" ? <PlanFeaturesPage AccountControls={auth.AccountControls} /> : <OperatorHome AccountControls={auth.AccountControls} />;
}

function OperatorHome({ AccountControls }: { AccountControls: ComponentType }) {
  const { operator } = useExtraClients();
  const overview = useAsync(() => operator.overview(), []);
  const audit = useAsync(() => operator.audit(), []);
  const bell = useNotifications(() => overview.reload());
  const requestsRef = useRef<HTMLElement>(null);
  const [prefill, setPrefill] = useState<LinkRequest | null>(null);
  const addRef = useRef<HTMLElement>(null);

  const refresh = () => {
    overview.reload();
    audit.reload();
    void bell.reload();
  };
  const o = overview.data;
  const pending = o?.requests.filter((r) => r.status === "pending") ?? [];
  const declined = o?.requests.filter((r) => r.status === "declined") ?? [];

  return (
    <>
      <OperatorBar current="/operator" notifications={bell.data} onOpenRequests={() => requestsRef.current?.focus()} AccountControls={AccountControls} />
      <main id="main" className="ds-container pulse-main" tabIndex={-1}>
        <h1 className="ds-visually-hidden">Operator</h1>
        <div className="ds-kpis">
          <Kpi value={o?.tenants.length} label="Businesses" />
          <Kpi value={pending.length} label="Waiting to be linked" alert={pending.length > 0} loading={!o} />
          <Kpi value={o?.tenants.reduce((n, t) => n + t.newCount, 0)} label="New leads" />
          <Kpi value={o?.tenants.reduce((n, t) => n + t.overdueCount, 0)} label="Waiting over 24 h" alert={!!o?.tenants.some((t) => t.overdueCount > 0)} />
        </div>
        {overview.error ? (
          <p className="ds-alert ds-alert--danger" role="alert">
            {errorText(overview.error)}
          </p>
        ) : null}

        <section ref={requestsRef} tabIndex={-1} aria-labelledby="requests-h" className="pulse-stack">
          <h2 id="requests-h" className="ds-heading">
            Waiting to be linked
          </h2>
          {o && pending.length === 0 ? <p>No businesses are waiting. Add a business below and send its invitation; when the client presses "Link this business", it shows up here.</p> : null}
          <ul className="ds-leads">
            {pending.map((r) => (
              <RequestRow
                key={r.orgId}
                request={r}
                tenants={o!.tenants}
                onDone={refresh}
                onNewBusiness={() => {
                  setPrefill(r);
                  addRef.current?.scrollIntoView({ block: "start" });
                  addRef.current?.querySelector<HTMLInputElement>("input")?.focus();
                }}
              />
            ))}
          </ul>
          {declined.length > 0 ? (
            <details>
              <summary>Declined ({declined.length})</summary>
              <ul className="ds-leads">
                {declined.map((r) => (
                  <RequestRow key={r.orgId} request={r} tenants={o!.tenants} onDone={refresh} onNewBusiness={() => setPrefill(r)} />
                ))}
              </ul>
            </details>
          ) : null}
        </section>

        <ProblemReports onChanged={() => audit.reload()} />

        <section aria-labelledby="tenants-h" className="pulse-stack">
          <h2 id="tenants-h" className="ds-heading">
            Businesses
          </h2>
          {!o && !overview.error ? <p role="status">Loading…</p> : null}
          <ul className="ds-leads">
            {o?.tenants.map((t) => <TenantRow key={t.id} tenant={t} onDone={refresh} />)}
          </ul>
        </section>

        <section ref={addRef} aria-labelledby="add-h" className="ds-card pulse-stack">
          <h2 id="add-h" className="ds-heading">
            Add a business
          </h2>
          <AddBusiness key={prefill?.orgId ?? "blank"} prefill={prefill} onDone={refresh} />
        </section>

        <section aria-labelledby="audit-h" className="pulse-stack">
          <h2 id="audit-h" className="ds-heading">
            Activity
          </h2>
          {audit.data?.items.length === 0 ? <p>Nothing yet. Every link, unlink, suspend, new business and plan change is recorded here.</p> : null}
          <ul className="pulse-notes">
            {audit.data?.items.slice(0, 30).map((a) => (
              <li key={a.id}>
                <p>{describeAudit(a.action, a.detail, o?.tenants.find((t) => t.id === a.tenantId)?.name)}</p>
                <span className="ds-lead__meta">
                  <time dateTime={a.createdAt}>{formatDateTime(a.createdAt)}</time>
                </span>
              </li>
            ))}
          </ul>
        </section>
      </main>
    </>
  );
}

const planName = (id: unknown) => PLANS[id as PlanId]?.name ?? String(id ?? "?");

export function describeAudit(action: string, detail: Record<string, unknown>, tenant = "a business"): string {
  switch (action) {
    case "link":
      return `Linked ${tenant}${detail.previousOrgId ? " (replacing its previous link)" : ""}`;
    case "unlink":
      return `Unlinked ${tenant}`;
    case "suspend":
      return `Suspended ${tenant}`;
    case "resume":
      return `Resumed ${tenant}`;
    case "decline":
      return `Declined a link request (${String(detail.orgId ?? "")})`;
    case "create_tenant":
      return `Added ${String(detail.name ?? tenant)}${detail.orgId ? " and linked it" : ""}`;
    case "set_plan":
      return `Moved ${tenant} from ${planName(detail.from)} to ${planName(detail.to)}`;
    case "set_module": {
      const what = MODULE_LABELS[detail.module as ModuleKey] ?? String(detail.module ?? "a feature");
      return detail.mode === "grant" ? `Switched ${what} on for ${tenant}` : detail.mode === "revoke" ? `Switched ${what} off for ${tenant}` : `${what} follows the plan again for ${tenant}`;
    }
    case "set_plan_features":
      return `Changed what plans include: ${describePlanChanges(detail.changes)}`;
    case "reset_plan_features":
      return `Put plan features back to the defaults: ${describePlanChanges(detail.changes)}`;
    case "feature_on":
    case "feature_off":
      return `Switched ${FEATURE_LABELS[detail.feature as FeatureKey] ?? String(detail.feature ?? "a feature")} ${action === "feature_on" ? "on" : "off"} for ${tenant}`;
    case "monthly_report":
      return `Sent the monthly report now for ${tenant}`;
    case "settings":
      return `Saved email and AI settings for ${tenant}${detail.resendKey === "set" ? " (new Resend key)" : detail.resendKey === "clear" ? " (Resend key removed)" : ""}`;
    case "add_site":
      return `${tenant} added its website${detail.name ? ` (${String(detail.name)})` : ""}`;
    case "problem_resolved":
      return `Resolved a problem report from ${tenant}`;
    case "problem_reopened":
      return `Reopened a problem report from ${tenant}`;
    case "self_signup":
      return `${String(detail.name ?? tenant)} signed up on the Free plan`;
    default:
      return action;
  }
}

function Kpi({ value, label, alert, loading }: { value: number | undefined; label: string; alert?: boolean; loading?: boolean }) {
  return (
    <div className={`ds-kpi${alert ? " ds-kpi--alert" : ""}`}>
      <span className="ds-kpi__value">{value === undefined || loading ? "–" : value}</span>
      <span className="ds-kpi__label">{label}</span>
    </div>
  );
}

function RequestRow({ request, tenants, onDone, onNewBusiness }: { request: LinkRequest; tenants: OperatorTenant[]; onDone(): void; onNewBusiness(): void }) {
  const { operator } = useExtraClients();
  const toast = useToast();
  const selectId = useId();
  const unlinked = tenants.filter((t) => !t.clerkOrgId);
  const [tenantId, setTenantId] = useState(unlinked.find((t) => t.name.toLowerCase() === request.orgName.toLowerCase())?.id ?? unlinked[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await fn();
      toast(done);
      onDone();
    } catch (e) {
      toast(errorText(e));
      onDone();
    } finally {
      setBusy(false);
    }
  };
  const target = tenants.find((t) => t.id === tenantId);
  return (
    <li className="ds-lead" data-org-id={request.orgId}>
      <span className="ds-avatar" aria-hidden="true">
        {request.orgName.slice(0, 1).toUpperCase()}
      </span>
      <div>
        <div className="ds-lead__name">{request.orgName}</div>
        <div className="ds-lead__meta">
          {request.status === "declined" ? "Declined · " : ""}asked <time dateTime={request.requestedAt}>{timeAgo(request.requestedAt)}</time> · <code>{request.orgId}</code>
        </div>
        <div className="pulse-row">
          <label className="ds-visually-hidden" htmlFor={selectId}>
            Pulse account for {request.orgName}
          </label>
          <select id={selectId} className="ds-input pulse-grow" value={tenantId} onChange={(e) => setTenantId(e.target.value)} disabled={busy}>
            <option value="">Choose a Pulse account…</option>
            {tenants.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
                {t.clerkOrgId ? " (already linked: replaces it)" : ""}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="ds-lead__actions">
        <button
          type="button"
          className="ds-action ds-action--primary"
          disabled={busy || !tenantId}
          onClick={() => run(() => operator.linkOrg(tenantId, request.orgId), `${request.orgName} linked to ${target?.name ?? "the account"}`)}
        >
          Link<span className="ds-visually-hidden"> {request.orgName}</span>
        </button>
        <button type="button" className="ds-action" disabled={busy} onClick={onNewBusiness}>
          New business<span className="ds-visually-hidden"> for {request.orgName}</span>
        </button>
        {request.status === "pending" ? (
          <button type="button" className="ds-action" disabled={busy} onClick={() => run(() => operator.declineRequest(request.orgId), `Declined ${request.orgName}`)}>
            Decline<span className="ds-visually-hidden"> {request.orgName}</span>
          </button>
        ) : null}
      </div>
    </li>
  );
}

function TenantRow({ tenant: t, onDone }: { tenant: OperatorTenant; onDone(): void }) {
  const { operator } = useExtraClients();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [confirmUnlink, setConfirmUnlink] = useState(false);
  const [pasting, setPasting] = useState(false);
  const [editingPlan, setEditingPlan] = useState(false);
  const [editingFeatures, setEditingFeatures] = useState(false);
  const [showingWebsite, setShowingWebsite] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState<string | null>(null);
  const codeId = useId();
  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await fn();
      toast(done);
      setConfirmUnlink(false);
      setPasting(false);
      setCode("");
      onDone();
    } catch (e) {
      toast(errorText(e));
      if (e instanceof PulseApiError && e.code !== "org_in_use" && e.code !== "invalid_org_id") onDone();
      if (e instanceof PulseApiError && (e.code === "org_in_use" || e.code === "invalid_org_id")) setCodeError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const submitCode = (e: FormEvent) => {
    e.preventDefault();
    const parsed = ClerkOrgId.safeParse(code);
    if (!parsed.success) return setCodeError(parsed.error.issues[0]?.message ?? "Check the code.");
    setCodeError(null);
    void run(() => operator.linkOrg(t.id, parsed.data), `${t.name} linked`);
  };
  const status = t.suspendedAt ? (
    <span className="ds-badge ds-badge--overdue">Suspended</span>
  ) : t.clerkOrgId ? (
    <span className="ds-badge ds-badge--won">Active</span>
  ) : (
    <span className="ds-badge ds-badge--quoted">Not linked</span>
  );
  return (
    <li className="ds-lead" data-tenant-id={t.id}>
      <span className={`ds-avatar${t.overdueCount > 0 ? " ds-avatar--hot" : ""}`} aria-hidden="true">
        {t.name.slice(0, 1).toUpperCase()}
      </span>
      <div>
        <div className="ds-lead__name">{t.name}</div>
        <div className="ds-lead__meta">
          {status} {t.newCount} new · {t.overdueCount} over 24 h · {t.leadCount} total
          {t.lastLeadAt ? (
            <>
              {" "}
              · last lead <time dateTime={t.lastLeadAt}>{timeAgo(t.lastLeadAt)}</time>
            </>
          ) : null}
        </div>
        <div className="ds-lead__meta" data-plan={t.billing.plan}>
          Plan: {planSummary(t.billing)}
          {t.billing.granted.length ? ` · extra: ${t.billing.granted.map((m) => MODULE_LABELS[m]).join(", ")}` : ""}
          {t.billing.revoked.length ? ` · switched off: ${t.billing.revoked.map((m) => MODULE_LABELS[m]).join(", ")}` : ""}
        </div>
        <div className="ds-lead__meta">
          {t.notifyEmail || "no alert email"} · {t.siteKeys.join(", ") || "no site"}
          {t.clerkOrgId ? (
            <>
              {" "}
              · <code>{t.clerkOrgId}</code>
            </>
          ) : null}
        </div>
        {editingPlan ? (
          <PlanEditor
            tenant={t}
            busy={busy}
            onClose={() => setEditingPlan(false)}
            onPlan={(plan) => void run(() => operator.setPlan(t.id, plan), `${t.name} is now on ${PLANS[plan].name}`)}
            onModule={(module, mode) => void run(() => operator.setModule(t.id, module, mode), `${MODULE_LABELS[module]} updated for ${t.name}`)}
          />
        ) : null}
        {editingFeatures ? <FeaturesPanel tenant={t} onClose={() => setEditingFeatures(false)} onChanged={onDone} /> : null}
        {showingWebsite ? <WebsitePanel tenant={t} onClose={() => setShowingWebsite(false)} /> : null}
        {inviting && !t.clerkOrgId ? <InviteLogin business={t.name} email={t.notifyEmail} onClose={() => setInviting(false)} /> : null}
        {pasting ? (
          <form className="pulse-row" onSubmit={submitCode} noValidate>
            <label className="ds-visually-hidden" htmlFor={codeId}>
              Org code for {t.name}
            </label>
            <input
              id={codeId}
              className="ds-input pulse-grow"
              placeholder="org_…"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              aria-invalid={codeError ? true : undefined}
              aria-describedby={codeError ? `${codeId}-err` : undefined}
              autoComplete="off"
              spellCheck={false}
            />
            <button type="submit" className="ds-action ds-action--primary" disabled={busy}>
              Link code
            </button>
            <button type="button" className="ds-action" onClick={() => setPasting(false)}>
              Cancel
            </button>
            {codeError ? (
              <p id={`${codeId}-err`} className="ds-error">
                {codeError}
              </p>
            ) : null}
          </form>
        ) : null}
      </div>
      <div className="ds-lead__actions">
        {t.clerkOrgId ? (
          t.suspendedAt ? (
            <button type="button" className="ds-action ds-action--primary" disabled={busy} onClick={() => run(() => operator.setSuspended(t.id, false), `${t.name} resumed`)}>
              Resume<span className="ds-visually-hidden"> {t.name}</span>
            </button>
          ) : (
            <button type="button" className="ds-action" disabled={busy} onClick={() => run(() => operator.setSuspended(t.id, true), `${t.name} suspended`)}>
              Suspend<span className="ds-visually-hidden"> {t.name}</span>
            </button>
          )
        ) : null}
        {t.clerkOrgId ? (
          confirmUnlink ? (
            <>
              <button type="button" className="ds-action ds-action--primary" disabled={busy} onClick={() => run(() => operator.unlinkOrg(t.id), `${t.name} unlinked`)}>
                Confirm unlink<span className="ds-visually-hidden"> {t.name}</span>
              </button>
              <button type="button" className="ds-action" onClick={() => setConfirmUnlink(false)}>
                Keep
              </button>
            </>
          ) : (
            <button type="button" className="ds-action" disabled={busy} onClick={() => setConfirmUnlink(true)}>
              Unlink<span className="ds-visually-hidden"> {t.name}</span>
            </button>
          )
        ) : null}
        {!t.clerkOrgId && !inviting ? (
          <button type="button" className="ds-action ds-action--primary" disabled={busy} onClick={() => setInviting(true)}>
            Invite login<span className="ds-visually-hidden"> for {t.name}</span>
          </button>
        ) : null}
        {!editingPlan ? (
          <button type="button" className="ds-action" disabled={busy} onClick={() => setEditingPlan(true)}>
            Plan<span className="ds-visually-hidden"> for {t.name}</span>
          </button>
        ) : null}
        {!editingFeatures ? (
          <button type="button" className="ds-action" disabled={busy} onClick={() => setEditingFeatures(true)}>
            Features<span className="ds-visually-hidden"> and settings for {t.name}</span>
          </button>
        ) : null}
        {!showingWebsite ? (
          <button type="button" className="ds-action" disabled={busy} onClick={() => setShowingWebsite(true)}>
            Website<span className="ds-visually-hidden"> setup of {t.name}</span>
          </button>
        ) : null}
        {!pasting ? (
          <button type="button" className="ds-action" disabled={busy} onClick={() => setPasting(true)}>
            {t.clerkOrgId ? "Relink with code" : "Paste code"}
            <span className="ds-visually-hidden"> for {t.name}</span>
          </button>
        ) : null}
      </div>
    </li>
  );
}

function AddBusiness({ prefill, onDone }: { prefill: LinkRequest | null; onDone(): void }) {
  const { operator } = useExtraClients();
  const toast = useToast();
  const id = useId();
  const [values, setValues] = useState({ name: prefill?.orgName ?? "", notifyEmail: "", website: "", privacyUrl: "", orgId: prefill?.orgId ?? "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<(TenantCreated & { name: string; notifyEmail: string; linked: boolean }) | null>(null);
  const set = (k: keyof typeof values) => (e: ChangeEvent<HTMLInputElement>) => setValues((v) => ({ ...v, [k]: e.target.value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    const body = {
      name: values.name,
      notifyEmail: values.notifyEmail,
      website: values.website.trim() && !/^https?:\/\//i.test(values.website.trim()) ? `https://${values.website.trim()}` : values.website,
      ...(values.privacyUrl.trim() ? { privacyUrl: values.privacyUrl } : {}),
      ...(values.orgId.trim() ? { orgId: values.orgId } : {}),
    };
    const parsed = TenantCreate.safeParse(body);
    if (!parsed.success) {
      const f: Record<string, string> = {};
      for (const i of parsed.error.issues) f[i.path.join(".")] ??= i.message;
      setErrors(f);
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      const res = await operator.createTenant(parsed.data);
      setCreated({ ...res, name: parsed.data.name, notifyEmail: parsed.data.notifyEmail, linked: Boolean(parsed.data.orgId) });
      toast(`${parsed.data.name} added`);
      onDone();
    } catch (err) {
      if (err instanceof PulseApiError && err.fields) setErrors(err.fields);
      else if (err instanceof PulseApiError && (err.code === "org_in_use" || err.code === "invalid_org_id")) setErrors({ orgId: errorText(err) });
      else toast(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  if (created)
    return (
      <div className="pulse-stack" role="status">
        <p>
          <strong>{created.name}</strong> is set up. Put this site key in the client site's <code>site.config.ts</code>:
        </p>
        <CopyCode code={created.siteKey} label="Copy site key" />
        <p>It starts with a general kitchen and bathroom form. The business edits it under Settings once linked.</p>
        {created.linked ? null : <InviteLogin business={created.name} email={created.notifyEmail} />}
        <button type="button" className="ds-button ds-button--soft" onClick={() => setCreated(null)}>
          Add another
        </button>
      </div>
    );

  const field = (k: keyof typeof values, label: string, hint?: string, type = "text", autoComplete = "off") => (
    <div className="ds-field">
      <label className="ds-label" htmlFor={`${id}-${k}`}>
        {label}
      </label>
      {hint ? (
        <span className="ds-hint" id={`${id}-${k}-hint`}>
          {hint}
        </span>
      ) : null}
      <input
        id={`${id}-${k}`}
        className="ds-input"
        type={type}
        autoComplete={autoComplete}
        value={values[k]}
        onChange={set(k)}
        aria-invalid={errors[k] ? true : undefined}
        aria-describedby={[hint ? `${id}-${k}-hint` : "", errors[k] ? `${id}-${k}-err` : ""].filter(Boolean).join(" ") || undefined}
      />
      {errors[k] ? (
        <p className="ds-error" id={`${id}-${k}-err`}>
          {errors[k]}
        </p>
      ) : null}
    </div>
  );

  return (
    <form className="pulse-stack" onSubmit={submit} noValidate>
      {field("name", "Business name", undefined, "text", "organization")}
      {field("notifyEmail", "Email for new-lead alerts", undefined, "email", "email")}
      {field("website", "Website", "Enquiries are accepted from this address only.", "url", "url")}
      {field("privacyUrl", "Privacy policy (optional)", "Leave blank to use the website's /privacy/ page.", "url", "url")}
      {field("orgId", "Link to org (optional)", prefill ? `Filled in from ${prefill.orgName}'s request.` : "Leave blank to link later.")}
      <div>
        <button type="submit" className="ds-button ds-button--accent" disabled={busy}>
          {busy ? "Adding…" : "Add business"}
        </button>
      </div>
    </form>
  );
}
