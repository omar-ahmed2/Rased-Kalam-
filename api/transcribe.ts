// Server-side speech-to-text fallback.
// The browser records a clip with MediaRecorder and posts it here; Gemini does the
// transcription (Egyptian Arabic) so recording keeps working when the browser's own
// Web Speech service is unavailable or blocked. Analysis still goes through the AI
// afterwards, exactly like a typed sentence.
const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
const DEFAULT_GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";
const MAX_BYTES = 8 * 1024 * 1024;

export const config = { maxDuration: 60 };

export default async function handler(req: any, res: any) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });

  const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
  const audioBase64 = String(body.audioBase64 || "").replace(/^data:[^,]+,/, "");
  const mimeType = String(body.mimeType || "audio/webm").split(";")[0];
  if (!audioBase64) return res.status(400).json({ error: "الصوت فاضي." });
  if (audioBase64.length * 0.75 > MAX_BYTES) {
    return res.status(413).json({ error: "التسجيل طويل — قسّمه لجمل أقصر." });
  }

  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) return res.status(503).json({ error: "خدمة تحويل الصوت مش متاحة دلوقتي." });

  const model = (process.env.GEMINI_TRANSCRIBE_MODEL || DEFAULT_GEMINI_MODEL).trim();
  const baseUrl = (process.env.GEMINI_BASE_URL || DEFAULT_GEMINI_BASE_URL).trim().replace(/\/+$/, "");
  const prompt =
    "اكتب اللي اتقال في التسجيل حرفيًا وبالعامية المصرية زي ما اتكلم، من غير أي تعليق أو ترجمة أو شرح. لو مفيش كلام واضح ارجع بنص فاضي.";

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  try {
    const r = await fetch(
      `${baseUrl}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: [{ text: prompt }, { inlineData: { mimeType, data: audioBase64 } }],
            },
          ],
          generationConfig: { temperature: 0, maxOutputTokens: 200 },
        }),
        signal: controller.signal,
      }
    );
    const raw = await r.text();
    if (!r.ok) {
      return res.status(r === undefined ? 502 : r.status).json({ error: `Gemini ${r.status}: ${raw.slice(0, 200)}` });
    }
    let data: any = {};
    try {
      data = JSON.parse(raw);
    } catch {
      return res.status(502).json({ error: "رد غير مفهوم من خدمة التحويل." });
    }
    const parts = data?.candidates?.[0]?.content?.parts;
    const text = Array.isArray(parts)
      ? parts.map((p: any) => (typeof p?.text === "string" ? p.text : "")).join("").trim()
      : "";
    return res.status(200).json({
      text,
      model,
      ...(text ? {} : { finishReason: data?.candidates?.[0]?.finishReason, raw: JSON.stringify(data).slice(0, 400) }),
    });
  } catch (err: any) {
    const aborted = err?.name === "AbortError";
    return res.status(aborted ? 504 : 502).json({
      error: aborted ? "التحويل اتأخر — جرّب تاني" : String(err?.message || err).slice(0, 160),
    });
  } finally {
    clearTimeout(timer);
  }
}
