import {
  createDashboardClient,
  createFeatureClient,
  createOnboardingClient,
  createOperatorClient,
  createSupportClient,
  type DashboardClient,
  type DashboardMe,
  type FeatureClient,
  type FeatureKey,
  type OnboardingClient,
  type OperatorClient,
  type SupportClient,
} from "@rebirth-wd/shared";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";

export const ApiContext = createContext<DashboardClient | null>(null);

export function useApi(): DashboardClient {
  const c = useContext(ApiContext);
  if (!c) throw new Error("ApiContext missing");
  return c;
}

export const makeClient = (baseUrl: string, getToken: () => Promise<string | null>) => createDashboardClient(baseUrl, getToken);

/** Operator (/v1/operator/*) and "Link this business" (/v1/onboarding/*) clients, made once by App. */
export interface ExtraClients {
  operator: OperatorClient;
  onboarding: OnboardingClient;
  /** Phase 1 features: reply drafts, response clock, sources, and the operator's per-client toggles. */
  features: FeatureClient;
  /** "Report a problem" (D57): the business sends, the operator reads. */
  support: SupportClient;
}
export const makeExtraClients = (baseUrl: string, getToken: () => Promise<string | null>): ExtraClients => ({
  operator: createOperatorClient(baseUrl, getToken),
  onboarding: createOnboardingClient(baseUrl, getToken),
  features: createFeatureClient(baseUrl, getToken),
  support: createSupportClient(baseUrl, getToken),
});
export const ExtraClientsContext = createContext<ExtraClients | null>(null);
export function useExtraClients(): ExtraClients {
  const c = useContext(ExtraClientsContext);
  if (!c) throw new Error("ExtraClientsContext missing");
  return c;
}

/** The signed-in business: tenant, role and sites. Loaded once by the shell. */
export const MeContext = createContext<DashboardMe | null>(null);
export function useMe(): DashboardMe {
  const m = useContext(MeContext);
  if (!m) throw new Error("MeContext missing");
  return m;
}

/** Whether the operator switched `feature` on for the signed-in business. Off: nothing of it is rendered or fetched. */
export function useFeature(feature: FeatureKey): boolean {
  return useMe().features?.includes(feature) ?? false;
}
/** Fetches /me again, e.g. after a website was added. */
export const ReloadMeContext = createContext<() => void>(() => {});
export const useReloadMe = () => useContext(ReloadMeContext);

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
