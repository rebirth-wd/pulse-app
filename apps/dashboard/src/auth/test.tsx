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

function orgFrom(token: string | null): { id: string | null; name: string | null; user: string | null } {
  if (!token) return { id: null, name: null, user: null };
  try {
    const payload = JSON.parse(atob(token.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/"))) as { sub?: string; o?: { id?: string; slg?: string } };
    // The org's slug stands in for its display name, and the user id for the email (Clerk's React SDK supplies the real ones).
    return { id: payload.o?.id ?? null, name: payload.o?.slg ?? null, user: payload.sub ?? null };
  } catch {
    return { id: null, name: null, user: null };
  }
}

const signOut = (to: string) => {
  localStorage.removeItem(KEY);
  location.assign(to);
};

export function TestAuth({ children }: { children: ReactNode }) {
  const [token] = useState(read);
  const value = useMemo<Auth>(
    () => ({
      status: token ? "signed-in" : "signed-out",
      orgId: orgFrom(token).id,
      orgName: orgFrom(token).name,
      userLabel: orgFrom(token).user,
      getToken: async () => token,
      OperatorSignIn: () => <p>Test mode: no token.</p>,
      signOut,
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
          onClick={() => signOut("/")}
        >
          Sign out
        </button>
      ),
    }),
    [token],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
