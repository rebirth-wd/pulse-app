import { LIVE_MODULES, MODULE_KEYS, MODULE_LABELS, PLANS, PulseApiError, sortModules, type ModuleKey, type PlanFeatures, type PlanFeaturesRow, type PlanId } from "@rebirth-wd/shared";
import { useEffect, useState, type ComponentType } from "react";
import { useAsync, useExtraClients } from "../../lib/api";
import { navigate } from "../../lib/router";
import { useToast } from "../../lib/toast";
import { useNotifications } from "./Bell";
import { OperatorBar } from "./OperatorBar";
import "./plan-features.css";

type Draft = Record<PlanId, ModuleKey[]>;

const same = (a: readonly ModuleKey[], b: readonly ModuleKey[]) => sortModules(a).join() === sortModules(b).join();
const planName = (id: unknown) => PLANS[id as PlanId]?.name ?? String(id ?? "?");
const labels = (ms: readonly ModuleKey[]) => ms.map((m) => MODULE_LABELS[m] ?? String(m)).join(", ");
const businesses = (n: number) => (n === 1 ? "1 business" : `${n} businesses`);

/** "adds AI drafts; removes Site content" for one plan going from `from` to `to`. */
function changeText(from: readonly ModuleKey[], to: readonly ModuleKey[]): string {
  const added = to.filter((m) => !from.includes(m));
  const removed = from.filter((m) => !to.includes(m));
  return [added.length ? `adds ${labels(added)}` : "", removed.length ? `removes ${labels(removed)}` : ""].filter(Boolean).join("; ");
}

/** The Activity line for a saved or reset plan map, from the audit row's `changes`. */
export function describePlanChanges(changes: unknown): string {
  if (!Array.isArray(changes) || changes.length === 0) return "no change";
  return (changes as Array<{ plan?: unknown; from?: unknown; to?: unknown }>)
    .map((c) => `${planName(c.plan)} ${changeText(Array.isArray(c.from) ? (c.from as ModuleKey[]) : [], Array.isArray(c.to) ? (c.to as ModuleKey[]) : [])}`)
    .join(". ");
}

const toDraft = (rows: readonly PlanFeaturesRow[]) => Object.fromEntries(rows.map((r) => [r.plan, [...r.modules]])) as Draft;

/**
 * Operator page at /operator/plans (D62): which features each plan includes, as a plans-by-features grid.
 * Ticks are a draft until "Save changes"; the save is audited and reaches every business on the plan at once.
 * Prices and Stripe are not part of this, and a feature set by hand for one business still wins over its plan.
 */
export function PlanFeaturesPage({ AccountControls }: { AccountControls: ComponentType }) {
  const { operator } = useExtraClients();
  const toast = useToast();
  const bell = useNotifications();
  const loaded = useAsync(() => operator.planFeatures(), []);
  const [saved, setSaved] = useState<PlanFeatures | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (loaded.data) {
      setSaved(loaded.data);
      setDraft(toDraft(loaded.data.plans));
    }
  }, [loaded.data]);

  const rows = saved?.plans ?? [];
  const changed = draft ? rows.filter((r) => !same(r.modules, draft[r.plan])) : [];
  const customised = rows.some((r) => !same(r.modules, r.defaults));
  const reach = changed.reduce((n, r) => n + r.businesses, 0);

  const toggle = (plan: PlanId, module: ModuleKey, on: boolean) => {
    setConfirmReset(false);
    setDraft((d) => (d ? { ...d, [plan]: sortModules(on ? [...d[plan], module] : d[plan].filter((m) => m !== module)) } : d));
  };

  async function run(fn: () => Promise<PlanFeatures>, done: string) {
    setBusy(true);
    setError(null);
    try {
      const next = await fn();
      setSaved(next);
      setDraft(toDraft(next.plans));
      setConfirmReset(false);
      toast(done);
    } catch (e) {
      setError(
        e instanceof PulseApiError
          ? e.code === "not_operator"
            ? "Your account isn't an operator."
            : "That didn't save. Nothing was changed. Try again."
          : "Couldn't reach Pulse. Check your connection. Nothing was changed.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <OperatorBar current="/operator/plans" notifications={bell.data} onOpenRequests={() => navigate("/operator")} AccountControls={AccountControls} />
      <main id="main" className="ds-container pulse-main pulse-plan-features" tabIndex={-1}>
        <header className="pulse-plan-features__intro">
          <h1 className="ds-heading">Plans and features</h1>
          <p>Switch on the features each plan includes. Nothing changes until you press Save changes. Prices stay as they are.</p>
        </header>

        {loaded.error && !saved ? (
          <div className="ds-empty" role="alert">
            <h2 className="ds-empty__title">We couldn't load the plans</h2>
            <button type="button" className="ds-button ds-button--accent" onClick={loaded.reload}>
              Try again
            </button>
          </div>
        ) : !saved || !draft ? (
          <p role="status">Loading plans…</p>
        ) : (
          <form
            className="pulse-stack"
            onSubmit={(e) => {
              e.preventDefault();
              if (changed.length === 0) return;
              void run(() => operator.savePlanFeatures(changed.map((r) => ({ plan: r.plan, modules: draft[r.plan] }))), "Plan features saved");
            }}
          >
            <div className="pulse-plan-features__scroll" role="region" aria-labelledby="plan-grid-caption" tabIndex={0}>
              <table className="pulse-plan-features__grid">
                <caption id="plan-grid-caption" className="ds-visually-hidden">
                  Features in each plan
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Feature</th>
                    {rows.map((r) => (
                      <th scope="col" key={r.plan} data-plan={r.plan}>
                        {planName(r.plan)}
                        <span className="ds-hint">{businesses(r.businesses)}</span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {MODULE_KEYS.map((m) => (
                    <tr key={m} data-module={m}>
                      <th scope="row">
                        {MODULE_LABELS[m]}
                        {LIVE_MODULES.includes(m) ? null : <span className="ds-hint">Not switched on yet</span>}
                      </th>
                      {rows.map((r) => {
                        const on = draft[r.plan].includes(m);
                        const dirty = on !== r.modules.includes(m);
                        return (
                          <td key={r.plan} data-changed={dirty ? "true" : undefined}>
                            <input
                              type="checkbox"
                              role="switch"
                              className="pulse-switch"
                              checked={on}
                              disabled={busy}
                              aria-label={`${MODULE_LABELS[m]} in ${planName(r.plan)}`}
                              onChange={(e) => toggle(r.plan, m, e.target.checked)}
                            />
                            {dirty ? (
                              <span className="pulse-plan-features__mark">{on ? "adding" : "removing"}</span>
                            ) : (
                              <span className="pulse-switch__state" aria-hidden="true">
                                {on ? "On" : "Off"}
                              </span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="ds-card pulse-stack pulse-plan-features__pending" aria-live="polite">
              {changed.length === 0 ? (
                <p>No unsaved changes.{customised ? " Some plans differ from the defaults." : " Every plan is on its default."}</p>
              ) : (
                <>
                  <h2 className="pulse-plan-features__h">Not saved yet</h2>
                  <ul>
                    {changed.map((r) => (
                      <li key={r.plan} data-pending={r.plan}>
                        <strong>{planName(r.plan)}</strong> {changeText(r.modules, draft[r.plan])} ({businesses(r.businesses)} on it)
                      </li>
                    ))}
                  </ul>
                  <p>{reach === 0 ? "No business is on these plans yet." : `Saving changes what ${businesses(reach)} can use straight away.`}</p>
                </>
              )}
            </div>

            {error ? (
              <p className="ds-alert ds-alert--danger" role="alert">
                {error}
              </p>
            ) : null}

            <div className="pulse-row">
              <button type="submit" className="ds-button ds-button--accent" disabled={busy || changed.length === 0}>
                {busy ? "Saving…" : "Save changes"}
              </button>
              <button type="button" className="ds-button ds-button--soft" disabled={busy || changed.length === 0} onClick={() => setDraft(toDraft(rows))}>
                Undo changes
              </button>
              {confirmReset ? (
                <>
                  <button type="button" className="ds-button ds-button--soft" disabled={busy} onClick={() => void run(() => operator.resetPlanFeatures(), "Plans are back to the defaults")}>
                    Confirm reset
                  </button>
                  <button type="button" className="ds-action" onClick={() => setConfirmReset(false)}>
                    Keep
                  </button>
                </>
              ) : (
                <button type="button" className="ds-action" disabled={busy || (!customised && changed.length === 0)} onClick={() => setConfirmReset(true)}>
                  Reset to defaults
                </button>
              )}
            </div>
            {confirmReset ? (
              <p className="ds-hint" role="status">
                This puts every plan back to: {rows.map((r) => `${planName(r.plan)}: ${labels(r.defaults) || "nothing"}`).join(". ")}.
              </p>
            ) : null}

            <ul className="ds-hint pulse-plan-features__notes">
              <li>A feature you switched on or off for one business (Businesses, then Plan) still wins over its plan.</li>
              <li>Dashboards follow a save straight away. A website's enquiry form can take up to 5 minutes.</li>
              <li>The plan page in the dashboard and the sign-up plan step show what you save here. The public Pulse website catches up within a few hours.</li>
              <li>Managed is your retainer plan and is never sold online. Free is what a business falls back to when a paid plan ends.</li>
              <li>Each save is recorded under Activity on the Businesses page.</li>
            </ul>
          </form>
        )}
      </main>
    </>
  );
}
