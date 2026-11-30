---
paths:
  - "apps/api/src/lib/ai.ts"
  - "apps/api/src/modules/ai/**"
  - "apps/api/src/modules/instant-response/**"
  - "packages/db/src/ai*"
  - "packages/shared/src/ai.ts"
  - "apps/dashboard/src/features/ai/**"
  - "apps/api/e2e/ai.spec.ts"
---

# AI drafts (D39)

- `apps/api/src/lib/ai.ts` is the one place the API calls a model (D50): one interface, `workers-ai` binding or `openai-compatible` fetch. `providerFor(env)` is the configured provider; `replyProvider(env)` is what suggested replies use (the older `OPENROUTER_API_KEY` where it is set, else the configured provider). Never add a second client.
- `apps/api/src/modules/ai/`: `prompts.ts`, `routes.ts` (`GET /dashboard/ai`, `POST /dashboard/ai/draft`). Counter in `packages/db/src/ai.ts` (`ai_usage`), contract in `packages/shared/src/ai.ts`. SPA: `apps/dashboard/src/features/ai/AiDraft.tsx`, placed by other features beside the field a draft goes into; it renders nothing unless the plan has `ai` and a provider is on.
- Built and switched off. Off is the default: `AI_PROVIDER` is `off` and there is no default model. `ai` is not in `LIVE_MODULES` and Pro is not `available`.
- To switch on (a "Needs Alex" item: the provider needs an account, a key or payment): set `AI_PROVIDER` and `AI_MODEL` in `wrangler.jsonc`, plus either the `ai` binding (`workers-ai`) or `AI_BASE_URL` and the repo secret `AI_API_KEY` (`openai-compatible`); name the provider in pulse-landing's privacy policy; then add `ai` to `LIVE_MODULES`, set Pro `available: true`, run `stripe:sync`, and flip the flags in pulse-landing (its `tests/plans.spec.ts` compares its plans with the published `@rebirth-wd/shared`, D53).
- A draft is a suggestion. Never send, publish or save one without the person pressing a button. Never store a prompt or a draft; only the daily count.
- Count before calling the provider (`take`), give it back on failure (`giveBack`). Never return or log a provider's error text: it can echo the prompt.
- Reply prompts carry the first name, the job and the message. Never add email, phone or the full name.
- Tests never call a real model: API tests stub `fetch` or the binding; E2E points `AI_BASE_URL` at the stand-in in `e2e/serve.mjs`.
