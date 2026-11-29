import { defineConfig } from "vitest/config";
// Unit/integration tests only. Browser E2E (e2e/*.spec.ts) runs under Playwright: `pnpm test:e2e`.
export default defineConfig({ test: { include: ["src/**/*.test.ts"] } });
