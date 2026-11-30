const money = new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD", maximumFractionDigits: 0 });

export const formatMoney = (n: number) => money.format(n);

/** "$35k to $90k" style range. */
export function formatRange(r: { min: number; max: number }): string {
  const k = (n: number) => (n >= 1000 ? `$${Math.round(n / 1000)}k` : `$${n}`);
  return `${k(r.min)} to ${k(r.max)}`;
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts.length > 1 ? (parts.at(-1)?.[0] ?? "") : "")).toUpperCase();
}

/** "just now", "5 min ago", "3 h ago", "2 days ago", then a date. */
export function timeAgo(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d < 14) return `${d} day${d === 1 ? "" : "s"} ago`;
  return new Date(iso).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" });
}

export const formatDateTime = (iso: string) =>
  new Date(iso).toLocaleString("en-AU", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });

/** Parses "$48,000", "48000" or "48k" into whole dollars. Empty -> null. Invalid -> undefined. */
export function parseDollars(input: string): number | null | undefined {
  const v = input.trim().toLowerCase().replace(/[$,\s]/g, "");
  if (!v) return null;
  const m = /^(\d+(?:\.\d+)?)(k)?$/.exec(v);
  if (!m) return undefined;
  const n = Math.round(Number(m[1]) * (m[2] ? 1000 : 1));
  return Number.isSafeInteger(n) ? n : undefined;
}

/** A length of time in plain words: "under a minute", "12 min", "3 h 20 min", "2 days". */
export function formatDuration(seconds: number): string {
  if (seconds < 60) return "under a minute";
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${mins} min`;
  const hours = Math.floor(mins / 60);
  if (hours < 48) return mins % 60 ? `${hours} h ${mins % 60} min` : `${hours} h`;
  const days = Math.round(hours / 24);
  return `${days} days`;
}
