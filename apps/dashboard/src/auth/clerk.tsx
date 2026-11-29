import { ClerkProvider, OrganizationSwitcher, SignIn, TaskChooseOrganization, UserButton, useAuth } from "@clerk/react";
import { useMemo, type ReactNode } from "react";
import { AuthContext, type Auth } from "./context";

const appearance = {
  variables: { colorPrimary: "var(--ds-color-accent)", fontFamily: "var(--ds-font-body)", borderRadius: "14px" },
};

function SignInScreen() {
  return (
    <div className="ds-empty">
      <SignIn routing="hash" appearance={appearance} />
    </div>
  );
}

function ChooseOrg() {
  return (
    <div className="ds-empty">
      <TaskChooseOrganization redirectUrlComplete="/" appearance={appearance} />
    </div>
  );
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
  const value = useMemo<Auth>(
    () => ({
      status: !isLoaded ? "loading" : isSignedIn ? "signed-in" : "signed-out",
      orgId: orgId ?? null,
      getToken: () => getToken(),
      SignIn: SignInScreen,
      ChooseOrg,
      AccountControls,
    }),
    [isLoaded, isSignedIn, orgId, getToken],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function ClerkAuth({ publishableKey, children }: { publishableKey: string; children: ReactNode }) {
  return (
    <ClerkProvider publishableKey={publishableKey} afterSignOutUrl="/" appearance={appearance}>
      <Bridge>{children}</Bridge>
    </ClerkProvider>
  );
}
