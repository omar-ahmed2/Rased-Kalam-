// Pure parsing / fallback helpers for راصد (no external AI calls).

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

// The whole AI chain is capped by AI_BUDGET_MS; 60s leaves room for it on Vercel.
export const config = { maxDuration: 60 };


export function cleanAndParseJson(text: string): any {
  if (!text) return {};
  let cleaned = text.trim();

  if (cleaned.startsWith("```")) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  }
  cleaned = cleaned.trim();

  try {
    return JSON.parse(cleaned);
  } catch (err) {
    // Try extracting the outermost JSON object if extra text surrounded it
    const firstBrace = cleaned.indexOf("{");
    const lastBrace = cleaned.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      const sliced = cleaned.slice(firstBrace, lastBrace + 1);
      try {
        return JSON.parse(sliced);
      } catch {
        // try fixing trailing commas
        const fixed = sliced.replace(/,\s*([\]}])/g, "$1");
        return JSON.parse(fixed);
      }
    }
    throw err;
  }
}


function normalizeArabic(str: string): string {
  return (str || "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/[ىي]/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/ـ/g, "")
    .replace(/[ًٌٍَُِّْ]/g, "")
    .replace(/[.,،؛:!?؟"'()[\]{}<>«»/\\|@#$%^&*_+=~`-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

const AR_NUMBER_WORDS: Record<string, number> = {
  "واحد": 1, "واحده": 1, "اول": 1, "الاول": 1,
  "اتنين": 2, "اثنين": 2, "تاني": 2, "التاني": 2,
  "تلاته": 3, "ثلاثه": 3, "تالت": 3, "التالت": 3,
  "اربعه": 4, "رابع": 4, "الرابع": 4,
  "خمسه": 5, "خامس": 5, "الخامس": 5,
  "سته": 6, "سادس": 6, "السادس": 6,
  "سبعه": 7, "سابع": 7, "السابع": 7,
  "تمانيه": 8, "ثمانيه": 8, "تامن": 8, "الثامن": 8,
  "تسعه": 9, "تاسع": 9, "التاسع": 9,
  "عشره": 10, "عاشر": 10, "العاشر": 10,
  "حداشر": 11, "احداشر": 11, "الحادي عشر": 11,
  "اتناشر": 12, "اتناعشر": 12, "اثناعشر": 12, "الثاني عشر": 12,
  "تلاتاشر": 13, "تلتاشر": 13, "الثالث عشر": 13,
  "اربعطاشر": 14, "اربعتاشر": 14, "الرابع عشر": 14,
};

const AR_DIGITS = "٠١٢٣٤٥٦٧٨٩";

function toAsciiDigits(str: string): string {
  return (str || "")
    .replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)));
}

/** Fixes the words speech recognition gets wrong before any analysis. */
export function normalizeSpokenText(text: string): string {
  return (text || "")
    .replace(/(^|\s)سد(?=\s|$)/g, "$1صد")
    .replace(/(^|\s)السد(?=\s|$)/g, "$1الصد")
    .replace(/(^|\s)بنلتي(?=\s|$)/g, "$1بلنتي")
    .replace(/\s+/g, " ")
    .trim();
}

export function localTextBackupParser(text: string, players: string[], numbers?: number[]) {
  const textClean = (text || "").trim();
  if (!textClean || players.length === 0) {
    return {
      transcription: textClean,
      success: false,
      unmatchedName: textClean || undefined,
      events: [] as Array<{ player: string; stat: string; change: number; explanation: string }>,
    };
  }

  const rawClauses = textClean
    .split(/(?:\s+ثم\s+|\s*[،,;]\s*|\s+و(?=\S))/)
    .map((c) => c.trim())
    .filter(Boolean);
  const clauses = rawClauses.length > 1 ? rawClauses : [textClean];
  const events: Array<{ player: string; stat: string; change: number; explanation: string }> = [];

  const findPlayersInClause = (normClause: string) => {
    const matches: Array<{ player: string; index: number }> = [];
    const used = new Set<string>();
    const words = normClause.split(" ").filter(Boolean);
    const sorted = [...players].sort((a, b) => b.length - a.length);

    for (const p of sorted) {
      const np = normalizeArabic(p.toLowerCase());
      if (!np) continue;
      const idx = normClause.indexOf(np);
      if (idx !== -1 && !used.has(p)) {
        matches.push({ player: p, index: idx });
        used.add(p);
      }
    }

    for (const p of sorted) {
      if (used.has(p)) continue;
      const np = normalizeArabic(p.toLowerCase());
      const tokens = np.split(" ").filter((t) => t.length >= 2);
      let bestIdx = -1;
      for (const rawWord of words) {
        const candidates = [rawWord];
        if (rawWord.length >= 4 && /^[لبو]/.test(rawWord)) candidates.push(rawWord.slice(1));
        if (rawWord.startsWith("ال") && rawWord.length >= 4) candidates.push(rawWord.slice(2));
        for (const w of candidates) {
          for (const t of tokens) {
            const tNoAl = t.startsWith("ال") && t.length >= 4 ? t.slice(2) : t;
            if (
              w === t ||
              w === tNoAl ||
              (w.length >= 3 && t.length >= 3 && (t.includes(w) || w.includes(t))) ||
              (w.length >= 4 && t.length >= 4 && levenshtein(w, t) <= 1) ||
              (w.length >= 5 && tNoAl.length >= 4 && levenshtein(w, tNoAl) <= 1)
            ) {
              bestIdx = normClause.indexOf(rawWord);
              break;
            }
          }
          if (bestIdx !== -1) break;
        }
        if (bestIdx !== -1) break;
      }
      if (bestIdx !== -1) {
        matches.push({ player: p, index: bestIdx });
        used.add(p);
      }
    }

    matches.sort((a, b) => a.index - b.index);
    return matches;
  };

  // "رقم ٥" / "رقم خمسة" / "الرقم ١٢" -> the player who wears that number in this match.
  const findPlayersByNumber = (normClause: string) => {
    const matches: Array<{ player: string; index: number }> = [];
    const ascii = normalizeArabic(toAsciiDigits(normClause));
    const tokens = ascii.split(" ").filter(Boolean);
    const usedNumbers = new Set<number>();

    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      if (t !== "رقم" && t !== "الرقم" && t !== "نمره" && t !== "نمرة") continue;
      let value: number | null = null;
      let consumed = 1;
      const next = tokens[i + 1];
      if (next) {
        if (/^[0-9]{1,2}$/.test(next)) {
          value = parseInt(next, 10);
        } else if (AR_NUMBER_WORDS[next] !== undefined) {
          value = AR_NUMBER_WORDS[next];
        } else if (tokens[i + 2] && AR_NUMBER_WORDS[`${next} ${tokens[i + 2]}`] !== undefined) {
          value = AR_NUMBER_WORDS[`${next} ${tokens[i + 2]}`];
          consumed = 2;
        }
      }
      if (value === null) continue;
      i += consumed;

      const idx =
        numbers && numbers.length === players.length
          ? numbers.findIndex((n) => n === value)
          : value - 1;
      if (idx < 0 || idx >= players.length) continue; // unknown number: never invent a player
      const player = players[idx];
      if (usedNumbers.has(value)) continue;
      usedNumbers.add(value);
      matches.push({ player, index: ascii.indexOf(t) });
    }

    return matches;
  };

  const detectStat = (normClause: string) => {
    const has = (ks: string[]) => ks.some((k) => normClause.includes(normalizeArabic(k)));
    if (has(["صد ضربه جزاء", "صد بلنتي", "شال بلنتي", "شال ضربه جزاء", "مسك بلنتي", "تصدى لبلنتي", "تصدي لضربه جزاء", "عمل تصدي لضربه جزاء"])) {
      return { stat: "penalty_saves", label: "تصدى لضربة جزاء" };
    }
    if (has(["ضيع ضربه جزاء", "ضيع بلنتي", "اضاع ضربه جزاء", "اهدر ضربه جزاء", "ضيع جزاء", "البلنتي ضاع"])) {
      return { stat: "penalty_miss", label: "أضاع ضربة جزاء" };
    }
    if (has(["في مرماه", "هدف عكسي", "جون عكسي", "هدف ذاتي", "في نفسه", "جول عكسي"])) {
      return { stat: "own_goal", label: "سجل هدفاً عكسياً" };
    }
    if (has(["استقبل هدف", "استقبل جول", "دخل فيه جون", "دخل فيه جول", "اهتزت شباكه", "لبس جون"])) {
      return { stat: "goal_cons", label: "استقبل هدفاً" };
    }
    if (has(["اسيست", "أسيست", "صنع", "صناعه", "باصا", "باسا", "باصي", "مرر", "بمساعده", "مساعده", "صلحها"])) {
      return { stat: "assists", label: "صنع هدفاً (أسيست)" };
    }
    if (has(["قطع", "افتكاك", "تشتيت", "شتت", "تاكلينج", "دفاع", "عرقله", "ضغط", "بلوك", "خلص", "خطف", "عمل دفاع", "اتنين دفاع"])) {
      return { stat: "def_con", label: "قام بتدخل دفاعي" };
    }
    if (has(["تصدي", "تصدى", "صد", "انقاذ", "انقذ", "شال", "مسك الكوره", "حاشها"])) {
      return { stat: "normal_saves", label: "تصدى لكرة خطيرة" };
    }
    return { stat: "goals", label: "سجل هدفاً" };
  };

  const detectCount = (normClause: string) => {
    if (["جونين", "جولين", "هدفين", "اسيستين", "تصديين", "مرتين", "اتنين", "2"].some((w) => normClause.includes(normalizeArabic(w)))) return 2;
    if (["تلات", "ثلاث", "هاتريك", "٣", "3"].some((w) => normClause.includes(normalizeArabic(w)))) return 3;
    if (["اربع", "٤", "4"].some((w) => normClause.includes(normalizeArabic(w)))) return 4;
    return 1;
  };

  for (const clause of clauses) {
    const normClause = normalizeArabic(clause.toLowerCase());
    const byName = findPlayersInClause(normClause);
    const byNumber = findPlayersByNumber(normClause);
    const merged: Array<{ player: string; index: number }> = [];
    const seenPlayers = new Set<string>();
    [...byName, ...byNumber]
      .sort((a, b) => a.index - b.index)
      .forEach((m) => {
        if (seenPlayers.has(m.player)) return;
        seenPlayers.add(m.player);
        merged.push(m);
      });
    const found = merged;
    if (found.length === 0) continue;

    const hasAnyStatWord = [
      "هدف", "جول", "جون", "سجل", "احرز", "جاب", "حط", "اسيست", "صنع", "صناعه", "باصا", "باسا",
      "باصي", "مرر", "بمساعده", "مساعده", "قطع", "افتكاك", "تشتيت", "شتت", "تاكلينج", "دفاع",
      "عرقله", "ضغط", "بلوك", "خلص", "خطف", "تصدي", "تصدى", "صد", "انقاذ", "انقذ", "شال",
      "مسك الكوره", "حاشها", "بلنتي", "جزاء", "عكسي", "ذاتي", "استقبل", "اهتزت", "لبس",
    ].some((k) => normClause.includes(normalizeArabic(k)));
    if (!hasAnyStatWord) continue; // unclear clause: record nothing instead of inventing a goal

    const hasGoalWord = ["هدف", "جول", "جون", "سجل", "احرز", "جاب", "حط"].some((k) => normClause.includes(normalizeArabic(k)));
    const hasAssistWord = ["اسيست", "صنع", "صناعه", "باصا", "باسا", "باصي", "مرر", "بمساعده", "مساعده", "لعبها"].some((k) => normClause.includes(normalizeArabic(k)));

    if (found.length >= 2 && (hasGoalWord || hasAssistWord)) {
      const p1 = found[0].player;
      const p2 = found[1].player;
      const assistFirst = ["صنع", "مرر", "باصا", "باسا", "باصي", "عمل اسيست"].some((k) => normClause.includes(normalizeArabic(k))) &&
        !normClause.includes("بمساعده") && !normClause.includes("من اسيست");
      const scorer = assistFirst ? p2 : p1;
      const assister = assistFirst ? p1 : p2;
      events.push({ player: scorer, stat: "goals", change: 1, explanation: `سجل ${scorer} هدفاً.` });
      events.push({ player: assister, stat: "assists", change: 1, explanation: `صنع ${assister} الهدف لـ ${scorer}.` });
    } else {
      const { stat, label } = detectStat(normClause);
      const count = detectCount(normClause);
      events.push({
        player: found[0].player,
        stat,
        change: count,
        explanation: `${label} — ${found[0].player}${count > 1 ? ` (×${count})` : ""}.`,
      });
    }
  }

  return {
    transcription: textClean,
    success: events.length > 0,
    unmatchedName: events.length === 0 ? textClean : undefined,
    events,
  };
}


export function localGenerateMatchInsightsDual(
  teamNameA: string,
  playersA: any[],
  teamNameB: string,
  playersB: any[],
  events: any[]
) {
  let bestPlayerName = "";
  let bestPlayerTeam = "";
  let bestPlayerScore = -999;
  let maxGoals = 0;

  const findStats = (players: any[], tName: string) => {
    let goals = 0;
    let assists = 0;
    let saves = 0;
    let def = 0;
    let ownGoals = 0;
    let missPlayer = "";
    (players || []).forEach((p: any) => {
      const s = p.stats || {};
      goals += s.goals || 0;
      assists += s.assists || 0;
      saves += (s.normal_saves || 0) + (s.penalty_saves || 0);
      def += s.def_con || 0;
      ownGoals += s.own_goal || 0;
      if ((s.penalty_miss || 0) > 0 && !missPlayer) missPlayer = p.name;

      const score =
        (s.goals || 0) * 4 +
        (s.assists || 0) * 3 +
        (s.def_con || 0) * 1.5 +
        (s.normal_saves || 0) * 1.5 +
        (s.penalty_saves || 0) * 3 -
        (s.penalty_miss || 0) * 2 -
        (s.own_goal || 0) * 3 -
        (s.goal_cons || 0) * 1;
      if (score > bestPlayerScore) {
        bestPlayerScore = score;
        bestPlayerName = p.name;
        bestPlayerTeam = tName;
      }
      if ((s.goals || 0) > maxGoals) maxGoals = s.goals;
    });
    return { goals, assists, saves, def, ownGoals, missPlayer };
  };

  const sumA = findStats(playersA, teamNameA);
  const sumB = findStats(playersB, teamNameB);
  const scoreA = sumA.goals + sumB.ownGoals;
  const scoreB = sumB.goals + sumA.ownGoals;

  return {
    matchSummary:
      events && events.length > 0
        ? `موقعة نارية بين ${teamNameA} و${teamNameB} انتهت (${scoreA} - ${scoreB}) وسط ${events.length} أحداث مثيرة.`
        : `مباراة متكافئة بين ${teamNameA} و${teamNameB} (${scoreA} - ${scoreB}) مع انضباط واضح في الملعب.`,
    grillRoast: [
      sumA.missPlayer || sumB.missPlayer
        ? `${sumA.missPlayer || sumB.missPlayer} ضيّع ركلة جزاء هتفضل في ذكريات الجروب لفترة طويلة!`
        : `الإيقاع كان سريع جداً النهاردة، بس آخر 10 دقايق الكل كان بيلعب على البخار!`,
      scoreA !== scoreB
        ? `${scoreA > scoreB ? teamNameA : teamNameB} خلّص الكلام بدري وفرض كلمته في الملعب.`
        : `تعادل عادل خلى الفريقين يروحوا البيت من غير ما حد يزعل التاني!`,
      `التركيز في استغلال الكرات الثابتة هيفرق جامد في الماتش اللي جاي.`,
    ],
    insightsA: `أداء منضبط من ${teamNameA} (${sumA.goals} أهداف، ${sumA.assists} أسيست، ${sumA.saves} تصديات).`,
    insightsB: `روح عالية من ${teamNameB} (${sumB.goals} أهداف، ${sumB.assists} أسيست، ${sumB.saves} تصديات).`,
    adviceA: {
      headline: `تحليل ${teamNameA}`,
      strength: `سجل ${sumA.goals} أهداف وصنع ${sumA.assists} فرص حاسمة.`,
      weakness: scoreB >= 3 ? `استقبال ${scoreB} أهداف يتطلب تنظيماً دفاعياً أكبر.` : `بعض التسرع أمام المرمى.`,
      tip: "تثبيت التشكيل واستغلال الانطلاقات المبكرة من الأطراف.",
    },
    adviceB: {
      headline: `تحليل ${teamNameB}`,
      strength: `صمود وتنظيم مع ${sumB.def} تدخلات دفاعية و${sumB.saves} تصديات.`,
      weakness: scoreA >= 3 ? `اهتزاز الشباك ${scoreA} مرات صعّب مهمة العودة.` : `بطء نسبي في التحول الهجومي.`,
      tip: "تقليل المساحات في العمق وزيادة التسديد من خارج المنطقة.",
    },
    overallMvpName: bestPlayerName || "نجم اللقاء",
    overallMvpReason: maxGoals > 0 ? `بفضل أهدافه الحاسمة (${maxGoals}) وتأثيره القوي في النتيجة.` : "بفضل مجهوده الكبير وتأثيره في الملعب.",
    overallMvpTeam: bestPlayerTeam || teamNameA,
  };
}


// راصد — shared server logic (works in the local Express dev server and in
// Vercel serverless functions). All AI work goes through SovereignEG.

const STAT_KEYS =
  "goals, assists, def_con, normal_saves, penalty_saves, penalty_miss, own_goal, goal_cons";

const DIALECT_GUIDE = `دليل اللهجة المصرية الكروية للمفاتيح الإحصائية (كل الصيغ دي لازم تتحول لنفس المفتاح):
1. "goals" (هدف): جاب جون، سجل هدف، حط جون، هز الشباك، جول، جون، هدف، فنش، ركنها.
2. "assists" (أسيست): عمل أسيست، صنع الهدف، باصا، مرر، اداله الكورة، وزع، بمساعدة.
3. "def_con" (دفاع): عمل دفاع، مساهمة دفاعية، ديفينس، قطع كورة، شال كورة، تدخل دفاعي، افتكاك، تاكلينج، شتت، بلوك، خطف.
4. "normal_saves" (تصدي حارس): عمل تصدي، صد كورة، سد كورة، أنقذ، شالها، طلعها من المقص.
5. "penalty_saves" (تصدي لضربة جزاء): عمل تصدي لضربة جزاء، عمل تصدي لضربات الجزاء، صد ضربة جزاء، صد بلنتي، شال البلنتي.
6. "penalty_miss" (ضيع ضربة جزاء): ضيع ضربة جزاء، ضيع بلنتي، أهدر ضربة جزاء، شاطها برا.
7. "own_goal" (هدف عكسي): جاب جون في نفسه، هدف عكسي، هدف ذاتي، دخلها في مرماه بالغلط.
8. "goal_cons" (استقبل هدف في الحارس): دخل فيه جون، دخل فيه جون من ضربة جزاء، استقبل هدف، لبس جول، شباكه اتهزت.

قواعد إضافية:
- "سد كورة" و"صد كورة" و"السد" كلها = "normal_saves"، لأن التعرف على الكلام بيكتب صد على إنها سد.
- "ضربة جزاء" و"بلنتي" و"بنلتي" نفس المعنى، اقبلهم كلهم.
- جون من ضربة جزاء = "goals" عادي (مش مفتاح منفصل)، ولو الحارس مذكور في نفس الجملة يتسجل له "goal_cons".
- العدد: "عمل اتنين دفاع" = change 2، "عمل تلاتة تصدي" = change 3، "جاب جونين" = change 2، "هاتريك" = change 3. أي عدد قبل الإحصائية بيتحول لـ"change" للحدث ده.`;

const EVENTS_SYSTEM_PROMPT = `أنت خبير تحليل أحداث مباريات كرة القدم باللهجة المصرية العامية لمشروع "راصد".
مهمتك: تحويل الكلام المنطوق (المفرَّغ إلى نص) إلى إحصائيات للاعبين المسجلين فقط.

${DIALECT_GUIDE}

قواعد إلزامية:
- أعد JSON صالح فقط. ممنوع أي شرح أو Markdown أو علامات \`\`\` أو نص خارج الـJSON.
- الشكل المطلوب حرفياً:
{"transcription":"النص كما قيل","success":true,"unmatchedName":"","events":[{"player":"اسم من القائمة","stat":"goals","change":1,"explanation":"وصف عربي قصير"}]}
- "stat" واحدة من: ${STAT_KEYS}.
- "player" لازم تكون نسخة حرفية من قائمة اللاعبين المسجلة.
- جملة فيها أكتر من لقطة = أكثر من عنصر في "events".
- "فلان جاب جون من أسيست علان" = عنصر goals لفلان + عنصر assists لعلان.
- العدد اللي في الجملة بيتحول لـ"change": "عمل اتنين دفاع" = def_con change 2، "عمل تلاتة تصدي" = normal_saves change 3، "جاب جونين" = goals change 2.
- ضربة الجزاء بتتسجل من الناحيتين لو الاتنين مذكورين:
  * "رقم ٥ جاب جون ضربة جزاء" والحارس مذكور معاه = عنصر goals لصاحب الرقم ٥ + عنصر goal_cons للحارس (استقبل).
  * "رقم ٦ ضيع ضربة جزاء" والحارس مذكور = عنصر penalty_miss لصاحب الرقم ٦ + عنصر penalty_saves للحارس.
  * لو الحارس مش مذكور في الجملة، سجل الحدث الأساسي بس ومتخترعش حارس.
- لو مفيش أي لاعب من القائمة اتذكر: "success": false و"events": [] والاسم المسمع في "unmatchedName".
- المعلق بيقول أرقام اللاعبين كتير بدل أسمائهم: "رقم ٥ جاب جون"، "أسيست رقم اتنين"، "رقم ٣ ورقم ٤ بينهم تمريرة".
  * كل لاعب في القائمة له رقم مكتوب جانب اسمه. أي إشارة لرقم لازم تتحول للاعب صاحب الرقم ده من القائمة، وتكتب في "player" اسمه النهائي مش الرقم.
  * الأرقام ممكن تكون مكتوبة (5) أو عربية-هندية (٥) أو منطوقة بالحروف: واحد، اتنين، تلاتة، أربعة، خمسة، ستة، سبعة، تمانية، تسعة، عشرة، حداشر، اتناشر، تلاتاشر، أربعتاشر (وكذلك: الأول، التاني، التالت...).
  * لو الرقم مش موجود في القائمة (أكبر من آخر رقم فيها) متخترعش لاعب ومتسجلش الحدث؛ ضيفه في "unmatchedName" ولو مفيش أي حدث صالح خلي "success": false.
  * "رقم ٣ ورقم ٤ بينهم تمريرة" = لاعب ٣ صنع أسيست للاعب ٤: عنصر assists للاعب ٣ + عنصر goals للاعب ٤.`;

function buildEventsUserPrompt(spokenText: string, players: string[], numbers?: number[]): string {
  const roster = players
    .map((name, i) => {
      const num = numbers && numbers.length === players.length ? numbers[i] : i + 1;
      return `${num}. ${name}`;
    })
    .join("\n");

  return `قائمة اللاعبين المسجلين في المباراة، وكل لاعب مكتوب جنبه رقمه في الماتش (اختر الأسماء النهائية من هذه القائمة حصراً وبنفس نصها):
${roster}

أرقام اللاعبين ثابتة: أي "رقم كذا" في الكلام معناه اللاعب صاحب الرقم ده من القائمة فوق (مش رقم القميص ولا أي حاجة تانية).

الكلام المسموع من المعلق/المسجل:
"${spokenText}"

طابق الأسماء والألقاب بمرونة (مثلاً "صلاح" → "محمد صلاح"، "مرموش" → "عمر مرموش"، "زيزو" → "أحمد سيد زيزو")، وطابق الأرقام (مكتوبة أو عربية أو منطوقة بالحروف) على أرقام القائمة فوق، لكن اكتب في "player" الاسم النهائي كما هو في القائمة.
احتفظ بالنص في "transcription" كما قيل بالعامية المصرية دون اختراع.`;
}

const INSIGHTS_SYSTEM_PROMPT = `أنت مقدم ومحلل استوديو كروي مصري ساخر وحماسي لمشروع "راصد".
تكتب بالعامية المصرية، وبأسلوب خفيف الدم، مع نصائح تكتيكية حقيقية ومختصرة.

قواعد إلزامية:
- أعد JSON صالح فقط. ممنوع أي شرح أو Markdown أو \`\`\` أو نص خارج الـJSON.
- ممنوع استخدام رموز Markdown مثل ** أو ### أو * أو _ داخل أي نص.
- الشكل المطلوب حرفياً:
{"matchSummary":"...","grillRoast":["...","...","..."],"insightsA":"...","insightsB":"...","adviceA":{"headline":"...","strength":"...","weakness":"...","tip":"..."},"adviceB":{"headline":"...","strength":"...","weakness":"...","tip":"..."},"overallMvpName":"...","overallMvpReason":"...","overallMvpTeam":"..."}
- "grillRoast" من 3 إلى 4 قفشات كوميدية لطيفة.
- اعتمد على أرقام وأسماء اللاعبين الحقيقية المذكورة في الرسالة فقط.`;

function formatRoster(list: any[]): string {
  return (list || [])
    .map((p: any) => {
      const s = p.stats || {};
      return `- ${p.name}: أهداف ${s.goals || 0}, أسيست ${s.assists || 0}, دفاع ${s.def_con || 0}, تصديات ${s.normal_saves || 0}, صد جزاء ${s.penalty_saves || 0}, إضاعة جزاء ${s.penalty_miss || 0}, هدف عكسي ${s.own_goal || 0}, استقبل ${s.goal_cons || 0}`;
    })
    .join("\n");
}

export type HandlerResult = { status: number; json: any };

function aiErrorCode(err: any): number {
  const status = Number(err?.status);
  if (status === 401 || status === 403) return 401;
  if (status === 429) return 429;
  if (status === 402) return 402;
  return 500;
}

export function healthPayload() {
  const gemini = getGeminiConfig();
  const { model, modelChain, baseUrl, apiKey } = getSovereignConfig();
  return {
    status: "ok",
    ai: "sovereigneg",
    model,
    modelChain,
    baseUrl,
    keyConfigured: Boolean(apiKey),
    fallback: {
      provider: "gemini",
      model: gemini.model,
      keyConfigured: Boolean(gemini.apiKey),
    },
    time: new Date().toISOString(),
  };
}

/** Text (or on-device speech transcript) -> match events. */
export async function handleProcessText(body: any): Promise<HandlerResult> {
  const { text, players, numbers } = body || {};

  if (!text || typeof text !== "string" || !text.trim()) {
    return { status: 400, json: { error: "النص المدخل فارغ." } };
  }
  if (!players || !Array.isArray(players) || players.length === 0) {
    return { status: 400, json: { error: "لا توجد قائمة لاعبين مسجلة." } };
  }

  const cleanText = text.trim();
  const analysisText = normalizeSpokenText(cleanText);

  const prompt = {
    system: EVENTS_SYSTEM_PROMPT,
    user: buildEventsUserPrompt(analysisText, players, numbers),
    temperature: 0.1,
    maxTokens: 700,
  };

  let raw = "";
  let provider: "ai" | "gemini" = "ai";
  let aiInfo: any = null;
  const deadline = Date.now() + AI_BUDGET_MS;

  try {
    const ai = await chatCompletion({
      ...prompt,
      budgetMs: AI_BUDGET_MS,
      attemptMs: AI_ATTEMPT_MS,
      maxAttempts: AI_MAX_ATTEMPTS,
    });
    raw = ai.text;
    aiInfo = summarizeAi(ai);
  } catch (err: any) {
    const chainInfo = summarizeAi(null, err);
    console.warn("[/api/process-text] SovereignEG chain failed, trying Gemini:", err?.message);
    try {
      const g = await geminiChatCompletion({
        ...prompt,
        budgetMs: Math.min(12000, Math.max(4000, deadline - Date.now())),
      });
      raw = g.text;
      provider = "gemini";
      aiInfo = { ...chainInfo, provider: "gemini", model: g.model };
    } catch (err2: any) {
      console.warn("[/api/process-text] Gemini unavailable too, using local parser:", err2?.message);
      const localResult = localTextBackupParser(analysisText, players, numbers);
      return { status: 200, json: { ...localResult, source: "local" } };
    }
  }

  let parsed: any = {};
  try {
    parsed = cleanAndParseJson(raw);
  } catch {
    parsed = {};
  }
  const finalTranscript = (parsed.transcription || "").trim() || cleanText;

  const hasEvents = Array.isArray(parsed.events) && parsed.events.length > 0;

  // The primary provider understood nothing: give the second provider a chance
  // before dropping to the local parser.
  if (!hasEvents && !parsed.success && provider === "ai") {
    try {
      const g2 = await geminiChatCompletion({
        ...prompt,
        budgetMs: Math.min(10000, Math.max(4000, deadline - Date.now())),
      });
      const parsed2 = cleanAndParseJson(g2.text);
      if (Array.isArray(parsed2.events) && parsed2.events.length > 0) {
        return {
          status: 200,
          json: {
            ...parsed2,
            transcription: (parsed2.transcription || "").trim() || finalTranscript,
            source: "gemini",
          },
        };
      }
    } catch {
      // fall through to the local parser
    }

    const localCheck = localTextBackupParser(normalizeSpokenText(finalTranscript), players, numbers);
    if (localCheck.success && localCheck.events.length > 0) {
      return { status: 200, json: { ...localCheck, transcription: finalTranscript, source: "ai+local" } };
    }
  }

  return {
    status: 200,
    json: { ...parsed, transcription: finalTranscript, source: provider, ...(aiInfo ? { ai: aiInfo } : {}) },
  };
}

/** Match stats -> summary, grill, tactical advice. */
export async function handleGenerateInsights(body: any): Promise<HandlerResult> {
  const { teamNameA, playersA, teamNameB, playersB, events } = body || {};

  const nameA = teamNameA || "الفريق الأول";
  const nameB = teamNameB || "الفريق الثاني";

  try {
    const scoreA =
      (playersA || []).reduce((s: number, p: any) => s + (p.stats?.goals || 0), 0) +
      (playersB || []).reduce((s: number, p: any) => s + (p.stats?.own_goal || 0), 0);
    const scoreB =
      (playersB || []).reduce((s: number, p: any) => s + (p.stats?.goals || 0), 0) +
      (playersA || []).reduce((s: number, p: any) => s + (p.stats?.own_goal || 0), 0);

    const formattedEvents = (events || [])
      .map((ev: any) => `[${ev.timestamp}] ${ev.explanation} (${ev.transcription})`)
      .join("\n");

    const user = `النتيجة النهائية: ${nameA} (${scoreA}) - (${scoreB}) ${nameB}

قائمة "${nameA}":
${formatRoster(playersA)}

قائمة "${nameB}":
${formatRoster(playersB)}

الأحداث المسجلة:
${formattedEvents || "لا توجد أحداث مسجلة"}

اكتب التحليل بناءً على هذه الأرقام فقط.`;

    // Insights stay on the model the route was already using (Qwen, covered by
    // the daily allowance) with deepseek as the second model in the chain.
    const cfg = getSovereignConfig();
    const insightsModels = [cfg.secondary, cfg.model].filter(
      (m, i, a) => Boolean(m) && a.indexOf(m) === i
    );

    let raw = "";
    let insightsAi: any = null;
    const insightsDeadline = Date.now() + 20000;
    try {
      const ai = await chatCompletion({
        system: INSIGHTS_SYSTEM_PROMPT,
        user,
        temperature: 0.7,
        maxTokens: 1200,
        budgetMs: 20000,
        attemptMs: 8000,
        maxAttempts: 1,
        models: insightsModels,
      });
      raw = ai.text;
      insightsAi = summarizeAi(ai);
    } catch (err: any) {
      const chainInfo = summarizeAi(null, err);
      console.warn("[/api/generate-insights] SovereignEG chain failed, trying Gemini:", err?.message);
      const g = await geminiChatCompletion({
        system: INSIGHTS_SYSTEM_PROMPT,
        user,
        temperature: 0.7,
        maxTokens: 1200,
        budgetMs: Math.min(10000, Math.max(4000, insightsDeadline - Date.now())),
        maxAttempts: 1,
      });
      raw = g.text;
      insightsAi = { ...chainInfo, provider: "gemini", model: g.model };
    }

    const parsed = cleanAndParseJson(raw);
    const scrub = (s: any) =>
      typeof s === "string" ? s.replace(/\*\*/g, "").replace(/^#{1,6}\s*/gm, "").trim() : "";

    return {
      status: 200,
      json: {
        ...parsed,
        ...(insightsAi ? { ai: insightsAi } : {}),
        matchSummary: scrub(parsed.matchSummary),
        grillRoast: Array.isArray(parsed.grillRoast)
          ? parsed.grillRoast.map(scrub).filter(Boolean)
          : [],
        insightsA: scrub(parsed.insightsA),
        insightsB: scrub(parsed.insightsB),
        adviceA: parsed.adviceA
          ? {
              headline: scrub(parsed.adviceA.headline),
              strength: scrub(parsed.adviceA.strength),
              weakness: scrub(parsed.adviceA.weakness),
              tip: scrub(parsed.adviceA.tip),
            }
          : undefined,
        adviceB: parsed.adviceB
          ? {
              headline: scrub(parsed.adviceB.headline),
              strength: scrub(parsed.adviceB.strength),
              weakness: scrub(parsed.adviceB.weakness),
              tip: scrub(parsed.adviceB.tip),
            }
          : undefined,
        source: "ai",
      },
    };
  } catch (err: any) {
    console.warn("[/api/generate-insights] SovereignEG unavailable, using local insights:", err?.message);
    return {
      status: 200,
      json: {
        ...localGenerateMatchInsightsDual(
          nameA,
          playersA || [],
          nameB,
          playersB || [],
          events || []
        ),
        source: "local",
      },
    };
  }
}

export { aiErrorCode };

function readJsonBody(req: any): any {
  const body = req?.body;
  if (body && typeof body === "object") return body;
  if (typeof body === "string" && body.trim()) {
    try { return JSON.parse(body); } catch { return {}; }
  }
  return {};
}
export default async function handler(req: any, res: any) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  const body = await readJsonBody(req);
  const result = await handleGenerateInsights(body);
  return res.status(result.status).json(result.json);
}
