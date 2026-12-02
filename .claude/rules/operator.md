---
paths:
  - "apps/api/src/modules/operator/**"
  - "apps/api/src/modules/link-requests/**"
  - "apps/api/src/lib/auth.ts"
  - "apps/dashboard/src/features/operator/**"
  - "apps/dashboard/src/features/link/**"
  - "packages/db/src/operator*"
  - "apps/api/e2e/operator.spec.ts"
  - "apps/api/e2e/done-for-you.spec.ts"
---

# Operator (D28-D31)

- Operators are the Clerk user ids in the API var `OPERATOR_USER_IDS` (public ids, comma-separated, in `wrangler.jsonc`). No operator table, no Clerk secret.
- `sessionAuth(mode)` in `apps/api/src/lib/auth.ts` is mounted once per prefix by `createApp`: `tenant` on `/v1/dashboard/*` (`c.var.auth`; returns `org_not_linked` or `tenant_suspended`), `org` on `/v1/onboarding/*` (`c.var.session`, a signed-in org that need not be linked), `operator` on `/v1/operator/*`. Modules never verify tokens themselves.
- Cross-tenant access goes only through the SECURITY DEFINER `pulse_op_*` functions (migration `0005`, wrapped in `packages/db/src/operator.ts`). No BYPASSRLS. Every operator change writes `operator_audit` in the same transaction. Operator reads never return lead contact details (name, email, phone, message).
- Suspending a tenant blocks its dashboard only. The widget keeps taking enquiries and alerts keep sending (D30, a reversible default).
- Two sign-ins (D65): signed out, `/operator` shows the operator sign-in (`auth.OperatorSignIn`, no sign-up) and every other path the client one. The client dashboard never links to `/operator` and never calls `/v1/operator/me`: do not add an Operator button back. A refused account sees which account it is and can sign out to the operator sign-in. `isOperatorPath` in `lib/router.ts` is the one test for "operator side".
- Setting a client up (D72): "Add a business", then "Invite login" (`features/operator/InviteLogin.tsx`): an invitation to email or copy, with the dashboard's `/sign-up` address. The client makes their own login and presses "Link this business"; the operator approves it. No Clerk secret, so Pulse never creates a login or sends a Clerk invitation itself.
- SPA: `apps/dashboard/src/features/operator/` (routed by `App.tsx` before the business shell) and `features/link/LinkBusiness.tsx`. The bell polls every 2 minutes while the tab is visible; do not add faster polling (each call wakes Neon).
- Pages: `/operator` (Businesses) and `/operator/plans` (Plans, D62: which modules each plan includes; rules in `billing.md`). Both use `OperatorBar.tsx`; a new operator page is one more entry in its `PAGES` and one more branch in `OperatorApp`.
- E2E: `apps/api/e2e/operator.spec.ts` and `plan-features.spec.ts`. The operator id there is `E2E_OPERATOR` in `e2e/env.ts`.
