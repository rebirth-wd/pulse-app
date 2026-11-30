/**
 * Business time for reports and daily jobs: Australia/Brisbane, UTC+10 all year (Queensland has no daylight
 * saving), so plain arithmetic is exact and no Intl work is spent in the 10 ms CPU budget.
 */
const OFFSET_MS = 10 * 3600_000;

export interface LocalTime {
  year: number;
  /** 1-12 */
  month: number;
  day: number;
  hour: number;
  minute: number;
}

export function brisbane(now: Date): LocalTime {
  const d = new Date(now.getTime() + OFFSET_MS);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), hour: d.getUTCHours(), minute: d.getUTCMinutes() };
}

const pad = (n: number) => String(n).padStart(2, "0");
export const periodOf = (year: number, month: number) => `${year}-${pad(month)}`;

/** The month before the one `now` falls in, as YYYY-MM. */
export function previousPeriod(now: Date): string {
  const { year, month } = brisbane(now);
  return month === 1 ? periodOf(year - 1, 12) : periodOf(year, month - 1);
}
export const currentPeriod = (now: Date) => periodOf(brisbane(now).year, brisbane(now).month);

/** [from, to) of a YYYY-MM period in Brisbane time, as instants. */
export function periodRange(period: string): { from: Date; to: Date } {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(period);
  if (!m) throw new Error(`invalid period ${period}`);
  const y = Number(m[1]);
  const mo = Number(m[2]);
  return { from: new Date(Date.UTC(y, mo - 1, 1) - OFFSET_MS), to: new Date(Date.UTC(y, mo, 1) - OFFSET_MS) };
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const periodLabel = (period: string) => `${MONTHS[Number(period.slice(5)) - 1]} ${period.slice(0, 4)}`;

/** "4 min", "2 h 10 min", "3 days". For response times in emails. */
export function duration(seconds: number): string {
  if (seconds < 90) return "about a minute";
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${mins} min`;
  const hours = Math.floor(mins / 60);
  if (hours < 48) return mins % 60 ? `${hours} h ${mins % 60} min` : `${hours} h`;
  return `${Math.round(hours / 24)} days`;
}
