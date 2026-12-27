// Mock SovereignEG + Gemini provider for the resilience tests.
// The scenario name is the first path segment, so every test gets its own
// behaviour without restarting the server:
//   http://127.0.0.1:4599/<scenario>/v1/chat/completions
//   http://127.0.0.1:4599/<scenario>/v1beta/models/<model>:generateContent
import http from "node:http";

const PORT = Number(process.env.MOCK_PORT || 4599);
const BAD_KEY = process.env.MOCK_BAD_KEY || "key-one";
const GOOD_EVENTS = JSON.stringify({
  t: "محمد جاب جون",
  ok: true,
  u: "",
  e: [{ p: "محمد", k: "goals", c: 1 }],
});
const GOOD_INSIGHTS = JSON.stringify({
  matchSummary: "ماتش قوي",
  grillRoast: ["كلام"],
  insightsA: "أ",
  insightsB: "ب",
  adviceA: { headline: "h", strength: "s", weakness: "w", tip: "t" },
  adviceB: { headline: "h", strength: "s", weakness: "w", tip: "t" },
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function chatOk(res, content) {
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(
    JSON.stringify({
      choices: [{ message: { content } }],
      usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
    })
  );
}

function fail(res, status, note) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: { message: note } }));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const parts = url.pathname.split("/").filter(Boolean);
  const scenario = parts[0] || "s1_healthy";
  const isGemini = url.pathname.includes("generateContent");
  const auth = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");

  let body = "";
  for await (const chunk of req) body += chunk;
  let model = "";
  try {
    model = JSON.parse(body || "{}").model || "";
  } catch {}
  const isPrimaryModel = model.startsWith("deepseek");

  if (isGemini) {
    if (scenario === "s7_gemini_rescue" || scenario === "s1_healthy" || scenario === "s10_single_key_401") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: GOOD_EVENTS }] } }] }));
      return;
    }
    return fail(res, 500, "gemini down");
  }

  switch (scenario) {
    case "s1_healthy":
      return chatOk(res, GOOD_EVENTS);

    case "s2_deepseek_500":
      return isPrimaryModel ? fail(res, 500, "deepseek exploded") : chatOk(res, GOOD_EVENTS);

    case "s3_deepseek_slow":
      if (isPrimaryModel) {
        await sleep(15000); // longer than the per-attempt timeout
        return chatOk(res, GOOD_EVENTS);
      }
      return chatOk(res, GOOD_EVENTS);

    case "s4_key_429":
      if (auth === BAD_KEY) return fail(res, 429, "rate limited");
      return chatOk(res, GOOD_EVENTS);

    case "s5_key_401":
      if (auth === BAD_KEY) return fail(res, 401, "revoked key");
      return chatOk(res, GOOD_EVENTS);

    case "s6_all_down":
      return fail(res, 503, "provider outage");

    case "s7_gemini_rescue":
      return fail(res, 503, "provider outage");

    case "s8_empty_completion":
      return isPrimaryModel ? chatOk(res, "") : chatOk(res, GOOD_EVENTS);

    case "s10_single_key_401":
      // One key only, and it is revoked: both models fail on it, Gemini must answer.
      return fail(res, 401, "revoked key");

    case "s9_insights_chain":
      // Qwen answers first for insights; deepseek would too, but must not be reached.
      return chatOk(res, GOOD_INSIGHTS);

    default:
      return fail(res, 400, `unknown scenario ${scenario}`);
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`mock provider on http://127.0.0.1:${PORT}`);
});
