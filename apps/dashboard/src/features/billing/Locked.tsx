import { MODULE_LABELS, PLANS, cheapestPlanWith, type ModuleKey } from "@rebirth-wd/shared";
import { useMe } from "../../lib/api";
import { navigate } from "../../lib/router";

/** Shown in place of a feature the business's plan doesn't include (D33): says what it is and where to get it. */
export function Locked({ module, label }: { module: ModuleKey; label: string }) {
  const me = useMe();
  const plan = cheapestPlanWith(module);
  const current = PLANS[me.entitlements.plan];
  return (
    <div className="ds-empty pulse-stack">
      <h1 className="ds-empty__title">{label} isn't part of your plan</h1>
      <p>
        {me.tenant.name} is on the {current.name} plan. {MODULE_LABELS[module]} comes with {plan ? `the ${PLANS[plan].name} plan and above` : "a paid plan"}.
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
