/**
 * Minimal chat-completion client for OpenRouter (OpenAI-compatible API). Plain fetch, no SDK. Used for text
 * that a person approves before it goes anywhere. Callers must handle AiUnavailable by falling back.
 *
 * Cost: the default model is a free one, so an OpenRouter key with no credit works and nothing is billed.
 * A paid model is used only if the operator sets one for a client.
 */
import type { Bindings } from "../types";

/** OpenRouter model id used when a client has none set. Override with the AI_MODEL_DEFAULT var. */
export const FALLBACK_AI_MODEL = "meta-llama/llama-3.3-70b-instruct:free";
export const defaultAiModel = (env: Bindings) => env.AI_MODEL_DEFAULT?.trim() || FALLBACK_AI_MODEL;

export class AiUnavailable extends Error {}

export const aiConfigured = (env: Bindings) => !!env.OPENROUTER_API_KEY;

export interface ChatRequest {
  model: string;
  system: string;
  user: string;
  maxTokens?: number;
}

/** Returns the model's text. Throws AiUnavailable when there is no key, the call fails or the answer is empty. */
export async function completeChat(env: Bindings, req: ChatRequest): Promise<string> {
  if (!env.OPENROUTER_API_KEY) throw new AiUnavailable("OPENROUTER_API_KEY is not set");
  const base = (env.OPENROUTER_BASE_URL ?? "https://openrouter.ai/api/v1").replace(/\/+$/, "");
  let res: Response;
  try {
    res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
        "content-type": "application/json",
        "x-title": "Rebirth Pulse",
      },
      body: JSON.stringify({
        model: req.model,
        messages: [
          { role: "system", content: req.system },
          { role: "user", content: req.user },
        ],
        max_tokens: req.maxTokens ?? 400,
        temperature: 0.4,
      }),
      signal: AbortSignal.timeout(25_000),
    });
  } catch (e) {
    throw new AiUnavailable(`model call failed: ${(e as Error).name}`);
  }
  if (!res.ok) throw new AiUnavailable(`model call returned ${res.status}`);
  const body = (await res.json().catch(() => null)) as { choices?: Array<{ message?: { content?: unknown } }> } | null;
  const text = body?.choices?.[0]?.message?.content;
  if (typeof text !== "string" || !text.trim()) throw new AiUnavailable("model returned no text");
  return text.trim();
}
