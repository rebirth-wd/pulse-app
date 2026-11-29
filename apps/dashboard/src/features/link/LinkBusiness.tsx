import { PulseApiError, type LinkState } from "@rebirth-wd/shared";
import { useEffect, useState } from "react";
import { useAuthAdapter } from "../../auth/context";
import { useAsync, useExtraClients } from "../../lib/api";
import { OperatorLink } from "../operator/OperatorLink";

/**
 * Shown when the signed-in business isn't linked to Pulse (D30). One button asks Rebirth Web Design to link it;
 * no code to copy. The org id travels in the verified session token, never in the request body.
 */
export function LinkBusiness({ onLinked }: { onLinked(): void }) {
  const auth = useAuthAdapter();
  const { onboarding } = useExtraClients();
  const status = useAsync(() => onboarding.linkState(), []);
  const [sent, setSent] = useState<LinkState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const state = sent?.state ?? status.data?.state;
  const { reload } = status;

  // A fresh answer from the server replaces what the button got back. Without this, "Request sent" stayed
  // on screen after the operator linked the business, because the stale `sent` hid the new state.
  useEffect(() => setSent(null), [status.data]);

  // While waiting, look again whenever the tab comes back into view. No timer: each check wakes Neon (D31).
  useEffect(() => {
    if (state !== "pending") return;
    const onVisible = () => {
      if (document.visibilityState === "visible") reload();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [state, reload]);

  async function request() {
    setBusy(true);
    setError(null);
    try {
      const s = await onboarding.requestLink(auth.orgName?.trim() || "Unnamed business");
      if (s.state === "linked") return onLinked();
      setSent(s);
    } catch (e) {
      setError(
        e instanceof PulseApiError && e.status === 429
          ? "We're getting a lot of requests right now. Please email Rebirth Web Design."
          : "Couldn't send the request. Check your connection and try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  /** Self-serve signup (D35): a new Free tenant for this org, no approval needed. */
  async function startFree() {
    setBusy(true);
    setError(null);
    try {
      await onboarding.startFree(auth.orgName?.trim() || "My business");
      onLinked();
    } catch (e) {
      setError(
        e instanceof PulseApiError && e.status === 429
          ? "We're getting a lot of signups right now. Please try again tomorrow."
          : e instanceof PulseApiError && e.status === 403
            ? "Only an admin of this business can start a Pulse account."
            : "Couldn't start your account. Check your connection and try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (state === "linked") onLinked();
  }, [state, onLinked]);
  if (state === "linked") return null;
  return (
    <div className="ds-empty pulse-stack">
      <h1 className="ds-empty__title">Connect {auth.orgName ?? "this business"} to Pulse</h1>
      {state === "pending" ? (
        <>
          <p role="status">Request sent. Rebirth Web Design will connect your business shortly. Your leads open here once it's done.</p>
          <button type="button" className="ds-button ds-button--soft" onClick={reload} disabled={status.loading}>
            Check again
          </button>
        </>
      ) : state === "declined" ? (
        <>
          <p>Rebirth Web Design couldn't match this business to a Pulse account. If that's a mistake, ask again or get in touch.</p>
          <button type="button" className="ds-button ds-button--accent" onClick={request} disabled={busy}>
            Ask again
          </button>
        </>
      ) : (
        <>
          <p>Your business isn't connected yet. Press the button and Rebirth Web Design will link it to your Pulse account.</p>
          <button type="button" className="ds-button ds-button--accent" onClick={request} disabled={busy || status.loading}>
            {busy ? "Sending…" : "Link this business"}
          </button>
        </>
      )}
      {state === "pending" ? null : (
        <section className="ds-card pulse-stack" aria-labelledby="start-free">
          <h2 id="start-free" className="ds-empty__title">
            New to Pulse? Start free
          </h2>
          <p>
            The Free plan is for website analytics, which is coming soon. You can look around now and add the enquiry tracker from the Plan page when
            you're ready. No card needed.
          </p>
          <button type="button" className="ds-button ds-button--soft" onClick={startFree} disabled={busy || status.loading}>
            Start free
          </button>
          <p className="ds-hint">
            By starting, you agree to Rebirth Web Design storing your business name and account details to run your Pulse account
            {import.meta.env.VITE_PRIVACY_URL ? (
              <>
                , as described in our <a href={import.meta.env.VITE_PRIVACY_URL}>privacy policy</a>
              </>
            ) : null}
            .
          </p>
        </section>
      )}
      {error ? (
        <p className="ds-alert ds-alert--danger" role="alert">
          {error}
        </p>
      ) : null}
      <p>Or switch to another business:</p>
      <div className="pulse-row pulse-center-row">
        <auth.AccountControls />
        <OperatorLink />
      </div>
    </div>
  );
}

/** Shown when the operator has suspended the business (e.g. the subscription is unpaid). */
export function NotActive() {
  const auth = useAuthAdapter();
  return (
    <div className="ds-empty pulse-stack">
      <h1 className="ds-empty__title">Your Pulse account isn't active</h1>
      <p>New enquiries are still kept safe. Contact Rebirth Web Design to switch your dashboard back on.</p>
      <div className="pulse-row pulse-center-row">
        <auth.AccountControls />
        <OperatorLink />
      </div>
    </div>
  );
}
