import { ClerkProvider, OrganizationSwitcher, SignIn, SignUp, TaskChooseOrganization, UserButton, useAuth, useClerk, useOrganization, useUser } from "@clerk/react";
import { useMemo, type ReactNode } from "react";
import { isOperatorPath, OPERATOR_HOME, useLocation } from "../lib/router";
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

// D65: the operator sign-in has no "Sign up" link (businesses sign up at the client sign-in) and returns to /operator.
const operatorAppearance = { ...appearance, elements: { footerAction: { display: "none" } } };

function OperatorSignInScreen() {
  return <SignIn routing="hash" forceRedirectUrl={OPERATOR_HOME} appearance={operatorAppearance} />;
}

/** Where this visitor's sign-in lives: the operator's at /operator, a business's at the root. */
const useHome = () => (isOperatorPath(useLocation().path) ? OPERATOR_HOME : SIGN_IN_URL);

function ChooseOrg() {
  return <TaskChooseOrganization redirectUrlComplete={useHome()} appearance={appearance} />;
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
  const { user } = useUser();
  const { signOut } = useClerk();
  const orgName = organization?.name ?? null;
  const userLabel = user?.primaryEmailAddress?.emailAddress ?? null;
  const value = useMemo<Auth>(
    () => ({
      status: !isLoaded ? "loading" : isSignedIn ? "signed-in" : "signed-out",
      orgId: orgId ?? null,
      orgName,
      getToken: () => getToken(),
      userLabel,
      SignIn: SignInScreen,
      OperatorSignIn: OperatorSignInScreen,
      signOut: (to) => void signOut({ redirectUrl: to }),
      ChooseOrg,
      AccountControls,
    }),
    [isLoaded, isSignedIn, orgId, orgName, userLabel, getToken, signOut],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function ClerkAuth({ publishableKey, children }: { publishableKey: string; children: ReactNode }) {
  // An operator who signs out, or still has to pick an organisation, stays on the operator side (D65).
  const home = useHome();
  return (
    <ClerkProvider
      publishableKey={publishableKey}
      signInUrl={home}
      signUpUrl={SIGN_UP_URL}
      taskUrls={{ "choose-organization": home }}
      afterSignOutUrl={home}
      appearance={appearance}
    >
      <Bridge>{children}</Bridge>
    </ClerkProvider>
  );
}
