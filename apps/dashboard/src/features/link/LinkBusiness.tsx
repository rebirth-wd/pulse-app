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

  useEffect(() => {
    if (state === "linked") onLinked();
  }, [state, onLinked]);
  if (state === "linked") return null;
  return (
    <div className="ds-empty pulse-stack">
      <h1 className="ds-empty__title">Connect {auth.orgName ?? "this business"} to Pulse</h1>
      {state === "pending" ? (
        <>
          <p role="status">Request sent. Rebirth Web Design will connect your business shortly. This page opens your leads once it's done.</p>
          <button type="button" className="ds-button ds-button--soft" onClick={() => status.reload()} disabled={status.loading}>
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
