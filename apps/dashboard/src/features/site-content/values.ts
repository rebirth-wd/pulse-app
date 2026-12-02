/**
 * Between what a form holds and what the API stores (D67). A form keeps text as typed; the API takes typed values
 * (a number, cents, yes/no, an image with its description).
 */
import type { FieldValue, FieldValues, ImageValue, SiteField } from "@rebirth-wd/shared";
import { parsePrice, priceInput } from "../content/price";

/** What an input holds while the owner is typing. */
export type Draft = string | boolean | ImageValue;
export type Drafts = Record<string, Draft>;

export function toDraft(field: SiteField, value: FieldValue | undefined): Draft {
  if (field.type === "boolean") return value === true;
  if (field.type === "image") return value && typeof value === "object" ? { url: value.url, alt: value.alt } : { url: "", alt: "" };
  if (field.type === "price") return priceInput(typeof value === "number" ? value : null);
  return value === null || value === undefined ? "" : String(value);
}

export const toDrafts = (fields: readonly SiteField[], values: FieldValues | undefined): Drafts => Object.fromEntries(fields.map((f) => [f.key, toDraft(f, values?.[f.key])]));

/**
 * The values to send, or a message per field for what only the browser can tell (text that is not a number).
 * Everything else is checked by the API against the site's config.
 */
export function fromDrafts(fields: readonly SiteField[], drafts: Drafts): { values: FieldValues; problems: Record<string, string> } {
  const values: FieldValues = {};
  const problems: Record<string, string> = {};
  for (const f of fields) {
    const d = drafts[f.key];
    if (f.type === "boolean") values[f.key] = d === true;
    else if (f.type === "image") {
      const img = typeof d === "object" ? d : { url: "", alt: "" };
      values[f.key] = img.url.trim() ? { url: img.url.trim(), alt: img.alt.trim() } : null;
    } else if (f.type === "price") {
      const cents = parsePrice(typeof d === "string" ? d : "");
      if (cents === undefined) problems[f.key] = "Enter a price like 45 or 45.50, or leave it empty.";
      else values[f.key] = cents;
    } else if (f.type === "number") {
      const text = typeof d === "string" ? d.trim().replace(/,/g, "") : "";
      if (!text) values[f.key] = null;
      else if (!/^-?\d+(\.\d+)?$/.test(text)) problems[f.key] = "Enter a number.";
      else values[f.key] = Number(text);
    } else values[f.key] = typeof d === "string" && d !== "" ? d : null;
  }
  return { values, problems };
}

/** A one-line reading of a value, for lists. */
export function preview(value: FieldValue | undefined): string {
  if (value === null || value === undefined || typeof value === "object") return "";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return String(value);
}
