import { PulseApiError, TenantSettingsUpdate, type FeatureKey, type OperatorTenant, type TenantFeatures } from "@rebirth-wd/shared";
import { useEffect, useId, useState, type FormEvent } from "react";
import { useAsync, useExtraClients } from "../../lib/api";
import { formatDateTime } from "../../lib/format";
import { useToast } from "../../lib/toast";
import "./tenant-features.css";

const ERRORS: Record<string, string> = {
  not_configured: "This feature isn't set up yet, so it can't be switched on.",
  encryption_not_configured: "The API has no SETTINGS_ENCRYPTION_KEY yet, so a key can't be stored. Add that secret first.",
  feature_off: "Switch on Attribution and reporting for this business first.",
  tenant_not_found: "That business is gone. Refresh the page.",
};
const errorText = (e: unknown) => (e instanceof PulseApiError ? (ERRORS[e.code] ?? "Something went wrong. Try again.") : "Couldn't reach Pulse. Check your connection.");

/**
 * Operator console: one business's feature toggles and settings. Every feature starts off. The Resend key
 * field is write-only: the API never sends a saved key back, only whether one is saved.
 */
export function FeaturesPanel({ tenant: t, onClose, onChanged }: { tenant: OperatorTenant; onClose(): void; onChanged(): void }) {
  const { features: api } = useExtraClients();
  const toast = useToast();
  const id = useId();
  const loaded = useAsync(() => api.tenantFeatures(t.id), [t.id]);
  const [data, setData] = useState<TenantFeatures | null>(null);
  const [busy, setBusy] = useState(false);
  const [fromEmail, setFromEmail] = useState("");
  const [aiModel, setAiModel] = useState("");
  const [key, setKey] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (loaded.data) {
      setData(loaded.data);
      setFromEmail(loaded.data.settings.fromEmail ?? "");
      setAiModel(loaded.data.settings.aiModel ?? "");
    }
  }, [loaded.data]);

  async function run(fn: () => Promise<TenantFeatures>, done: string): Promise<boolean> {
    setBusy(true);
    try {
      setData(await fn());
      toast(done);
      onChanged();
      return true;
    } catch (e) {
      if (e instanceof PulseApiError && e.fields) setErrors(e.fields);
      else toast(errorText(e));
      return false;
    } finally {
      setBusy(false);
    }
  }

  const toggle = (feature: FeatureKey, label: string, on: boolean) => void run(() => api.setTenantFeature(t.id, feature, on), `${label} switched ${on ? "on" : "off"} for ${t.name}`);

  async function save(e: FormEvent, resendApiKey?: string | null) {
    e.preventDefault();
    const parsed = TenantSettingsUpdate.safeParse({ fromEmail, aiModel, ...(resendApiKey === null ? { resendApiKey: null } : key.trim() ? { resendApiKey: key } : {}) });
    if (!parsed.success) {
      const f: Record<string, string> = {};
      for (const i of parsed.error.issues) f[i.path.join(".")] ??= i.message;
      setErrors(f);
      return;
    }
    setErrors({});
    // The key leaves this form once, over HTTPS, and is cleared from the page as soon as it is saved.
    if (await run(() => api.saveTenantSettings(t.id, parsed.data), resendApiKey === null ? `Resend key removed for ${t.name}` : `Settings saved for ${t.name}`)) setKey("");
  }

  async function sendReport() {
    setBusy(true);
    try {
      await api.sendMonthlyReport(t.id);
      toast(`Report queued for ${t.notifyEmail || t.name}`);
    } catch (e) {
      toast(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  if (!data)
    return (
      <div className="ds-card pulse-features" data-testid="features-panel">
        {loaded.error ? (
          <p className="ds-alert ds-alert--danger" role="alert">
            {errorText(loaded.error)}
          </p>
        ) : (
          <p role="status">Loading features…</p>
        )}
        <button type="button" className="ds-action" onClick={onClose}>
          Done
        </button>
      </div>
    );

  const s = data.settings;
  const attributionOn = data.features.some((f) => f.key === "attribution" && f.enabled);
  const field = (name: "fromEmail" | "aiModel" | "resendApiKey", label: string, hint: string, value: string, set: (v: string) => void, type = "text") => (
    <div className="ds-field">
      <label className="ds-label" htmlFor={`${id}-${name}`}>
        {label}
      </label>
      <span className="ds-hint" id={`${id}-${name}-hint`}>
        {hint}
      </span>
      <input
        id={`${id}-${name}`}
        className="ds-input"
        type={type}
        value={value}
        autoComplete={type === "password" ? "new-password" : "off"}
        spellCheck={false}
        disabled={busy || (name === "resendApiKey" && !s.canStoreKeys)}
        onChange={(e) => set(e.target.value)}
        aria-invalid={errors[name] ? true : undefined}
        aria-describedby={`${id}-${name}-hint${errors[name] ? ` ${id}-${name}-err` : ""}`}
      />
      {errors[name] ? (
        <span className="ds-error" id={`${id}-${name}-err`}>
          {errors[name]}
        </span>
      ) : null}
    </div>
  );

  return (
    <div className="ds-card pulse-stack pulse-features" data-testid="features-panel">
      <fieldset className="ds-fieldset">
        <legend>Features for {t.name}</legend>
        <ul className="pulse-features__list">
          {data.features.map((f) => (
            <li key={f.key} className="pulse-features__item" data-feature={f.key}>
              <input
                type="checkbox"
                role="switch"
                className="pulse-switch"
                id={`${id}-${f.key}`}
                checked={f.enabled}
                disabled={busy || (!f.available && !f.enabled)}
                aria-describedby={`${id}-${f.key}-sum`}
                onChange={(e) => toggle(f.key, f.label, e.target.checked)}
              />
              <div>
                <label htmlFor={`${id}-${f.key}`}>{f.label}</label>{" "}
                <span className={`ds-badge ${f.enabled ? "ds-badge--won" : f.available ? "ds-badge--lost" : "ds-badge--quoted"}`}>{f.available || f.enabled ? (f.enabled ? "On" : "Off") : (f.note ?? "Not configured")}</span>
                <p className="ds-hint" id={`${id}-${f.key}-sum`}>
                  {f.summary}
                  {!f.available ? " It can't be switched on until a provider is connected." : ""}
                </p>
              </div>
            </li>
          ))}
        </ul>
      </fieldset>

      <form className="pulse-stack" onSubmit={(e) => void save(e)} noValidate>
        <h3 className="pulse-features__h">Email and AI settings</h3>
        {field("fromEmail", "Send from", "An address on the domain this business verified in its own Resend account. Leave empty to send from Pulse.", fromEmail, setFromEmail, "email")}
        {field(
          "resendApiKey",
          s.resendKeySet ? "Replace the Resend API key" : "Resend API key",
          s.canStoreKeys
            ? s.resendKeySet
              ? `A key is saved${s.resendKeyUpdatedAt ? ` (${formatDateTime(s.resendKeyUpdatedAt)})` : ""}. It is stored encrypted and is never shown again. Leave this empty to keep it.`
              : "This business's own Resend key. Stored encrypted and never shown again."
            : "Keys can't be stored yet: the API needs its SETTINGS_ENCRYPTION_KEY secret.",
          key,
          setKey,
          "password",
        )}
        {field("aiModel", "AI model for suggested replies", `An OpenRouter model id. Leave empty for the default (${s.aiModelDefault}).`, aiModel, setAiModel)}
        <div className="pulse-row">
          <button type="submit" className="ds-action ds-action--primary" disabled={busy}>
            Save settings
          </button>
          {s.resendKeySet ? (
            <button type="button" className="ds-action" disabled={busy} onClick={(e) => void save(e, null)}>
              Remove the saved key
            </button>
          ) : null}
        </div>
        <p className="ds-hint" data-testid="resend-key-state">
          {s.resendKeySet ? "Resend key: saved." : "Resend key: none saved. Email goes out through Pulse."}
        </p>
      </form>

      <div className="pulse-row">
        <button type="button" className="ds-action" disabled={busy || !attributionOn} aria-describedby={`${id}-report-hint`} onClick={() => void sendReport()}>
          Send the monthly report now
        </button>
        <span className="ds-hint pulse-grow" id={`${id}-report-hint`}>
          {attributionOn ? `Emails this month so far to ${t.notifyEmail || "the business"}. For testing.` : "Needs Attribution and reporting switched on."}
        </span>
        <button type="button" className="ds-action" onClick={onClose}>
          Done
        </button>
      </div>
    </div>
  );
}
