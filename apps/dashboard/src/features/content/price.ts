/** "45", "$45.50", "1,200" -> cents. Empty -> null (no price). Anything else -> undefined. */
export function parsePrice(input: string): number | null | undefined {
  const v = input.trim().replace(/[$,\s]/g, "");
  if (!v) return null;
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(v)) return undefined;
  return Math.round(Number(v) * 100);
}

const aud = new Intl.NumberFormat("en-AU", { style: "currency", currency: "AUD" });
export const formatPrice = (cents: number) => aud.format(cents / 100).replace(/\.00$/, "");
/** The text to put back in the price box when editing. */
export const priceInput = (cents: number | null) => (cents === null ? "" : (cents / 100).toFixed(2).replace(/\.00$/, ""));
