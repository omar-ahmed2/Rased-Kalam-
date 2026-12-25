// SovereignEG client — OpenAI-compatible chat completions.
// Docs: https://backend.sovereigneg.com/v1/chat/completions (Bearer key).
// The API key comes from the SOVEREIGN_API_KEY environment variable only.

const DEFAULT_BASE_URL = "https://backend.sovereigneg.com/v1";
const DEFAULT_MODEL = "SovereignEG/Qwen3.8-27B-FP8";

export class SovereignError extends Error {
  status: number;
  constructor(message: string, status = 500) {
    super(message);
    this.name = "SovereignError";
    this.status = status;
  }
}

export function getSovereignConfig() {
  return {
    apiKey: (process.env.SOVEREIGN_API_KEY || "").trim(),
    baseUrl: (process.env.SOVEREIGN_BASE_URL || DEFAULT_BASE_URL).trim().replace(/\/+$/, ""),
    model: (process.env.SOVEREIGN_MODEL || DEFAULT_MODEL).trim(),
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
}

/** One chat completion against SovereignEG. Returns the raw assistant text. */
export async function chatCompletion({
  system,
  user,
  temperature = 0.2,
  maxTokens = 800,
  timeoutMs = 24000,
}: ChatOptions): Promise<string> {
  const { apiKey, baseUrl, model } = getSovereignConfig();

  if (!apiKey) {
    throw new SovereignError("SOVEREIGN_API_KEY is not set", 401);
  }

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
      throw new SovereignError(
        `SovereignEG HTTP ${response.status}: ${raw.slice(0, 240)}`,
        response.status
      );
    }

    let data: any;
    try {
      data = JSON.parse(raw);
    } catch {
      throw new SovereignError(`SovereignEG returned non-JSON: ${raw.slice(0, 160)}`, 502);
    }

    const content = extractContent(data?.choices?.[0]?.message?.content);
    if (!content) {
      throw new SovereignError("SovereignEG returned an empty completion", 502);
    }

    return content;
  } catch (err: any) {
    if (err?.name === "AbortError") {
      throw new SovereignError(`SovereignEG timed out after ${timeoutMs}ms`, 504);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
