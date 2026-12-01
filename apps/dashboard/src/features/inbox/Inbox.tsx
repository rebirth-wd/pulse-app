import { INBOX_VIEWS, InboxView, PulseApiError, type DashboardEnquiry, type EnquiryStatus } from "@rebirth-wd/shared";
import { useEffect, useRef, useState } from "react";
import { useApi, useAsync, useMe } from "../../lib/api";
import { formatMoney } from "../../lib/format";
import { useLocation, useSetParams } from "../../lib/router";
import { useToast } from "../../lib/toast";
import { enabled, todayTiles } from "../toggled";
import { LeadCard, STATUS_LABEL } from "./LeadCard";
import { LeadDetail } from "./LeadDetail";
import { useShortcuts } from "./keys";

const VIEW_LABEL: Record<InboxView, string> = {
  todo: "To do",
  new: "New",
  contacted: "Contacted",
  quoted: "Quoted",
  won: "Won",
  lost: "Lost",
  all: "All",
  sales: "Sales pitches",
};

const EMPTY: Record<InboxView, string> = {
  todo: "Inbox zero. Nice work.",
  new: "No new leads right now.",
  contacted: "Nobody is waiting on a quote.",
  quoted: "No open quotes.",
  won: "No wins yet. They're coming.",
  lost: "Nothing lost. Good.",
  all: "No leads yet. They'll land here the moment someone sends your form.",
  sales: "No sales pitches. People selling to you land here, not in your leads.",
};

export function Inbox() {
  const api = useApi();
  const toast = useToast();
  const { params } = useLocation();
  const setParams = useSetParams();
  const view = InboxView.catch("todo").parse(params.get("view") ?? "todo");
  const q = params.get("q") ?? "";
  const openId = params.get("lead");

  const [draft, setDraft] = useState(q);
  useEffect(() => setDraft(q), [q]);
  // Debounced search: the URL (and the request) follow the box after a short pause.
  useEffect(() => {
    if (draft === q) return;
    const t = setTimeout(() => setParams({ q: draft.trim() || null }, { replace: true }), 250);
    return () => clearTimeout(t);
  }, [draft, q, setParams]);

  const summary = useAsync(() => api.summary(), []);
  const list = useAsync(() => api.listEnquiries({ view, q: q || undefined }), [view, q]);
  const [extra, setExtra] = useState<{ items: DashboardEnquiry[]; cursor: string | null } | null>(null);
  useEffect(() => setExtra(null), [list.data]);
  const items = [...(list.data?.items ?? []), ...(extra?.items ?? [])];
  const nextCursor = extra ? extra.cursor : (list.data?.nextCursor ?? null);

  const [selected, setSelected] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => setSelected((s) => Math.min(s, Math.max(0, items.length - 1))), [items.length]);

  const focusCard = (i: number) => {
    const el = listRef.current?.querySelectorAll<HTMLButtonElement>(".ds-lead__open")[i];
    el?.focus();
  };

  async function setStatus(lead: DashboardEnquiry, status: EnquiryStatus) {
    if (lead.status === status) return;
    setBusy(lead.id);
    try {
      await api.updateEnquiry(lead.id, { status });
      toast(status === "sales" ? `${lead.name} moved to sales pitches` : `${lead.name} marked as ${STATUS_LABEL[status].toLowerCase()}`);
      list.reload();
      summary.reload();
    } catch (err) {
      toast(err instanceof PulseApiError && err.status === 404 ? "That lead is gone. Refreshing." : "Couldn't save. Check your connection and try again.");
      list.reload();
    } finally {
      setBusy(null);
    }
  }

  async function loadMore() {
    if (!nextCursor) return;
    const page = await api.listEnquiries({ view, q: q || undefined, cursor: nextCursor });
    setExtra((e) => ({ items: [...(e?.items ?? []), ...page.items], cursor: page.nextCursor }));
  }

  const current = items[selected];
  useShortcuts({
    j: () => {
      const i = Math.min(selected + 1, items.length - 1);
      setSelected(i);
      focusCard(i);
    },
    k: () => {
      const i = Math.max(selected - 1, 0);
      setSelected(i);
      focusCard(i);
    },
    c: () => current && void setStatus(current, "contacted"),
    q: () => current && void setStatus(current, "quoted"),
    w: () => current && void setStatus(current, "won"),
    s: () => current && current.status !== "sales" && void setStatus(current, "sales"),
    n: () => current && current.status === "sales" && void setStatus(current, "new"),
    "/": () => searchRef.current?.focus(),
  });

  const s = summary.data;
  const heading = view === "sales" ? VIEW_LABEL.sales : `${VIEW_LABEL[view]} leads`;
  const tiles = enabled(todayTiles, useMe().features);
  return (
    <>
      <h1 className="ds-visually-hidden">Leads</h1>
      <section aria-labelledby="today-h" className="pulse-stack">
        <h2 id="today-h" className="ds-visually-hidden">
          Today
        </h2>
        <div className="ds-kpis">
          <div className="ds-kpi">
            <span className="ds-kpi__value">{s ? s.newCount : "–"}</span>
            <span className="ds-kpi__label">New leads</span>
          </div>
          <div className={`ds-kpi${s && s.overdueCount > 0 ? " ds-kpi--alert" : ""}`}>
            <span className="ds-kpi__value">{s ? s.overdueCount : "–"}</span>
            <span className="ds-kpi__label">Waiting over 24 h</span>
          </div>
          <div className="ds-kpi">
            <span className="ds-kpi__value">{s ? formatMoney(s.pipelineValue) : "–"}</span>
            <span className="ds-kpi__label">Open pipeline ({s ? s.openCount : 0} leads)</span>
          </div>
          {tiles.map((t) => (
            <t.component key={t.feature} />
          ))}
        </div>
      </section>

      <section aria-labelledby="leads-h" className="pulse-stack">
        <h2 id="leads-h" className="ds-visually-hidden">
          {heading}
        </h2>
        <div className="pulse-toolbar">
          <div className="ds-segmented" role="group" aria-label="Show">
            {INBOX_VIEWS.map((v) => (
              <button key={v} type="button" aria-pressed={v === view} onClick={() => setParams({ view: v === "todo" ? null : v })}>
                {VIEW_LABEL[v]}
              </button>
            ))}
          </div>
          <label className="ds-search">
            <span className="ds-visually-hidden">Search leads</span>
            <input
              ref={searchRef}
              type="search"
              placeholder="Search name, suburb, project"
              value={draft}
              aria-keyshortcuts="/"
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") e.currentTarget.blur();
              }}
            />
            <kbd className="ds-kbd" aria-hidden="true">
              /
            </kbd>
          </label>
        </div>

        {list.error && !list.data ? (
          <div className="ds-alert ds-alert--danger" role="alert">
            Couldn't load leads.{" "}
            <button type="button" className="ds-action" onClick={list.reload}>
              Try again
            </button>
          </div>
        ) : null}

        <p className="ds-visually-hidden" aria-live="polite">
          {list.loading ? "Loading leads" : `${items.length}${nextCursor ? "+" : ""} ${heading.toLowerCase()}${q ? ` matching ${q}` : ""}`}
        </p>

        {!list.loading && items.length === 0 && !list.error ? (
          <div className="ds-empty">
            <p className="ds-empty__title">{q ? "No matches" : EMPTY[view]}</p>
            {q ? <p>Try a name, a suburb or a project type.</p> : null}
          </div>
        ) : (
          <ul className="ds-leads" ref={listRef} aria-label={heading} aria-busy={list.loading}>
            {items.map((lead, i) => (
              <LeadCard
                key={lead.id}
                lead={lead}
                selected={i === selected}
                busy={busy === lead.id}
                onSelect={() => setSelected(i)}
                onOpen={() => setParams({ lead: lead.id })}
                onStatus={(st) => void setStatus(lead, st)}
              />
            ))}
          </ul>
        )}
        {nextCursor ? (
          <button type="button" className="ds-button ds-button--soft" onClick={() => void loadMore()}>
            Show more
          </button>
        ) : null}
      </section>

      <p className="pulse-keys" aria-hidden="true">
        <span>
          <kbd className="ds-kbd">J</kbd> <kbd className="ds-kbd">K</kbd> move
        </span>
        <span>
          <kbd className="ds-kbd">Enter</kbd> open
        </span>
        <span>
          <kbd className="ds-kbd">C</kbd> contacted
        </span>
        <span>
          <kbd className="ds-kbd">Q</kbd> quoted
        </span>
        <span>
          <kbd className="ds-kbd">W</kbd> won
        </span>
        <span>
          <kbd className="ds-kbd">S</kbd> sales pitch
        </span>
        <span>
          <kbd className="ds-kbd">/</kbd> search
        </span>
      </p>

      {openId ? (
        <LeadDetail
          id={openId}
          onClose={() => setParams({ lead: null })}
          onChanged={() => {
            list.reload();
            summary.reload();
          }}
        />
      ) : null}
    </>
  );
}
