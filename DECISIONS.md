# Decisions

Running log of agreed decisions. Newest last. RESEARCH.md §9 holds the Phase 1 decisions awaiting approval.

| # | Date | Decision | Source |
|---|---|---|---|
| D-001 | 2026-11-28 | The demo client site (rebirth-wd/dummy) is built with **Astro 7** and hosted on **Cloudflare Workers** (static assets), not Cloudflare Pages. Design-system components and mockups must stay framework-agnostic HTML/CSS so they port into Astro 7 components. | Alex, project chat |
| D-002 | 2026-11-29 | Universal design direction is **B · Subtropic** (`design/proposals/b-subtropic/`): its tokens, navigation (floating pill nav, Cmd+K palette, mobile dock), one-question enquiry flow with ballpark price range, and card-list Pulse dashboard become `packages/design-system`. The ballpark range needs per-tenant price bands in Pulse (added to V1 scope). | Alex, project thread |
