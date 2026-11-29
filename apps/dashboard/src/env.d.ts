/// <reference types="vite/client" />
interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_CLERK_PUBLISHABLE_KEY?: string;
  /** "test" only in E2E builds: swaps Clerk for auth/test.tsx. */
  readonly VITE_AUTH_MODE?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
