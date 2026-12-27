// One resilience scenario, end to end through the real API handler.
// Usage: npx tsx test/run-scenario.ts <scenario>
// Prints one JSON line with what the player would have got.
const scenario = process.argv[2] || "s1_healthy";
const PORT = process.env.MOCK_PORT || "4599";

process.env.SOVEREIGN_API_KEY = "key-one";
// s10 models a deployment with a single key (no spare to rotate to).
if (scenario === "s10_single_key_401") delete process.env.SOVEREIGN_API_KEY_2;
else process.env.SOVEREIGN_API_KEY_2 = "key-two";
delete process.env.SOVEREIGN_API_KEY_3;
process.env.SOVEREIGN_BASE_URL = `http://127.0.0.1:${PORT}/${scenario}/v1`;
process.env.SOVEREIGN_MODEL = "deepseek-v4-flash";
process.env.SOVEREIGN_MODEL_2 = "SovereignEG/Qwen3.8-27B-FP8";
process.env.GEMINI_API_KEY = "test-gemini-key";
process.env.GEMINI_BASE_URL = `http://127.0.0.1:${PORT}/${scenario}/v1beta`;
delete process.env.BLOB_READ_WRITE_TOKEN;

const { handleProcessText, handleGenerateInsights } = await import("../api/process-text");

const started = Date.now();
const out: any = { scenario };

if (scenario === "s9_insights_chain") {
  const result = await handleGenerateInsights({
    teamNameA: "أ",
    teamNameB: "ب",
    playersA: [{ name: "محمد", stats: { goals: 1 } }],
    playersB: [{ name: "علي", stats: {} }],
    events: [],
  });
  out.source = result.json.source;
  out.model = result.json.ai?.model || null;
  out.attempts = result.json.ai?.attempts ?? null;
  out.hasSummary = Boolean(result.json.matchSummary);
} else {
  const result = await handleProcessText({
    text: "محمد جاب جون",
    players: ["محمد", "علي"],
  });
  out.status = result.status;
  out.source = result.json.source;
  out.success = result.json.success;
  out.events = Array.isArray(result.json.events) ? result.json.events.length : 0;
  out.quotaExhausted = Boolean(result.json.quotaExhausted);
  out.backendFailed = Boolean(result.json.backendFailed);
  out.model = result.json.ai?.model || null;
  out.key = result.json.ai?.key ?? null;
  out.degraded = Boolean(result.json.ai?.degraded);
  out.attempts = result.json.ai?.attempts ?? null;
  out.failures = result.json.ai?.failures ?? null;
}

out.ms = Date.now() - started;
console.log(JSON.stringify(out));
