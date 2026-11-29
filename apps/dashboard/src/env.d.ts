/// <reference types="vite/client" />
interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_CLERK_PUBLISHABLE_KEY?: string;
  /** "test" only in E2E builds: swaps Clerk for auth/test.tsx. */
  readonly VITE_AUTH_MODE?: string;
  /** Pulse's own privacy policy. Linked from the signup and plan screens when set. */
  readonly VITE_PRIVACY_URL?: string;
  /** Pulse's terms of service. Linked from the signup and plan screens when set; no page exists yet. */
  readonly VITE_TERMS_URL?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
