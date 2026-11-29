import { useState } from "react";
import { useAsync, useExtraClients } from "../../lib/api";
import { formatMoney } from "../../lib/format";
import "./attribution.css";

const RANGES = [30, 90, 365] as const;

/** Sources page: where enquiries came from, and which sources turned into won jobs. */
export function Sources() {
  const { features } = useExtraClients();
  const [days, setDays] = useState<(typeof RANGES)[number]>(90);
  const report = useAsync(() => features.sources(days), [days]);
  const r = report.data;
  return (
    <section aria-labelledby="sources-h" className="pulse-stack" data-feature="attribution">
      <h1 id="sources-h" className="ds-heading">
        Where your enquiries come from
      </h1>
      <div className="ds-segmented" role="group" aria-label="Period">
        {RANGES.map((d) => (
          <button key={d} type="button" aria-pressed={d === days} onClick={() => setDays(d)}>
            {d === 365 ? "Last 12 months" : `Last ${d} days`}
          </button>
        ))}
      </div>
      {report.error ? (
        <p className="ds-alert ds-alert--danger" role="alert">
          Couldn't load your sources. Try again.
        </p>
      ) : null}
      {report.loading && !r ? <p role="status">Loading…</p> : null}
      {r && r.total === 0 ? <p className="ds-empty">No enquiries in this period yet.</p> : null}
      {r && r.total > 0 ? (
        <div className="pulse-table-wrap" tabIndex={0} role="region" aria-labelledby="sources-h">
          <table className="pulse-table">
            <caption className="ds-visually-hidden">
              Enquiries by source, last {r.days} days. {r.total} in total.
            </caption>
            <thead>
              <tr>
                <th scope="col">Source</th>
                <th scope="col" className="pulse-num">
                  Enquiries
                </th>
                <th scope="col" className="pulse-num">
                  Share
                </th>
                <th scope="col" className="pulse-num">
                  Jobs won
                </th>
                <th scope="col" className="pulse-num">
                  Won value
                </th>
              </tr>
            </thead>
            <tbody>
              {r.sources.map((s) => (
                <tr key={`${s.source}|${s.medium}`}>
                  <th scope="row">{s.label}</th>
                  <td className="pulse-num">{s.enquiries}</td>
                  <td className="pulse-num">{Math.round((s.enquiries / r.total) * 100)}%</td>
                  <td className="pulse-num">{s.won}</td>
                  <td className="pulse-num">{s.wonValue ? formatMoney(s.wonValue) : "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <p className="ds-hint">Jobs won counts leads you have marked as won. Set a job value on a lead to see it here. You also get this as an email at the start of each month.</p>
    </section>
  );
}
