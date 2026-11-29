import {
  ANALYTICS_PROVIDER_LABELS,
  ANALYTICS_RANGES,
  ANALYTICS_TIMEZONES,
  PulseApiError,
  type AnalyticsErrorCode,
  type AnalyticsOverview,
  type AnalyticsProvider,
  type AnalyticsSource,
} from "@rebirth-wd/shared";
import { useId, useState, type FormEvent } from "react";
import { CopyCode } from "../../lib/CopyCode";
import { useApi, useAsync, useMe } from "../../lib/api";
import { useLocation, useSetParams } from "../../lib/router";
import { useToast } from "../../lib/toast";
import { DailyChart, METRIC_LABEL, TopList, type Metric } from "./Chart";
import { change, dayLabel, number } from "./math";
import "./analytics.css";

const SYNC_ERRORS: Record<AnalyticsErrorCode, string> = {
  forbidden: "Pulse isn't allowed to read this website's statistics yet. Check that access was given, then press Check again.",
  not_found: "Pulse couldn't find a website with that ID. Remove it and connect it again with the right ID.",
  rate_limited: "The statistics service asked Pulse to slow down. Pulse will try again by itself later today.",
  not_configured: "This kind of connection isn't switched on in Pulse at the moment. Contact Rebirth Web Design.",
  provider_error: "The statistics service didn't answer. Pulse will try again by itself later today.",
};
const ADD_ERRORS: Record<string, string> = {
  limit_reached: "Your plan covers this many websites. Remove one, or see Plan to add more.",
  duplicate: "That website is already connected.",
  provider_off: "This kind of connection isn't switched on yet. Contact Rebirth Web Design.",
  forbidden: "Only an admin of your business can connect a website.",
};

/** Website analytics (D37): connect a website's statistics, then visitors and page views per day. */
export function Analytics() {
  const api = useApi();
  const me = useMe();
  const overview = useAsync(() => api.analytics(), []);
  const isAdmin = me.role === "admin";
  if (overview.loading && !overview.data) return <p role="status">Loading your website statistics…</p>;
  if (!overview.data)
    return (
      <div className="ds-empty" role="alert">
        <h1 className="ds-empty__title">We couldn't load your website statistics</h1>
        <button type="button" className="ds-button ds-button--accent" onClick={overview.reload}>
          Try again
        </button>
      </div>
    );
  const o = overview.data;
  return (
    <div className="pulse-analytics">
      <header className="pulse-analytics__intro">
        <h1 className="ds-heading">Analytics</h1>
        <p>How many people visit {me.tenant.name}'s website, and what they look at.</p>
      </header>
      {o.sources.length > 0 ? <Reports overview={o} isAdmin={isAdmin} reload={overview.reload} /> : null}
      <Connect overview={o} isAdmin={isAdmin} onAdded={overview.reload} />
    </div>
  );
}

function Reports({ overview, isAdmin, reload }: { overview: AnalyticsOverview; isAdmin: boolean; reload: () => void }) {
  const api = useApi();
  const toast = useToast();
  const { params } = useLocation();
  const setParams = useSetParams();
  const source = overview.sources.find((s) => s.id === params.get("site")) ?? overview.sources[0]!;
  const days = (ANALYTICS_RANGES as readonly number[]).includes(Number(params.get("days"))) ? Number(params.get("days")) : 30;
  const metric: Metric = params.get("show") === "pageviews" ? "pageviews" : "visitors";
  const report = useAsync(() => api.analyticsReport(source.id, days), [source.id, days, source.lastSyncedDate]);
  const [busy, setBusy] = useState(false);
  const r = report.data;

  async function act(run: () => Promise<unknown>, done: string) {
    setBusy(true);
    try {
      await run();
      toast(done);
      reload();
    } catch (e) {
      toast(e instanceof PulseApiError && e.code === "too_soon" ? "Pulse checked a moment ago. Try again in a minute." : "That didn't work. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="pulse-toolbar">
        {overview.sources.length > 1 ? (
          <div className="ds-segmented" role="group" aria-label="Website">
            {overview.sources.map((s) => (
              <button key={s.id} type="button" aria-pressed={s.id === source.id} onClick={() => setParams({ site: s.id })}>
                {s.label}
              </button>
            ))}
          </div>
        ) : (
          <p className="pulse-grow">
            <strong>{source.label}</strong> <span className="ds-hint">from {ANALYTICS_PROVIDER_LABELS[source.provider]}</span>
          </p>
        )}
        <div className="ds-segmented" role="group" aria-label="Time range">
          {ANALYTICS_RANGES.map((d) => (
            <button key={d} type="button" aria-pressed={d === days} onClick={() => setParams({ days: d === 30 ? null : String(d) })}>
              {d} days
            </button>
          ))}
        </div>
      </div>

      {source.error ? (
        <div className="ds-alert ds-alert--danger pulse-stack" role="alert">
          <p>{SYNC_ERRORS[source.error]}</p>
          {isAdmin && (source.error === "forbidden" || source.error === "provider_error") ? (
            <p>
              <button type="button" className="ds-button ds-button--soft" disabled={busy} onClick={() => act(() => api.syncAnalyticsSource(source.id), "Checked again")}>
                {busy ? "Checking…" : "Check again"}
              </button>
            </p>
          ) : null}
        </div>
      ) : !source.lastSyncedDate ? (
        <p className="ds-alert" role="status">
          Connected. Pulse is collecting the first numbers now; they usually appear within 15 minutes.
        </p>
      ) : null}

      {report.loading && !r ? <p role="status">Loading…</p> : null}
      {!r && !report.loading ? (
        <p className="ds-alert ds-alert--danger" role="alert">
          We couldn't load this report.{" "}
          <button type="button" className="ds-button ds-button--soft" onClick={report.reload}>
            Try again
          </button>
        </p>
      ) : null}
      {r ? (
        <>
          <section aria-labelledby="an-totals" className="pulse-stack">
            <h2 id="an-totals" className="ds-section__title">
              {dayLabel(r.from)} to {dayLabel(r.to)}
            </h2>
            <div className="ds-kpis">
              <Kpi label="Visitors" value={r.totals.visitors} before={r.previous?.visitors} days={r.days} />
              <Kpi label="Page views" value={r.totals.pageviews} before={r.previous?.pageviews} days={r.days} />
              <div className="ds-kpi">
                <span className="ds-kpi__value">{r.totals.visitors ? (r.totals.pageviews / r.totals.visitors).toFixed(1) : "–"}</span>
                <span className="ds-kpi__label">Pages per visitor</span>
              </div>
            </div>
          </section>

          <section aria-labelledby="an-daily" className="ds-card pulse-analytics__panel">
            <div className="pulse-toolbar">
              <h2 id="an-daily" className="ds-section__title">
                {METRIC_LABEL[metric]} per day
              </h2>
              <div className="ds-segmented" role="group" aria-label="Show">
                {(["visitors", "pageviews"] as const).map((m) => (
                  <button key={m} type="button" aria-pressed={m === metric} onClick={() => setParams({ show: m === "visitors" ? null : m })}>
                    {METRIC_LABEL[m]}
                  </button>
                ))}
              </div>
            </div>
            <DailyChart series={r.series} metric={metric} />
          </section>

          <div className="pulse-analytics__tops">
            <TopList title="Most viewed pages" unit="views" items={r.top.pages} empty="No page views in this period." />
            <TopList title="Where visitors came from" unit="visits" items={r.top.referrers} empty="Nothing recorded in this period." />
            <TopList title="Devices" unit="visits" items={r.top.devices} empty="Nothing recorded in this period." />
            <TopList title="Countries" unit="visits" items={r.top.countries} empty="Nothing recorded in this period." />
          </div>
          <p className="ds-hint">
            Numbers come from {ANALYTICS_PROVIDER_LABELS[r.source.provider]} and are counted the way it counts them. Days follow {r.source.timezone.replace("_", " ")}{" "}
            time and end with yesterday. Pulse stores daily totals only: nothing that identifies a visitor.
          </p>
        </>
      ) : null}

      {isAdmin ? (
        <p>
          <button
            type="button"
            className="ds-button ds-button--ghost"
            disabled={busy}
            onClick={() => {
              if (window.confirm(`Disconnect ${source.label}? The numbers Pulse has stored for it are deleted. Your statistics service keeps its own copy.`))
                void act(() => api.removeAnalyticsSource(source.id), `${source.label} disconnected`);
            }}
          >
            Disconnect {source.label}
          </button>
        </p>
      ) : null}
    </>
  );
}

function Kpi({ label, value, before, days }: { label: string; value: number; before: number | undefined; days: number }) {
  const c = change(value, before);
  return (
    <div className="ds-kpi">
      <span className="ds-kpi__value">{number(value)}</span>
      <span className="ds-kpi__label">{label}</span>
      {c ? (
        <span className="pulse-analytics__change">
          <span aria-hidden="true">{c.direction === "up" ? "▲ " : c.direction === "down" ? "▼ " : ""}</span>
          {c.text} on the {days} days before
        </span>
      ) : null}
    </div>
  );
}

function Connect({ overview, isAdmin, onAdded }: { overview: AnalyticsOverview; isAdmin: boolean; onAdded: () => void }) {
  const api = useApi();
  const toast = useToast();
  const id = useId();
  const { providers, sources, maxSources } = overview;
  const enabled = (["ga4", "cloudflare"] as const).filter((p) => providers[p].enabled);
  const [provider, setProvider] = useState<AnalyticsProvider>(enabled[0] ?? "ga4");
  const [externalId, setExternalId] = useState("");
  const [label, setLabel] = useState("");
  const [timezone, setTimezone] = useState<(typeof ANALYTICS_TIMEZONES)[number]>("Australia/Brisbane");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const first = sources.length === 0;
  const heading = first ? "Connect your website" : "Connect another website";

  if (!first && sources.length >= maxSources) return null;
  if (enabled.length === 0)
    return (
      <section className="ds-empty pulse-stack" aria-labelledby={`${id}-h`}>
        <h2 id={`${id}-h`} className="ds-empty__title">
          Analytics isn't switched on yet
        </h2>
        <p>Rebirth Web Design is still setting up the connection to Google Analytics and Cloudflare. Nothing is needed from you; this page will let you connect your website once it's ready.</p>
      </section>
    );
  if (!isAdmin)
    return first ? (
      <section className="ds-empty pulse-stack">
        <h2 className="ds-empty__title">No website is connected yet</h2>
        <p>Ask an admin of your business to connect your website's statistics here.</p>
      </section>
    ) : null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFields({});
    setError(null);
    try {
      const s: AnalyticsSource = await api.addAnalyticsSource({ provider, externalId: externalId.trim(), label: label.trim(), timezone });
      toast(`${s.label} connected`);
      setExternalId("");
      setLabel("");
      onAdded();
    } catch (err) {
      if (err instanceof PulseApiError && err.code === "validation" && err.fields) setFields(err.fields);
      else setError((err instanceof PulseApiError && ADD_ERRORS[err.code]) || "Couldn't connect the website. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }
  const field = (name: string) => (fields[name] ? { "aria-invalid": true, "aria-describedby": `${id}-${name}-err` } : {});
  const fieldError = (name: string) =>
    fields[name] ? (
      <span className="ds-error" id={`${id}-${name}-err`}>
        {fields[name]}
      </span>
    ) : null;

  return (
    <section className="ds-card pulse-analytics__panel" aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`} className="ds-section__title">
        {heading}
      </h2>
      <p>Pulse reads the numbers from the statistics service your website already uses. It adds no tracking of its own and no cookies.</p>
      {enabled.length > 1 ? (
        <div className="ds-segmented" role="group" aria-label="Statistics service">
          {enabled.map((p) => (
            <button key={p} type="button" aria-pressed={p === provider} onClick={() => setProvider(p)}>
              {ANALYTICS_PROVIDER_LABELS[p]}
            </button>
          ))}
        </div>
      ) : null}
      {provider === "ga4" && providers.ga4.serviceAccountEmail ? (
        <>
          <ol className="pulse-analytics__steps">
            <li>In Google Analytics, open Admin, then Property access management.</li>
            <li>Add the address below as a user with the Viewer role. It can read reports and change nothing.</li>
            <li>Copy the Property ID from Admin, Property details (numbers only) and paste it here.</li>
          </ol>
          <CopyCode code={providers.ga4.serviceAccountEmail} label="Copy address" />
        </>
      ) : (
        <p>For websites built and hosted by Rebirth Web Design. Paste the site tag Rebirth gave you.</p>
      )}
      <form className="pulse-analytics__form" onSubmit={submit} noValidate>
        <div className="ds-field">
          <label className="ds-label" htmlFor={`${id}-ext`}>
            {provider === "ga4" ? "Property ID" : "Site tag"}
          </label>
          <input id={`${id}-ext`} className="ds-input" required maxLength={64} inputMode={provider === "ga4" ? "numeric" : "text"} autoComplete="off" value={externalId} onChange={(e) => setExternalId(e.target.value)} {...field("externalId")} />
          {fieldError("externalId")}
        </div>
        <div className="ds-field">
          <label className="ds-label" htmlFor={`${id}-label`}>
            Website name
          </label>
          <input id={`${id}-label`} className="ds-input" required maxLength={100} placeholder="example.com.au" autoComplete="off" value={label} onChange={(e) => setLabel(e.target.value)} {...field("label")} />
          {fieldError("label")}
        </div>
        <div className="ds-field">
          <label className="ds-label" htmlFor={`${id}-tz`}>
            Time zone
          </label>
          <select id={`${id}-tz`} className="ds-input" value={timezone} onChange={(e) => setTimezone(e.target.value as typeof timezone)}>
            {ANALYTICS_TIMEZONES.map((z) => (
              <option key={z} value={z}>
                {z.replace("_", " ")}
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className="ds-button ds-button--accent" disabled={busy}>
          {busy ? "Connecting…" : "Connect website"}
        </button>
      </form>
      {error ? (
        <p className="ds-alert ds-alert--danger" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
