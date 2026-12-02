import { FormConfigUpdate, MAX_FORM_QUESTIONS, PulseApiError, REQUIRABLE_FIELDS, salesGateOn, type DashboardSite, type RequirableField, type SiteFormConfig } from "@rebirth-wd/shared";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { CopyCode } from "../../lib/CopyCode";
import { useApi, useMe } from "../../lib/api";
import { embedCode } from "../../lib/embed";
import { formatRange } from "../../lib/format";
import { useToast } from "../../lib/toast";
import "./settings.css";

/** Settings: each site's embed code and its enquiry form (projects with price bands, budgets, timings; D20). */
export function Settings() {
  const me = useMe();
  return (
    <div className="pulse-settings">
      <header className="pulse-settings__intro">
        <h1 className="ds-heading">Settings</h1>
        <p>Your website connection and the enquiry form your visitors fill in.</p>
      </header>
      {me.sites.length === 0 ? <p>No websites are connected to {me.tenant.name} yet.</p> : null}
      {me.sites.map((s) => (
        <SiteSettings key={s.id} site={s} canEdit={me.role === "admin"} />
      ))}
    </div>
  );
}

type Tone = "info" | "success" | "warning" | "accent";

const icon = (d: ReactNode) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {d}
  </svg>
);
const Icons = {
  globe: icon(
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
    </>,
  ),
  code: icon(<path d="m8 8-4 4 4 4M16 8l4 4-4 4M14 5l-4 14" />),
  tag: icon(
    <>
      <path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9z" />
      <circle cx="8" cy="8" r="1.5" />
    </>,
  ),
  list: icon(<path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01" />),
  chat: icon(<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.4A8 8 0 1 1 21 12z" />),
};

/** A section with a tinted, icon-led header. Tones map to design-system colour pairs that pass AA. */
function Panel({
  tone,
  icon,
  title,
  intro,
  children,
  level = 3,
}: {
  tone: Tone;
  icon: ReactNode;
  title: string;
  intro?: string;
  children: ReactNode;
  level?: 3 | 4;
}) {
  const id = useId();
  const H = level === 4 ? "h4" : "h3";
  return (
    <section className={`pulse-panel pulse-panel--${tone}`} aria-labelledby={id}>
      <div className="pulse-panel__head">
        <span className="pulse-panel__icon">{icon}</span>
        <div>
          <H id={id} className="pulse-panel__title">
            {title}
          </H>
          {intro ? <p className="pulse-panel__intro">{intro}</p> : null}
        </div>
      </div>
      <div className="pulse-panel__body">{children}</div>
    </section>
  );
}

function SiteSettings({ site, canEdit }: { site: DashboardSite; canEdit: boolean }) {
  const headingId = useId();
  const key = site.keys[0];
  return (
    <section className="pulse-site" aria-labelledby={headingId}>
      <div className="pulse-site__hero">
        <span className="pulse-panel__icon">{Icons.globe}</span>
        <div>
          <p className="pulse-site__eyebrow">Website</p>
          <h2 id={headingId} className="pulse-site__name">
            {site.name}
          </h2>
        </div>
        <ul className="pulse-site__origins" aria-label="Allowed websites">
          {site.allowedOrigins.length ? (
            site.allowedOrigins.map((o) => <li key={o}>{o.replace(/^https?:\/\//, "")}</li>)
          ) : (
            <li>No websites allowed yet</li>
          )}
        </ul>
      </div>
      <div className="pulse-site__grid">
        <Panel tone="info" icon={Icons.tag} title="Site key" intro="Public. It tells Pulse which business an enquiry belongs to.">
          {key ? <CopyCode code={key} label="Copy key" /> : <p>No site key yet.</p>}
        </Panel>
        {key ? (
          <Panel
            tone="success"
            icon={Icons.code}
            title="Embed code"
            intro="Paste this where the enquiry form should appear on your website."
          >
            <details className="pulse-embed">
              <summary>Show embed code</summary>
              <CopyCode
                code={embedCode(key)}
                label="Copy embed code"
              />
            </details>
          </Panel>
        ) : null}
      </div>
      {canEdit ? <FormEditor site={site} /> : <FormSummary form={site.formConfig} />}
    </section>
  );
}

function FormSummary({ form }: { form: SiteFormConfig }) {
  return (
    <Panel tone="accent" icon={Icons.list} title="Enquiry form" intro="Only admins of your business can change the form.">
      <ul className="pulse-chips">
        {form.projects.map((p) => (
          <li key={p.value}>
            <strong>{p.label}</strong>
            {p.priceMin != null && p.priceMax != null ? (
              <span className="ds-badge ds-badge--won">{formatRange({ min: p.priceMin, max: p.priceMax })}</span>
            ) : null}
          </li>
        ))}
      </ul>
    </Panel>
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

interface QuestionRow {
  id: string;
  label: string;
  type: "buttons" | "dropdown";
  options: string;
  required: boolean;
  /** Project values it is asked for. None ticked = every project. */
  projects: string[];
}

function toNumber(s: string): number | undefined {
  const v = s.replace(/[$,\s]/g, "");
  return v === "" ? undefined : Number(v);
}

const REQUIRED_LABEL: Record<RequirableField, string> = {
  budget: "Budget",
  timing: "When they want to start",
  suburb: "Suburb",
  phone: "Phone number",
};

function FormEditor({ site }: { site: DashboardSite }) {
  const api = useApi();
  const toast = useToast();
  const f = site.formConfig;
  const [rows, setRows] = useState<ProjectRow[]>(
    f.projects.map((p) => ({
      value: p.value,
      label: p.label,
      min: p.priceMin?.toString() ?? "",
      max: p.priceMax?.toString() ?? "",
    })),
  );
  const [budgets, setBudgets] = useState(f.budgets.join("\n"));
  const [timings, setTimings] = useState(f.timings.join("\n"));
  const [reassurance, setReassurance] = useState(f.reassurance ?? "");
  const [thanksTitle, setThanksTitle] = useState(f.thanks?.title ?? "");
  const [thanksBody, setThanksBody] = useState(f.thanks?.body ?? "");
  const [required, setRequired] = useState<RequirableField[]>(f.required ?? []);
  const [salesGate, setSalesGate] = useState(salesGateOn(f));
  const [questions, setQuestions] = useState<QuestionRow[]>(
    (f.questions ?? []).map((q) => ({ id: q.id, label: q.label, type: q.type, options: q.options.join("\n"), required: !!q.required, projects: q.projects ?? [] })),
  );
  const projectValue = (r: ProjectRow) => r.value || slug(r.label);
  const updateQuestion = (i: number, patch: Partial<QuestionRow>) => setQuestions((qs) => qs.map((q, j) => (j === i ? { ...q, ...patch } : q)));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const id = useId();

  const build = (): unknown => ({
    required: REQUIRABLE_FIELDS.filter((q) => required.includes(q)),
    salesGate,
    projects: rows.map((r) => {
      const p: Record<string, unknown> = {
        value: r.value || slug(r.label),
        label: r.label.trim(),
      };
      const min = toNumber(r.min);
      const max = toNumber(r.max);
      if (min !== undefined) p.priceMin = min;
      if (max !== undefined) p.priceMax = max;
      return p;
    }),
    budgets: lines(budgets),
    timings: lines(timings),
    ...(questions.length
      ? {
          questions: questions.map((q, i) => {
            // A new question gets its key from its wording, with a number when that key is already taken.
            const base = slug(q.label).slice(0, 26);
            const taken = questions.some((o, j) => j !== i && (o.id === base || (!o.id && j < i && slug(o.label).slice(0, 26) === base)));
            const key = q.id || (taken ? `${base}-${i + 1}` : base);
            const known = q.projects.filter((v) => rows.some((r) => projectValue(r) === v));
            return { id: key, label: q.label.trim(), type: q.type, options: lines(q.options), ...(q.required ? { required: true } : {}), ...(known.length ? { projects: known } : {}) };
          }),
        }
      : {}),
    ...(reassurance.trim() ? { reassurance: reassurance.trim() } : {}),
    ...(thanksTitle.trim() || thanksBody.trim() ? { thanks: { title: thanksTitle.trim(), body: thanksBody.trim() } } : {}),
  });

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const parsed = FormConfigUpdate.safeParse(build());
    if (!parsed.success) {
      const out: Record<string, string> = {};
      for (const i of parsed.error.issues) {
        // A question's messages sit under its own boxes: one per box, whichever answer line it is about.
        const path = i.path[0] === "questions" ? i.path.slice(0, 3) : i.path;
        out[path.join(".") || "_"] ??= friendly(i.path, i.message);
      }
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
      <div className="pulse-settings__section-head">
        <h3 className="pulse-panel__title">Enquiry form</h3>
        <p>What visitors choose from on your website.</p>
      </div>
      {err("projects") || err("_") ? (
        <div className="ds-alert ds-alert--danger" role="alert">
          {err("projects") ?? err("_")}
        </div>
      ) : null}
      <Panel
        tone="accent"
        icon={Icons.tag}
        title="Projects and ballpark prices"
        level={4}
        intro="Visitors pick one. Set both prices to show a ballpark range, or leave both empty."
      >
        <fieldset className="ds-fieldset">
          <legend className="ds-visually-hidden">Projects and ballpark prices</legend>
          {rows.map((r, i) => {
            const base = `${id}-p${i}`;
            return (
              <div className="pulse-project" key={i}>
                <div className="ds-field">
                  <label className="ds-label" htmlFor={`${base}-label`}>
                    Project {i + 1} name
                  </label>
                  <input
                    className="ds-input"
                    maxLength={60}
                    value={r.label}
                    onChange={(e) => update(i, { label: e.target.value })}
                    {...fieldProps(`projects.${i}.label`, `${base}-label`)}
                  />
                  <ErrorText path={`projects.${i}.label`} fid={`${base}-label`} />
                  <ErrorText path={`projects.${i}.value`} fid={`${base}-label`} />
                </div>
                <div className="ds-field">
                  <label className="ds-label" htmlFor={`${base}-min`}>
                    From ($)
                  </label>
                  <input
                    className="ds-input"
                    inputMode="numeric"
                    value={r.min}
                    onChange={(e) => update(i, { min: e.target.value })}
                    {...fieldProps(`projects.${i}.priceMin`, `${base}-min`)}
                  />
                  <ErrorText path={`projects.${i}.priceMin`} fid={`${base}-min`} />
                </div>
                <div className="ds-field">
                  <label className="ds-label" htmlFor={`${base}-max`}>
                    To ($)
                  </label>
                  <input
                    className="ds-input"
                    inputMode="numeric"
                    value={r.max}
                    onChange={(e) => update(i, { max: e.target.value })}
                    {...fieldProps(`projects.${i}.priceMax`, `${base}-max`)}
                  />
                  <ErrorText path={`projects.${i}.priceMax`} fid={`${base}-max`} />
                </div>
                <button
                  type="button"
                  className="ds-action"
                  disabled={rows.length <= 1}
                  onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}
                >
                  Remove
                  <span className="ds-visually-hidden"> {r.label || `project ${i + 1}`}</span>
                </button>
                <RangePreview min={r.min} max={r.max} />
              </div>
            );
          })}
          <button
            type="button"
            className="ds-action"
            disabled={rows.length >= 20}
            onClick={() => setRows((rs) => [...rs, { value: "", label: "", min: "", max: "" }])}
          >
            Add a project
          </button>
        </fieldset>
      </Panel>

      <Panel tone="info" icon={Icons.list} title="Budget and timing options" level={4} intro="One option per line.">
        <div className="pulse-settings__pair">
          <div className="ds-field">
            <label className="ds-label" htmlFor={`${id}-budgets`}>
              Budget options
            </label>
            <textarea
              className="ds-input"
              rows={4}
              value={budgets}
              onChange={(e) => setBudgets(e.target.value)}
              {...fieldProps("budgets", `${id}-budgets`)}
            />
            <ErrorText path="budgets" fid={`${id}-budgets`} />
          </div>
          <div className="ds-field">
            <label className="ds-label" htmlFor={`${id}-timings`}>
              Timing options
            </label>
            <textarea
              className="ds-input"
              rows={4}
              value={timings}
              onChange={(e) => setTimings(e.target.value)}
              {...fieldProps("timings", `${id}-timings`)}
            />
            <ErrorText path="timings" fid={`${id}-timings`} />
          </div>
        </div>
      </Panel>

      <Panel
        tone="info"
        icon={Icons.list}
        title="Your own questions"
        level={4}
        intro="Asked straight after the project, one at a time. The visitor picks an answer, so every enquiry tells you the same things."
      >
        <fieldset className="ds-fieldset">
          <legend className="ds-visually-hidden">Your own questions</legend>
          {err("questions") ? (
            <div className="ds-alert ds-alert--danger" role="alert">
              {err("questions")}
            </div>
          ) : null}
          {questions.map((q, i) => {
            const base = `${id}-q${i}`;
            return (
              <div className="pulse-question" key={i}>
                <div className="ds-field">
                  <label className="ds-label" htmlFor={`${base}-label`}>
                    Question {i + 1}
                  </label>
                  <input className="ds-input" maxLength={120} value={q.label} onChange={(e) => updateQuestion(i, { label: e.target.value })} {...fieldProps(`questions.${i}.label`, `${base}-label`)} />
                  <ErrorText path={`questions.${i}.label`} fid={`${base}-label`} />
                  <ErrorText path={`questions.${i}.id`} fid={`${base}-label`} />
                </div>
                <div className="pulse-settings__pair">
                  <div className="ds-field">
                    <label className="ds-label" htmlFor={`${base}-options`}>
                      Answers to choose from
                    </label>
                    <textarea className="ds-input" rows={4} value={q.options} onChange={(e) => updateQuestion(i, { options: e.target.value })} {...fieldProps(`questions.${i}.options`, `${base}-options`)} />
                    <span className="ds-hint">One answer per line.</span>
                    <ErrorText path={`questions.${i}.options`} fid={`${base}-options`} />
                  </div>
                  <div className="ds-field">
                    <label className="ds-label" htmlFor={`${base}-type`}>
                      Shown as
                    </label>
                    <select className="ds-input" id={`${base}-type`} value={q.type} onChange={(e) => updateQuestion(i, { type: e.target.value === "dropdown" ? "dropdown" : "buttons" })}>
                      <option value="buttons">Buttons (best for up to 6 answers)</option>
                      <option value="dropdown">A drop-down list</option>
                    </select>
                    <div className="ds-check">
                      <input type="checkbox" id={`${base}-required`} checked={q.required} onChange={(e) => updateQuestion(i, { required: e.target.checked })} />
                      <label htmlFor={`${base}-required`}>Must be answered</label>
                    </div>
                    {q.required ? <span className="ds-hint">If your website's back-up form does not ask it yet, those enquiries still arrive and say the question was not answered.</span> : null}
                  </div>
                </div>
                {rows.length > 1 ? (
                  <fieldset className="ds-fieldset pulse-settings__checks">
                    <legend>Ask it for</legend>
                    <span className="ds-hint">Tick none to ask it for every project.</span>
                    {rows.map((r, j) => {
                      const v = projectValue(r);
                      return (
                        <div className="ds-check" key={j}>
                          <input
                            type="checkbox"
                            id={`${base}-for${j}`}
                            checked={q.projects.includes(v)}
                            onChange={(e) => updateQuestion(i, { projects: e.target.checked ? [...q.projects, v] : q.projects.filter((x) => x !== v) })}
                          />
                          <label htmlFor={`${base}-for${j}`}>{r.label || `Project ${j + 1}`}</label>
                        </div>
                      );
                    })}
                    <ErrorText path={`questions.${i}.projects`} fid={`${base}-for0`} />
                  </fieldset>
                ) : null}
                <button type="button" className="ds-action" onClick={() => setQuestions((qs) => qs.filter((_, j) => j !== i))}>
                  Remove
                  <span className="ds-visually-hidden"> {q.label || `question ${i + 1}`}</span>
                </button>
              </div>
            );
          })}
          <button
            type="button"
            className="ds-action"
            disabled={questions.length >= MAX_FORM_QUESTIONS}
            onClick={() => setQuestions((qs) => [...qs, { id: "", label: "", type: "buttons", options: "", required: false, projects: [] }])}
          >
            Add a question
          </button>
          <span className="ds-hint">Up to {MAX_FORM_QUESTIONS}. They are not asked on a supply-only order.</span>
        </fieldset>
      </Panel>

      <Panel
        tone="info"
        icon={Icons.list}
        title="Keeping out time-wasters"
        level={4}
        intro="A form that asks real questions puts off people who are only selling. Customers answer them in a few taps."
      >
        <fieldset className="ds-fieldset pulse-settings__checks">
          <legend>Questions a customer must answer</legend>
          <span className="ds-hint">Project, name, email and the consent box are always needed.</span>
          {REQUIRABLE_FIELDS.map((q) => (
            <div className="ds-check" key={q}>
              <input
                type="checkbox"
                id={`${id}-req-${q}`}
                checked={required.includes(q)}
                onChange={(e) => setRequired((r) => (e.target.checked ? [...r, q] : r.filter((x) => x !== q)))}
              />
              <label htmlFor={`${id}-req-${q}`}>{REQUIRED_LABEL[q]}</label>
            </div>
          ))}
        </fieldset>
        <div className="ds-check">
          <input type="checkbox" id={`${id}-gate`} checked={salesGate} onChange={(e) => setSalesGate(e.target.checked)} aria-describedby={`${id}-gate-hint`} />
          <label htmlFor={`${id}-gate`}>Give people who are selling to you their own door</label>
        </div>
        <span className="ds-hint" id={`${id}-gate-hint`}>
          The first question gets a link: “Not a customer? I'm offering a product or service”. What they send goes to Sales pitches in your leads. You get no alert and
          they get no reply.
        </span>
      </Panel>

      <Panel
        tone="success"
        icon={Icons.chat}
        title="Messages"
        level={4}
        intro="Short lines that reassure visitors and thank them after they send."
      >
        <div className="ds-field">
          <label className="ds-label" htmlFor={`${id}-re`}>
            Reassurance line
          </label>
          <span className="ds-hint">Shown under the suburb question, e.g. “Most bathrooms take 3 to 4 weeks.”</span>
          <input
            className="ds-input"
            maxLength={200}
            value={reassurance}
            onChange={(e) => setReassurance(e.target.value)}
            {...fieldProps("reassurance", `${id}-re`)}
          />
          <ErrorText path="reassurance" fid={`${id}-re`} />
        </div>
        <div className="ds-field">
          <label className="ds-label" htmlFor={`${id}-tt`}>
            Thank-you heading
          </label>
          <input
            className="ds-input"
            maxLength={80}
            value={thanksTitle}
            onChange={(e) => setThanksTitle(e.target.value)}
            {...fieldProps("thanks.title", `${id}-tt`)}
          />
          <ErrorText path="thanks.title" fid={`${id}-tt`} />
        </div>
        <div className="ds-field">
          <label className="ds-label" htmlFor={`${id}-tb`}>
            Thank-you message
          </label>
          <textarea
            className="ds-input"
            rows={3}
            maxLength={400}
            value={thanksBody}
            onChange={(e) => setThanksBody(e.target.value)}
            {...fieldProps("thanks.body", `${id}-tb`)}
          />
          <ErrorText path="thanks.body" fid={`${id}-tb`} />
        </div>
      </Panel>
      <div className="pulse-settings__save">
        <button type="submit" className="ds-button ds-button--accent" disabled={saving}>
          {saving ? "Saving…" : "Save form"}
        </button>
      </div>
    </form>
  );
}

/** Shows how the project's price will read on the website, as the owner types. */
function RangePreview({ min, max }: { min: string; max: string }) {
  const lo = toNumber(min);
  const hi = toNumber(max);
  const ok = lo !== undefined && hi !== undefined && Number.isInteger(lo) && Number.isInteger(hi) && lo >= 0 && hi >= lo;
  return (
    <p className="pulse-project__preview">
      {ok ? (
        <>
          Shows as <span className="ds-badge ds-badge--won">{formatRange({ min: lo, max: hi })}</span>
        </>
      ) : lo === undefined && hi === undefined ? (
        <span className="ds-badge">No price shown</span>
      ) : null}
    </p>
  );
}

/** Zod's default messages are for developers; say what to do instead. */
function friendly(path: PropertyKey[], message: string): string {
  const last = String(path.at(-1));
  if (path[0] === "questions") return last === "label" ? "Write the question." : path[2] === "options" && path.length > 3 ? "An answer can be up to 60 characters." : message;
  if (last === "label") return "Give the project a name.";
  if (last === "priceMin" || last === "priceMax")
    return message.startsWith("The ") || message.startsWith("Set ") ? message : "Enter a whole dollar amount.";
  if (path[0] === "projects" && path.length === 1) return "Add at least one project.";
  return message;
}
