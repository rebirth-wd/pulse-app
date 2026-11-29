import { StrictMode, lazy, Suspense, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import "@rebirth-wd/design-system/styles.css";
import "./styles.css";
import { App } from "./App";
import { capturePlanChoice } from "./lib/plan-choice";

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? "https://rebirth-pulse-api.alexharris0079.workers.dev";

// Build-time switch: `VITE_AUTH_MODE=test` (E2E only) swaps Clerk for the test adapter. Vite inlines the
// value, so the deployed bundle contains only the Clerk branch.
const Auth =
  import.meta.env.VITE_AUTH_MODE === "test"
    ? lazy(() => import("./auth/test").then((m) => ({ default: ({ children }: { children: ReactNode }) => <m.TestAuth>{children}</m.TestAuth> })))
    : lazy(() =>
        import("./auth/clerk").then((m) => ({
          default: ({ children }: { children: ReactNode }) => {
            const pk = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY;
            if (!pk) return <p className="ds-alert ds-alert--danger">Missing VITE_CLERK_PUBLISHABLE_KEY.</p>;
            return <m.ClerkAuth publishableKey={pk}>{children}</m.ClerkAuth>;
          },
        })),
      );

// A plan picked on the marketing site (?plan=) is remembered for the plan step that follows sign-up.
capturePlanChoice();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Suspense fallback={null}>
      <Auth>
        <App apiBase={API_BASE} />
      </Auth>
    </Suspense>
  </StrictMode>,
);
