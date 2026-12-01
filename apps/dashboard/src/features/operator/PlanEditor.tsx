import { MODULE_KEYS, MODULE_LABELS, PLAN_IDS, PLANS, type ModuleKey, type ModuleOverrideMode, type OperatorTenant, type PlanId } from "@rebirth-wd/shared";
import { useId, useState } from "react";
import "./plan-editor.css";

const day = (iso: string) => new Date(iso).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });

/** One line on what the business is on and who pays. */
export function planSummary(b: OperatorTenant["billing"]): string {
  const name = PLANS[b.plan].name;
  if (b.source === "stripe") {
    if (b.status === "past_due") return `${name} · payment failed, Stripe is retrying`;
    if (b.status === "canceled" || b.status === "unpaid" || b.status === "incomplete_expired") return `${name} ended · on Free now`;
    if (b.currentPeriodEnd) return `${name} · pays by card · ${b.cancelAtPeriodEnd ? "ends" : "renews"} ${day(b.currentPeriodEnd)}`;
    return `${name} · pays by card`;
  }
  if (b.plan === "managed") return "Managed · on your retainer";
  if (b.plan === "free") return "Free";
  return `${name} · free of charge (set by you)`;
}

const modeOf = (b: OperatorTenant["billing"], m: ModuleKey): ModuleOverrideMode => (b.granted.includes(m) ? "grant" : b.revoked.includes(m) ? "revoke" : "clear");

/**
 * Operator controls for one business's plan (D41): set the plan by hand (a comp, or back to Free) and switch
 * single features on or off on top of it. The API refuses a plan change while Stripe is billing the business.
 */
export function PlanEditor({
  tenant: t,
  busy,
  onPlan,
  onModule,
  onClose,
}: {
  tenant: OperatorTenant;
  busy: boolean;
  onPlan(plan: PlanId): void;
  onModule(module: ModuleKey, mode: ModuleOverrideMode): void;
  onClose(): void;
}) {
  const id = useId();
  const [plan, setPlan] = useState<PlanId>(t.billing.plan);
  return (
    <div className="ds-card pulse-stack pulse-plan-editor">
      <form
        className="pulse-row"
        onSubmit={(e) => {
          e.preventDefault();
          onPlan(plan);
        }}
      >
        <label className="ds-label" htmlFor={`${id}-plan`}>
          Plan for {t.name}
        </label>
        <select id={`${id}-plan`} className="ds-input pulse-grow" value={plan} onChange={(e) => setPlan(e.target.value as PlanId)} disabled={busy || t.billing.stripeManaged} aria-describedby={`${id}-plan-hint`}>
          {PLAN_IDS.map((p) => (
            <option key={p} value={p}>
              {PLANS[p].name}
            </option>
          ))}
        </select>
        <button type="submit" className="ds-action ds-action--primary" disabled={busy || t.billing.stripeManaged || plan === t.billing.plan}>
          Save plan
        </button>
        <p id={`${id}-plan-hint`} className="ds-hint pulse-plan-editor__hint">
          {t.billing.stripeManaged
            ? "This business pays by card through Stripe. It has to cancel there before you can set its plan by hand."
            : "A plan you set here is free of charge for the business. Managed is for retainer clients. What each plan includes is set on the Plans page."}
        </p>
      </form>
      <fieldset className="ds-fieldset">
        <legend>Features</legend>
        {MODULE_KEYS.map((m) => (
          <div className="pulse-row" key={m}>
            <label className="pulse-grow" htmlFor={`${id}-${m}`}>
              {MODULE_LABELS[m]} <span className="ds-hint">({t.billing.modules.includes(m) ? "on" : "off"})</span>
            </label>
            <select id={`${id}-${m}`} className="ds-input" value={modeOf(t.billing, m)} disabled={busy} onChange={(e) => onModule(m, e.target.value as ModuleOverrideMode)}>
              <option value="clear">Follow the plan</option>
              <option value="grant">Always on</option>
              <option value="revoke">Always off</option>
            </select>
          </div>
        ))}
      </fieldset>
      <div>
        <button type="button" className="ds-action" onClick={onClose}>
          Done
        </button>
      </div>
    </div>
  );
}
