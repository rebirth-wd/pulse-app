import { useCallback, useSyncExternalStore } from "react";

/** Tiny history router: path + search params, so every view and search is a shareable URL. */
const EVENT = "pulse:navigate";

function subscribe(cb: () => void) {
  window.addEventListener("popstate", cb);
  window.addEventListener(EVENT, cb);
  return () => {
    window.removeEventListener("popstate", cb);
    window.removeEventListener(EVENT, cb);
  };
}
const snapshot = () => location.pathname + location.search;

export function navigate(to: string, opts: { replace?: boolean } = {}) {
  if (to === snapshot()) return;
  if (opts.replace) history.replaceState(null, "", to);
  else history.pushState(null, "", to);
  window.dispatchEvent(new Event(EVENT));
}

/** The operator console and its own sign-in live under /operator (D65). Everything else is the client dashboard. */
export const OPERATOR_HOME = "/operator";
export const isOperatorPath = (path: string) => path === OPERATOR_HOME || path.startsWith(`${OPERATOR_HOME}/`);

export function useLocation(): { path: string; params: URLSearchParams } {
  const href = useSyncExternalStore(subscribe, snapshot, () => "/");
  const url = new URL(href, "http://x");
  return { path: url.pathname, params: url.searchParams };
}

/** Returns a setter that merges into the current search params (null or "" deletes). */
export function useSetParams() {
  return useCallback((patch: Record<string, string | null>, opts: { replace?: boolean } = {}) => {
    const p = new URLSearchParams(location.search);
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === "") p.delete(k);
      else p.set(k, v);
    }
    const qs = p.toString();
    navigate(location.pathname + (qs ? `?${qs}` : ""), opts);
  }, []);
}
