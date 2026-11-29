import type { AnalyticsReport } from "@rebirth-wd/shared";
import { useState, type KeyboardEvent } from "react";
import { axisTop, dayLabel, number } from "./math";

type Day = AnalyticsReport["series"][number];
export type Metric = "visitors" | "pageviews";
export const METRIC_LABEL: Record<Metric, string> = { visitors: "Visitors", pageviews: "Page views" };

/**
 * One bar per day for one measure (single series, so no legend: the heading names it). Days not pulled yet are
 * drawn as an outlined gap, never as zero. Hover, tap or the arrow keys read out a day; the table below carries
 * the same numbers for screen readers.
 */
export function DailyChart({ series, metric }: { series: Day[]; metric: Metric }) {
  const [active, setActive] = useState<number | null>(null);
  const top = axisTop(Math.max(0, ...series.map((d) => d[metric])));
  const day = active === null ? undefined : series[active];
  const label = METRIC_LABEL[metric].toLowerCase();
  const onKey = (e: KeyboardEvent) => {
    const move = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : e.key === "Home" ? -Infinity : e.key === "End" ? Infinity : 0;
    if (!move) return;
    e.preventDefault();
    setActive((a) => Math.max(0, Math.min(series.length - 1, (a ?? (move > 0 ? -1 : series.length)) + move)));
  };
  return (
    <div className="pulse-chart">
      <p className="pulse-chart__readout" aria-live="polite">
        {day ? (
          <>
            <strong>{day.synced ? number(day[metric]) : "Not collected yet"}</strong> {day.synced ? label : ""} <span>{dayLabel(day.date, "long")}</span>
          </>
        ) : (
          <span>Point at a day, or use the arrow keys, to see its number.</span>
        )}
      </p>
      <div className="pulse-chart__frame">
        <div className="pulse-chart__axis" aria-hidden="true">
          {[1, 0.75, 0.5, 0.25, 0].map((f) => (
            <span key={f}>{number(top * f)}</span>
          ))}
        </div>
        <div
          className="pulse-chart__plot"
          role="group"
          tabIndex={0}
          aria-label={`${METRIC_LABEL[metric]} per day, ${dayLabel(series[0]!.date)} to ${dayLabel(series.at(-1)!.date)}. Use the left and right arrow keys to read each day.`}
          onKeyDown={onKey}
          onBlur={() => setActive(null)}
          onPointerLeave={() => setActive(null)}
          data-dense={series.length > 31 ? "" : undefined}
        >
          {series.map((d, i) => (
            <div key={d.date} className="pulse-chart__col" data-active={i === active ? "" : undefined} onPointerEnter={() => setActive(i)} onPointerDown={() => setActive(i)}>
              {d.synced ? <span className="pulse-chart__bar" style={{ blockSize: `${(d[metric] / top) * 100}%` }} /> : <span className="pulse-chart__gap" />}
            </div>
          ))}
        </div>
      </div>
      <div className="pulse-chart__dates" aria-hidden="true">
        <span>{dayLabel(series[0]!.date)}</span>
        <span>{dayLabel(series[Math.floor((series.length - 1) / 2)]!.date)}</span>
        <span>{dayLabel(series.at(-1)!.date)}</span>
      </div>
      {series.some((d) => !d.synced) ? (
        <p className="ds-hint pulse-chart__key">
          <span className="pulse-chart__gap" aria-hidden="true" /> Outlined days haven't been collected yet. History fills in over the next few hours.
        </p>
      ) : null}
      <details className="pulse-chart__table">
        <summary>Show these numbers as a table</summary>
        <table>
          <thead>
            <tr>
              <th scope="col">Day</th>
              <th scope="col">Visitors</th>
              <th scope="col">Page views</th>
            </tr>
          </thead>
          <tbody>
            {series.map((d) => (
              <tr key={d.date}>
                <th scope="row">{dayLabel(d.date, "long")}</th>
                <td>{d.synced ? number(d.visitors) : "Not collected yet"}</td>
                <td>{d.synced ? number(d.pageviews) : "Not collected yet"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

/** A ranked list with a bar behind each row, scaled to the largest value. */
export function TopList({ title, unit, items, empty }: { title: string; unit: string; items: { label: string; value: number }[]; empty: string }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <section className="ds-card pulse-top">
      <h3 className="pulse-top__title">{title}</h3>
      {items.length === 0 ? (
        <p className="ds-hint">{empty}</p>
      ) : (
        <ol className="pulse-top__list" aria-label={`${title}, by ${unit}`}>
          {items.map((i) => (
            <li key={i.label}>
              <span className="pulse-top__bar" style={{ inlineSize: `${(i.value / max) * 100}%` }} aria-hidden="true" />
              <span className="pulse-top__label" title={i.label}>
                {i.label}
              </span>
              <span className="pulse-top__value">
                {number(i.value)} <span className="ds-visually-hidden">{unit}</span>
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
