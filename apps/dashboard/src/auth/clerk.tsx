import { ClerkProvider, OrganizationSwitcher, SignIn, SignUp, TaskChooseOrganization, UserButton, useAuth, useOrganization } from "@clerk/react";
import { useMemo, type ReactNode } from "react";
import { useLocation } from "../lib/router";
import { AuthContext, type Auth } from "./context";

// Every Clerk step (sign-in, sign-up, email code, choose organisation) renders inside the dashboard, in the
// centred auth frame, so nobody lands on the hosted Account Portal. Steps within a flow use hash routing.
export const SIGN_IN_URL = "/";
export const SIGN_UP_URL = "/sign-up";

const appearance = {
  variables: { colorPrimary: "var(--ds-color-accent)", fontFamily: "var(--ds-font-body)", borderRadius: "14px" },
};

function SignInScreen() {
  const { path } = useLocation();
  return path === SIGN_UP_URL ? (
    <SignUp routing="hash" signInUrl={SIGN_IN_URL} appearance={appearance} />
  ) : (
    <SignIn routing="hash" signUpUrl={SIGN_UP_URL} appearance={appearance} />
  );
}

function ChooseOrg() {
  return <TaskChooseOrganization redirectUrlComplete="/" appearance={appearance} />;
}

function AccountControls() {
  return (
    <>
      <OrganizationSwitcher hidePersonal afterSelectOrganizationUrl="/" appearance={appearance} />
      <UserButton appearance={appearance} />
    </>
  );
}

function Bridge({ children }: { children: ReactNode }) {
  // treatPendingAsSignedOut: false so a session still choosing an org is "signed in, no org" (ChooseOrg),
  // not "signed out".
  const { isLoaded, isSignedIn, orgId, getToken } = useAuth({ treatPendingAsSignedOut: false });
  const { organization } = useOrganization();
  const orgName = organization?.name ?? null;
  const value = useMemo<Auth>(
    () => ({
      status: !isLoaded ? "loading" : isSignedIn ? "signed-in" : "signed-out",
      orgId: orgId ?? null,
      orgName,
      getToken: () => getToken(),
      SignIn: SignInScreen,
      ChooseOrg,
      AccountControls,
    }),
    [isLoaded, isSignedIn, orgId, orgName, getToken],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function ClerkAuth({ publishableKey, children }: { publishableKey: string; children: ReactNode }) {
  return (
    <ClerkProvider
      publishableKey={publishableKey}
      signInUrl={SIGN_IN_URL}
      signUpUrl={SIGN_UP_URL}
      taskUrls={{ "choose-organization": "/" }}
      afterSignOutUrl="/"
      appearance={appearance}
    >
      <Bridge>{children}</Bridge>
    </ClerkProvider>
  );
}
