/** Zod-free constants, safe to import from the browser widget without pulling in zod. */
export const API_VERSION = "v1" as const;
export const JOURNEY_MAX_PAGES = 50;
/** Version of the consent banner wording. Bump it when the wording changes: returning visitors are asked again. */
export const CONSENT_BANNER_VERSION = 1;
