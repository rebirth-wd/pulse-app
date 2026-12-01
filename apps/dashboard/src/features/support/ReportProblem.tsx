import { PROBLEM_REPORT_MAX, PulseApiError } from "@rebirth-wd/shared";
import { useId, useRef, useState, type FormEvent } from "react";
import { useExtraClients } from "../../lib/api";
import { useLocation } from "../../lib/router";
import { useToast } from "../../lib/toast";

const SUPPORT_EMAIL = import.meta.env.VITE_SUPPORT_EMAIL;

/**
 * "Report a problem" (D57): a button in the app bar that opens a short form. The report goes to the operator
 * console with the page the person was on. A support channel for every signed-in business, on every plan.
 */
export function ReportProblem() {
  const { support } = useExtraClients();
  const { path } = useLocation();
  const toast = useToast();
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const fieldId = useId();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!message.trim()) return setError("Tell us what went wrong.");
    setBusy(true);
    setError("");
    try {
      await support.reportProblem({ message, page: path });
      setMessage("");
      ref.current?.close();
      toast("Thanks. Your report was sent.");
    } catch (err) {
      setError(
        err instanceof PulseApiError && err.code === "too_many_reports"
          ? "You've sent a lot of reports today. Please try again tomorrow."
          : "Couldn't send your report. Check your connection and try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button ref={opener} type="button" className="ds-action" onClick={() => ref.current?.showModal()}>
        Report a problem
      </button>
      <dialog ref={ref} className="ds-drawer" aria-labelledby={titleId} onClose={() => opener.current?.focus()}>
        <div className="ds-drawer__head">
          <h2 id={titleId} className="ds-heading pulse-grow" style={{ margin: 0, fontSize: "var(--ds-text-1)" }}>
            Report a problem
          </h2>
          <button type="button" className="ds-action" onClick={() => ref.current?.close()}>
            Close
          </button>
        </div>
        <form className="ds-drawer__body" onSubmit={submit} noValidate>
          <div className="ds-field">
            <label className="ds-label" htmlFor={fieldId}>
              What went wrong?
            </label>
            <textarea
              id={fieldId}
              className="ds-input"
              value={message}
              maxLength={PROBLEM_REPORT_MAX}
              aria-invalid={error ? true : undefined}
              aria-describedby={`${fieldId}-hint${error ? ` ${fieldId}-error` : ""}`}
              onChange={(e) => setMessage(e.target.value)}
            />
            <p id={`${fieldId}-hint`} className="ds-hint">
              Say what you were doing and what happened. We see which page you were on. Please don't include your customers' details.
            </p>
            {SUPPORT_EMAIL ? (
              <p className="ds-hint">
                Prefer email? Write to <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.
              </p>
            ) : null}
            {error ? (
              <p id={`${fieldId}-error`} className="ds-error" role="alert">
                {error}
              </p>
            ) : null}
          </div>
          <div className="pulse-row">
            <button type="submit" className="ds-button ds-button--accent" disabled={busy}>
              {busy ? "Sending…" : "Send report"}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
