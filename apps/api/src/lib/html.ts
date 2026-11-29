/** Escapes text for HTML element content and double-quoted attributes. */
export function esc(v: unknown): string {
  return String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export const money = (n: number) => "$" + Math.round(n).toLocaleString("en-AU");
