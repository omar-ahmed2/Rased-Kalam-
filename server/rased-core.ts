// راصد — shared server logic (works in the local Express dev server and in
// Vercel serverless functions). All AI work goes through SovereignEG.

import { chatCompletion, geminiChatCompletion, getGeminiConfig, getSovereignConfig, lastChatUsage } from "./sovereign";
import {
  cleanAndParseJson,
  localGenerateMatchInsightsDual,
} from "./parsers";
import { logTextRequest } from "./textlog";

const STAT_KEYS =
  "goals, assists, def_con, normal_saves, penalty_saves, penalty_miss, own_goal, goal_cons";

const EVENTS_SYSTEM_PROMPT = `أنت محلل أحداث مباريات كرة بالعامية المصرية لمشروع "راصد". حوّل الكلام المنطوق لإحصائيات للاعبين المسجلين فقط.

مفاتيح الإحصاء:
goals: جاب جون، سجل، حط جون، هز الشباك، جونين=2، هاتريك=3
assists: أسيست، صنع الهدف، باصا، مرر، اداله الكورة
def_con: دفاع، مساهمة دفاعية، ديفينس، قطع كورة، شال كورة، تدخل دفاعي، تاكلينج، شتت
normal_saves: تصدي، صد كورة، سد كورة، أنقذ، شالها
penalty_saves: صد ضربة جزاء، صد بلنتي، شال البلنتي، تصدي لضربات الجزاء
penalty_miss: ضيع ضربة جزاء، ضيع بلنتي، أهدر
own_goal: هدف عكسي، جاب جون في نفسه
goal_cons: دخل فيه جون، استقبل هدف، لبس جول

قواعد:
- العدد قبل الإحصائية = c: "اتنين دفاع" c=2، "تلاتة تصدي" c=3، "جونين" c=2.
- جون من ضربة جزاء = goals. لو الحارس مذكور في نفس الجملة سجّل له goal_cons كمان. ضيع جزاء والحارس مذكور = penalty_miss لصاحب الرقم + penalty_saves للحارس. لو الحارس مش مذكور متخترعش حد.
- "رقم X" معناها اللاعب صاحب الرقم X في القائمة (X مكتوب أو عربي أو بالحروف: واحد..أربعتاشر، الأول..الرابع عشر). رقم مش في القائمة: متسجلش ومتخترعش لاعب، وحطه في u.
- جملة فيها أكتر من لقطة = أكتر من عنصر في e.
- أعد JSON صالح فقط، بدون أي شرح أو Markdown، بالشكل:
{"t":"النص كما قيل","ok":true,"u":"","e":[{"p":"اسم حرفي من القائمة","k":"goals","c":1}]}
- لو مفيش أي لاعب من القائمة: {"t":"النص","ok":false,"u":"الاسم المسمع","e":[]}`;

function buildEventsUserPrompt(spokenText: string, players: string[], numbers?: number[]): string {
  const roster = players
    .map((name, i) => {
      const num = numbers && numbers.length === players.length ? numbers[i] : i + 1;
      return `${num}=${name}`;
    })
    .join(" | ");

  return `اللاعبون (رقم=اسم): ${roster}

الجملة: "${spokenText}"

p لازم يكون الاسم النهائي من القائمة حرفيًا (طابق الألقاب: صلاح→محمد صلاح، مرموش→عمر مرموش، زيزو→أحمد سيد زيزو).`;
}

/** Accepts the compact shape {t,ok,u,e:[{p,k,c}]} or the legacy long shape. */
function normalizeEventsJson(parsed: any, fallbackText: string) {
  const rawEvents = Array.isArray(parsed?.e)
    ? parsed.e
    : Array.isArray(parsed?.events)
    ? parsed.events
    : [];
  const events = rawEvents
    .map((ev: any) => {
      const player = String(ev?.p ?? ev?.player ?? "").trim();
      const stat = String(ev?.k ?? ev?.stat ?? "").trim();
      const change = Number(ev?.c ?? ev?.change ?? 1) || 1;
      if (!player || !stat) return null;
      return { player, stat, change, explanation: String(ev?.explanation || describeEvent(player, stat, change)) };
    })
    .filter(Boolean) as any[];

  return {
    transcription: String(parsed?.t ?? parsed?.transcription ?? "").trim() || fallbackText,
    success: events.length > 0 ? true : Boolean(parsed?.ok ?? parsed?.success),
    unmatchedName: String(parsed?.u ?? parsed?.unmatchedName ?? "").trim(),
    events,
  };
}

const STAT_AR: Record<string, string> = {
  goals: "جون",
  assists: "أسيست",
  def_con: "دفاع",
  normal_saves: "تصدي",
  penalty_saves: "صد ضربة جزاء",
  penalty_miss: "ضيع ضربة جزاء",
  own_goal: "هدف عكسي",
  goal_cons: "استقبل جون",
};

function describeEvent(player: string, stat: string, change: number): string {
  const label = STAT_AR[stat] || stat;
  return change > 1 ? `${player} عمل ${label} ×${change}` : `${player} — ${label}`;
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
  const { model, baseUrl, apiKey } = getSovereignConfig();
  return {
    status: "ok",
    ai: "sovereigneg",
    model,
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

  const startedAt = Date.now();
  const sovereignModel = (process.env.SOVEREIGN_MODEL || "SovereignEG/Qwen3.8-27B-FP8").trim();
  const geminiModel = (process.env.GEMINI_MODEL || "gemini-3.5-flash-lite").trim();
  const build = (process.env.VERCEL_GIT_COMMIT_SHA || "dev").slice(0, 7);
  const logRow = (json: any, answeredBy: "ai" | "gemini" | "none") => {
    logTextRequest({
      ts: new Date().toISOString(),
      text: cleanText,
      players: players as string[],
      numbers: Array.isArray(numbers) ? numbers : null,
      roster_size: players.length,
      provider: answeredBy,
      model: answeredBy === "gemini" ? geminiModel : sovereignModel,
      ok: Boolean(json?.success) && Array.isArray(json?.events) && json.events.length > 0,
      chain_failed: Boolean(json?.backendFailed),
      quota_exhausted: Boolean(json?.quotaExhausted),
      latency_ms: Date.now() - startedAt,
      build,
      response: json,
    });
  };

  // Benchmark-only: lets a guarded caller try another model without a redeploy.
  const benchModel =
    process.env.BENCH_KEY && body?.benchKey === process.env.BENCH_KEY
      ? String(body?.benchModel || "")
      : "";

  const prompt = {
    system: EVENTS_SYSTEM_PROMPT,
    user: buildEventsUserPrompt(analysisText, players, numbers),
    temperature: 0.1,
    maxTokens: 260,
  };

  let raw = "";
  let provider: "ai" | "gemini" = "ai";

  try {
    raw = await chatCompletion({ ...prompt, timeoutMs: 13000, model: benchModel || undefined });
  } catch (err: any) {
    console.warn("[/api/process-text] SovereignEG unavailable, trying Gemini:", err?.message);
    try {
      raw = await geminiChatCompletion({ ...prompt, timeoutMs: 10000 });
      provider = "gemini";
    } catch (err2: any) {
      const quota = [err, err2].some((e: any) => e?.status === 402 || e?.status === 429);
      if (quota) {
        const quotaJson = {
          transcription: cleanText,
          success: false,
          unmatchedName: "",
          events: [],
          quotaExhausted: true,
          source: "none",
        };
        logRow(quotaJson, "none");
        return { status: 200, json: quotaJson };
      }
      // Pure AI: if neither provider answered, nothing is recorded. The sentence stays
      // unrecorded and the app shows the retry state, exactly like the quota case.
      console.warn("[/api/process-text] both AI providers failed:", err2?.message);
      const failedJson = {
        transcription: cleanText,
        success: false,
        unmatchedName: "",
        events: [],
        backendFailed: true,
        source: "none",
      };
      logRow(failedJson, "none");
      return { status: 200, json: failedJson };
    }
  }

  let parsedRaw: any = {};
  try {
    parsedRaw = cleanAndParseJson(raw);
  } catch {
    parsedRaw = {};
  }
  const parsed = normalizeEventsJson(parsedRaw, cleanText);
  const finalTranscript = parsed.transcription || cleanText;

  const hasEvents = parsed.events.length > 0;

  // The primary provider understood nothing: give the second provider one more chance.
  // There is no local parser behind it: an unrecorded sentence beats a guessed one.
  if (!hasEvents && !parsed.success && provider === "ai") {
    try {
      const raw2 = await geminiChatCompletion({ ...prompt, timeoutMs: 10000 });
      const parsed2 = normalizeEventsJson(cleanAndParseJson(raw2), finalTranscript);
      if (parsed2.events.length > 0) {
        const geminiJson = { ...parsed2, source: "gemini" };
        logRow(geminiJson, "gemini");
        return { status: 200, json: geminiJson };
      }
    } catch {
      // fall through to the local parser
    }
  }

  const finalJson = {
    ...parsed,
    transcription: finalTranscript,
    source: provider,
    ...(benchModel ? { bench: { model: benchModel, usage: lastChatUsage, raw: String(raw || "").slice(0, 700) } } : {}),
  };
  logRow(finalJson, provider);
  return { status: 200, json: finalJson };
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

    let raw = "";
    try {
      raw = await chatCompletion({
        system: INSIGHTS_SYSTEM_PROMPT,
        user,
        temperature: 0.7,
        maxTokens: 1200,
        timeoutMs: 26000,
      });
    } catch (err: any) {
      console.warn("[/api/generate-insights] SovereignEG unavailable, trying Gemini:", err?.message);
      raw = await geminiChatCompletion({
        system: INSIGHTS_SYSTEM_PROMPT,
        user,
        temperature: 0.7,
        maxTokens: 1200,
        timeoutMs: 20000,
      });
    }

    const parsed = cleanAndParseJson(raw);
    const scrub = (s: any) =>
      typeof s === "string" ? s.replace(/\*\*/g, "").replace(/^#{1,6}\s*/gm, "").trim() : "";

    return {
      status: 200,
      json: {
        ...parsed,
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
