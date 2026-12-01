import { MODULE_LABELS, PLANS, cheapestPlanIn, type ModuleKey } from "@rebirth-wd/shared";
import { useApi, useAsync, useMe } from "../../lib/api";
import { navigate } from "../../lib/router";

/** Shown in place of a feature the business's plan doesn't include (D33): says what it is and where to get it. */
export function Locked({ module, label }: { module: ModuleKey; label: string }) {
  const me = useMe();
  const api = useApi();
  // What each plan includes is set by the operator (D62), so ask which plan has this feature now.
  const billing = useAsync(() => api.billing(), []);
  const plans = billing.data?.plans ?? [];
  const plan = cheapestPlanIn(plans, module);
  // "and above" only while every dearer plan has it too.
  const above = plan ? plans.slice(plans.indexOf(plan) + 1) : [];
  const where = plan ? `comes with the ${plan.name} plan${above.length > 0 && above.every((p) => p.modules.includes(module)) ? " and above" : ""}` : "";
  const current = PLANS[me.entitlements.plan];
  return (
    <div className="ds-empty pulse-stack">
      <h1 className="ds-empty__title">{label} isn't part of your plan</h1>
      <p>
        {me.tenant.name} is on the {current.name} plan. {MODULE_LABELS[module]} {plan ? where : billing.loading ? "is part of another plan" : "isn't part of a plan you can choose online yet"}.
        Anything you already have here is kept.
      </p>
      <a
        className="ds-button ds-button--accent"
        href="/billing"
        onClick={(e) => {
          e.preventDefault();
          navigate("/billing");
        }}
      >
        See plans
      </a>
    </div>
  );
}
