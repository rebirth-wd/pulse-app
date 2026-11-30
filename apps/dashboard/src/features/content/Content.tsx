import { CONTENT_IMAGE_TYPES, CONTENT_KIND_LABELS, CONTENT_KINDS, PulseApiError, type ContentItem, type ContentKind, type ContentList, type ContentUpdate } from "@rebirth-wd/shared";
import { useId, useRef, useState, type FormEvent } from "react";
import { CopyCode } from "../../lib/CopyCode";
import { API_BASE } from "../../lib/api-base";
import { useApi, useAsync, useMe } from "../../lib/api";
import { useLocation, useSetParams } from "../../lib/router";
import { useToast } from "../../lib/toast";
import { AiDraft } from "../ai/AiDraft";
import { formatPrice, parsePrice, priceInput } from "./price";
import "./content.css";

const ADD_LABEL: Record<ContentKind, string> = { gallery: "Add a photo", product: "Add a product", post: "Write a post" };
const EMPTY: Record<ContentKind, string> = {
  gallery: "No photos yet. Add your first one and publish it when you're happy.",
  product: "No products yet. Add what you sell, with a price if you like.",
  post: "No posts yet. Write a short update: opening hours, a finished job, a new menu.",
};
const UPLOAD_ERRORS: Record<string, string> = {
  too_large: "That image is over 5 MB. Choose a smaller one.",
  not_an_image: "That file isn't a JPEG, PNG, WebP or AVIF image.",
  uploads_off: "Image uploads aren't switched on yet. Paste the image's web address instead.",
};

/** Site content (D38): the business edits its gallery, products and blog; the website shows what is published. */
export function Content() {
  const api = useApi();
  const me = useMe();
  const { params } = useLocation();
  const setParams = useSetParams();
  const kind: ContentKind = (CONTENT_KINDS as readonly string[]).includes(params.get("kind") ?? "") ? (params.get("kind") as ContentKind) : "gallery";
  const editing = params.get("edit");
  const list = useAsync(() => api.listContent(kind), [kind]);
  const data = list.data;
  const item = editing && editing !== "new" ? data?.items.find((i) => i.id === editing) : undefined;
  const close = (reload = false) => {
    setParams({ edit: null });
    if (reload) list.reload();
  };

  return (
    <div className="pulse-content">
      <header className="pulse-content__intro">
        <h1 className="ds-heading">Content</h1>
        <p>The photos, products and posts on {me.tenant.name}'s website. Nothing shows on the website until you publish it.</p>
      </header>
      <div className="pulse-toolbar">
        <div className="ds-segmented" role="group" aria-label="Kind of content">
          {CONTENT_KINDS.map((k) => (
            <button key={k} type="button" aria-pressed={k === kind} onClick={() => setParams({ kind: k === "gallery" ? null : k, edit: null })}>
              {CONTENT_KIND_LABELS[k].many}
            </button>
          ))}
        </div>
        {!editing && data && data.items.length < data.max ? (
          <button type="button" className="ds-button ds-button--accent" onClick={() => setParams({ edit: "new" })}>
            {ADD_LABEL[kind]}
          </button>
        ) : null}
      </div>

      {list.loading && !data ? <p role="status">Loading…</p> : null}
      {!data && !list.loading ? (
        <div className="ds-empty" role="alert">
          <h2 className="ds-empty__title">We couldn't load your content</h2>
          <button type="button" className="ds-button ds-button--accent" onClick={list.reload}>
            Try again
          </button>
        </div>
      ) : null}
      {data && editing && (editing === "new" || item) ? (
        <Editor key={editing} kind={kind} item={item} uploads={data.uploads} onDone={() => close(true)} onCancel={() => close()} />
      ) : data ? (
        <Items kind={kind} data={data} reload={list.reload} onEdit={(id) => setParams({ edit: id })} />
      ) : null}
      {data && !editing ? <ForDeveloper kind={kind} /> : null}
    </div>
  );
}

function Items({ kind, data, reload, onEdit }: { kind: ContentKind; data: ContentList; reload: () => void; onEdit: (id: string) => void }) {
  const api = useApi();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await action();
      toast(done);
      reload();
    } catch {
      toast("That didn't work. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };
  if (data.items.length === 0) return <p className="ds-empty">{EMPTY[kind]}</p>;
  const ordered = kind !== "post";
  return (
    <ul className="pulse-content__list" aria-label={CONTENT_KIND_LABELS[kind].many}>
      {data.items.map((i, n) => (
        <li key={i.id} className="ds-card pulse-content__item">
          {i.imageUrl ? <img className="pulse-content__thumb" src={i.imageUrl} alt="" loading="lazy" /> : <span className="pulse-content__thumb pulse-content__thumb--none" aria-hidden="true" />}
          <div className="pulse-content__text">
            <p className="pulse-content__title">{i.title}</p>
            <p className="pulse-content__meta">
              <span className={`ds-badge ${i.status === "published" ? "ds-badge--won" : "ds-badge--quoted"}`}>{i.status === "published" ? "Published" : "Draft"}</span>
              {i.priceCents !== null ? <span>{formatPrice(i.priceCents)}</span> : null}
              {i.summary ? <span>{i.summary}</span> : null}
            </p>
          </div>
          <div className="pulse-content__actions">
            {ordered ? (
              <>
                <button type="button" className="ds-button ds-button--ghost pulse-content__icon" disabled={busy || n === 0} aria-label={`Move ${i.title} up`} onClick={() => run(() => api.moveContent(i.id, "up"), `${i.title} moved up`)}>
                  <span aria-hidden="true">↑</span>
                </button>
                <button type="button" className="ds-button ds-button--ghost pulse-content__icon" disabled={busy || n === data.items.length - 1} aria-label={`Move ${i.title} down`} onClick={() => run(() => api.moveContent(i.id, "down"), `${i.title} moved down`)}>
                  <span aria-hidden="true">↓</span>
                </button>
              </>
            ) : null}
            <button
              type="button"
              className="ds-button ds-button--soft"
              disabled={busy}
              aria-label={`${i.status === "published" ? "Unpublish" : "Publish"} ${i.title}`}
              onClick={() => run(() => api.updateContent(i.id, { status: i.status === "published" ? "draft" : "published" }), i.status === "published" ? `${i.title} taken off the website` : `${i.title} published`)}
            >
              {i.status === "published" ? "Unpublish" : "Publish"}
            </button>
            <button type="button" className="ds-button ds-button--soft" aria-label={`Edit ${i.title}`} onClick={() => onEdit(i.id)}>
              Edit
            </button>
          </div>
        </li>
      ))}
    </ul>
  );
}

function Editor({ kind, item, uploads, onDone, onCancel }: { kind: ContentKind; item: ContentItem | undefined; uploads: ContentList["uploads"]; onDone: () => void; onCancel: () => void }) {
  const api = useApi();
  const toast = useToast();
  const id = useId();
  const file = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState(item?.title ?? "");
  const [slug, setSlug] = useState(item?.slug ?? "");
  const [summary, setSummary] = useState(item?.summary ?? "");
  const [body, setBody] = useState(item?.body ?? "");
  const [imageUrl, setImageUrl] = useState(item?.imageUrl ?? "");
  const [imageAlt, setImageAlt] = useState(item?.imageAlt ?? "");
  const [price, setPrice] = useState(priceInput(item?.priceCents ?? null));
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const noun = CONTENT_KIND_LABELS[kind].one.toLowerCase();

  async function upload(f: File | undefined) {
    if (!f) return;
    setBusy("upload");
    setFields((x) => ({ ...x, imageUrl: "" }));
    try {
      const { url } = await api.uploadContentImage(f);
      setImageUrl(url);
      toast("Image uploaded");
    } catch (e) {
      setFields((x) => ({ ...x, imageUrl: (e instanceof PulseApiError && UPLOAD_ERRORS[e.code]) || "The upload didn't work. Check your connection and try again." }));
    } finally {
      setBusy(null);
      if (file.current) file.current.value = "";
    }
  }

  async function save(status: "draft" | "published") {
    const priceCents = kind === "product" ? parsePrice(price) : null;
    if (priceCents === undefined) return setFields({ priceCents: "Enter a price like 45 or 45.50, or leave it empty." });
    setBusy(status);
    setFields({});
    setError(null);
    const values: ContentUpdate = { title: title.trim(), summary: summary.trim(), body, imageUrl: imageUrl.trim() || null, imageAlt: imageAlt.trim(), priceCents, status };
    try {
      if (item) await api.updateContent(item.id, slug.trim() && slug.trim() !== item.slug ? { ...values, slug: slug.trim() } : values);
      else await api.createContent({ kind, ...values, title: values.title ?? "" });
      toast(status === "published" ? `${title.trim()} is on your website` : "Draft saved");
      onDone();
    } catch (e) {
      if (e instanceof PulseApiError && e.code === "validation" && e.fields) setFields(e.fields);
      else setError(e instanceof PulseApiError && e.code === "limit_reached" ? "You've reached the most items Pulse keeps of this kind. Delete one first." : "Couldn't save. Check your connection and try again.");
      setBusy(null);
    }
  }
  async function remove() {
    if (!item || !window.confirm(`Delete "${item.title}"? This can't be undone.`)) return;
    setBusy("delete");
    try {
      await api.deleteContent(item.id);
      toast(`${item.title} deleted`);
      onDone();
    } catch {
      setError("Couldn't delete. Check your connection and try again.");
      setBusy(null);
    }
  }
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void save(item?.status ?? "draft");
  };
  const aria = (name: string, hint?: string) => {
    const ids = [fields[name] ? `${id}-${name}-err` : "", hint ? `${id}-${name}-hint` : ""].filter(Boolean).join(" ");
    return { id: `${id}-${name}`, ...(fields[name] ? { "aria-invalid": true } : {}), ...(ids ? { "aria-describedby": ids } : {}) };
  };
  const err = (name: string) =>
    fields[name] ? (
      <span className="ds-error" id={`${id}-${name}-err`}>
        {fields[name]}
      </span>
    ) : null;

  return (
    <form className="ds-card pulse-content__form" onSubmit={submit} noValidate aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`} className="ds-section__title">
        {item ? `Edit ${noun}` : `New ${noun}`}
      </h2>
      <div className="ds-field">
        <label className="ds-label" htmlFor={`${id}-title`}>
          Title
        </label>
        <input className="ds-input" maxLength={140} required value={title} onChange={(e) => setTitle(e.target.value)} {...aria("title")} />
        {err("title")}
      </div>

      <fieldset className="ds-fieldset pulse-stack">
        <legend className="ds-label">Image{kind === "gallery" ? "" : " (optional)"}</legend>
        {imageUrl ? <img className="pulse-content__preview" src={imageUrl} alt="" /> : null}
        {uploads.enabled ? (
          <div className="pulse-row">
            <input ref={file} id={`${id}-file`} className="ds-visually-hidden" type="file" accept={CONTENT_IMAGE_TYPES.join(",")} onChange={(e) => void upload(e.target.files?.[0])} />
            <button type="button" className="ds-button ds-button--soft" disabled={busy !== null} onClick={() => file.current?.click()}>
              {busy === "upload" ? "Uploading…" : imageUrl ? "Upload a different image" : "Upload an image"}
            </button>
            <span className="ds-hint">JPEG, PNG, WebP or AVIF, up to {Math.round(uploads.maxBytes / 1024 / 1024)} MB.</span>
          </div>
        ) : null}
        <div className="pulse-content__pair">
          <div className="ds-field">
            <label className="ds-label" htmlFor={`${id}-imageUrl`}>
              {uploads.enabled ? "Or paste an image's web address" : "Image web address"}
            </label>
            <input className="ds-input" type="url" inputMode="url" maxLength={600} placeholder="https://" value={imageUrl} onChange={(e) => setImageUrl(e.target.value)} {...aria("imageUrl")} />
            {err("imageUrl")}
          </div>
          <div className="ds-field">
            <label className="ds-label" htmlFor={`${id}-imageAlt`}>
              Describe the image
            </label>
            <input className="ds-input" maxLength={200} value={imageAlt} onChange={(e) => setImageAlt(e.target.value)} {...aria("imageAlt", "x")} />
            <span className="ds-hint" id={`${id}-imageAlt-hint`}>
              A few words for people who can't see it, and for search engines.
            </span>
            {err("imageAlt")}
            <AiDraft
              label="Describe this image with AI"
              useLabel="Use this description"
              needsVision
              rows={2}
              build={() => (/^https:\/\/\S+$/.test(imageUrl.trim()) ? { kind: "alt", imageUrl: imageUrl.trim() } : "Add the image first.")}
              onUse={(t) => setImageAlt(t.slice(0, 200))}
            />
          </div>
        </div>
      </fieldset>

      {kind === "product" ? (
        <div className="ds-field">
          <label className="ds-label" htmlFor={`${id}-priceCents`}>
            Price in dollars (optional)
          </label>
          <input className="ds-input" inputMode="decimal" maxLength={12} value={price} onChange={(e) => setPrice(e.target.value)} {...aria("priceCents")} />
          {err("priceCents")}
        </div>
      ) : null}
      <div className="ds-field">
        <label className="ds-label" htmlFor={`${id}-summary`}>
          {kind === "gallery" ? "Caption (optional)" : "Short summary (optional)"}
        </label>
        <input className="ds-input" maxLength={300} value={summary} onChange={(e) => setSummary(e.target.value)} {...aria("summary")} />
        {err("summary")}
      </div>
      {kind !== "gallery" ? (
        <div className="ds-field">
          <label className="ds-label" htmlFor={`${id}-body`}>
            {kind === "post" ? "Post" : "Description (optional)"}
          </label>
          <textarea className="ds-input" rows={kind === "post" ? 12 : 5} maxLength={20000} value={body} onChange={(e) => setBody(e.target.value)} {...aria("body", "x")} />
          <span className="ds-hint" id={`${id}-body-hint`}>
            Leave a blank line between paragraphs. **Bold** and [links](https://example.com) work.
          </span>
          {err("body")}
          {kind === "post" ? (
            <AiDraft
              label="Turn my notes into a post with AI"
              useLabel="Replace my notes with this draft"
              rows={12}
              build={() => (body.trim().length >= 10 ? { kind: "post", points: body.trim().slice(0, 4000), ...(title.trim() ? { title: title.trim().slice(0, 120) } : {}) } : "Write a few dot points in the Post box first.")}
              onUse={setBody}
            />
          ) : null}
        </div>
      ) : null}
      {item ? (
        <details>
          <summary>Web address of this {noun}</summary>
          <div className="ds-field">
            <label className="ds-label" htmlFor={`${id}-slug`}>
              Address ending
            </label>
            <input className="ds-input" maxLength={80} value={slug} onChange={(e) => setSlug(e.target.value)} {...aria("slug", "x")} />
            <span className="ds-hint" id={`${id}-slug-hint`}>
              Lower-case letters, numbers and hyphens. Changing it breaks links people have already shared.
            </span>
            {err("slug")}
          </div>
        </details>
      ) : null}
      {fields.slug && !item ? (
        <p className="ds-alert ds-alert--danger" role="alert">
          {fields.slug}
        </p>
      ) : null}
      {error ? (
        <p className="ds-alert ds-alert--danger" role="alert">
          {error}
        </p>
      ) : null}
      <div className="pulse-content__buttons">
        <button type="button" className="ds-button ds-button--accent" disabled={busy !== null} onClick={() => void save("published")}>
          {busy === "published" ? "Publishing…" : item?.status === "published" ? "Save changes" : "Publish"}
        </button>
        <button type="button" className="ds-button ds-button--soft" disabled={busy !== null} onClick={() => void save("draft")}>
          {busy === "draft" ? "Saving…" : item?.status === "published" ? "Unpublish and keep as draft" : "Save draft"}
        </button>
        <button type="button" className="ds-button ds-button--ghost" disabled={busy !== null} onClick={onCancel}>
          Cancel
        </button>
        <span className="pulse-grow" />
        {item ? (
          <button type="button" className="ds-button ds-button--ghost" disabled={busy !== null} onClick={() => void remove()}>
            {busy === "delete" ? "Deleting…" : "Delete"}
          </button>
        ) : null}
      </div>
    </form>
  );
}

/** The feed a website reads. Rebirth wires this up for the sites it builds; shown so any developer can. */
function ForDeveloper({ kind }: { kind: ContentKind }) {
  const me = useMe();
  const key = me.sites[0]?.keys[0];
  if (!key) return null;
  const base = API_BASE.replace(/\/+$/, "");
  return (
    <details>
      <summary>For your web developer: how the website reads this</summary>
      <div className="pulse-stack">
        <p className="ds-hint">Published items are served as JSON at this address. It changes within 5 minutes of an edit. Websites built by Rebirth Web Design already use it.</p>
        <CopyCode code={`${base}/v1/content?key=${key}&kind=${kind}`} label="Copy address" />
      </div>
    </details>
  );
}
