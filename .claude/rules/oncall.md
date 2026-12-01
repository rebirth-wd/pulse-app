---
paths:
  - "apps/oncall/**"
  - "apps/api/src/modules/oncall/**"
  - ".github/workflows/oncall.yml"
  - "docs/ONCALL.md"
---

# On-call agent (D60)

- The agent runs in GitHub Actions (`apps/oncall`, run by Node straight from `src/cli.ts`: no build, so only syntax Node can strip types from, and `.ts` in every import). It must keep working with no packages installed while the model is off: only `ai.ts` may import a package, and `cli.ts` loads it lazily.
- Nothing runs without an approver's approval. Actions are the `Action` union in `src/types.ts`, made only in `rules.ts` and run only in `actions.ts`, which checks each against the allowlist and the present state again. A new action must be undone by a deploy and must not touch the database, secrets or a business's data; those stay alert-only.
- The model describes and may pick one of the rule-made options. It never adds or changes one. Keep the limits in `config.ts` (one call per incident, the monthly cap, the reply cap, no call past the prompt limit) and their tests.
- The repository is public: a proposal counts only in a comment by `github-actions[bot]` (type `Bot`), an approval only from `ONCALL_APPROVERS`. Never put customer text, a secret or the link key in an issue, and never pass text from a comment or a run to a shell.
- Worker names and addresses come from the wrangler configs and the uptime issue, never from literals in this package.
- The proposal marker is read in two places: `apps/oncall/src/proposal.ts` and `apps/api/src/modules/oncall/routes.ts`. Change both together.
- Issues opened by a workflow do not start workflows: new signals are added as `workflow_run` names in `oncall.yml` and files in `WATCHED`.
