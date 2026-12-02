import { createContext, useContext, type ComponentType } from "react";

/**
 * The dashboard talks to auth only through this interface. Production uses Clerk (auth/clerk.tsx).
 * E2E builds (VITE_AUTH_MODE=test) use auth/test.tsx: it can only send tokens, and the API still verifies
 * every token's signature, issuer and azp, so the test adapter grants nothing by itself.
 */
export interface Auth {
  status: "loading" | "signed-out" | "signed-in";
  /** Active Organization id; null when signed in without one. */
  orgId: string | null;
  /** Active Organization's display name, when known (shown to the operator with a link request). */
  orgName?: string | null;
  getToken(): Promise<string | null>;
  /** Who is signed in, as they would recognise it (their email), when known. */
  userLabel?: string | null;
  /** Full-screen sign-in for businesses, with the way to sign up. */
  SignIn: ComponentType;
  /** Sign-in for Rebirth staff at /operator (D65): no sign-up, and it lands back on /operator. */
  OperatorSignIn: ComponentType;
  /** Ends the session and opens `to`, so a different account can sign in there. */
  signOut(to: string): void;
  /** Shown when signed in without an active org: pick or create one. */
  ChooseOrg: ComponentType;
  /** App-bar controls: org switcher and user menu. */
  AccountControls: ComponentType;
}

export const AuthContext = createContext<Auth | null>(null);

export function useAuthAdapter(): Auth {
  const a = useContext(AuthContext);
  if (!a) throw new Error("AuthContext missing");
  return a;
}
