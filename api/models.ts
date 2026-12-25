// Benchmark-only: list the models the SovereignEG account can call.
// Returns ids plus any pricing fields the provider exposes.
const DEFAULT_BASE_URL = "https://backend.sovereigneg.com/v1";

export default async function handler(req: any, res: any) {
  const apiKey = (process.env.SOVEREIGN_API_KEY || "").trim();
  const baseUrl = (process.env.SOVEREIGN_BASE_URL || DEFAULT_BASE_URL).trim().replace(/\/+$/, "");
  if (!apiKey) return res.status(500).json({ error: "SOVEREIGN_API_KEY is not set" });
  try {
    const r = await fetch(`${baseUrl}/models`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    const raw = await r.text();
    let data: any = null;
    try { data = JSON.parse(raw); } catch { data = { raw: raw.slice(0, 500) }; }
    const models = (data?.data || []).map((m: any) => ({
      id: m.id,
      owned_by: m.owned_by,
      pricing: m.pricing,
      context: m.context_length,
    }));
    return res.status(r.status).json({ status: r.status, count: models.length, models });
  } catch (err: any) {
    return res.status(502).json({ error: String(err?.message || err) });
  }
}
