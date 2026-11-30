import { PulseApiError, type AiDraftRequest, type AiStatus, type DashboardClient } from "@rebirth-wd/shared";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useApi, useMe } from "../../lib/api";
import "./ai.css";

/**
 * AI drafts (D39). Other features place <AiDraft> beside the field a draft would go into. It renders nothing
 * unless the business's plan has AI drafts and a provider is switched on, so pages look the same without it.
 */

/** One status read per business, shared by every button on the page and kept for five minutes. */
let cache: { tenantId: string; at: number; status: Promise<AiStatus | null> } | undefined;
const FRESH_MS = 5 * 60_000;
function loadStatus(api: DashboardClient, tenantId: string): Promise<AiStatus | null> {
  if (!cache || cache.tenantId !== tenantId || Date.now() - cache.at > FRESH_MS) cache = { tenantId, at: Date.now(), status: api.aiStatus().catch(() => null) };
  return cache.status;
}
/** For tests. */
export const resetAiStatus = () => (cache = undefined);

export function useAiStatus(): AiStatus | null {
  const api = useApi();
  const me = useMe();
  const has = me.entitlements.modules.includes("ai");
  const [status, setStatus] = useState<AiStatus | null>(null);
  useEffect(() => {
    if (!has) return;
    let live = true;
    void loadStatus(api, me.tenant.id).then((s) => live && setStatus(s));
    return () => {
      live = false;
    };
  }, [api, has, me.tenant.id]);
  return has ? status : null;
}

const ERRORS: Record<string, string> = {
  limit_reached: "You've used today's AI drafts. More are available tomorrow.",
  ai_off: "AI drafts aren't switched on.",
  vision_off: "Photo descriptions aren't switched on.",
  module_locked: "AI drafts aren't part of your plan.",
};

interface Props {
  /** The button, e.g. "Draft this post with AI". */
  label: string;
  /** What to ask for, or a sentence saying what the person needs to fill in first. */
  build(): AiDraftRequest | string;
  /** The button that takes the draft, e.g. "Use this draft". */
  useLabel: string;
  onUse(text: string): void;
  /** Photo descriptions need a provider that reads images. */
  needsVision?: boolean;
  /** Extra actions for the draft, beside the use button. */
  extra?(text: string): ReactNode;
  rows?: number;
}

export function AiDraft({ label, build, useLabel, onUse, needsVision, extra, rows = 8 }: Props) {
  const api = useApi();
  const status = useAiStatus();
  const id = useId();
  const box = useRef<HTMLTextAreaElement>(null);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [used, setUsed] = useState<number | null>(null);

  // Focus moves to the draft when it arrives, not on every edit.
  const ready = text !== null;
  useEffect(() => {
    if (ready) box.current?.focus();
  }, [ready]);

  if (!status?.enabled || (needsVision && !status.vision)) return null;
  const left = Math.max(0, status.perDay - (used ?? status.usedToday));

  async function ask() {
    const request = build();
    if (typeof request === "string") {
      setError(request);
      return;
    }
    setError("");
    setBusy(true);
    try {
      const draft = await api.aiDraft(request);
      setUsed(draft.usedToday);
      setText(draft.text);
    } catch (e) {
      const code = e instanceof PulseApiError ? e.code : "";
      const field = e instanceof PulseApiError && e.fields ? Object.values(e.fields)[0] : undefined;
      setError(field ?? ERRORS[code] ?? "The draft didn't come through. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="pulse-ai">
      {text === null ? (
        <div className="pulse-ai__ask">
          <button type="button" className="ds-button ds-button--soft" disabled={busy || left === 0} onClick={() => void ask()}>
            {busy ? "Writing a draft…" : label}
          </button>
          <span className="ds-hint">{left === 0 ? "You've used today's AI drafts. More are available tomorrow." : `${left} of ${status.perDay} AI drafts left today.`}</span>
        </div>
      ) : (
        <div className="pulse-ai__draft ds-field">
          <label className="ds-label" htmlFor={id}>
            AI draft
          </label>
          <span className="ds-hint" id={`${id}-hint`}>
            Written by AI from what you gave it. Check the facts and make it yours before you use it.
          </span>
          <textarea ref={box} id={id} className="ds-input" rows={rows} value={text} aria-describedby={`${id}-hint`} onChange={(e) => setText(e.target.value)} />
          <div className="pulse-ai__actions">
            <button
              type="button"
              className="ds-button ds-button--accent"
              disabled={!text.trim()}
              onClick={() => {
                onUse(text.trim());
                setText(null);
              }}
            >
              {useLabel}
            </button>
            {extra?.(text.trim())}
            <button type="button" className="ds-button ds-button--soft" onClick={() => setText(null)}>
              Discard draft
            </button>
          </div>
        </div>
      )}
      <span role="status" className="ds-visually-hidden">
        {busy ? "Writing a draft" : text !== null ? "Draft ready" : ""}
      </span>
      {error ? (
        <span className="ds-error" role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}
