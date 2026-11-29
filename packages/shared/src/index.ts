import { z } from "zod";

/** Current API route version. Breaking route changes ship as a new version alongside the old one. */
export const API_VERSION = "v1" as const;

export const HealthResponse = z.object({
  ok: z.literal(true),
  version: z.literal(API_VERSION),
});
export type HealthResponse = z.infer<typeof HealthResponse>;
