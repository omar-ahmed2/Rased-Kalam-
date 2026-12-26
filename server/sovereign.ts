// SovereignEG client — OpenAI-compatible chat completions.
// Docs: https://backend.sovereigneg.com/v1/chat/completions (Bearer key).
// The API key comes from the SOVEREIGN_API_KEY environment variable only.

const DEFAULT_BASE_URL = "https://backend.sovereigneg.com/v1";
const DEFAULT_MODEL = "deepseek-v4-flash";
const DEFAULT_MODEL_2 = "SovereignEG/Qwen3.8-27B-FP8";

export class SovereignError extends Error {
  status: number;
  constructor(message: string, status = 500) {
    super(message);
    this.name = "SovereignError";
    this.status = status;
  }
}

/**
 * Keys are tried in order: a key that answers 402 (no credit/allowance) or 429
 * (rate limit) goes on cooldown and the next key takes the request, so recording
 * keeps working without anyone noticing.
 */
const KEY_COOLDOWN_MS: Record<number, number> = { 402: 10 * 60_000, 429: 60_000, 401: 30 * 60_000 };
const keyCooldownUntil = new Map<string, number>();

export function getSovereignKeys(): string[] {
  const keys = [
    process.env.SOVEREIGN_API_KEY,
    process.env.SOVEREIGN_API_KEY_2,
    process.env.SOVEREIGN_API_KEY_3,
  ]
    .map((k) => (k || "").trim())
    .filter(Boolean);
  return Array.from(new Set(keys));
}

function orderedKeys(): string[] {
  const now = Date.now();
  const all = getSovereignKeys();
  const ready = all.filter((k) => (keyCooldownUntil.get(k) || 0) <= now);
  // If every key is cooling down, still try them in order rather than failing flat.
  return ready.length ? ready : all;
}

export function markKeyCooldown(key: string, status: number) {
  const ms = KEY_COOLDOWN_MS[status] ?? 0;
  if (ms > 0) keyCooldownUntil.set(key, Date.now() + ms);
}

export function getSovereignConfig() {
  return {
    apiKey: (process.env.SOVEREIGN_API_KEY || "").trim(),
    baseUrl: (process.env.SOVEREIGN_BASE_URL || DEFAULT_BASE_URL).trim().replace(/\/+$/, ""),
    model: (process.env.SOVEREIGN_MODEL || DEFAULT_MODEL).trim(),
    // Ordered model chain: the accurate fast model first, then the one the daily
    // allowance covers for free, then Gemini (see below).
    modelChain: [
      (process.env.SOVEREIGN_MODEL || DEFAULT_MODEL).trim(),
      (process.env.SOVEREIGN_MODEL_2 || DEFAULT_MODEL_2).trim(),
    ].filter((m, i, a) => Boolean(m) && a.indexOf(m) === i),
  };
}

function extractContent(content: any): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part: any) => (typeof part === "string" ? part : part?.text || ""))
      .join("")
      .trim();
  }
  return "";
}

export interface ChatOptions {
  system: string;
  user: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  /** Benchmark-only override (guarded by BENCH_KEY in the handler). */
  model?: string;
}

/** Token usage of the last chat completion (used by the benchmark endpoint). */
export let lastChatUsage: any = null;

/** One chat completion against SovereignEG. Returns the raw assistant text. */
export async function chatCompletion({
  system,
  user,
  temperature = 0.2,
  maxTokens = 800,
  timeoutMs = 24000,
  model: modelOverride,
}: ChatOptions): Promise<string> {
  const cfg = getSovereignConfig();
  const { baseUrl } = cfg;
  const keys = orderedKeys();
  const models = modelOverride ? [modelOverride] : cfg.modelChain;

  if (!keys.length) {
    throw new SovereignError("SOVEREIGN_API_KEY is not set", 401);
  }

  let lastError: any = null;

  for (const model of models) {
  for (const apiKey of keys) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
          temperature,
          max_tokens: maxTokens,
          stream: false,
        }),
        signal: controller.signal,
      });

      const raw = await response.text();

      if (!response.ok) {
        markKeyCooldown(apiKey, response.status);
        const err = new SovereignError(
          `SovereignEG HTTP ${response.status}: ${raw.slice(0, 240)}`,
          response.status
        );
        lastError = err;
        if (response.status === 401 || response.status === 402 || response.status === 429) {
          continue;
        }
        break; // hard failure on this model: try the next model in the chain
      }

      let data: any;
      try {
        data = JSON.parse(raw);
      } catch {
        throw new SovereignError(`SovereignEG returned non-JSON: ${raw.slice(0, 160)}`, 502);
      }

      lastChatUsage = data?.usage || null;

      const content = extractContent(data?.choices?.[0]?.message?.content);
      if (!content) {
        lastError = new SovereignError("SovereignEG returned an empty completion", 502);
        continue;
      }
      return content;
    } catch (err: any) {
      if (err?.name === "AbortError") {
        lastError = new SovereignError(`SovereignEG timed out after ${timeoutMs}ms`, 504);
        continue;
      }
      lastError = err;
      if (err instanceof SovereignError && (err.status === 401 || err.status === 402 || err.status === 429)) {
        continue;
      }
      break; // hard failure on this model: try the next model in the chain
    } finally {
      clearTimeout(timer);
    }
  }
  }

  throw lastError || new SovereignError("SovereignEG unavailable", 502);
}

// ---------------------------------------------------------------------------
// Fallback provider: Google Gemini (free tier only). Used when SovereignEG is
// rate-limited, out of credit, failing or too slow, so understanding keeps the
// same quality instead of dropping to the local parser.
// ---------------------------------------------------------------------------

const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
const DEFAULT_GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

export function getGeminiConfig() {
  return {
    apiKey: (process.env.GEMINI_API_KEY || "").trim(),
    model: (process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL).trim(),
    baseUrl: (process.env.GEMINI_BASE_URL || DEFAULT_GEMINI_BASE_URL).trim().replace(/\/+$/, ""),
  };
}

export async function geminiChatCompletion({
  system,
  user,
  temperature = 0.1,
  maxTokens = 1200,
  timeoutMs = 20000,
}: ChatOptions): Promise<string> {
  const cfg = getGeminiConfig();
  if (!cfg.apiKey) {
    throw new SovereignError("GEMINI_API_KEY is not configured", 503);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(
      `${cfg.baseUrl}/models/${encodeURIComponent(cfg.model)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: "user", parts: [{ text: user }] }],
          generationConfig: {
            temperature,
            maxOutputTokens: maxTokens,
            responseMimeType: "application/json",
          },
        }),
        signal: controller.signal,
      }
    );

    const raw = await res.text();
    if (!res.ok) {
      throw new SovereignError(`Gemini ${res.status}: ${raw.slice(0, 200)}`, res.status);
    }

    let data: any;
    try {
      data = JSON.parse(raw);
    } catch {
      throw new SovereignError(`Gemini returned non-JSON: ${raw.slice(0, 160)}`, 502);
    }

    const parts = data?.candidates?.[0]?.content?.parts;
    const content = Array.isArray(parts)
      ? parts.map((p: any) => (typeof p?.text === "string" ? p.text : "")).join("")
      : "";
    if (!content.trim()) {
      throw new SovereignError("Gemini returned an empty completion", 502);
    }
    return content;
  } catch (err: any) {
    if (err?.name === "AbortError") {
      throw new SovereignError(`Gemini timed out after ${timeoutMs}ms`, 504);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
