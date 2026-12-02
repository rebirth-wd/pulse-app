import { MODULE_KEYS, PulseApiError, siteModules } from "@rebirth-wd/shared";
import { useEffect, useMemo, type ReactNode } from "react";
import { useAuthAdapter } from "./auth/context";
import { Locked } from "./features/billing/Locked";
import { PaymentBanner } from "./features/billing/PaymentBanner";
import { features } from "./features/registry";
import { configuredSite } from "./features/site-content/SiteContent";
import { AddWebsite } from "./features/site-setup/AddWebsite";
import { enabled, toggledPages } from "./features/toggled";
import { ApiContext, ExtraClientsContext, MeContext, ReloadMeContext, makeClient, makeExtraClients, useApi, useAsync, useMe } from "./lib/api";
import { LinkBusiness, NotActive } from "./features/link/LinkBusiness";
import { OperatorApp } from "./features/operator/Operator";
import { ReportProblem } from "./features/support/ReportProblem";
import { isOperatorPath, navigate, useLocation } from "./lib/router";
import { Logo } from "./lib/Logo";
import { ToastProvider } from "./lib/toast";

/** Auth gate, then the business shell. Everything below needs a signed-in user with a linked org. */
export function App({ apiBase }: { apiBase: string }) {
  const auth = useAuthAdapter();
  const client = useMemo(() => makeClient(apiBase, auth.getToken), [apiBase, auth.getToken]);
  const extra = useMemo(() => makeExtraClients(apiBase, auth.getToken), [apiBase, auth.getToken]);
  const { path } = useLocation();
  if (auth.status === "loading") return <Splash>Loading…</Splash>;
  const operatorArea = isOperatorPath(path);
  // Two front doors (D65): businesses sign in at the root, Rebirth staff at /operator.
  if (auth.status === "signed-out")
    return operatorArea ? (
      <Frame>
        <div className="ds-empty pulse-stack" data-operator-sign-in>
          <h1 className="ds-empty__title">Operator sign-in</h1>
          <p>
            For Rebirth Web Design staff. Looking for your leads? <a href="/">Sign in to your dashboard</a>.
          </p>
        </div>
        <auth.OperatorSignIn />
      </Frame>
    ) : (
      <Frame>
        <auth.SignIn />
      </Frame>
    );
  if (!auth.orgId)
    return (
      <Frame>
        <auth.ChooseOrg />
      </Frame>
    );
  return (
    <ApiContext.Provider value={client}>
      <ExtraClientsContext.Provider value={extra}>
        <ToastProvider>{operatorArea ? <OperatorApp /> : <Business key={auth.orgId} />}</ToastProvider>
      </ExtraClientsContext.Provider>
    </ApiContext.Provider>
  );
}

function Business() {
  const api = useApi();
  const me = useAsync(() => api.me(), []);
  if (me.loading && !me.data) return <Splash>Loading your leads…</Splash>;
  if (me.error) {
    const e = me.error;
    if (e instanceof PulseApiError && e.code === "org_not_linked")
      return (
        <Frame>
          <LinkBusiness onLinked={me.reload} />
        </Frame>
      );
    if (e instanceof PulseApiError && e.code === "tenant_suspended")
      return (
        <Frame>
          <NotActive />
        </Frame>
      );
    return (
      <Frame>
        <div className="ds-empty" role="alert">
          <h1 className="ds-empty__title">Pulse is having trouble</h1>
          <p>{e instanceof PulseApiError && e.status === 401 ? "Your session has ended. Sign in again." : "We couldn't reach Pulse. Check your connection."}</p>
          <button type="button" className="ds-button ds-button--accent" onClick={me.reload}>
            Try again
          </button>
        </div>
      </Frame>
    );
  }
  return (
    <MeContext.Provider value={me.data!}>
      <ReloadMeContext.Provider value={me.reload}>
        <Shell />
      </ReloadMeContext.Provider>
    </MeContext.Provider>
  );
}

function Shell() {
  const auth = useAuthAdapter();
  const me = useMe();
  const { path } = useLocation();
  // Pages of per-client features appear only for a business the operator switched them on for.
  const extraPages = enabled(toggledPages, me.features);
  // A website that described itself (D67) shows only the screens it uses: a site without a blog has no Content
  // tab, whatever the plan allows. Without a config the plan decides alone.
  const uses = siteModules(MODULE_KEYS, configuredSite(me.sites)?.siteConfig.config);
  // Done-for-you (D72): unless self-serve is on, there is no Plan page. The business pays Rebirth Web Design directly.
  const offered = features.filter((f) => f.path !== "/billing" || me.selfServe === true);
  const pages = offered.filter((f) => !f.requires || uses.includes(f.requires));
  const nav = [...pages.filter((f) => f.path !== "/billing"), ...extraPages, ...pages.filter((f) => f.path === "/billing")];
  const feature = pages.find((f) => f.path === path);
  const unused = !feature && offered.find((f) => f.path === path);
  const Page = feature?.component ?? extraPages.find((f) => f.path === path)?.component;
  // A plan without the lead inbox opens on the first page it does include. Leads stays in the menu and
  // explains itself when pressed.
  useEffect(() => {
    const has = (f: (typeof offered)[number]) => !f.requires || me.entitlements.modules.includes(f.requires);
    const home = pages.find((f) => f.path === "/");
    const first = pages.find((f) => f.requires && has(f));
    // Runs once, when the business shell first opens.
    if (location.pathname === "/" && !location.search && (!home || !has(home)) && first) navigate(first.path, { replace: true });
  }, []);
  return (
    <>
      <a className="ds-skip-link" href="#main">
        Skip to content
      </a>
      <header className="ds-app-bar">
        <a
          className="ds-app-bar__brand"
          href="/"
          onClick={(e) => {
            e.preventDefault();
            navigate("/");
          }}
        >
          <Logo />
          Rebirth Pulse
        </a>
        <span className="ds-app-bar__tenant">{me.tenant.name}</span>
        <nav className="ds-app-bar__nav ds-segmented" aria-label="Main">
          {nav.map((f) => (
            <a
              key={f.path}
              href={f.path}
              aria-current={f.path === path ? "page" : undefined}
              onClick={(e) => {
                e.preventDefault();
                navigate(f.path);
              }}
            >
              {f.label}
            </a>
          ))}
        </nav>
        <div className="ds-app-bar__actions">
          <ReportProblem />
          <auth.AccountControls />
        </div>
      </header>
      <main id="main" className="ds-container pulse-main" tabIndex={-1}>
        <PaymentBanner />
        {feature?.requires && !me.entitlements.modules.includes(feature.requires) ? (
          <Locked module={feature.requires} label={feature.label} />
        ) : feature?.needsSite && me.sites.length === 0 ? (
          <AddWebsite />
        ) : Page ? (
          <Page />
        ) : unused ? (
          <div className="ds-empty" data-unused-page>
            <h1 className="ds-empty__title">{unused.label} isn't part of your website</h1>
            <p>Your website doesn't use this, so there is nothing to show here. Ask Rebirth Web Design if you'd like it added.</p>
          </div>
        ) : (
          <div className="ds-empty">
            <h1 className="ds-empty__title">Page not found</h1>
            <a href="/">Back to your leads</a>
          </div>
        )}
      </main>
    </>
  );
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <main id="main" className="ds-container pulse-main pulse-auth">
      <p className="ds-app-bar__brand">
        <Logo />
        Rebirth Pulse
      </p>
      {children}
    </main>
  );
}

function Splash({ children }: { children: ReactNode }) {
  return (
    <main id="main" className="ds-container pulse-main pulse-auth">
      <p className="ds-empty" role="status">
        {children}
      </p>
    </main>
  );
}
