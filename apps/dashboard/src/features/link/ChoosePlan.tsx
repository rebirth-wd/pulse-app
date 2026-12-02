import { PulseApiError, type BillingPlan, type ChosenPlan, type PaidPlanId } from "@rebirth-wd/shared";
import { useEffect, useState } from "react";
import { useAuthAdapter } from "../../auth/context";
import { useApi, useAsync, useExtraClients } from "../../lib/api";
import { clearPlanChoice, peekPlanChoice } from "../../lib/plan-choice";
import { navigate } from "../../lib/router";
import "./choose-plan.css";

const price = (p: BillingPlan, gst: boolean) => (p.priceAud === 0 ? "$0" : p.priceAud === null ? "Ask us" : `$${p.priceAud} a month${gst ? ", including GST" : ""}`);

/**
 * The plan step of signing up (D35): a new business picks Free or a paid plan and its Pulse account is created.
 * Every account starts as a Free tenant. A paid choice then goes to Stripe Checkout when online payments are on;
 * when they are off the account stays on Free and the plan page says so. Nothing is charged on this screen.
 */
export function ChoosePlan({ onStarted, disabled }: { onStarted(): void; disabled?: boolean }) {
  const auth = useAuthAdapter();
  const api = useApi();
  const { onboarding } = useExtraClients();
  const offer = useAsync(() => onboarding.plans(), []);
  const [choice, setChoice] = useState<ChosenPlan>(() => peekPlanChoice() ?? "free");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const plans = offer.data?.plans ?? [];
  const sellable = (p: BillingPlan) => p.id === "free" || (p.available && p.priceAud !== null);
  const picked = plans.find((p) => p.id === choice);

  // A plan picked on the website that isn't on sale (or has no price here) falls back to Free.
  useEffect(() => {
    if (offer.data && !(picked && sellable(picked))) setChoice("free");
  }, [offer.data, picked]);

  async function start() {
    setBusy(true);
    setError(null);
    try {
      await onboarding.startFree(auth.orgName?.trim() || "My business");
    } catch (e) {
      setError(
        e instanceof PulseApiError && e.status === 429
          ? "We're getting a lot of signups right now. Please try again tomorrow."
          : e instanceof PulseApiError && e.status === 403
            ? "Only an admin of this business can start a Pulse account."
            : "Couldn't start your account. Check your connection and try again.",
      );
      setBusy(false);
      return;
    }
    clearPlanChoice();
    if (choice === "free") {
      // Arriving from the website leaves /sign-up in the address bar; the dashboard opens at its home page.
      navigate("/", { replace: true });
      return onStarted();
    }
    // The account exists now, on Free. Paying is a separate step on Stripe's pages.
    if (offer.data?.mode !== "off") {
      try {
        const { url } = await api.checkout(choice as PaidPlanId);
        location.assign(url);
        return;
      } catch {
        // Couldn't open Checkout: carry on to the plan page, where the choice can be made again.
      }
    }
    navigate(`/billing?wanted=${choice}`, { replace: true });
    onStarted();
  }

  // Done-for-you (D72): unless self-serve is on, a business cannot start its own account, so there is no plan step.
  if (!offer.data?.selfServe && !offer.error) return null;
  return (
    <section className="ds-card pulse-stack pulse-choose" aria-labelledby="choose-plan">
      <h2 id="choose-plan" className="ds-empty__title">
        New to Pulse? Choose your plan
      </h2>
      {offer.loading && !offer.data ? (
        <p role="status">Loading plans…</p>
      ) : !offer.data ? (
        <>
          <p role="alert">We couldn't load the plans.</p>
          <button type="button" className="ds-button ds-button--soft" onClick={offer.reload}>
            Try again
          </button>
        </>
      ) : (
        <>
          <fieldset className="pulse-choose__plans" disabled={busy}>
            <legend className="ds-visually-hidden">Plan</legend>
            {plans.map((p) => {
              const ok = sellable(p);
              return (
                <label key={p.id} className="pulse-choose__plan" data-disabled={ok ? undefined : ""}>
                  <input type="radio" name="plan" value={p.id} checked={choice === p.id} disabled={!ok} onChange={() => setChoice(p.id as ChosenPlan)} />
                  <span className="pulse-choose__body">
                    <span className="pulse-choose__name">
                      {p.name} <span className="pulse-choose__price">{price(p, offer.data!.gst)}</span>
                    </span>
                    <span className="pulse-choose__summary">{p.summary}</span>
                    {ok ? null : <span className="ds-badge">Coming soon</span>}
                  </span>
                </label>
              );
            })}
          </fieldset>
          {choice !== "free" ? (
            <p className="ds-hint" role="note">
              {offer.data.mode === "off"
                ? "Online payments aren't switched on yet. Your account will start on Free and nothing is charged."
                : `Next you'll pay on Stripe's secure page. ${picked?.name ?? "Your plan"} renews every month until you cancel, and you can cancel any time.`}
            </p>
          ) : (
            <p className="ds-hint">No card needed. You can move to a paid plan later from the Plan page.</p>
          )}
          <button type="button" className="ds-button ds-button--accent" onClick={start} disabled={busy || disabled}>
            {busy ? "Starting…" : choice === "free" || offer.data.mode === "off" ? "Start free" : `Continue with ${picked?.name ?? "this plan"}`}
          </button>
          <p className="ds-hint">
            By starting, you agree to Rebirth Web Design storing your business name and account details to run your Pulse account
            {import.meta.env.VITE_PRIVACY_URL ? (
              <>
                , as described in our <a href={import.meta.env.VITE_PRIVACY_URL}>privacy policy</a>
              </>
            ) : null}
            .
            {import.meta.env.VITE_TERMS_URL ? (
              <>
                {" "}
                You also agree to our <a href={import.meta.env.VITE_TERMS_URL}>terms of service</a>.
              </>
            ) : null}
          </p>
        </>
      )}
      {error ? (
        <p className="ds-alert ds-alert--danger" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
