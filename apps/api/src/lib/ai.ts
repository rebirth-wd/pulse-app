/**
 * AI providers (D39, D50): the one place the API calls a model. One interface, two ways to reach a model. Both
 * are off until configured. Every caller treats the text as a draft a person approves; nothing here sends it.
 *
 * - `workers-ai`: the Worker's own `AI` binding (Cloudflare Workers AI; has a free daily allowance).
 * - `openai-compatible`: any service that speaks the Chat Completions format (OpenRouter, an AI gateway, ...),
 *   reached with `fetch` and the secret `AI_API_KEY`.
 */
import type { Bindings } from "../types";

export interface AiRequest {
  system: string;
  user: string;
  /** https address of an image to look at. Only sent to providers with `vision`. */
  imageUrl?: string;
  maxTokens: number;
  /** A different model for this one call (a client's own choice). Default: the configured model. */
  model?: string;
  temperature?: number;
}

export interface AiProvider {
  name: "workers-ai" | "openai-compatible";
  /** True when the configured model reads images. */
  vision: boolean;
  /** Returns the model's text. Throws `AiFailed` for anything else; never a vendor message. */
  complete(req: AiRequest): Promise<string>;
}

/** The provider did not give a usable answer. Carries no vendor text (it may echo the prompt). */
export class AiFailed extends Error {
  constructor(readonly reason: "http" | "empty" | "timeout" | "network") {
    super(`ai_failed:${reason}`);
  }
}

const TIMEOUT_MS = 25_000;

/** Both response shapes in use: Workers AI's `{ response }` and Chat Completions' `{ choices: [{ message }] }`. */
export function textFrom(body: unknown): string {
  const b = body as { response?: unknown; choices?: { message?: { content?: unknown } }[] } | null;
  const text = typeof b?.response === "string" ? b.response : b?.choices?.[0]?.message?.content;
  if (typeof text !== "string" || !text.trim()) throw new AiFailed("empty");
  return text.trim();
}

const messages = (req: AiRequest, vision: boolean) => [
  { role: "system", content: req.system },
  {
    role: "user",
    content: req.imageUrl && vision ? [{ type: "text", text: req.user }, { type: "image_url", image_url: { url: req.imageUrl } }] : req.user,
  },
];

function workersAi(ai: Ai, model: string): AiProvider {
  return {
    name: "workers-ai",
    // Image input differs per Workers AI model; text only until one is chosen and checked.
    vision: false,
    async complete(req) {
      let out: unknown;
      try {
        out = await (ai as unknown as { run(model: string, input: unknown): Promise<unknown> }).run(req.model ?? model, { messages: messages(req, false), max_tokens: req.maxTokens, ...(req.temperature === undefined ? {} : { temperature: req.temperature }) });
      } catch {
        throw new AiFailed("http");
      }
      return textFrom(out);
    },
  };
}

function openAiCompatible(baseUrl: string, key: string, model: string, vision: boolean, extraHeaders: Record<string, string> = {}): AiProvider {
  const url = `${baseUrl.replace(/\/+$/, "")}/chat/completions`;
  return {
    name: "openai-compatible",
    vision,
    async complete(req) {
      let res: Response;
      try {
        res = await fetch(url, {
          method: "POST",
          headers: { authorization: `Bearer ${key}`, "content-type": "application/json", ...extraHeaders },
          body: JSON.stringify({ model: req.model ?? model, messages: messages(req, vision), max_tokens: req.maxTokens, ...(req.temperature === undefined ? {} : { temperature: req.temperature }) }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch (e) {
        throw new AiFailed(e instanceof Error && e.name === "TimeoutError" ? "timeout" : "network");
      }
      if (!res.ok) throw new AiFailed("http");
      return textFrom(await res.json().catch(() => null));
    },
  };
}

/** The configured provider, or undefined when AI is off (the default) or half-configured. */
export function providerFor(env: Bindings): AiProvider | undefined {
  const model = env.AI_MODEL?.trim();
  if (!model) return undefined;
  if (env.AI_PROVIDER === "workers-ai") return env.AI ? workersAi(env.AI, model) : undefined;
  if (env.AI_PROVIDER === "openai-compatible") {
    const base = env.AI_BASE_URL?.trim();
    if (!base || !env.AI_API_KEY) return undefined;
    return openAiCompatible(base, env.AI_API_KEY, model, env.AI_VISION === "on");
  }
  return undefined;
}

/** OpenRouter model id for suggested replies when only the legacy OpenRouter key is set. Override with AI_MODEL_DEFAULT. */
export const FALLBACK_AI_MODEL = "meta-llama/llama-3.3-70b-instruct:free";

/**
 * The provider for suggested first replies (instant response), D50. The configured provider above when there is
 * one, so a single set of settings (AI_PROVIDER, AI_MODEL, ...) serves every AI feature. Otherwise the older
 * shortcut: the secret OPENROUTER_API_KEY alone means OpenRouter with AI_MODEL_DEFAULT (a free model unless
 * changed). The shortcut does not switch on the dashboard's AI drafts (D39), which need AI_PROVIDER.
 */
export function replyProvider(env: Bindings): AiProvider | undefined {
  const configured = providerFor(env);
  if (configured) return configured;
  if (!env.OPENROUTER_API_KEY) return undefined;
  const base = env.OPENROUTER_BASE_URL?.trim() || "https://openrouter.ai/api/v1";
  return openAiCompatible(base, env.OPENROUTER_API_KEY, env.AI_MODEL_DEFAULT?.trim() || FALLBACK_AI_MODEL, false, { "x-title": "Rebirth Pulse" });
}

/** The model a suggested reply uses when a client has none of its own. Shown in the operator console. */
export const defaultAiModel = (env: Bindings): string => (providerFor(env) ? env.AI_MODEL!.trim() : env.AI_MODEL_DEFAULT?.trim() || FALLBACK_AI_MODEL);
