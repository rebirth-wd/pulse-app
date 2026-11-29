/**
 * AI providers (D39). One interface, two ways to reach a model. Both are off until configured, and nothing here
 * names a model: the model id is configuration, because models and prices change faster than this code.
 *
 * - `workers-ai`: the Worker's own `AI` binding (Cloudflare Workers AI; has a free daily allowance).
 * - `openai-compatible`: any service that speaks the Chat Completions format (OpenRouter, an AI gateway, ...),
 *   reached with `fetch` and the secret `AI_API_KEY`.
 */
import type { Bindings } from "../../types";

export interface AiRequest {
  system: string;
  user: string;
  /** https address of an image to look at. Only sent to providers with `vision`. */
  imageUrl?: string;
  maxTokens: number;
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
        out = await (ai as unknown as { run(model: string, input: unknown): Promise<unknown> }).run(model, { messages: messages(req, false), max_tokens: req.maxTokens });
      } catch {
        throw new AiFailed("http");
      }
      return textFrom(out);
    },
  };
}

function openAiCompatible(baseUrl: string, key: string, model: string, vision: boolean): AiProvider {
  const url = `${baseUrl.replace(/\/+$/, "")}/chat/completions`;
  return {
    name: "openai-compatible",
    vision,
    async complete(req) {
      let res: Response;
      try {
        res = await fetch(url, {
          method: "POST",
          headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
          body: JSON.stringify({ model, messages: messages(req, vision), max_tokens: req.maxTokens }),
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
