// /api/health — what the deployment is actually running.
// Reports the model chain, how many SovereignEG keys are configured (never the
// keys themselves), the retry/timeout policy and the Gemini fallback state.
import {
  AI_ATTEMPT_MS,
  AI_BUDGET_MS,
  AI_MAX_ATTEMPTS,
  getGeminiConfig,
  getKeyStatus,
  getSovereignConfig,
} from "./_ai";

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
