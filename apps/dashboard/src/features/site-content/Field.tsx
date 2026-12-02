import { isHoursValue, isRichTextDoc, type SiteField } from "@rebirth-wd/shared";
import { lazy, Suspense } from "react";
import { emptyHours, Hours } from "./Hours";
import { UploadButton } from "./uploads";
import type { Draft } from "./values";

// The text editor is a large library: it is fetched only when a form has a richtext field.
const RichText = lazy(() => import("./RichText"));

const INPUT: Partial<Record<SiteField["type"], { type: string; inputMode?: "decimal" | "tel" | "email" | "url"; max: number; placeholder?: string }>> = {
  text: { type: "text", max: 200 },
  slug: { type: "text", max: 80 },
  url: { type: "url", inputMode: "url", max: 600, placeholder: "https://" },
  phone: { type: "tel", inputMode: "tel", max: 40 },
  email: { type: "email", inputMode: "email", max: 200 },
  number: { type: "text", inputMode: "decimal", max: 20 },
  price: { type: "text", inputMode: "decimal", max: 12 },
  date: { type: "date", max: 10 },
};

/**
 * One field of a site's config, drawn by its type (D67). The site decides which fields exist; this decides only
 * how each type looks. A new type is a case here and in `checkOne()` in @rebirth-wd/shared.
 */
export function Field({ id, field, value, error, onChange }: { id: string; field: SiteField; value: Draft; error: string | undefined; onChange(value: Draft): void }) {
  const hint = field.help ?? (field.type === "markdown" ? "Leave a blank line between paragraphs. **Bold** and [links](https://example.com) work." : field.type === "price" ? "In dollars, like 45 or 45.50." : field.type === "slug" ? "The last part of the page's web address, like our-new-showroom. Leave it empty and it is made from the title." : undefined);
  const described = [error ? `${id}-err` : "", hint ? `${id}-hint` : ""].filter(Boolean).join(" ");
  const aria = { ...(error ? { "aria-invalid": true } : {}), ...(described ? { "aria-describedby": described } : {}) };
  const label = `${field.label}${field.required || field.type === "boolean" ? "" : " (optional)"}`;
  const notes = (
    <>
      {hint ? (
        <span className="ds-hint" id={`${id}-hint`}>
          {hint}
        </span>
      ) : null}
      {error ? (
        <span className="ds-error" id={`${id}-err`}>
          {error}
        </span>
      ) : null}
    </>
  );

  if (field.type === "boolean")
    return (
      <div className="ds-field">
        <div className="ds-check">
          <input type="checkbox" id={id} checked={value === true} onChange={(e) => onChange(e.target.checked)} {...aria} />
          <label htmlFor={id}>{field.label}</label>
        </div>
        {notes}
      </div>
    );

  if (field.type === "richtext") {
    const doc = isRichTextDoc(value) ? value : null;
    return (
      <div className="ds-field">
        <span className="ds-label" id={`${id}-label`}>
          {label}
        </span>
        <Suspense fallback={<p role="status">Loading the editor…</p>}>
          <RichText id={id} labelId={`${id}-label`} value={doc} invalid={!!error} describedBy={described || undefined} onChange={onChange} />
        </Suspense>
        {notes}
      </div>
    );
  }

  if (field.type === "hours")
    return (
      <fieldset className="ds-fieldset pulse-stack" {...(described ? { "aria-describedby": described } : {})}>
        <legend className="ds-label">{label}</legend>
        <Hours id={id} value={isHoursValue(value) ? value : emptyHours()} onChange={onChange} />
        {notes}
      </fieldset>
    );

  if (field.type === "image") {
    const img = typeof value === "object" && "url" in value ? value : { url: "", alt: "" };
    return (
      <fieldset className="ds-fieldset pulse-stack" {...(described ? { "aria-describedby": described } : {})}>
        <legend className="ds-label">{label}</legend>
        {/^https:\/\/\S+$/.test(img.url.trim()) ? <img className="pulse-content__preview" src={img.url.trim()} alt="" /> : null}
        <UploadButton id={`${id}-file`} label={img.url ? "Upload a different image" : "Upload an image"} onUploaded={(url) => onChange({ ...img, url })} />
        <div className="pulse-content__pair">
          <div className="ds-field">
            <label className="ds-label" htmlFor={`${id}-url`}>
              Image web address
            </label>
            <input className="ds-input" id={`${id}-url`} type="url" inputMode="url" maxLength={600} placeholder="https://" value={img.url} onChange={(e) => onChange({ ...img, url: e.target.value })} {...(error ? { "aria-invalid": true } : {})} />
          </div>
          <div className="ds-field">
            <label className="ds-label" htmlFor={`${id}-alt`}>
              Describe the image
            </label>
            <input className="ds-input" id={`${id}-alt`} maxLength={200} value={img.alt} onChange={(e) => onChange({ ...img, alt: e.target.value })} aria-describedby={`${id}-alt-hint`} />
            <span className="ds-hint" id={`${id}-alt-hint`}>
              A few words for people who can't see it, and for search engines.
            </span>
          </div>
        </div>
        {notes}
      </fieldset>
    );
  }

  const text = typeof value === "string" ? value : "";
  const input = INPUT[field.type];
  return (
    <div className="ds-field">
      <label className="ds-label" htmlFor={id}>
        {label}
      </label>
      {field.type === "select" ? (
        <select className="ds-input" id={id} value={text} onChange={(e) => onChange(e.target.value)} {...aria}>
          <option value="">{field.required ? "Choose one" : "None"}</option>
          {field.options?.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      ) : field.type === "longtext" || field.type === "markdown" ? (
        <textarea className="ds-input" id={id} rows={field.type === "markdown" ? 12 : 4} maxLength={field.max ?? (field.type === "markdown" ? 20000 : 2000)} value={text} onChange={(e) => onChange(e.target.value)} {...aria} />
      ) : (
        <input
          className="ds-input"
          id={id}
          type={input?.type ?? "text"}
          {...(input?.inputMode ? { inputMode: input.inputMode } : {})}
          {...(input?.placeholder ? { placeholder: input.placeholder } : {})}
          maxLength={Math.min(field.max ?? Infinity, input?.max ?? 200)}
          value={text}
          onChange={(e) => onChange(e.target.value)}
          {...aria}
        />
      )}
      {notes}
    </div>
  );
}
