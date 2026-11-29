import { FormConfigUpdate, PulseApiError, type DashboardSite, type SiteFormConfig } from "@rebirth-wd/shared";
import { useId, useState, type FormEvent } from "react";
import { useApi, useMe } from "../../lib/api";
import { formatRange } from "../../lib/format";
import { useToast } from "../../lib/toast";

/** Settings: each site's embed code and its enquiry form (projects with price bands, budgets, timings; D20). */
export function Settings() {
  const me = useMe();
  return (
    <>
      <h1 className="ds-heading">Settings</h1>
      {me.sites.length === 0 ? <p>No websites are connected to {me.tenant.name} yet.</p> : null}
      {me.sites.map((s) => (
        <SiteSettings key={s.id} site={s} canEdit={me.role === "admin"} />
      ))}
    </>
  );
}

const WIDGET_SRC = "https://rebirth-pulse-api.alexharris0079.workers.dev/widget/v1/pulse.js";

function SiteSettings({ site, canEdit }: { site: DashboardSite; canEdit: boolean }) {
  const headingId = useId();
  const key = site.keys[0];
  return (
    <section className="ds-card pulse-stack" aria-labelledby={headingId}>
      <h2 id={headingId} className="ds-heading" style={{ margin: 0 }}>
        {site.name}
      </h2>
      <dl className="ds-facts">
        <dt>Site key</dt>
        <dd>
          <code>{key ?? "none"}</code>
        </dd>
        <dt>Allowed websites</dt>
        <dd>{site.allowedOrigins.join(", ") || "none"}</dd>
      </dl>
      {key ? (
        <details>
          <summary>Embed code</summary>
          <pre className="pulse-code">{`<script type="module" src="${WIDGET_SRC}"></script>\n<pulse-enquiry site-key="${key}">\n  <form method="post" action="/api/contact">…your fallback form…</form>\n</pulse-enquiry>`}</pre>
        </details>
      ) : null}
      {canEdit ? <FormEditor site={site} /> : <FormSummary form={site.formConfig} />}
    </section>
  );
}

function FormSummary({ form }: { form: SiteFormConfig }) {
  return (
    <>
      <h3>Enquiry form</h3>
      <p className="ds-lead__meta">Only admins of your business can change the form.</p>
      <ul>
        {form.projects.map((p) => (
          <li key={p.value}>
            {p.label}
            {p.priceMin != null && p.priceMax != null ? `: ${formatRange({ min: p.priceMin, max: p.priceMax })}` : ""}
          </li>
        ))}
      </ul>
    </>
  );
}

interface ProjectRow {
  value: string;
  label: string;
  min: string;
  max: string;
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40) || "project";

const lines = (s: string) =>
  s
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

function toNumber(s: string): number | undefined {
  const v = s.replace(/[$,\s]/g, "");
  return v === "" ? undefined : Number(v);
}

function FormEditor({ site }: { site: DashboardSite }) {
  const api = useApi();
  const toast = useToast();
  const f = site.formConfig;
  const [rows, setRows] = useState<ProjectRow[]>(
    f.projects.map((p) => ({ value: p.value, label: p.label, min: p.priceMin?.toString() ?? "", max: p.priceMax?.toString() ?? "" })),
  );
  const [budgets, setBudgets] = useState(f.budgets.join("\n"));
  const [timings, setTimings] = useState(f.timings.join("\n"));
  const [reassurance, setReassurance] = useState(f.reassurance ?? "");
  const [thanksTitle, setThanksTitle] = useState(f.thanks?.title ?? "");
  const [thanksBody, setThanksBody] = useState(f.thanks?.body ?? "");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const id = useId();

  const build = (): unknown => ({
    projects: rows.map((r) => {
      const p: Record<string, unknown> = { value: r.value || slug(r.label), label: r.label.trim() };
      const min = toNumber(r.min);
      const max = toNumber(r.max);
      if (min !== undefined) p.priceMin = min;
      if (max !== undefined) p.priceMax = max;
      return p;
    }),
    budgets: lines(budgets),
    timings: lines(timings),
    ...(reassurance.trim() ? { reassurance: reassurance.trim() } : {}),
    ...(thanksTitle.trim() || thanksBody.trim() ? { thanks: { title: thanksTitle.trim(), body: thanksBody.trim() } } : {}),
  });

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const parsed = FormConfigUpdate.safeParse(build());
    if (!parsed.success) {
      const out: Record<string, string> = {};
      for (const i of parsed.error.issues) out[i.path.join(".") || "_"] ??= friendly(i.path, i.message);
      setErrors(out);
      toast("Check the highlighted fields.");
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      await api.updateFormConfig(site.id, parsed.data);
      toast("Form saved. Your website shows it within 5 minutes.");
    } catch (err) {
      if (err instanceof PulseApiError && err.fields) setErrors(err.fields);
      toast(err instanceof PulseApiError && err.status === 403 ? "Only admins can change the form." : "Couldn't save the form. Try again.");
    } finally {
      setSaving(false);
    }
  }

  const err = (path: string) => errors[path];
  const update = (i: number, patch: Partial<ProjectRow>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const fieldProps = (path: string, fid: string) => ({
    id: fid,
    "aria-invalid": err(path) ? true : undefined,
    "aria-describedby": err(path) ? `${fid}-err` : undefined,
  });
  const ErrorText = ({ path, fid }: { path: string; fid: string }) =>
    err(path) ? (
      <span className="ds-error" id={`${fid}-err`}>
        {err(path)}
      </span>
    ) : null;

  return (
    <form className="pulse-stack" onSubmit={(e) => void onSubmit(e)} noValidate>
      <h3 style={{ margin: 0 }}>Enquiry form</h3>
      {err("projects") || err("_") ? (
        <div className="ds-alert ds-alert--danger" role="alert">
          {err("projects") ?? err("_")}
        </div>
      ) : null}
      <fieldset className="ds-fieldset">
        <legend className="ds-label">Projects and ballpark prices</legend>
        <p className="ds-hint">Visitors pick one. Set both prices to show a ballpark range, or leave both empty.</p>
        {rows.map((r, i) => {
          const base = `${id}-p${i}`;
          return (
            <div className="pulse-project" key={i}>
              <div className="ds-field">
                <label className="ds-label" htmlFor={`${base}-label`}>
                  Project {i + 1} name
                </label>
                <input className="ds-input" maxLength={60} value={r.label} onChange={(e) => update(i, { label: e.target.value })} {...fieldProps(`projects.${i}.label`, `${base}-label`)} />
                <ErrorText path={`projects.${i}.label`} fid={`${base}-label`} />
                <ErrorText path={`projects.${i}.value`} fid={`${base}-label`} />
              </div>
              <div className="ds-field">
                <label className="ds-label" htmlFor={`${base}-min`}>
                  From ($)
                </label>
                <input className="ds-input" inputMode="numeric" value={r.min} onChange={(e) => update(i, { min: e.target.value })} {...fieldProps(`projects.${i}.priceMin`, `${base}-min`)} />
                <ErrorText path={`projects.${i}.priceMin`} fid={`${base}-min`} />
              </div>
              <div className="ds-field">
                <label className="ds-label" htmlFor={`${base}-max`}>
                  To ($)
                </label>
                <input className="ds-input" inputMode="numeric" value={r.max} onChange={(e) => update(i, { max: e.target.value })} {...fieldProps(`projects.${i}.priceMax`, `${base}-max`)} />
                <ErrorText path={`projects.${i}.priceMax`} fid={`${base}-max`} />
              </div>
              <button type="button" className="ds-action" disabled={rows.length <= 1} onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}>
                Remove<span className="ds-visually-hidden"> {r.label || `project ${i + 1}`}</span>
              </button>
            </div>
          );
        })}
        <button type="button" className="ds-action" disabled={rows.length >= 20} onClick={() => setRows((rs) => [...rs, { value: "", label: "", min: "", max: "" }])}>
          Add a project
        </button>
      </fieldset>

      <div className="ds-field">
        <label className="ds-label" htmlFor={`${id}-budgets`}>
          Budget options
        </label>
        <span className="ds-hint">One per line.</span>
        <textarea className="ds-input" rows={4} value={budgets} onChange={(e) => setBudgets(e.target.value)} {...fieldProps("budgets", `${id}-budgets`)} />
        <ErrorText path="budgets" fid={`${id}-budgets`} />
      </div>
      <div className="ds-field">
        <label className="ds-label" htmlFor={`${id}-timings`}>
          Timing options
        </label>
        <span className="ds-hint">One per line.</span>
        <textarea className="ds-input" rows={4} value={timings} onChange={(e) => setTimings(e.target.value)} {...fieldProps("timings", `${id}-timings`)} />
        <ErrorText path="timings" fid={`${id}-timings`} />
      </div>
      <div className="ds-field">
        <label className="ds-label" htmlFor={`${id}-re`}>
          Reassurance line
        </label>
        <span className="ds-hint">Shown under the suburb question, e.g. “Most bathrooms take 3 to 4 weeks.”</span>
        <input className="ds-input" maxLength={200} value={reassurance} onChange={(e) => setReassurance(e.target.value)} {...fieldProps("reassurance", `${id}-re`)} />
        <ErrorText path="reassurance" fid={`${id}-re`} />
      </div>
      <div className="ds-field">
        <label className="ds-label" htmlFor={`${id}-tt`}>
          Thank-you heading
        </label>
        <input className="ds-input" maxLength={80} value={thanksTitle} onChange={(e) => setThanksTitle(e.target.value)} {...fieldProps("thanks.title", `${id}-tt`)} />
        <ErrorText path="thanks.title" fid={`${id}-tt`} />
      </div>
      <div className="ds-field">
        <label className="ds-label" htmlFor={`${id}-tb`}>
          Thank-you message
        </label>
        <textarea className="ds-input" rows={3} maxLength={400} value={thanksBody} onChange={(e) => setThanksBody(e.target.value)} {...fieldProps("thanks.body", `${id}-tb`)} />
        <ErrorText path="thanks.body" fid={`${id}-tb`} />
      </div>
      <div>
        <button type="submit" className="ds-button ds-button--accent" disabled={saving}>
          {saving ? "Saving…" : "Save form"}
        </button>
      </div>
    </form>
  );
}

/** Zod's default messages are for developers; say what to do instead. */
function friendly(path: PropertyKey[], message: string): string {
  const last = String(path.at(-1));
  if (last === "label") return "Give the project a name.";
  if (last === "priceMin" || last === "priceMax") return message.startsWith("The ") || message.startsWith("Set ") ? message : "Enter a whole dollar amount.";
  if (path[0] === "projects" && path.length === 1) return "Add at least one project.";
  return message;
}
