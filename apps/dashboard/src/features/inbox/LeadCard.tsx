import type { DashboardEnquiry, EnquiryStatus } from "@rebirth-wd/shared";
import { formatMoney, formatRange, initials, timeAgo } from "../../lib/format";

export const STATUS_LABEL: Record<EnquiryStatus, string> = {
  new: "New",
  contacted: "Contacted",
  quoted: "Quoted",
  won: "Won",
  lost: "Lost",
};

export function StatusBadge({ lead }: { lead: Pick<DashboardEnquiry, "status" | "overdue"> }) {
  return (
    <>
      <span className={`ds-badge ds-badge--${lead.status}`}>{STATUS_LABEL[lead.status]}</span>
      {lead.overdue ? <span className="ds-badge ds-badge--overdue">Waiting over 24 h</span> : null}
    </>
  );
}

interface Props {
  lead: DashboardEnquiry;
  selected: boolean;
  busy: boolean;
  onSelect(): void;
  onOpen(): void;
  onStatus(status: EnquiryStatus): void;
}

/** One lead in the inbox: who, what, where, how much, and the next action one click away. */
export function LeadCard({ lead, selected, busy, onSelect, onOpen, onStatus }: Props) {
  const facts = [lead.projectLabel, lead.suburb, lead.budget, lead.timing].filter(Boolean).join(" · ");
  const money = lead.value != null ? formatMoney(lead.value) : lead.estimate ? `Ballpark ${formatRange(lead.estimate)}` : null;
  const action = (status: EnquiryStatus, label: string, key: string) =>
    lead.status === status ? null : (
      <button type="button" className="ds-action" disabled={busy} aria-keyshortcuts={key} onClick={() => onStatus(status)}>
        {label}
        <span className="ds-visually-hidden"> {lead.name}</span>
      </button>
    );
  return (
    <li className="ds-lead" aria-current={selected ? "true" : undefined} data-lead-id={lead.id} onFocus={onSelect}>
      <span className={`ds-avatar${lead.overdue ? " ds-avatar--hot" : ""}`} aria-hidden="true">
        {initials(lead.name)}
      </span>
      <div>
        <div>
          <button type="button" className="ds-lead__open ds-lead__name" onClick={onOpen}>
            {lead.name}
          </button>
        </div>
        <div className="ds-lead__meta">{facts}</div>
        <div className="ds-lead__meta">
          <StatusBadge lead={lead} /> {money ? <span>{money} · </span> : null}
          <time dateTime={lead.createdAt}>{timeAgo(lead.createdAt)}</time>
        </div>
      </div>
      <div className="ds-lead__actions">
        {lead.phone ? (
          <a className="ds-action ds-action--primary" href={`tel:${lead.phone.replace(/[^\d+]/g, "")}`}>
            Call<span className="ds-visually-hidden"> {lead.name}</span>
          </a>
        ) : (
          <a className="ds-action ds-action--primary" href={`mailto:${lead.email}`}>
            Email<span className="ds-visually-hidden"> {lead.name}</span>
          </a>
        )}
        {action("contacted", "Contacted", "C")}
        {action("quoted", "Quoted", "Q")}
        {action("won", "Won", "W")}
      </div>
    </li>
  );
}
