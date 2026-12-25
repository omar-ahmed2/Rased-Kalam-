// Benchmark-only probe: one tiny completion against a named model so we can see
// the provider's own error/latency per model. Guarded by BENCH_KEY.
const DEFAULT_BASE_URL = "https://backend.sovereigneg.com/v1";

export default async function handler(req: any, res: any) {
  const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
  if (!process.env.BENCH_KEY || body.benchKey !== process.env.BENCH_KEY) {
    return res.status(403).json({ error: "forbidden" });
  }
  const model = String(body.model || "");
  if (!model) return res.status(400).json({ error: "model required" });
  const baseUrl = (process.env.SOVEREIGN_BASE_URL || DEFAULT_BASE_URL).trim().replace(/\/+$/, "");
  const apiKey = (process.env.SOVEREIGN_API_KEY || "").trim();
  const t0 = Date.now();
  try {
    const r = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content: String(body.text || "قل تمام بس") }],
        max_tokens: Number(body.maxTokens || 20),
        temperature: 0,
      }),
    });
    const raw = await r.text();
    return res.status(200).json({ model, status: r.status, ms: Date.now() - t0, raw: raw.slice(0, 700) });
  } catch (err: any) {
    return res.status(200).json({ model, status: 0, ms: Date.now() - t0, error: String(err?.message || err) });
  }
}
