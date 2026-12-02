import { ENQUIRY_STATUSES, PulseApiError, SALES_PROJECT, SUPPLY_PROJECT, SUPPLY_PROJECT_LABEL, type DashboardEnquiryDetail, type EnquiryStatus } from "@rebirth-wd/shared";
import { Fragment, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useApi, useAsync, useMe } from "../../lib/api";
import { formatDateTime, formatMoney, formatRange, parseDollars, timeAgo } from "../../lib/format";
import { useToast } from "../../lib/toast";
import { enabled, leadPanels } from "../toggled";
import { AiDraft } from "../ai/AiDraft";
import { STATUS_LABEL, StatusBadge } from "./LeadCard";

interface Props {
  id: string;
  onClose(): void;
  onChanged(): void;
}

/** Lead detail in a modal side drawer: contact, answers, journey, consent evidence, value and notes. */
export function LeadDetail({ id, onClose, onChanged }: Props) {
  const api = useApi();
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const lead = useAsync(() => api.getEnquiry(id), [id]);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const d = ref.current;
    if (d && !d.open) d.showModal();
    return () => opener?.focus?.();
  }, []);

  const notFound = lead.error instanceof PulseApiError && lead.error.status === 404;
  return (
    <dialog ref={ref} className="ds-drawer" aria-labelledby={titleId} onClose={onClose}>
      <div className="ds-drawer__head">
        <h2 id={titleId} className="ds-heading pulse-grow" style={{ margin: 0, fontSize: "var(--ds-text-1)" }}>
          {lead.data?.name ?? (notFound ? "Lead not found" : "Loading lead")}
        </h2>
        <button type="button" className="ds-action" onClick={() => ref.current?.close()}>
          Close
        </button>
      </div>
      <div className="ds-drawer__body">
        {notFound ? <p>This lead doesn't exist or belongs to another business.</p> : null}
        {lead.error && !notFound ? (
          <div className="ds-alert ds-alert--danger" role="alert">
            Couldn't load this lead.
          </div>
        ) : null}
        {lead.data ? (
          <Body
            lead={lead.data}
            onChanged={() => {
              lead.reload();
              onChanged();
            }}
          />
        ) : null}
      </div>
    </dialog>
  );
}

function Body({ lead, onChanged }: { lead: DashboardEnquiryDetail; onChanged(): void }) {
  const api = useApi();
  const toast = useToast();
  const [valueText, setValueText] = useState(lead.value != null ? String(lead.value) : "");
  const [valueError, setValueError] = useState("");
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState("");
  const [saving, setSaving] = useState(false);
  const statusId = useId();
  const valueId = useId();
  const noteId = useId();

  useEffect(() => setValueText(lead.value != null ? String(lead.value) : ""), [lead.value]);

  async function save(fn: () => Promise<unknown>, done: string) {
    setSaving(true);
    try {
      await fn();
      toast(done);
      onChanged();
      return true;
    } catch {
      toast("Couldn't save. Try again.");
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function onValue(e: FormEvent) {
    e.preventDefault();
    const v = parseDollars(valueText);
    if (v === undefined) {
      setValueError("Enter whole dollars, like 48000 or 48k.");
      return;
    }
    setValueError("");
    await save(() => api.updateEnquiry(lead.id, { value: v }), v == null ? "Value cleared" : `Value set to ${formatMoney(v)}`);
  }

  async function onNote(e: FormEvent) {
    e.preventDefault();
    if (!note.trim()) {
      setNoteError("Write a note first.");
      return;
    }
    setNoteError("");
    if (await save(() => api.addNote(lead.id, note.trim()), "Note added")) setNote("");
  }

  const panels = enabled(leadPanels, useMe().features);
  const j = lead.journey;
  const utm = j?.utm ? Object.entries(j.utm).map(([k, v]) => `${k}=${v}`).join(", ") : "";
  return (
    <>
      <div>
        <StatusBadge lead={lead} /> <span className="ds-lead__meta">Sent {timeAgo(lead.createdAt)}</span>
      </div>

      <div className="pulse-row">
        {lead.phone ? (
          <a className="ds-button ds-button--accent" href={`tel:${lead.phone.replace(/[^\d+]/g, "")}`}>
            Call {lead.phone}
          </a>
        ) : null}
        <a className="ds-button ds-button--soft" href={`mailto:${lead.email}`}>
          Email {lead.email}
        </a>
      </div>

      {panels.map((p) => (
        <p.component key={p.feature} lead={lead} onChanged={onChanged} />
      ))}

      <div className="ds-field">
        <label className="ds-label" htmlFor={statusId}>
          Status
        </label>
        <select
          id={statusId}
          className="ds-input"
          value={lead.status}
          disabled={saving}
          onChange={(e) => {
            const status = e.target.value as EnquiryStatus;
            void save(() => api.updateEnquiry(lead.id, { status }), `Marked as ${STATUS_LABEL[status].toLowerCase()}`);
          }}
        >
          {ENQUIRY_STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABEL[s]}
            </option>
          ))}
        </select>
      </div>

      <form className="ds-field" onSubmit={(e) => void onValue(e)} noValidate>
        <label className="ds-label" htmlFor={valueId}>
          Job value (whole dollars)
        </label>
        <span className="ds-hint" id={`${valueId}-hint`}>
          Your quote or the won amount. Counts toward the open pipeline.
        </span>
        <div className="pulse-row">
          <input
            id={valueId}
            className="ds-input pulse-grow"
            inputMode="numeric"
            value={valueText}
            aria-invalid={valueError ? true : undefined}
            aria-describedby={`${valueId}-hint${valueError ? ` ${valueId}-err` : ""}`}
            onChange={(e) => setValueText(e.target.value)}
          />
          <button type="submit" className="ds-button ds-button--accent" disabled={saving}>
            Save value
          </button>
        </div>
        {valueError ? (
          <span className="ds-error" id={`${valueId}-err`}>
            {valueError}
          </span>
        ) : null}
      </form>

      <section aria-labelledby={`${statusId}-job`}>
        <h3 id={`${statusId}-job`}>The job</h3>
        <dl className="ds-facts">
          {/* Which of the two ways in the customer took (D66). A sales pitch took neither. */}
          {lead.project === SALES_PROJECT ? null : (
            <>
              <dt>Asked for</dt>
              <dd>{lead.project === SUPPLY_PROJECT ? "A supply-only order at the listed price" : "A quote"}</dd>
            </>
          )}
          <dt>{lead.project === SUPPLY_PROJECT ? "Order" : "Project"}</dt>
          <dd>{lead.project === SUPPLY_PROJECT ? lead.projectLabel.replace(`${SUPPLY_PROJECT_LABEL}: `, "") : lead.projectLabel}</dd>
          {/* The business's own questions, as they were asked (D69). */}
          {(lead.details ?? []).map((d, i) => (
            <Fragment key={i}>
              <dt>{d.question}</dt>
              <dd>{d.answer}</dd>
            </Fragment>
          ))}
          {lead.suburb ? (
            <>
              <dt>Suburb</dt>
              <dd>{lead.suburb}</dd>
            </>
          ) : null}
          {lead.budget ? (
            <>
              <dt>Budget</dt>
              <dd>{lead.budget}</dd>
            </>
          ) : null}
          {lead.timing ? (
            <>
              <dt>Timing</dt>
              <dd>{lead.timing}</dd>
            </>
          ) : null}
          {lead.estimate ? (
            <>
              <dt>{lead.project === SUPPLY_PROJECT ? "Listed price" : "Ballpark shown"}</dt>
              <dd>{lead.project === SUPPLY_PROJECT ? formatMoney(lead.estimate.min) : formatRange(lead.estimate)}</dd>
            </>
          ) : null}
        </dl>
        {lead.message ? <p className="pulse-message">{lead.message}</p> : null}
      </section>

      {/* One reply writer at a time (D50): with instant response on, its panel below already holds a suggested reply. */}
      {panels.some((p) => p.feature === "instant-response") ? null : (
        <AiDraft
          label="Draft a reply with AI"
          useLabel="Copy draft"
          build={() => ({ kind: "reply", enquiryId: lead.id })}
          onUse={(t) => void navigator.clipboard.writeText(t).then(() => toast("Draft copied"), () => toast("Couldn't copy. Select the text and copy it yourself."))}
          extra={(t) => (
            <a className="ds-button ds-button--soft" href={`mailto:${lead.email}?body=${encodeURIComponent(t)}`}>
              Open in email
            </a>
          )}
        />
      )}

      {j ? (
        <section aria-labelledby={`${statusId}-journey`}>
          <h3 id={`${statusId}-journey`}>How they found you</h3>
          <dl className="ds-facts">
            {j.referrer ? (
              <>
                <dt>Came from</dt>
                <dd>{j.referrer}</dd>
              </>
            ) : null}
            {j.landing ? (
              <>
                <dt>First page</dt>
                <dd>{j.landing}</dd>
              </>
            ) : null}
            {utm ? (
              <>
                <dt>Campaign</dt>
                <dd>{utm}</dd>
              </>
            ) : null}
            {j.device ? (
              <>
                <dt>Device</dt>
                <dd>{j.device}</dd>
              </>
            ) : null}
            {j.pages?.length ? (
              <>
                <dt>Pages viewed</dt>
                <dd>{j.pages.map((p) => p.path).join(" → ")}</dd>
              </>
            ) : null}
            {j.page ? (
              <>
                <dt>Sent from</dt>
                <dd>{j.page}</dd>
              </>
            ) : null}
          </dl>
        </section>
      ) : null}

      <section aria-labelledby={noteId}>
        <h3 id={noteId}>Notes</h3>
        {lead.notes.length ? (
          <ul className="pulse-notes">
            {lead.notes.map((n) => (
              <li key={n.id}>
                <p>{n.body}</p>
                <time className="ds-lead__meta" dateTime={n.createdAt}>
                  {formatDateTime(n.createdAt)}
                </time>
              </li>
            ))}
          </ul>
        ) : (
          <p className="ds-lead__meta">No notes yet.</p>
        )}
        <form className="ds-field" onSubmit={(e) => void onNote(e)} noValidate>
          <label className="ds-label" htmlFor={`${noteId}-in`}>
            Add a note
          </label>
          <textarea
            id={`${noteId}-in`}
            className="ds-input"
            rows={3}
            maxLength={4000}
            value={note}
            aria-invalid={noteError ? true : undefined}
            aria-describedby={noteError ? `${noteId}-err` : undefined}
            onChange={(e) => setNote(e.target.value)}
          />
          {noteError ? (
            <span className="ds-error" id={`${noteId}-err`}>
              {noteError}
            </span>
          ) : null}
          <button type="submit" className="ds-button ds-button--accent" disabled={saving}>
            Add note
          </button>
        </form>
      </section>

      <section aria-labelledby={`${statusId}-consent`}>
        <h3 id={`${statusId}-consent`}>Consent</h3>
        <p className="ds-lead__meta">
          Ticked {formatDateTime(lead.consentedAt)}: “{lead.consentText}”
        </p>
      </section>
    </>
  );
}
