/**
 * AI drafts contract (D39). Routes under /v1/dashboard/ai are gated on the `ai` module. A draft is only ever a
 * suggestion: the person reads it, edits it and decides what to do with it. Pulse stores no prompt and no draft,
 * only a count per day.
 */
import { z } from "zod";

/** `post`: dot points into a blog post. `alt`: a description of a photo. `reply`: a reply to an enquiry. */
export const AI_DRAFT_KINDS = ["post", "alt", "reply"] as const;
export const AiDraftKind = z.enum(AI_DRAFT_KINDS);
export type AiDraftKind = z.infer<typeof AiDraftKind>;

/** GET /v1/dashboard/ai */
export const AiStatus = z.object({
  /** False: no AI provider is set up on this Pulse, so no draft can be made. */
  enabled: z.boolean(),
  /** True when the provider can look at images (`alt` drafts). */
  vision: z.boolean(),
  /** Drafts made today (UTC) and the plan's daily allowance. */
  usedToday: z.number().int().nonnegative(),
  perDay: z.number().int().nonnegative(),
});
export type AiStatus = z.infer<typeof AiStatus>;

/** POST /v1/dashboard/ai/draft */
export const AiDraftRequest = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("post"),
    title: z.string().trim().max(120).optional(),
    /** The person's notes or dot points. */
    points: z.string().trim().min(10, "Write a few dot points first.").max(4000),
  }),
  z.object({
    kind: z.literal("alt"),
    imageUrl: z.string().trim().max(600).regex(/^https:\/\/[^\s]+$/, "Enter a full address starting with https://"),
  }),
  z.object({ kind: z.literal("reply"), enquiryId: z.string().uuid() }),
]);
export type AiDraftRequest = z.infer<typeof AiDraftRequest>;

/**
 * The draft. Errors: 409 `ai_off` (no provider), 409 `vision_off` (provider cannot read images), 429
 * `limit_reached` (daily allowance used), 502 `ai_failed` (the provider did not answer; not counted).
 */
export const AiDraft = z.object({ text: z.string(), usedToday: z.number().int().nonnegative(), perDay: z.number().int().nonnegative() });
export type AiDraft = z.infer<typeof AiDraft>;
