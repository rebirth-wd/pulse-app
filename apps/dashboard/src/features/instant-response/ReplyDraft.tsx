import { PulseApiError, ReplyDraftSend, type DashboardEnquiryDetail } from "@rebirth-wd/shared";
import { useEffect, useId, useState, type FormEvent } from "react";
import { useAsync, useExtraClients } from "../../lib/api";
import { formatDateTime, formatDuration } from "../../lib/format";
import { useToast } from "../../lib/toast";
import "./instant-response.css";

const BLOCKED: Record<string, string> = {
  unsubscribed: "This person unsubscribed from your emails, so Pulse won't email them. Call them instead.",
  email_not_configured: "Pulse can't email enquirers for your business yet. Ask Rebirth to finish your email setup, or copy the text into your own email.",
};
const SEND_ERRORS: Record<string, string> = {
  ...BLOCKED,
  not_pending: "This reply was already sent or discarded.",
  send_failed: "The email didn't send. Nothing went out. Try again.",
};

/**
 * Instant response, in the lead drawer: the response clock for this enquiry and the suggested reply.
 * The reply is only a draft. It goes to the enquirer when someone here presses Send, never before.
 */
export function ReplyDraftPanel({ lead, onChanged }: { lead: DashboardEnquiryDetail; onChanged(): void }) {
  const { features } = useExtraClients();
  const toast = useToast();
  const id = useId();
  const state = useAsync(() => features.replyDraft(lead.id), [lead.id]);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const draft = state.data?.draft ?? null;

  useEffect(() => {
    if (draft) {
      setSubject(draft.subject);
      setBody(draft.body);
    }
  }, [draft?.id, draft?.status]); // reset the editor only when a different draft loads

  // The draft is written a few seconds after the enquiry arrives: look once more for a fresh lead.
  const fresh = Date.now() - new Date(lead.createdAt).getTime() < 120_000;
  const reload = state.reload;
  useEffect(() => {
    if (state.loading || draft || !fresh) return;
    const t = setTimeout(reload, 4000);
    return () => clearTimeout(t);
  }, [state.loading, draft, fresh, reload]);

  async function onSend(e: FormEvent) {
    e.preventDefault();
    const parsed = ReplyDraftSend.safeParse({ subject, body });
    if (!parsed.success) {
      const f: Record<string, string> = {};
      for (const i of parsed.error.issues) f[i.path.join(".")] ??= i.message;
      setErrors(f);
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      await features.sendReplyDraft(lead.id, parsed.data);
      toast(`Reply sent to ${lead.name}`);
      state.reload();
      onChanged();
    } catch (err) {
      toast(err instanceof PulseApiError ? (SEND_ERRORS[err.code] ?? "Couldn't send. Try again.") : "Couldn't reach Pulse. Check your connection.");
      state.reload();
    } finally {
      setBusy(false);
    }
  }

  async function onDiscard() {
    setBusy(true);
    try {
      await features.discardReplyDraft(lead.id);
      toast("Suggested reply discarded");
      state.reload();
    } catch {
      toast("Couldn't discard. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const waited = Math.round(((lead.contactedAt ? new Date(lead.contactedAt).getTime() : Date.now()) - new Date(lead.createdAt).getTime()) / 1000);
  const blocked = state.data && !state.data.canSend ? state.data.blocked : null;
  return (
    <section aria-labelledby={`${id}-h`} className="pulse-stack pulse-reply" data-feature="instant-response">
      <h3 id={`${id}-h`}>Reply</h3>
      <p className="ds-lead__meta" data-testid="lead-clock">
        {lead.contactedAt ? `First reply after ${formatDuration(waited)}.` : lead.status === "new" ? `Waiting ${formatDuration(waited)} for a first reply.` : "No reply time recorded."}
      </p>
      {state.loading && !state.data ? <p role="status">Loading the suggested reply…</p> : null}
      {state.error && !state.data ? (
        <p className="ds-alert ds-alert--danger" role="alert">
          Couldn't load the suggested reply.
        </p>
      ) : null}
      {state.data && !draft ? (
        <div className="pulse-row">
          <p className="pulse-grow">{fresh ? "A suggested reply is being written. It usually takes a few seconds." : "There is no suggested reply for this lead."}</p>
          {fresh ? (
            <button type="button" className="ds-action" onClick={state.reload}>
              Check again
            </button>
          ) : null}
        </div>
      ) : null}
      {draft?.status === "pending" ? (
        <form className="pulse-stack" onSubmit={(e) => void onSend(e)} noValidate>
          <p className="ds-hint">
            {draft.source === "ai" ? "Suggested by AI from the enquiry." : "Standard wording."} Check it, change anything you like. Nothing is sent until you press Send.
          </p>
          <div className="ds-field">
            <label className="ds-label" htmlFor={`${id}-subject`}>
              Subject
            </label>
            <input
              id={`${id}-subject`}
              className="ds-input"
              value={subject}
              maxLength={200}
              onChange={(e) => setSubject(e.target.value)}
              aria-invalid={errors.subject ? true : undefined}
              aria-describedby={errors.subject ? `${id}-subject-err` : undefined}
            />
            {errors.subject ? (
              <span className="ds-error" id={`${id}-subject-err`}>
                {errors.subject}
              </span>
            ) : null}
          </div>
          <div className="ds-field">
            <label className="ds-label" htmlFor={`${id}-body`}>
              Message to {lead.name}
            </label>
            <textarea
              id={`${id}-body`}
              className="ds-input"
              rows={9}
              maxLength={6000}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              aria-invalid={errors.body ? true : undefined}
              aria-describedby={`${id}-body-hint${errors.body ? ` ${id}-body-err` : ""}`}
            />
            <span className="ds-hint" id={`${id}-body-hint`}>
              Sent from your business with an unsubscribe link added at the bottom.
            </span>
            {errors.body ? (
              <span className="ds-error" id={`${id}-body-err`}>
                {errors.body}
              </span>
            ) : null}
          </div>
          {blocked ? (
            <p className="ds-alert ds-alert--danger" role="alert">
              {BLOCKED[blocked]}
            </p>
          ) : null}
          <div className="pulse-row">
            <button type="submit" className="ds-button ds-button--accent" disabled={busy || !!blocked}>
              Send reply to {lead.name}
            </button>
            <button type="button" className="ds-action" disabled={busy} onClick={() => void onDiscard()}>
              Discard<span className="ds-visually-hidden"> the suggested reply</span>
            </button>
          </div>
        </form>
      ) : null}
      {draft?.status === "sent" ? (
        <div className="pulse-stack">
          <p className="ds-alert ds-alert--success" role="status">
            Reply sent{draft.sentAt ? ` ${formatDateTime(draft.sentAt)}` : ""}.
          </p>
          <p className="pulse-message">
            <strong>{draft.subject}</strong>
            {"\n\n"}
            {draft.body}
          </p>
        </div>
      ) : null}
      {draft?.status === "discarded" ? <p className="ds-lead__meta">You discarded the suggested reply. Use Call or Email above to answer {lead.name}.</p> : null}
    </section>
  );
}
