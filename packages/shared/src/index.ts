/**
 * @rebirth-wd/shared: the only contract between widget, dashboard and API.
 * Removing or renaming a field, tightening validation or changing a route's shape is a MAJOR bump.
 * Additive optional fields are minor.
 */
export * from "./core";
export * from "./dashboard";
export * from "./plans";
export * from "./analytics";
export * from "./content";
export * from "./ai";
export * from "./operator";
export * from "./features";
export * from "./support";
export * from "./site-config";
export * from "./rich-text";
export * from "./hours";
export {
  createPulseClient,
  createDashboardClient,
  createOperatorClient,
  createOnboardingClient,
  createConsentClient,
  createFeatureClient,
  createSupportClient,
  fetchPublishedContent,
  fetchSiteData,
  PulseApiError,
  type PulseClient,
  type DashboardClient,
  type OperatorClient,
  type OnboardingClient,
  type ConsentClient,
  type FeatureClient,
  type SupportClient,
} from "./client";
