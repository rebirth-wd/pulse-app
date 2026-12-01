---
"@rebirth-wd/shared": minor
---

Plan features are data the operator edits (D62). Adds the operator contract for the plans-by-features grid (`PlanFeatures`, `PlanFeaturesRow`, `PlanFeaturesUpdate` and `planFeatures`, `savePlanFeatures`, `resetPlanFeatures` on the operator client), the public `PublicPlans` (`GET /v1/plans`), and the helpers `planSummary`, `sortModules` and `cheapestPlanIn`. `PLANS[id].modules` is now the default a plan starts from, not what a plan includes right now: read the API's plan list for that.
