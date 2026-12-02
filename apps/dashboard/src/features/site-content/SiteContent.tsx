import { ADDON_LABELS, LIVE_ADDONS, MODULE_KEYS, MODULE_LABELS, PulseApiError, siteModules, slotSections, slugify, sortFeatures, titleField, type DashboardSite, type SiteCollection, type SiteConfig, type SiteEntry, type SiteEntryList, type SiteField } from "@rebirth-wd/shared";
import { useId, useMemo, useState, type FormEvent } from "react";
import { useApi, useAsync, useMe, useReloadMe } from "../../lib/api";
import { formatDateTime } from "../../lib/format";
import { useLocation, useSetParams } from "../../lib/router";
import { useToast } from "../../lib/toast";
import { formatPrice } from "../content/price";
import "../content/content.css";
import { Field } from "./Field";
import { UploadsContext } from "./uploads";
import { fromDrafts, preview, toDrafts, type Drafts } from "./values";

const SLOTS_TAB = "details";
const REFRESH_ERRORS: Record<string, string> = {
  config_not_found: "The website has no /pulse.config.json yet. Your web developer adds it.",
  config_invalid: "The website's config file has a mistake in it. Your web developer can see where.",
  config_too_large: "The website's config file is too big.",
  site_unreachable: "Pulse couldn't reach the website. Try again in a minute.",
};

/** The site whose config draws the Content page: the first one that has published a config. */
export const configuredSite = (sites: readonly DashboardSite[]): (DashboardSite & { siteConfig: { config: SiteConfig } }) | undefined =>
  sites.find((s): s is DashboardSite & { siteConfig: NonNullable<DashboardSite["siteConfig"]> & { config: SiteConfig } } => !!s.siteConfig?.config);

/**
 * Content for a website that described itself (D67): one tab per collection the site declared, plus "Site
 * details" for its single values. Nothing here knows any one client: the screens come from the site's config.
 */
export function SiteContent({ site }: { site: DashboardSite & { siteConfig: { config: SiteConfig } } }) {
  const me = useMe();
  const { params } = useLocation();
  const setParams = useSetParams();
  const config = site.siteConfig.config;
  const tabs = [...config.collections.map((c) => ({ key: c.key, label: c.label.many })), ...(config.slots.length ? [{ key: SLOTS_TAB, label: "Site details" }] : [])];
  const tab = tabs.find((t) => t.key === params.get("tab"))?.key ?? tabs[0]?.key;
  const collection = config.collections.find((c) => c.key === tab);
  const uploads = useMemo(() => ({ siteId: site.id, enabled: site.uploads?.enabled ?? false, maxBytes: site.uploads?.maxBytes ?? 0 }), [site.id, site.uploads?.enabled, site.uploads?.maxBytes]);

  return (
    <UploadsContext value={uploads}>
      <div className="pulse-content">
      <header className="pulse-content__intro">
        <h1 className="ds-heading">Content</h1>
        <p>
          What you can change on {me.tenant.name}'s website. {site.publishNow ? "Published changes reach the website within a few hours by themselves, or in a couple of minutes when you press Publish now." : "Changes reach the website within a few hours of being published."}
        </p>
        {site.publishNow ? <PublishNow siteId={site.id} /> : null}
      </header>
      {tabs.length > 1 ? (
        <div className="pulse-toolbar">
          <div className="ds-segmented" role="group" aria-label="What to edit">
            {tabs.map((t, i) => (
              <button key={t.key} type="button" aria-pressed={t.key === tab} onClick={() => setParams({ tab: i === 0 ? null : t.key, edit: null })}>
                {t.label}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {tabs.length === 0 ? <p className="ds-empty">This website has nothing to edit here yet.</p> : null}
      {collection ? <Collection key={collection.key} siteId={site.id} collection={collection} /> : null}
      {tab === SLOTS_TAB ? <Slots siteId={site.id} config={config} /> : null}
        <WebsiteSetup site={site} />
      </div>
    </UploadsContext>
  );
}

function Collection({ siteId, collection }: { siteId: string; collection: SiteCollection }) {
  const api = useApi();
  const { params } = useLocation();
  const setParams = useSetParams();
  const editing = params.get("edit");
  const list = useAsync(() => api.listEntries(siteId, collection.key), [siteId, collection.key]);
  const data = list.data;
  const entry = editing && editing !== "new" ? data?.items.find((i) => i.id === editing) : undefined;
  const close = (reload = false) => {
    setParams({ edit: null });
    if (reload) list.reload();
  };
  const one = collection.label.one.toLowerCase();
  return (
    <>
      {!editing && data && data.items.length < data.max ? (
        <div className="pulse-toolbar">
          <button type="button" className="ds-button ds-button--accent" onClick={() => setParams({ edit: "new" })}>
            Add {/^[aeiou]/.test(one) ? "an" : "a"} {one}
          </button>
        </div>
      ) : null}
      {list.loading && !data ? <p role="status">Loading…</p> : null}
      {!data && !list.loading ? (
        <div className="ds-empty" role="alert">
          <h2 className="ds-empty__title">We couldn't load this</h2>
          <button type="button" className="ds-button ds-button--accent" onClick={list.reload}>
            Try again
          </button>
        </div>
      ) : null}
      {data && editing && (editing === "new" || entry) ? (
        <EntryEditor key={editing} siteId={siteId} collection={collection} entry={entry} onDone={() => close(true)} onCancel={() => close()} />
      ) : data ? (
        <Entries siteId={siteId} collection={collection} data={data} reload={list.reload} onEdit={(id) => setParams({ edit: id })} />
      ) : null}
    </>
  );
}

function Entries({ siteId, collection, data, reload, onEdit }: { siteId: string; collection: SiteCollection; data: SiteEntryList; reload: () => void; onEdit: (id: string) => void }) {
  const api = useApi();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const title = titleField(collection);
  const image = collection.fields.find((f) => f.type === "image");
  const price = collection.fields.find((f) => f.type === "price");
  const extra = collection.fields.find((f) => f !== title && (f.type === "text" || f.type === "date" || f.type === "select"));
  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await action();
      toast(done);
      reload();
    } catch (e) {
      toast(e instanceof PulseApiError && e.code === "validation" ? "Fill in what's missing first: press Edit." : "That didn't work. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };
  if (data.items.length === 0) return <p className="ds-empty">Nothing here yet. Add your first {collection.label.one.toLowerCase()} and publish it when you're happy.</p>;
  return (
    <ul className="pulse-content__list" aria-label={collection.label.many}>
      {data.items.map((e, n) => {
        const name = preview(e.values[title.key]) || `Untitled ${collection.label.one.toLowerCase()}`;
        const img = image ? e.values[image.key] : null;
        const cents = price ? e.values[price.key] : null;
        const published = e.status === "published";
        return (
          <li key={e.id} className="ds-card pulse-content__item">
            {image ? img && typeof img === "object" && "url" in img ? <img className="pulse-content__thumb" src={img.url} alt="" loading="lazy" /> : <span className="pulse-content__thumb pulse-content__thumb--none" aria-hidden="true" /> : <span aria-hidden="true" />}
            <div className="pulse-content__text">
              <p className="pulse-content__title">{name}</p>
              <p className="pulse-content__meta">
                <span className={`ds-badge ${published ? "ds-badge--won" : "ds-badge--quoted"}`}>{published ? "Published" : "Draft"}</span>
                {typeof cents === "number" ? <span>{formatPrice(cents)}</span> : null}
                {extra && preview(e.values[extra.key]) ? <span>{extra.type === "select" ? (extra.options?.find((o) => o.value === e.values[extra.key])?.label ?? preview(e.values[extra.key])) : preview(e.values[extra.key])}</span> : null}
              </p>
            </div>
            <div className="pulse-content__actions">
              {collection.order === "manual" ? (
                <>
                  <button type="button" className="ds-button ds-button--ghost pulse-content__icon" disabled={busy || n === 0} aria-label={`Move ${name} up`} onClick={() => run(() => api.moveEntry(siteId, e.id, "up"), `${name} moved up`)}>
                    <span aria-hidden="true">↑</span>
                  </button>
                  <button type="button" className="ds-button ds-button--ghost pulse-content__icon" disabled={busy || n === data.items.length - 1} aria-label={`Move ${name} down`} onClick={() => run(() => api.moveEntry(siteId, e.id, "down"), `${name} moved down`)}>
                    <span aria-hidden="true">↓</span>
                  </button>
                </>
              ) : null}
              <button
                type="button"
                className="ds-button ds-button--soft"
                disabled={busy}
                aria-label={`${published ? "Unpublish" : "Publish"} ${name}`}
                onClick={() => run(() => api.updateEntry(siteId, e.id, { status: published ? "draft" : "published" }), published ? `${name} taken off the website` : `${name} published`)}
              >
                {published ? "Unpublish" : "Publish"}
              </button>
              <button type="button" className="ds-button ds-button--soft" aria-label={`Edit ${name}`} onClick={() => onEdit(e.id)}>
                Edit
              </button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** Field inputs and their messages, shared by the entry editor and the site details form. */
function Fields({ id, fields, drafts, problems, onChange }: { id: string; fields: readonly SiteField[]; drafts: Drafts; problems: Record<string, string>; onChange(key: string, value: Drafts[string]): void }) {
  return (
    <>
      {fields.map((f) => (
        <Field key={f.key} id={`${id}-${f.key}`} field={f} value={drafts[f.key] ?? ""} error={problems[f.key]} onChange={(v) => onChange(f.key, v)} />
      ))}
    </>
  );
}

function EntryEditor({ siteId, collection, entry, onDone, onCancel }: { siteId: string; collection: SiteCollection; entry: SiteEntry | undefined; onDone: () => void; onCancel: () => void }) {
  const api = useApi();
  const toast = useToast();
  const id = useId();
  const [drafts, setDrafts] = useState<Drafts>(() => toDrafts(collection.fields, entry?.values));
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const noun = collection.label.one.toLowerCase();
  const name = () => preview(fromDrafts(collection.fields, drafts).values[titleField(collection).key]) || `The ${noun}`;

  async function save(status: "draft" | "published") {
    const { values, problems: local } = fromDrafts(collection.fields, drafts);
    setError(null);
    setProblems(local);
    if (Object.keys(local).length) return;
    // An address left empty is made from the entry's name, once: it then stays the same when the name changes.
    const title = values[titleField(collection).key];
    for (const f of collection.fields) if (f.type === "slug" && !values[f.key] && typeof title === "string") values[f.key] = slugify(title) || null;
    setBusy(status);
    try {
      if (entry) await api.updateEntry(siteId, entry.id, { values, status });
      else await api.createEntry(siteId, collection.key, { values, status });
      toast(status === "published" ? `${name()} is published` : "Draft saved");
      onDone();
    } catch (e) {
      if (e instanceof PulseApiError && e.code === "validation" && e.fields) setProblems(e.fields);
      else setError(e instanceof PulseApiError && e.code === "limit_reached" ? `You've reached the most ${collection.label.many.toLowerCase()} this website keeps. Delete one first.` : "Couldn't save. Check your connection and try again.");
      setBusy(null);
    }
  }
  async function remove() {
    if (!entry || !window.confirm(`Delete "${name()}"? This can't be undone.`)) return;
    setBusy("delete");
    try {
      await api.deleteEntry(siteId, entry.id);
      toast(`${name()} deleted`);
      onDone();
    } catch {
      setError("Couldn't delete. Check your connection and try again.");
      setBusy(null);
    }
  }
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void save(entry?.status ?? "draft");
  };
  const published = entry?.status === "published";
  return (
    <form className="ds-card pulse-content__form" onSubmit={submit} noValidate aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`} className="ds-section__title">
        {entry ? `Edit ${noun}` : `New ${noun}`}
      </h2>
      <Fields id={id} fields={collection.fields} drafts={drafts} problems={problems} onChange={(k, v) => setDrafts((d) => ({ ...d, [k]: v }))} />
      {error || problems._ ? (
        <p className="ds-alert ds-alert--danger" role="alert">
          {error ?? problems._}
        </p>
      ) : null}
      <div className="pulse-content__buttons">
        <button type="button" className="ds-button ds-button--accent" disabled={busy !== null} onClick={() => void save("published")}>
          {busy === "published" ? "Publishing…" : published ? "Save changes" : "Publish"}
        </button>
        <button type="button" className="ds-button ds-button--soft" disabled={busy !== null} onClick={() => void save("draft")}>
          {busy === "draft" ? "Saving…" : published ? "Unpublish and keep as draft" : "Save draft"}
        </button>
        <button type="button" className="ds-button ds-button--ghost" disabled={busy !== null} onClick={onCancel}>
          Cancel
        </button>
        <span className="pulse-grow" />
        {entry ? (
          <button type="button" className="ds-button ds-button--ghost" disabled={busy !== null} onClick={() => void remove()}>
            {busy === "delete" ? "Deleting…" : "Delete"}
          </button>
        ) : null}
      </div>
    </form>
  );
}

/** The site's single values: opening hours, a phone number, a banner message. */
function Slots({ siteId, config }: { siteId: string; config: SiteConfig }) {
  const fields = config.slots;
  const api = useApi();
  const loaded = useAsync(() => api.slots(siteId), [siteId]);
  if (loaded.loading && !loaded.data) return <p role="status">Loading…</p>;
  if (!loaded.data)
    return (
      <div className="ds-empty" role="alert">
        <h2 className="ds-empty__title">We couldn't load this</h2>
        <button type="button" className="ds-button ds-button--accent" onClick={loaded.reload}>
          Try again
        </button>
      </div>
    );
  return <SlotsForm siteId={siteId} config={config} initial={toDrafts(fields, loaded.data.values)} />;
}

function SlotsForm({ siteId, config, initial }: { siteId: string; config: SiteConfig; initial: Drafts }) {
  const fields = config.slots;
  const sections = slotSections(config);
  const api = useApi();
  const toast = useToast();
  const id = useId();
  const [drafts, setDrafts] = useState(initial);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    const { values, problems: local } = fromDrafts(fields, drafts);
    setError(null);
    setProblems(local);
    if (Object.keys(local).length) return;
    setBusy(true);
    try {
      const saved = await api.saveSlots(siteId, values);
      setDrafts(toDrafts(fields, saved.values));
      toast("Site details saved");
    } catch (err) {
      if (err instanceof PulseApiError && err.code === "validation" && err.fields) setProblems(err.fields);
      else setError("Couldn't save. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="ds-card pulse-content__form" onSubmit={(e) => void submit(e)} noValidate aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`} className="ds-section__title">
        Site details
      </h2>
      {Object.keys(problems).length ? (
        <p className="ds-alert ds-alert--danger" role="alert">
          Something below needs fixing before this can be saved.
        </p>
      ) : null}
      {sections.map((s) =>
        s.group ? (
          <section key={s.group.key} className="pulse-stack" aria-labelledby={`${id}-g-${s.group.key}`}>
            <h3 id={`${id}-g-${s.group.key}`} className="ds-section__title">
              {s.group.label}
            </h3>
            {s.group.help ? <p className="ds-hint">{s.group.help}</p> : null}
            <Fields id={id} fields={s.fields} drafts={drafts} problems={problems} onChange={(k, v) => setDrafts((d) => ({ ...d, [k]: v }))} />
          </section>
        ) : (
          <Fields key="" id={id} fields={s.fields} drafts={drafts} problems={problems} onChange={(k, v) => setDrafts((d) => ({ ...d, [k]: v }))} />
        ),
      )}
      {error ? (
        <p className="ds-alert ds-alert--danger" role="alert">
          {error}
        </p>
      ) : null}
      <div className="pulse-content__buttons">
        <button type="submit" className="ds-button ds-button--accent" disabled={busy}>
          {busy ? "Saving…" : "Save site details"}
        </button>
      </div>
    </form>
  );
}

/** What the website told Pulse about itself, and a way to read it again after the site changes. */
const PUBLISH_ERRORS: Record<string, string> = {
  publish_off: "Publish now isn't switched on for this website. Your changes will show within a few hours.",
  publish_failed: "The website's host didn't accept that. Your changes are saved and will show within a few hours.",
  rate_limited: "The website is already being updated. Give it a couple of minutes.",
};

/** Starts the website's rebuild (D70). Shown only where the operator has set it up; otherwise the site updates on its own schedule. */
function PublishNow({ siteId }: { siteId: string }) {
  const api = useApi();
  const [state, setState] = useState<"idle" | "busy" | "started">("idle");
  const [failed, setFailed] = useState<string | null>(null);
  async function publish() {
    setState("busy");
    setFailed(null);
    try {
      await api.publishSite(siteId);
      setState("started");
    } catch (e) {
      setFailed((e instanceof PulseApiError && PUBLISH_ERRORS[e.code]) || "That didn't work. Check your connection and try again.");
      setState("idle");
    }
  }
  return (
    <div className="pulse-stack" data-publish-now>
      <div className="pulse-row">
        <button type="button" className="ds-button" disabled={state === "busy"} onClick={() => void publish()}>
          {state === "busy" ? "Starting…" : "Publish now"}
        </button>
      </div>
      {state === "started" ? (
        <p className="ds-alert" role="status">
          The website is being updated. Everything you have published will show in about two minutes.
        </p>
      ) : null}
      {failed ? (
        <p className="ds-alert ds-alert--danger" role="alert">
          {failed}
        </p>
      ) : null}
    </div>
  );
}

function WebsiteSetup({ site }: { site: DashboardSite & { siteConfig: { config: SiteConfig } } }) {
  const api = useApi();
  const me = useMe();
  const reloadMe = useReloadMe();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const state = site.siteConfig as NonNullable<DashboardSite["siteConfig"]>;
  // Plan modules the site uses: the ones it lists, plus content when it has collections or slots.
  const modules = siteModules(MODULE_KEYS, site.siteConfig.config);
  const { addons, unknown } = sortFeatures(site.siteConfig.config.features);
  async function refresh() {
    setBusy(true);
    setFailed(null);
    try {
      await api.refreshSiteConfig(site.id);
      toast("Pulse has read the website's setup again");
      reloadMe();
    } catch (e) {
      setFailed((e instanceof PulseApiError && REFRESH_ERRORS[e.code]) || "That didn't work. Check your connection and try again.");
      reloadMe();
    } finally {
      setBusy(false);
    }
  }
  return (
    <details data-website-setup>
      <summary>How this page is set up</summary>
      <div className="pulse-stack">
        <p className="ds-hint">
          {site.name} tells Pulse what it has, and Pulse draws this page to match. {state.syncedAt ? `Last read ${formatDateTime(state.syncedAt)}.` : ""}
        </p>
        <ul className="pulse-stack" aria-label="What this website uses">
          {modules.map((m) => (
            <li key={m}>
              {MODULE_LABELS[m]}
              {me.entitlements.modules.includes(m) ? "" : ": not in your plan yet"}
            </li>
          ))}
          {addons.map((a) => (
            <li key={a}>
              {ADDON_LABELS[a]}
              {LIVE_ADDONS.includes(a) ? "" : ": planned, not available yet"}
            </li>
          ))}
          {unknown.map((u) => (
            <li key={u}>{u}: not something Pulse knows yet</li>
          ))}
        </ul>
        {state.error || failed ? (
          <p className="ds-alert ds-alert--danger" role="alert">
            {failed ?? `The last time Pulse read the website it found a problem, so it kept the setup from before. ${state.error}`}
          </p>
        ) : null}
        {me.role === "admin" ? (
          <div className="pulse-row">
            <button type="button" className="ds-button ds-button--soft" disabled={busy} onClick={() => void refresh()}>
              {busy ? "Reading the website…" : "Check the website again"}
            </button>
          </div>
        ) : null}
      </div>
    </details>
  );
}
