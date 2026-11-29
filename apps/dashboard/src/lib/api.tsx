import { createDashboardClient, type DashboardClient, type DashboardMe } from "@rebirth-wd/shared";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";

export const ApiContext = createContext<DashboardClient | null>(null);

export function useApi(): DashboardClient {
  const c = useContext(ApiContext);
  if (!c) throw new Error("ApiContext missing");
  return c;
}

export const makeClient = (baseUrl: string, getToken: () => Promise<string | null>) => createDashboardClient(baseUrl, getToken);

/** The signed-in business: tenant, role and sites. Loaded once by the shell. */
export const MeContext = createContext<DashboardMe | null>(null);
export function useMe(): DashboardMe {
  const m = useContext(MeContext);
  if (!m) throw new Error("MeContext missing");
  return m;
}

export interface AsyncState<T> {
  data: T | undefined;
  error: unknown;
  loading: boolean;
  reload(): void;
}

/** Minimal fetch-on-change hook. Ignores stale responses when `deps` change mid-flight. */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]): AsyncState<T> {
  const [state, setState] = useState<{ data: T | undefined; error: unknown; loading: boolean }>({ data: undefined, error: undefined, loading: true });
  const [tick, setTick] = useState(0);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const key = JSON.stringify(deps);
  useEffect(() => {
    let live = true;
    setState((s) => ({ ...s, loading: true }));
    fnRef.current().then(
      (data) => {
        if (live) setState({ data, error: undefined, loading: false });
      },
      (error: unknown) => {
        if (live) setState((s) => ({ data: s.data, error, loading: false }));
      },
    );
    return () => {
      live = false;
    };
  }, [key, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { ...state, reload };
}
