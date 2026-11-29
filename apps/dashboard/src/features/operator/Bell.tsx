import type { OperatorNotifications } from "@rebirth-wd/shared";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useExtraClients } from "../../lib/api";
import { timeAgo } from "../../lib/format";

const SEEN_KEY = "pulse:operator-seen";
/** Bell refresh while the tab is visible. Each poll wakes Neon, so keep it slow (D31). */
export const POLL_MS = 120_000;

const readSeen = (): number => {
  try {
    return Number(localStorage.getItem(SEEN_KEY)) || 0;
  } catch {
    return 0;
  }
};
const writeSeen = (t: number) => {
  try {
    localStorage.setItem(SEEN_KEY, String(t));
  } catch {
    /* private mode: the count just resets */
  }
};

/** Unseen = leads newer than the last time the bell was opened, plus every pending link request. */
export function unseenCount(n: OperatorNotifications | undefined, seenAt: number): number {
  if (!n) return 0;
  return n.leads.filter((l) => Date.parse(l.createdAt) > seenAt).length + n.pendingRequests.length;
}

/** Polls /v1/operator/notifications every POLL_MS while the page is visible, and on becoming visible. */
export function useNotifications(onChange?: () => void) {
  const { operator } = useExtraClients();
  const [data, setData] = useState<OperatorNotifications>();
  const changeRef = useRef(onChange);
  changeRef.current = onChange;
  const load = useCallback(async () => {
    try {
      const n = await operator.notifications();
      setData((prev) => {
        if (prev && JSON.stringify(prev) !== JSON.stringify(n)) changeRef.current?.();
        return n;
      });
    } catch {
      /* keep the last result; the next poll retries */
    }
  }, [operator]);
  useEffect(() => {
    void load();
    let timer: ReturnType<typeof setInterval> | undefined;
    const start = () => {
      clearInterval(timer);
      timer = setInterval(() => void load(), POLL_MS);
    };
    const onVis = () => {
      if (document.visibilityState === "visible") {
        void load();
        start();
      } else clearInterval(timer);
    };
    start();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [load]);
  return { data, reload: load };
}

const BellIcon = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
    <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
  </svg>
);

/** The operator's notification bell: new leads across every business, overdue tenants, link requests. */
export function Bell({ data, onOpenRequests }: { data: OperatorNotifications | undefined; onOpenRequests(): void }) {
  const [seenAt, setSeenAt] = useState(readSeen);
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const count = unseenCount(data, seenAt);
  const openedAt = useRef(seenAt);
  const open = () => {
    ref.current?.showModal();
    openedAt.current = Date.now();
    writeSeen(openedAt.current);
  };
  // Keep the old marker while the panel is open, so this visit still highlights what's new.
  const onClosed = () => setSeenAt(openedAt.current);
  const close = () => ref.current?.close();
  return (
    <>
      <button type="button" className="ds-action pulse-bell" onClick={open} aria-haspopup="dialog">
        <BellIcon />
        <span className="ds-visually-hidden">Notifications</span>
        {count > 0 ? (
          <span className="pulse-bell__count" data-testid="bell-count">
            {count > 99 ? "99+" : count}
            <span className="ds-visually-hidden"> new</span>
          </span>
        ) : null}
      </button>
      <dialog ref={ref} className="ds-drawer" aria-labelledby={titleId} onClose={onClosed}>
        <div className="ds-drawer__head">
          <h2 id={titleId} className="ds-heading pulse-grow">
            Notifications
          </h2>
          <button type="button" className="ds-action" onClick={close}>
            Close
          </button>
        </div>
        <div className="ds-drawer__body pulse-stack">
          {!data ? <p role="status">Loading…</p> : null}
          {data && data.pendingRequests.length > 0 ? (
            <section className="pulse-stack" aria-label="Waiting to be linked">
              <h3>Waiting to be linked</h3>
              <ul className="pulse-notes">
                {data.pendingRequests.map((r) => (
                  <li key={r.orgId}>
                    <p>
                      <strong>{r.orgName}</strong> asked to be linked
                    </p>
                    <span className="ds-lead__meta">
                      <time dateTime={r.requestedAt}>{timeAgo(r.requestedAt)}</time>
                    </span>
                  </li>
                ))}
              </ul>
              <button
                type="button"
                className="ds-button ds-button--accent"
                onClick={() => {
                  close();
                  onOpenRequests();
                }}
              >
                Review requests
              </button>
            </section>
          ) : null}
          {data && data.overdue.length > 0 ? (
            <section className="pulse-stack" aria-label="Overdue">
              <h3>Waiting over 24 h</h3>
              <ul className="pulse-notes">
                {data.overdue.map((o) => (
                  <li key={o.tenantId}>
                    <p>
                      <strong>{o.tenantName}</strong>: {o.count} lead{o.count === 1 ? "" : "s"} not contacted yet
                    </p>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {data ? (
            <section className="pulse-stack" aria-label="New leads">
              <h3>New leads</h3>
              {data.leads.length === 0 ? (
                <p>No leads in the last 14 days.</p>
              ) : (
                <ul className="pulse-notes">
                  {data.leads.map((l) => (
                    <li key={l.id} className={Date.parse(l.createdAt) > seenAt ? "pulse-unseen" : undefined}>
                      <p>
                        <strong>{l.tenantName}</strong>: {l.projectLabel}
                        {l.suburb ? ` in ${l.suburb}` : ""}
                      </p>
                      <span className="ds-lead__meta">
                        <time dateTime={l.createdAt}>{timeAgo(l.createdAt)}</time>
                        {Date.parse(l.createdAt) > seenAt ? <span className="ds-badge ds-badge--new"> New</span> : null}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ) : null}
        </div>
      </dialog>
    </>
  );
}
