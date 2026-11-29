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

function orgFrom(token: string | null): string | null {
  if (!token) return null;
  try {
    const payload = JSON.parse(atob(token.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/"))) as { o?: { id?: string } };
    return payload.o?.id ?? null;
  } catch {
    return null;
  }
}

export function TestAuth({ children }: { children: ReactNode }) {
  const [token] = useState(read);
  const value = useMemo<Auth>(
    () => ({
      status: token ? "signed-in" : "signed-out",
      orgId: orgFrom(token),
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
