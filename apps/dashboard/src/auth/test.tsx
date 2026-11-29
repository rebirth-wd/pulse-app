/**
 * E2E-only auth adapter, compiled in only when VITE_AUTH_MODE=test (never in the deployed build; a test
 * checks the production bundle). Reads a token that Playwright signs with a throwaway key the local API trusts.
 */
import { useMemo, useState, type ReactNode } from "react";
import { AuthContext, type Auth } from "./context";

const KEY = "pulse:test-token";

const read = (): string | null => {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
};

function orgFrom(token: string | null): { id: string | null; name: string | null } {
  if (!token) return { id: null, name: null };
  try {
    const payload = JSON.parse(atob(token.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/"))) as { o?: { id?: string; slg?: string } };
    // The org's slug stands in for its display name (Clerk's React SDK supplies the real name).
    return { id: payload.o?.id ?? null, name: payload.o?.slg ?? null };
  } catch {
    return { id: null, name: null };
  }
}

export function TestAuth({ children }: { children: ReactNode }) {
  const [token] = useState(read);
  const value = useMemo<Auth>(
    () => ({
      status: token ? "signed-in" : "signed-out",
      orgId: orgFrom(token).id,
      orgName: orgFrom(token).name,
      getToken: async () => token,
      SignIn: () => (
        <div className="ds-empty">
          <h1 className="ds-empty__title">Sign in</h1>
          <p>Test mode: no token.</p>
        </div>
      ),
      ChooseOrg: () => (
        <div className="ds-empty">
          <h1 className="ds-empty__title">Choose a business</h1>
        </div>
      ),
      AccountControls: () => (
        <button
          type="button"
          className="ds-action"
          onClick={() => {
            localStorage.removeItem(KEY);
            location.assign("/");
          }}
        >
          Sign out
        </button>
      ),
    }),
    [token],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
