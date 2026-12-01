import { z } from "zod";
import { AI_MAX_OUTPUT_TOKENS, AI_MAX_PROMPT_CHARS, AI_PRICE, RUNBOOK } from "./config.ts";
import type { Assessment, Facts, Option, Signal } from "./types.ts";

/**
 * The optional model assessment. Off unless the repository variable ONCALL_AI is "on" and the secret
 * ANTHROPIC_API_KEY exists; every call costs money. The model reads the runbooks and the facts, explains the
 * incident and may point at one of the options rules.ts made. It cannot add an option, change one, or run anything.
 * Nothing a customer typed is ever in the prompt: only addresses, run history and release history.
 */
export const AssessmentSchema = z.object({
  summary: z.string().describe("Two or three plain sentences for the owner: what is wrong and how bad it is."),
  likely_cause: z.string().describe("The most likely cause given the facts, or that it is not known."),
  recommended_option: z.number().int().nullable().describe("The number of one listed option, or null to recommend none."),
  next_steps: z.array(z.string()).describe("Up to four short steps for a person, taken from the runbooks."),
});
type Parsed = z.infer<typeof AssessmentSchema>;

export interface AiInput {
  signal: Signal;
  facts: Facts;
  options: Option[];
  runbooks: string;
}

export interface AiResult {
  assessment: Assessment | null;
  /** The option the model recommends; `undefined` when the model was not used or gave no usable answer. */
  recommended?: number | null;
  /** True when a billed call was made, whether or not its answer was usable. */
  called: boolean;
}

/** The slice of the Anthropic client this module uses, so tests can stand in for it without a network. */
export interface ModelClient {
  messages: {
    parse(params: Record<string, unknown>): Promise<{
      parsed_output: Parsed | null;
      stop_reason: string | null;
      usage: { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null };
    }>;
  };
}

export const SYSTEM = `You are the on-call assistant for Rebirth Pulse, a small web service run by one person.
A monitoring check has failed. You are given the runbooks, the facts a script gathered, and the only options the
owner can approve. Write for a busy owner who is not a developer: plain words, short sentences, no jargon.

Rules:
- Base every statement on the facts given. If the facts do not show a cause, say it is not known.
- Recommend at most one option, by its number, and only when the facts support it. Otherwise recommend none.
- Never suggest an action that is not in the options, and never suggest touching the database, secrets or
  customer data: those are for a person, following the runbooks.
- If a provider's status page reports trouble, say that waiting may be the right call.`;

export function buildPrompt(input: AiInput): string {
  return [
    `<runbooks>\n${input.runbooks}\n</runbooks>`,
    `<incident kind="${input.signal.kind}" runbook="${RUNBOOK[input.signal.kind]}">\n${input.signal.headline}\n</incident>`,
    `<facts>\n${JSON.stringify(input.facts, null, 1)}\n</facts>`,
    `<options>\n${input.options.length ? input.options.map((o) => `${o.n}. ${o.label}: ${o.detail}`).join("\n") : "None. This incident is alert-only."}\n</options>`,
  ].join("\n\n");
}

export const costUsd = (inputTokens: number, outputTokens: number) => (inputTokens * AI_PRICE.inputPerM + outputTokens * AI_PRICE.outputPerM) / 1_000_000;

async function defaultClient(apiKey: string): Promise<{ client: ModelClient; format: unknown; describe(err: unknown): string }> {
  const { default: Anthropic } = await import("@anthropic-ai/sdk");
  const { zodOutputFormat } = await import("@anthropic-ai/sdk/helpers/zod");
  return {
    // One retry at most: an alert that is a few seconds late beats one that waits on a struggling service.
    client: new Anthropic({ apiKey, maxRetries: 1, timeout: 60_000 }) as unknown as ModelClient,
    format: zodOutputFormat(AssessmentSchema),
    describe(err) {
      if (err instanceof Anthropic.AuthenticationError) return "the API key was refused";
      if (err instanceof Anthropic.PermissionDeniedError) return "the API key may not use this model";
      if (err instanceof Anthropic.RateLimitError) return "rate limited, or the account's spend limit was reached";
      if (err instanceof Anthropic.BadRequestError) return `the request was rejected (${err.message.slice(0, 120)})`;
      if (err instanceof Anthropic.APIConnectionError) return "the service could not be reached";
      if (err instanceof Anthropic.APIError) return `the service answered ${err.status}`;
      return "an unexpected error";
    },
  };
}

export async function aiAssess(
  cfg: { apiKey: string; model: string },
  input: AiInput,
  make: typeof defaultClient = defaultClient,
): Promise<AiResult> {
  const prompt = buildPrompt(input);
  // A hard ceiling on what one call can cost: the prompt is never cut short to fit, the call is skipped instead.
  if (prompt.length + SYSTEM.length > AI_MAX_PROMPT_CHARS) return { assessment: null, called: false };
  const { client, format, describe } = await make(cfg.apiKey);
  let res: Awaited<ReturnType<ModelClient["messages"]["parse"]>>;
  try {
    res = await client.messages.parse({
      model: cfg.model,
      max_tokens: AI_MAX_OUTPUT_TOKENS,
      system: SYSTEM,
      messages: [{ role: "user", content: prompt }],
      output_config: { effort: "low", format },
    });
  } catch (err) {
    console.error(`model call failed: ${describe(err)}`);
    return { assessment: null, called: true };
  }
  const inputTokens = res.usage.input_tokens + (res.usage.cache_read_input_tokens ?? 0) + (res.usage.cache_creation_input_tokens ?? 0);
  const usage = { model: cfg.model, inputTokens, outputTokens: res.usage.output_tokens, costUsd: costUsd(inputTokens, res.usage.output_tokens) };
  const p = res.parsed_output;
  // A refusal, a reply cut off at the token cap, or one that does not fit the schema is not used at all.
  if (res.stop_reason !== "end_turn" || !p) {
    console.error(`model answer not used (stop reason: ${res.stop_reason})`);
    return { assessment: null, called: true };
  }
  const valid = p.recommended_option === null || input.options.some((o) => o.n === p.recommended_option);
  return {
    called: true,
    recommended: valid ? p.recommended_option : null,
    assessment: { source: "ai", summary: p.summary.trim(), likelyCause: p.likely_cause.trim(), nextSteps: p.next_steps.slice(0, 4).map((s) => s.trim()).filter(Boolean), usage },
  };
}
