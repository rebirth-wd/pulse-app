/**
 * @rebirth-wd/shared: the only contract between widget, dashboard and API.
 * Removing or renaming a field, tightening validation or changing a route's shape is a MAJOR bump.
 * Additive optional fields are minor.
 */
export * from "./core";
export * from "./dashboard";
export { createPulseClient, createDashboardClient, PulseApiError, type PulseClient, type DashboardClient } from "./client";
