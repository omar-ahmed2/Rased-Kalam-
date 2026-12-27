// /api/health — what the deployment is actually running.
// Reports the model chain, how many SovereignEG keys are configured (never the
// keys themselves), the retry/timeout policy and the Gemini fallback state.
// ---- inlined from api/_ai.ts (Vercel does not resolve a relative .ts import in
// this project's ESM output; keep this block identical to that file) ----
// SovereignEG AI client with the full resilience chain, shared by every API route.
//
// Order of defence for one understanding request:
//   1. Primary model (deepseek-v4-flash) on the first healthy key.
//   2. Retry the same model once after a short backoff on a transient failure
//      (timeout, 5xx, network, empty completion).
//   3. Rotate to the next configured key when the key itself is the problem
//      (401 revoked, 402 no credit, 429 rate limited); that key then rests.
//   4. Switch to the next model in the chain (Qwen3.8, covered by the Student
//      daily allowance) when the model keeps failing.
//   5. Hand the failure back to the caller, which tries Gemini and then answers
//      the player with a clean "AI unavailable" result instead of hanging.
//
// Every step is bounded by one deadline (budgetMs), so a serverless function can
// never outlive its maxDuration and leave the player waiting on a dead request.

export const DEFAULT_BASE_URL = "https://backend.sovereigneg.com/v1";
export const DEFAULT_MODEL = "deepseek-v4-flash";
export const DEFAULT_MODEL_2 = "SovereignEG/Qwen3.8-27B-FP8";

export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
export const DEFAULT_GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

/** Whole AI chain for one request. Must stay comfortably under maxDuration. */
export const AI_BUDGET_MS = 20000;
/** One HTTP attempt. */
export const AI_ATTEMPT_MS = 8000;
/** Attempts per (model, key) before moving on. */
export const AI_MAX_ATTEMPTS = 2;
/** First retry delay; doubles on each further retry. */
export const AI_BACKOFF_MS = 350;
/** Never start an attempt with less time than this left on the clock. */
const MIN_ATTEMPT_MS = 1500;

export class SovereignError extends Error {
  status: number;
  constructor(message: string, status = 500) {
    super(message);
    this.name = "SovereignError";
    this.status = status;
  }
}

// ---------------------------------------------------------------------------
// Keys
// ---------------------------------------------------------------------------

/**
 * A key that answers 401 (revoked), 402 (no credit/allowance) or 429 (rate
 * limit) rests while another key takes the request. Cooldowns live in memory:
 * a fresh serverless instance starts with every key healthy again.
 */
const KEY_COOLDOWN_MS: Record<number, number> = { 401: 30 * 60_000, 402: 10 * 60_000, 429: 60_000 };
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

function isCoolingDown(key: string): boolean {
  return (keyCooldownUntil.get(key) || 0) > Date.now();
}

/**
 * Keys in the order to try: healthy ones first, then any cooling-down key as a
 * last resort (a stale cooldown must never be the reason a request fails).
 */
function orderedKeys(keys: string[]): { key: string; index: number }[] {
  const indexed = keys.map((key, index) => ({ key, index }));
  const ready = indexed.filter((k) => !isCoolingDown(k.key));
  const cooling = indexed.filter((k) => isCoolingDown(k.key));
  return [...ready, ...cooling];
}

export function markKeyCooldown(key: string, status: number) {
  const ms = KEY_COOLDOWN_MS[status] ?? 0;
  if (ms > 0) keyCooldownUntil.set(key, Date.now() + ms);
}

/** Key health for /api/health. Never exposes the key itself. */
export function getKeyStatus() {
  const keys = getSovereignKeys();
  return {
    count: keys.length,
    cooling: keys.filter(isCoolingDown).length,
    slots: keys.map((key, index) => ({
      slot: index + 1,
      cooling: isCoolingDown(key),
      restMs: Math.max(0, (keyCooldownUntil.get(key) || 0) - Date.now()),
    })),
  };
}

// ---------------------------------------------------------------------------
// Models
// ---------------------------------------------------------------------------

export function getSovereignConfig() {
  const primary = (process.env.SOVEREIGN_MODEL || DEFAULT_MODEL).trim();
  const secondary = (process.env.SOVEREIGN_MODEL_2 || DEFAULT_MODEL_2).trim();
  const modelChain = [primary, secondary].filter((m, i, a) => Boolean(m) && a.indexOf(m) === i);
  return {
    apiKey: (process.env.SOVEREIGN_API_KEY || "").trim(),
    baseUrl: (process.env.SOVEREIGN_BASE_URL || DEFAULT_BASE_URL).trim().replace(/\/+$/, ""),
    model: primary,
    secondary,
    modelChain,
  };
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type AiAttemptOutcome = "ok" | "timeout" | "http" | "network" | "empty";

export interface AiAttempt {
  model: string;
  /** 1-based key slot, so logs never carry the key itself. */
  key: number;
  attempt: number;
  ms: number;
  outcome: AiAttemptOutcome;
  status?: number;
}

export interface AiResult {
  text: string;
  model: string;
  key: number;
  usage: any;
  /** True when the answer came from a model later than the first in the chain. */
  degraded: boolean;
  attempts: AiAttempt[];
}

export interface ChatOptions {
  system: string;
  user: string;
  temperature?: number;
  maxTokens?: number;
  /** Whole-chain deadline. Defaults to AI_BUDGET_MS. */
  budgetMs?: number;
  /** One HTTP attempt. Defaults to AI_ATTEMPT_MS. */
  attemptMs?: number;
  maxAttempts?: number;
  /** Ordered model chain. Defaults to SOVEREIGN_MODEL then SOVEREIGN_MODEL_2. */
  models?: string[];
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

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Transient: worth retrying the same model. */
function isTransientStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 500 || status === 502 || status === 503 ||
    status === 504 || status === 520 || status === 521 || status === 522 || status === 523 || status === 524;
}

/** The key is the problem, not the model: rotate to the next key. */
function isKeyProblem(status: number): boolean {
  return status === 401 || status === 402 || status === 403 || status === 429;
}

/** Compact description of a finished chain, for logs and API responses. */
export function summarizeAi(result: AiResult | null, error?: any) {
  const attempts: AiAttempt[] = result?.attempts || (error?.attempts as AiAttempt[]) || [];
  return {
    provider: result ? "sovereigneg" : "none",
    model: result?.model || null,
    key: result?.key || null,
    degraded: Boolean(result?.degraded),
    usage: result?.usage || null,
    attempts: attempts.length,
    failures: attempts
      .filter((a) => a.outcome !== "ok")
      .map((a) => ({ model: a.model, key: a.key, outcome: a.outcome, status: a.status })),
    ...(error ? { error: String(error?.message || error).slice(0, 200) } : {}),
  };
}

// ---------------------------------------------------------------------------
// Chat completion with retry, key rotation and model fallback
// ---------------------------------------------------------------------------

export async function chatCompletion(opts: ChatOptions): Promise<AiResult> {
  const cfg = getSovereignConfig();
  const keys = getSovereignKeys();
  if (!keys.length) throw new SovereignError("SOVEREIGN_API_KEY is not set", 401);

  const models = (opts.models && opts.models.length ? opts.models : cfg.modelChain).filter(Boolean);
  const budgetMs = opts.budgetMs ?? AI_BUDGET_MS;
  const attemptMs = opts.attemptMs ?? AI_ATTEMPT_MS;
  const maxAttempts = Math.max(1, opts.maxAttempts ?? AI_MAX_ATTEMPTS);
  const temperature = opts.temperature ?? 0.2;
  const maxTokens = opts.maxTokens ?? 800;

  const deadline = Date.now() + budgetMs;
  const attempts: AiAttempt[] = [];
  let lastError: any = null;

  const fail = (): never => {
    const error = lastError instanceof Error
      ? lastError
      : new SovereignError("SovereignEG unavailable", 502);
    (error as any).attempts = attempts;
    throw error;
  };

  for (let modelIndex = 0; modelIndex < models.length; modelIndex++) {
    const model = models[modelIndex];
    const modelKeys = orderedKeys(keys);
    // Keys are for key problems only: a model that fails on its own is not
    // retried on the other keys, it hands the request to the next model.
    let modelDead = false;

    for (let keyPos = 0; keyPos < modelKeys.length && !modelDead; keyPos++) {
      const { key, index } = modelKeys[keyPos];

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        const remaining = deadline - Date.now();
        if (remaining < MIN_ATTEMPT_MS) fail();

        const timeoutMs = Math.min(attemptMs, remaining - 400);
        const startedAt = Date.now();
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);

        try {
          const response = await fetch(`${cfg.baseUrl}/chat/completions`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
            body: JSON.stringify({
              model,
              messages: [
                { role: "system", content: opts.system },
                { role: "user", content: opts.user },
              ],
              temperature,
              max_tokens: maxTokens,
              stream: false,
            }),
            signal: controller.signal,
          });

          const raw = await response.text();
          const ms = Date.now() - startedAt;

          if (!response.ok) {
            attempts.push({ model, key: index + 1, attempt, ms, outcome: "http", status: response.status });
            const error = new SovereignError(
              `SovereignEG HTTP ${response.status}: ${raw.slice(0, 240)}`,
              response.status
            );
            lastError = error;

            if (isKeyProblem(response.status)) {
              markKeyCooldown(key, response.status);
              break; // next key, same model
            }
            if (isTransientStatus(response.status) && attempt < maxAttempts) {
              await sleep(AI_BACKOFF_MS * attempt);
              continue; // retry the same model and key
            }
            modelDead = true; // this model is not answering: next model
            break;
          }

          let data: any;
          try {
            data = JSON.parse(raw);
          } catch {
            attempts.push({ model, key: index + 1, attempt, ms, outcome: "empty", status: response.status });
            lastError = new SovereignError(`SovereignEG returned non-JSON: ${raw.slice(0, 160)}`, 502);
            if (attempt < maxAttempts) {
              await sleep(AI_BACKOFF_MS * attempt);
              continue;
            }
            modelDead = true;
            break;
          }

          const text = extractContent(data?.choices?.[0]?.message?.content);
          if (!text) {
            attempts.push({ model, key: index + 1, attempt, ms, outcome: "empty", status: response.status });
            lastError = new SovereignError("SovereignEG returned an empty completion", 502);
            if (attempt < maxAttempts) {
              await sleep(AI_BACKOFF_MS * attempt);
              continue;
            }
            modelDead = true;
            break;
          }

          attempts.push({ model, key: index + 1, attempt, ms, outcome: "ok", status: response.status });
          return {
            text,
            model,
            key: index + 1,
            usage: data?.usage || null,
            degraded: modelIndex > 0,
            attempts,
          };
        } catch (err: any) {
          const ms = Date.now() - startedAt;
          if (err?.name === "AbortError") {
            attempts.push({ model, key: index + 1, attempt, ms, outcome: "timeout" });
            lastError = new SovereignError(`SovereignEG timed out after ${timeoutMs}ms`, 504);
            // A slow model is not a fast-failing one: retrying it would eat the
            // whole clock, so the next model gets the time instead.
            modelDead = true;
            break;
          }

          attempts.push({ model, key: index + 1, attempt, ms, outcome: "network" });
          lastError = err instanceof Error ? err : new SovereignError(String(err), 502);
          if (attempt < maxAttempts) {
            await sleep(AI_BACKOFF_MS * attempt);
            continue;
          }
          modelDead = true;
          break;
        } finally {
          clearTimeout(timer);
        }
      }
    }
  }

  fail();
}

// ---------------------------------------------------------------------------
// Fallback provider: Google Gemini (free tier). Tried by the route handlers
// after the whole SovereignEG chain (both models, every key) has failed.
// ---------------------------------------------------------------------------

export function getGeminiConfig() {
  return {
    apiKey: (process.env.GEMINI_API_KEY || "").trim(),
    model: (process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL).trim(),
    baseUrl: (process.env.GEMINI_BASE_URL || DEFAULT_GEMINI_BASE_URL).trim().replace(/\/+$/, ""),
  };
}

export interface GeminiOptions {
  system: string;
  user: string;
  temperature?: number;
  maxTokens?: number;
  /** Whole-call deadline. Defaults to 10000. */
  budgetMs?: number;
  /** One HTTP attempt. Defaults to 9000. */
  attemptMs?: number;
  maxAttempts?: number;
}

export async function geminiChatCompletion(opts: GeminiOptions): Promise<{ text: string; model: string }> {
  const cfg = getGeminiConfig();
  if (!cfg.apiKey) throw new SovereignError("GEMINI_API_KEY is not configured", 503);

  const budgetMs = opts.budgetMs ?? 10000;
  const attemptMs = opts.attemptMs ?? Math.min(9000, budgetMs);
  const maxAttempts = Math.max(1, opts.maxAttempts ?? 2);
  const deadline = Date.now() + budgetMs;
  let lastError: any = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const remaining = deadline - Date.now();
    if (remaining < MIN_ATTEMPT_MS) break;
    const timeoutMs = Math.min(attemptMs, remaining - 300);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(
        `${cfg.baseUrl}/models/${encodeURIComponent(cfg.model)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: opts.system }] },
            contents: [{ role: "user", parts: [{ text: opts.user }] }],
            generationConfig: {
              temperature: opts.temperature ?? 0.1,
              maxOutputTokens: opts.maxTokens ?? 1200,
              responseMimeType: "application/json",
            },
          }),
          signal: controller.signal,
        }
      );

      const raw = await res.text();
      if (!res.ok) {
        lastError = new SovereignError(`Gemini ${res.status}: ${raw.slice(0, 200)}`, res.status);
        if (isTransientStatus(res.status) && attempt < maxAttempts) {
          await sleep(AI_BACKOFF_MS * attempt);
          continue;
        }
        throw lastError;
      }

      let data: any;
      try {
        data = JSON.parse(raw);
      } catch {
        lastError = new SovereignError(`Gemini returned non-JSON: ${raw.slice(0, 160)}`, 502);
        if (attempt < maxAttempts) {
          await sleep(AI_BACKOFF_MS * attempt);
          continue;
        }
        throw lastError;
      }

      const parts = data?.candidates?.[0]?.content?.parts;
      const text = Array.isArray(parts)
        ? parts.map((p: any) => (typeof p?.text === "string" ? p.text : "")).join("").trim()
        : "";
      if (!text) {
        lastError = new SovereignError("Gemini returned an empty completion", 502);
        if (attempt < maxAttempts) {
          await sleep(AI_BACKOFF_MS * attempt);
          continue;
        }
        throw lastError;
      }
      return { text, model: cfg.model };
    } catch (err: any) {
      if (err?.name === "AbortError") {
        lastError = new SovereignError(`Gemini timed out after ${timeoutMs}ms`, 504);
        if (attempt < maxAttempts) {
          await sleep(AI_BACKOFF_MS * attempt);
          continue;
        }
        throw lastError;
      }
      throw err instanceof Error ? err : new SovereignError(String(err), 502);
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError || new SovereignError("Gemini unavailable", 502);
}

// ---- end api/_ai.ts ----

export function healthPayload() {
  const gemini = getGeminiConfig();
  const { model, secondary, modelChain, baseUrl, apiKey } = getSovereignConfig();
  return {
    status: "ok",
    ai: "sovereigneg",
    model,
    modelChain,
    baseUrl,
    keyConfigured: Boolean(apiKey),
    keys: getKeyStatus(),
    resilience: {
      budgetMs: AI_BUDGET_MS,
      attemptMs: AI_ATTEMPT_MS,
      attemptsPerTarget: AI_MAX_ATTEMPTS,
      retryWithBackoff: true,
      keyRotation: true,
      modelFallback: secondary,
    },
    fallback: {
      provider: "gemini",
      model: gemini.model,
      keyConfigured: Boolean(gemini.apiKey),
    },
    time: new Date().toISOString(),
  };
}

export default function handler(_req: any, res: any) {
  res.setHeader("Cache-Control", "no-store");
  res.status(200).json(healthPayload());
}
