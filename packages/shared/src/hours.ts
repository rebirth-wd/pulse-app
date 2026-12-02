/**
 * Opening hours (D73): what the dashboard's hours editor produces for an `hours` field. A week of opening and
 * closing times, plus dated exceptions such as a public holiday or a short day before Christmas. Times are the
 * business's own local time, as "HH:MM" on a 24-hour clock; dates are "YYYY-MM-DD".
 */

export const HOURS_DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type HoursDay = (typeof HOURS_DAYS)[number];
export const HOURS_DAY_NAMES: Record<HoursDay, string> = { mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday" };

export type HoursSpan = { open: string; close: string };
/** A date that differs from the usual week. Without `open` and `close` the business is closed that day. */
export type HoursException = { date: string; label?: string; open?: string; close?: string };
export type HoursValue = {
  /** `null`: closed that day. */
  week: Record<HoursDay, HoursSpan | null>;
  exceptions: HoursException[];
};

/** The most dated exceptions an hours field keeps. */
export const HOURS_MAX_EXCEPTIONS = 40;

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);

export const isHoursValue = (v: unknown): v is HoursValue =>
  typeof v === "object" && v !== null && typeof (v as { week?: unknown }).week === "object" && (v as { week?: unknown }).week !== null && Array.isArray((v as { exceptions?: unknown }).exceptions);

function span(open: unknown, close: unknown, what: string): HoursSpan | string {
  if (typeof open !== "string" || typeof close !== "string" || !TIME.test(open) || !TIME.test(close)) return `Enter an opening and a closing time for ${what}.`;
  if (close <= open) return `On ${what} the closing time must be after the opening time.`;
  return { open, close };
}

/**
 * Checks what the hours editor sent. Returns the cleaned value (`null` when every day is closed and there are no
 * exceptions, which is the same as not filling it in) or a message for the owner. Exceptions come back in date
 * order.
 */
export function checkHours(raw: unknown): { hours: HoursValue | null } | { problem: string } {
  if (!isHoursValue(raw)) return { problem: "Set the opening hours." };
  const week = {} as Record<HoursDay, HoursSpan | null>;
  for (const day of HOURS_DAYS) {
    const d = (raw.week as Record<string, unknown>)[day];
    if (d === null || d === undefined) {
      week[day] = null;
      continue;
    }
    if (typeof d !== "object") return { problem: "Set the opening hours." };
    const s = span((d as { open?: unknown }).open, (d as { close?: unknown }).close, HOURS_DAY_NAMES[day]);
    if (typeof s === "string") return { problem: s };
    week[day] = s;
  }
  if (raw.exceptions.length > HOURS_MAX_EXCEPTIONS) return { problem: `Keep it to ${HOURS_MAX_EXCEPTIONS} special dates. Remove the ones that have passed.` };
  const exceptions: HoursException[] = [];
  const seen = new Set<string>();
  for (const e of raw.exceptions as unknown[]) {
    if (typeof e !== "object" || e === null) return { problem: "Set the opening hours." };
    const x = e as { date?: unknown; label?: unknown; open?: unknown; close?: unknown };
    if (typeof x.date !== "string" || !isDate(x.date)) return { problem: "Choose a date for each special date." };
    if (seen.has(x.date)) return { problem: `${x.date} is listed twice. Keep one.` };
    seen.add(x.date);
    const label = typeof x.label === "string" ? x.label.trim() : "";
    if (label.length > 60) return { problem: "Keep each special date's name under 60 characters." };
    const out: HoursException = { date: x.date, ...(label ? { label } : {}) };
    const has = (v: unknown) => v !== undefined && v !== null && v !== "";
    if (has(x.open) || has(x.close)) {
      const s = span(x.open, x.close, x.date);
      if (typeof s === "string") return { problem: s };
      out.open = s.open;
      out.close = s.close;
    }
    exceptions.push(out);
  }
  exceptions.sort((a, b) => (a.date < b.date ? -1 : 1));
  const any = HOURS_DAYS.some((d) => week[d]) || exceptions.length > 0;
  return { hours: any ? { week, exceptions } : null };
}

/** "08:30" as "8:30 am", "17:00" as "5 pm". */
export function clockTime(time: string): string {
  const [h, m] = time.split(":").map(Number) as [number, number];
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "am" : "pm"}`;
}

/**
 * The week in as few lines as it takes: days in a row with the same hours share a line.
 * `[{ days: "Monday to Friday", hours: "8:30 am to 5 pm" }, { days: "Saturday and Sunday", hours: "Closed" }]`
 */
export function hoursLines(value: HoursValue): Array<{ days: string; hours: string; from: HoursDay; to: HoursDay; span: HoursSpan | null }> {
  const lines: Array<{ days: string; hours: string; from: HoursDay; to: HoursDay; span: HoursSpan | null }> = [];
  const same = (a: HoursSpan | null, b: HoursSpan | null) => (a === null || b === null ? a === b : a.open === b.open && a.close === b.close);
  let start = 0;
  for (let i = 1; i <= HOURS_DAYS.length; i++) {
    const first = value.week[HOURS_DAYS[start]!] ?? null;
    if (i < HOURS_DAYS.length && same(first, value.week[HOURS_DAYS[i]!] ?? null)) continue;
    const from = HOURS_DAYS[start]!;
    const to = HOURS_DAYS[i - 1]!;
    const count = i - start;
    const days = count === 1 ? HOURS_DAY_NAMES[from] : `${HOURS_DAY_NAMES[from]} ${count === 2 ? "and" : "to"} ${HOURS_DAY_NAMES[to]}`;
    lines.push({ days, hours: first ? `${clockTime(first.open)} to ${clockTime(first.close)}` : "Closed", from, to, span: first });
    start = i;
  }
  return lines;
}
