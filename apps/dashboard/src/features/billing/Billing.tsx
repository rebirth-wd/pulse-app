import { LIVE_MODULES, MODULE_LABELS, PLANS, PulseApiError, type BillingOverview, type BillingPlan, type ModuleKey, type PaidPlanId } from "@rebirth-wd/shared";
import { useState } from "react";
import { useApi, useAsync, useMe } from "../../lib/api";
import { useLocation } from "../../lib/router";
import "./billing.css";

const moduleLabel = (m: ModuleKey) => (LIVE_MODULES.includes(m) ? MODULE_LABELS[m] : `${MODULE_LABELS[m]} (coming soon)`);

const day = (iso: string) => new Date(iso).toLocaleDateString("en-AU", { day: "numeric", month: "long", year: "numeric" });

const ERRORS: Record<string, string> = {
  billing_unavailable: "Online payments aren't switched on yet. Contact Rebirth Web Design to change your plan.",
  plan_unavailable: "That plan can't be bought online yet. Contact Rebirth Web Design.",
  plan_coming_soon: "That plan isn't available yet.",
  already_subscribed: "You already have a subscription. Use Manage billing to change it.",
  managed_plan: "Your plan is looked after by Rebirth Web Design. There's nothing to pay here.",
  forbidden: "Only an admin of your business can change the plan.",
};

/** The plan page: what the business is on, what each plan includes, and the way to Stripe (Checkout or the portal). */
export function Billing() {
  const api = useApi();
  const me = useMe();
  const { params } = useLocation();
  const overview = useAsync(() => api.billing(), []);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const isAdmin = me.role === "admin";

  /** Card details are entered on Stripe's pages only, so both actions are a redirect. */
  async function go(key: string, start: () => Promise<{ url: string }>) {
    setBusy(key);
    setError(null);
    try {
      const { url } = await start();
      location.assign(url);
    } catch (e) {
      setError((e instanceof PulseApiError && ERRORS[e.code]) || "Couldn't reach the payment page. Check your connection and try again.");
      setBusy(null);
    }
  }

  if (overview.loading && !overview.data) return <p role="status">Loading your plan…</p>;
  if (!overview.data)
    return (
      <div className="ds-empty" role="alert">
        <h1 className="ds-empty__title">We couldn't load your plan</h1>
        <button type="button" className="ds-button ds-button--accent" onClick={overview.reload}>
          Try again
        </button>
      </div>
    );
  const o = overview.data;
  const e = o.entitlements;
  const current = PLANS[e.plan];
  const managed = e.source === "operator";
  const subscribed = e.source === "stripe";
  const checkout = params.get("checkout");
  // Set by the sign-up plan step when a paid plan was picked but could not be bought there.
  const wanted = o.plans.find((p) => p.id === params.get("wanted") && p.id !== "free" && p.id !== e.plan);

  return (
    <div className="pulse-billing">
      <header className="pulse-billing__intro">
        <h1 className="ds-heading">Plan</h1>
        <p>What {me.tenant.name} can use in Pulse.</p>
      </header>

      {checkout === "success" ? (
        <div className="ds-alert ds-alert--success pulse-stack" role="status">
          <p>Thanks, your payment is going through. Your new plan switches on within a minute.</p>
          <p>
            <a href="/billing">Refresh this page</a>
          </p>
        </div>
      ) : null}
      {wanted && !subscribed && !managed ? (
        <p className="ds-alert" role="status">
          {o.mode === "off"
            ? `You chose ${wanted.name}. Online payments aren't switched on yet, so your account has started on Free. Nothing has been charged.`
            : `Your account has started on Free. Choose ${wanted.name} below when you're ready to pay.`}
        </p>
      ) : null}
      {checkout === "cancelled" ? (
        <p className="ds-alert" role="status">
          No payment was taken. You can choose a plan whenever you're ready.
        </p>
      ) : null}

      <section className="ds-card pulse-billing__current" aria-labelledby="current-plan">
        <p className="ds-eyebrow">Your plan</p>
        <h2 id="current-plan" className="pulse-billing__name">
          {current.name}
        </h2>
        {/* The line for what the plan includes now (D62); Managed is not in the list and keeps its own. */}
        <p>{o.plans.find((p) => p.id === e.plan)?.summary ?? current.summary}</p>
        <StatusNote o={o} />
        <ul className="pulse-billing__modules">
          {e.modules.map((m) => (
            <li key={m}>{moduleLabel(m)}</li>
          ))}
        </ul>
        {o.canManage && isAdmin ? (
          <div className="pulse-row">
            <button type="button" className="ds-button ds-button--soft" disabled={busy !== null} onClick={() => go("portal", () => api.billingPortal())}>
              {busy === "portal" ? "Opening…" : "Manage billing"}
            </button>
            <span className="ds-hint">Change plan, update your card, cancel, or download invoices. Opens Stripe.</span>
          </div>
        ) : null}
      </section>

      {error ? (
        <p className="ds-alert ds-alert--danger" role="alert">
          {error}
        </p>
      ) : null}

      {managed ? null : (
        <section className="pulse-stack" aria-labelledby="all-plans">
          <h2 id="all-plans" className="ds-section__title">
            All plans
          </h2>
          {o.mode === "off" ? (
            <p className="ds-alert" role="note">
              Online payments aren't switched on yet. To change your plan, contact Rebirth Web Design.
            </p>
          ) : !isAdmin ? (
            <p className="ds-hint">Only an admin of your business can change the plan.</p>
          ) : null}
          <ul className="pulse-billing__plans">
            {o.plans.map((p) => (
              <PlanCard
                key={p.id}
                plan={p}
                gst={o.gst}
                isCurrent={p.id === e.plan}
                action={
                  p.id === "free" || p.id === e.plan ? null : !p.available ? (
                    <p className="ds-hint">Coming soon</p>
                  ) : o.mode === "off" || !isAdmin || p.priceAud === null ? null : subscribed ? (
                    <button type="button" className="ds-button ds-button--soft" disabled={busy !== null} onClick={() => go(p.id, () => api.billingPortal())}>
                      {busy === p.id ? "Opening…" : `Change to ${p.name}`}
                    </button>
                  ) : (
                    <button type="button" className="ds-button ds-button--accent" disabled={busy !== null} onClick={() => go(p.id, () => api.checkout(p.id as PaidPlanId))}>
                      {busy === p.id ? "Opening…" : `Choose ${p.name}`}
                    </button>
                  )
                }
              />
            ))}
          </ul>
          <p className="ds-hint">
            Plans renew every month until you cancel, and you can cancel any time from Manage billing. Payments are handled by Stripe: your card details go
            to Stripe and are never stored in Pulse. Stripe may process your details outside Australia. Pulse keeps your plan and billing status
            {import.meta.env.VITE_PRIVACY_URL ? (
              <>
                , as described in our <a href={import.meta.env.VITE_PRIVACY_URL}>privacy policy</a>
              </>
            ) : null}
            .
            {import.meta.env.VITE_TERMS_URL ? (
              <>
                {" "}
                Paid plans are covered by our <a href={import.meta.env.VITE_TERMS_URL}>terms of service</a>.
              </>
            ) : null}
          </p>
        </section>
      )}
    </div>
  );
}

function StatusNote({ o }: { o: BillingOverview }) {
  const e = o.entitlements;
  if (e.source === "operator")
    return <p className="ds-hint">{e.plan === "managed" ? "Looked after by Rebirth Web Design as part of your retainer." : "Set up for you by Rebirth Web Design."} There's nothing to pay here.</p>;
  if (e.source !== "stripe") return null;
  if (e.status === "past_due")
    return (
      <p className="ds-alert ds-alert--danger" role="alert">
        Your last payment didn't go through. Update your card in Manage billing to keep your plan.
      </p>
    );
  if (e.status === "unpaid" || e.status === "paused" || e.status === "incomplete")
    return (
      <p className="ds-alert ds-alert--danger" role="alert">
        Your plan is on hold until a payment goes through. Your leads and settings are kept.
      </p>
    );
  if (!e.currentPeriodEnd) return null;
  return <p className="ds-hint">{e.cancelAtPeriodEnd ? `Your plan ends on ${day(e.currentPeriodEnd)}. After that you move to Free and your data is kept.` : `Renews on ${day(e.currentPeriodEnd)}.`}</p>;
}

function PlanCard({ plan, gst, isCurrent, action }: { plan: BillingPlan; gst: boolean; isCurrent: boolean; action: React.ReactNode }) {
  return (
    <li className="ds-card pulse-billing__plan" aria-current={isCurrent ? "true" : undefined}>
      <div className="pulse-row">
        <h3 className="pulse-billing__name pulse-grow">{plan.name}</h3>
        {isCurrent ? <span className="ds-badge ds-badge--won">Your plan</span> : null}
      </div>
      <p className="pulse-billing__price">
        {plan.priceAud === null ? (
          "Ask us"
        ) : plan.priceAud === 0 ? (
          "$0"
        ) : (
          <>
            ${plan.priceAud} <span>a month{gst ? ", including GST" : ""}</span>
          </>
        )}
      </p>
      <p>{plan.summary}</p>
      <ul className="pulse-billing__modules">
        {plan.modules.map((m) => (
          <li key={m}>{moduleLabel(m)}</li>
        ))}
        <li>
          {plan.seats === 1 ? "1 person" : `Up to ${plan.seats} people`}, {plan.sites === 1 ? "1 website" : `${plan.sites} websites`}
        </li>
      </ul>
      {action}
    </li>
  );
}
