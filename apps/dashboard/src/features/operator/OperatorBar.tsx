import type { OperatorNotifications } from "@rebirth-wd/shared";
import type { ComponentType } from "react";
import { navigate } from "../../lib/router";
import { Bell } from "./Bell";

const Logo = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
    <path d="M2 12h4l3-7 4 14 3-7h6" />
  </svg>
);

const PAGES = [
  { path: "/operator", label: "Businesses" },
  { path: "/operator/plans", label: "Plans" },
] as const;

const go = (to: string) => (e: { preventDefault(): void }) => {
  e.preventDefault();
  navigate(to);
};

/** The app bar every operator page shares: brand, the operator's pages, the bell and the way back to the client view. */
export function OperatorBar({
  current,
  notifications,
  onOpenRequests,
  AccountControls,
}: {
  current: (typeof PAGES)[number]["path"];
  notifications: OperatorNotifications | undefined;
  onOpenRequests(): void;
  AccountControls: ComponentType;
}) {
  return (
    <>
      <a className="ds-skip-link" href="#main">
        Skip to content
      </a>
      <header className="ds-app-bar">
        <a className="ds-app-bar__brand" href="/operator" onClick={go("/operator")}>
          <Logo />
          Rebirth Pulse
        </a>
        <span className="ds-app-bar__tenant">Operator</span>
        <nav className="ds-app-bar__nav ds-segmented" aria-label="Operator">
          {PAGES.map((p) => (
            <a key={p.path} href={p.path} aria-current={p.path === current ? "page" : undefined} onClick={go(p.path)}>
              {p.label}
            </a>
          ))}
        </nav>
        <div className="ds-app-bar__actions">
          <Bell data={notifications} onOpenRequests={onOpenRequests} />
          <a className="ds-action" href="/" onClick={go("/")}>
            Client view
          </a>
          <AccountControls />
        </div>
      </header>
    </>
  );
}
