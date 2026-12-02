import { SUPPLY_PROJECT, type DashboardEnquiry, type EnquiryStatus } from "@rebirth-wd/shared";
import { formatMoney, formatRange, initials, timeAgo } from "../../lib/format";

export const STATUS_LABEL: Record<EnquiryStatus, string> = {
  new: "New",
  contacted: "Contacted",
  quoted: "Quoted",
  won: "Won",
  lost: "Lost",
  sales: "Sales pitch",
};

/** A sales pitch is shown as quietly as a lost lead: it reuses that badge, so the design system is unchanged. */
const BADGE: Partial<Record<EnquiryStatus, string>> = { sales: "lost" };

export function StatusBadge({ lead }: { lead: Pick<DashboardEnquiry, "status" | "overdue"> }) {
  return (
    <>
      <span className={`ds-badge ds-badge--${BADGE[lead.status] ?? lead.status}`}>{STATUS_LABEL[lead.status]}</span>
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
  // A supply-only order carries the listed price of what was ordered, not a ballpark for a job (D66).
  const money =
    lead.value != null ? formatMoney(lead.value) : !lead.estimate ? null : lead.project === SUPPLY_PROJECT ? `Listed price ${formatMoney(lead.estimate.min)}` : `Ballpark ${formatRange(lead.estimate)}`;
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
        {lead.status === "sales" ? (
          // Someone who came through the sales door but is a customer after all.
          action("new", "It's a customer", "N")
        ) : (
          <>
            {action("contacted", "Contacted", "C")}
            {action("quoted", "Quoted", "Q")}
            {action("won", "Won", "W")}
            {action("sales", "Sales pitch", "S")}
          </>
        )}
      </div>
    </li>
  );
}
