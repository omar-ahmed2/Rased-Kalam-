// Benchmark-only: probe the provider for account/credit endpoints with the server key.
const DEFAULT_BASE_URL = "https://backend.sovereigneg.com/v1";

export default async function handler(req: any, res: any) {
  const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
  if (!process.env.BENCH_KEY || body.benchKey !== process.env.BENCH_KEY) {
    return res.status(403).json({ error: "forbidden" });
  }
  const baseUrl = (process.env.SOVEREIGN_BASE_URL || DEFAULT_BASE_URL).trim().replace(/\/+$/, "");
  const root = baseUrl.replace(/\/v1$/, "");
  const apiKey = (process.env.SOVEREIGN_API_KEY || "").trim();
  const paths = body.paths || [
    "/me", "/account", "/credits", "/balance", "/usage", "/dashboard", "/billing",
    "/organization", "/key", "/limits", "/user", "/wallet",
  ];
  const out: any[] = [];
  for (const p of paths) {
    for (const base of [baseUrl, root]) {
      const url = base + p;
      try {
        const r = await fetch(url, { headers: { Authorization: `Bearer ${apiKey}` } });
        const raw = await r.text();
        out.push({ url, status: r.status, body: raw.slice(0, Number(body.limit || 300)) });
      } catch (e: any) {
        out.push({ url, status: 0, body: String(e?.message || e).slice(0, 120) });
      }
    }
  }
  return res.status(200).json({ results: out });
}
