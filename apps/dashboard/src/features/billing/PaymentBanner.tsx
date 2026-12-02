import { useMe } from "../../lib/api";
import { navigate, useLocation } from "../../lib/router";
import "./billing.css";

/**
 * Shown on every page except the Plan page while a card payment is failing (Stripe `past_due`: the plan still
 * works while Stripe retries) or has failed for good (`unpaid`: the business is back on Free). The Plan page
 * has its own, fuller notice and the Manage billing button.
 */
export function PaymentBanner() {
  const { entitlements: e, selfServe } = useMe();
  const { path } = useLocation();
  // Nothing is paid through Pulse while self-serve is off (D72).
  if (!selfServe || e.source !== "stripe" || path === "/billing") return null;
  const text =
    e.status === "past_due"
      ? "Your last payment didn't go through. Update your card to keep your plan."
      : e.status === "unpaid"
        ? "Your plan is on hold because a payment didn't go through. Your leads and settings are kept."
        : null;
  if (!text) return null;
  return (
    <p className="ds-alert ds-alert--danger pulse-payment-banner" role="alert">
      {text}{" "}
      <a
        href="/billing"
        onClick={(ev) => {
          ev.preventDefault();
          navigate("/billing");
        }}
      >
        Go to your plan
      </a>
    </p>
  );
}
