// راصد — shared server logic (works in the local Express dev server and in
// Vercel serverless functions). All AI work goes through SovereignEG.

import { chatCompletion, getSovereignConfig } from "./sovereign";
import {
  cleanAndParseJson,
  localGenerateMatchInsightsDual,
  localTextBackupParser,
} from "./parsers";

const STAT_KEYS =
  "goals, assists, def_con, normal_saves, penalty_saves, penalty_miss, own_goal, goal_cons";

const DIALECT_GUIDE = `دليل اللهجة المصرية الكروية للمفاتيح الإحصائية:
1. "goals" (تسجيل هدف): جاب جون، سجل جول، حط جون، هز الشباك، ركنها، جول، جون، هدف، فنش، جاب اتنين/جونين (change: 2)، هاتريك (change: 3).
2. "assists" (صناعة هدف / أسيست): عمل اسيست، باصا، صنع، مرر، اداله الكورة، وزع، لعبها لـ، بمساعدة.
3. "def_con" (تدخل دفاعي): قطع الكورة، افتكاك، تاكلينج، شتت، تشتيت، بلوك، دخل فيه، دافع، خطف الكورة.
4. "normal_saves" (تصدي حارس مرمى): صد الكورة، شالها، طلعها من المقص، أنقذ، تصدي، مسك الكورة، طار عليها.
5. "penalty_saves" (تصدي لضربة جزاء): صد بلنتي، صد ضربة جزاء، شال البلنتي، تصدى لركلة جزاء.
6. "penalty_miss" (إضاعة ضربة جزاء): ضيع بلنتي، ضيع ضربة جزاء، شاطها برا، أهدر، البلنتي ضاع.
7. "own_goal" (هدف عكسي): جاب جون في نفسه، هدف عكسي، هدف ذاتي، دخلها في مرماه بالغلط.
8. "goal_cons" (استقبال هدف في الحارس): دخل فيه جون، استقبل هدف، لبس جول، شباكه اتهزت.`;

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
- لو مفيش أي لاعب من القائمة اتذكر: "success": false و"events": [] والاسم المسمع في "unmatchedName".`;

function buildEventsUserPrompt(spokenText: string, players: string[]): string {
  return `قائمة اللاعبين المسجلين في المباراة (اختر الأسماء النهائية من هذه القائمة حصراً وبنفس نصها):
[${players.join(" | ")}]

الكلام المسموع من المعلق/المسجل:
"${spokenText}"

طابق الأسماء والألقاب بمرونة (مثلاً "صلاح" → "محمد صلاح"، "مرموش" → "عمر مرموش"، "زيزو" → "أحمد سيد زيزو")، لكن اكتب في "player" الاسم النهائي كما هو في القائمة.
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
  const { model, baseUrl, apiKey } = getSovereignConfig();
  return {
    status: "ok",
    ai: "sovereigneg",
    model,
    baseUrl,
    keyConfigured: Boolean(apiKey),
    time: new Date().toISOString(),
  };
}

/** Text (or on-device speech transcript) -> match events. */
export async function handleProcessText(body: any): Promise<HandlerResult> {
  const { text, players } = body || {};

  if (!text || typeof text !== "string" || !text.trim()) {
    return { status: 400, json: { error: "النص المدخل فارغ." } };
  }
  if (!players || !Array.isArray(players) || players.length === 0) {
    return { status: 400, json: { error: "لا توجد قائمة لاعبين مسجلة." } };
  }

  const cleanText = text.trim();

  try {
    const raw = await chatCompletion({
      system: EVENTS_SYSTEM_PROMPT,
      user: buildEventsUserPrompt(cleanText, players),
      temperature: 0.1,
      maxTokens: 700,
      timeoutMs: 24000,
    });

    const parsed = cleanAndParseJson(raw);
    const finalTranscript = (parsed.transcription || "").trim() || cleanText;

    if (
      (!Array.isArray(parsed.events) || parsed.events.length === 0) &&
      !parsed.success
    ) {
      const localCheck = localTextBackupParser(finalTranscript, players);
      if (localCheck.success && localCheck.events.length > 0) {
        return { status: 200, json: { ...localCheck, transcription: finalTranscript, source: "ai+local" } };
      }
    }

    return {
      status: 200,
      json: { ...parsed, transcription: finalTranscript, source: "ai" },
    };
  } catch (err: any) {
    console.warn("[/api/process-text] SovereignEG unavailable, using local parser:", err?.message);
    const localResult = localTextBackupParser(cleanText, players);
    return { status: 200, json: { ...localResult, source: "local" } };
  }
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

    const raw = await chatCompletion({
      system: INSIGHTS_SYSTEM_PROMPT,
      user,
      temperature: 0.7,
      maxTokens: 1200,
      timeoutMs: 26000,
    });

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
