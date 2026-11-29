/** Pure helpers for the analytics page. */

/** A round number at or above `max` for the top of the chart, and three evenly spaced lines below it. */
export function axisTop(max: number): number {
  if (max <= 4) return 4;
  const step = 10 ** Math.floor(Math.log10(max / 4));
  for (const m of [1, 2, 2.5, 5, 10, 20, 25, 50]) if (step * m * 4 >= max) return step * m * 4;
  return max;
}

/** "Up 12%" / "Down 3%" / "No change" against the period before. Null when there is nothing to compare with. */
export function change(now: number, before: number | null | undefined): { text: string; direction: "up" | "down" | "flat" } | null {
  if (before === null || before === undefined) return null;
  if (before === 0) return now === 0 ? { text: "No change", direction: "flat" } : null;
  const pct = Math.round(((now - before) / before) * 100);
  if (pct === 0) return { text: "No change", direction: "flat" };
  return pct > 0 ? { text: `Up ${pct}%`, direction: "up" } : { text: `Down ${-pct}%`, direction: "down" };
}

const short = new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "short", timeZone: "UTC" });
const long = new Intl.DateTimeFormat("en-AU", { weekday: "short", day: "numeric", month: "long", timeZone: "UTC" });
/** Formats a YYYY-MM-DD day as written, whatever the viewer's own time zone. */
export const dayLabel = (date: string, style: "short" | "long" = "short") => (style === "short" ? short : long).format(new Date(`${date}T00:00:00Z`));

export const number = (n: number) => n.toLocaleString("en-AU");
