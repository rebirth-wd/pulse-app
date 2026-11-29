/** Calendar-day helpers. Days are YYYY-MM-DD strings in a website's own time zone. */

const format = (tz: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });

function wallClock(at: number, tz: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of format(tz).formatToParts(new Date(at))) if (p.type !== "literal") out[p.type] = Number(p.value);
  return out;
}

/** Today's date in `tz`. */
export function todayIn(tz: string, now = Date.now()): string {
  const p = wallClock(now, tz);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** Milliseconds `tz` is ahead of UTC at instant `at`. */
function offsetAt(at: number, tz: string): number {
  const p = wallClock(at, tz);
  return Date.UTC(p.year!, p.month! - 1, p.day, p.hour, p.minute, p.second) - Math.floor(at / 1000) * 1000;
}

/** The UTC instant at which `date` starts in `tz` (daylight saving aware). */
export function startOfDay(date: string, tz: string): Date {
  const local = Date.parse(`${date}T00:00:00Z`);
  const guess = local - offsetAt(local, tz);
  return new Date(local - offsetAt(guess, tz));
}

/** Every day from `from` to `to`, inclusive, oldest first. */
export function eachDay(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to && out.length < 400; d = addDays(d, 1)) out.push(d);
  return out;
}
