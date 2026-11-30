import type { ProblemReport } from "@rebirth-wd/shared";
import { useState } from "react";
import { useAsync, useExtraClients } from "../../lib/api";
import { timeAgo } from "../../lib/format";
import { useToast } from "../../lib/toast";

/** Operator console: what businesses sent through "Report a problem" (D57). Open reports first. */
export function ProblemReports({ onChanged }: { onChanged(): void }) {
  const { support } = useExtraClients();
  const reports = useAsync(() => support.problemReports(), []);
  const open = reports.data?.items.filter((r) => r.status === "open") ?? [];
  const resolved = reports.data?.items.filter((r) => r.status === "resolved") ?? [];
  const done = () => {
    reports.reload();
    onChanged();
  };
  return (
    <section aria-labelledby="problems-h" className="pulse-stack">
      <h2 id="problems-h" className="ds-heading">
        Problem reports{reports.data && reports.data.open > 0 ? ` (${reports.data.open})` : ""}
      </h2>
      {reports.error ? (
        <p className="ds-alert ds-alert--danger" role="alert">
          Couldn't load the problem reports.
        </p>
      ) : null}
      {reports.data && open.length === 0 ? <p>No open reports. When someone presses "Report a problem" in their dashboard, it shows up here.</p> : null}
      <ul className="ds-leads">
        {open.map((r) => (
          <ReportRow key={r.id} report={r} onDone={done} />
        ))}
      </ul>
      {resolved.length > 0 ? (
        <details>
          <summary>Resolved ({resolved.length})</summary>
          <ul className="ds-leads">
            {resolved.map((r) => (
              <ReportRow key={r.id} report={r} onDone={done} />
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}

function ReportRow({ report: r, onDone }: { report: ProblemReport; onDone(): void }) {
  const { support } = useExtraClients();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const isOpen = r.status === "open";
  async function toggle() {
    setBusy(true);
    try {
      await support.resolveProblemReport(r.id, isOpen);
      toast(isOpen ? `Resolved the report from ${r.tenantName}` : `Reopened the report from ${r.tenantName}`);
      onDone();
    } catch {
      toast("Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <li className="ds-card pulse-stack" data-problem-report={r.status}>
      <div className="pulse-row">
        <strong className="pulse-grow">{r.tenantName}</strong>
        <button type="button" className="ds-action" disabled={busy} onClick={toggle} aria-label={`${isOpen ? "Resolve" : "Reopen"} the report from ${r.tenantName}`}>
          {isOpen ? "Resolve" : "Reopen"}
        </button>
      </div>
      <p style={{ margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{r.message}</p>
      <span className="ds-lead__meta">
        sent <time dateTime={r.createdAt}>{timeAgo(r.createdAt)}</time> from <code>{r.page}</code> · <code>{r.userId}</code>
      </span>
    </li>
  );
}
