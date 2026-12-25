// راصد — shared server logic (works in the local Express dev server and in
// Vercel serverless functions). All AI work goes through SovereignEG.

import { chatCompletion, geminiChatCompletion, getGeminiConfig, getSovereignConfig, lastChatUsage } from "./sovereign";
import {
  cleanAndParseJson,
  localGenerateMatchInsightsDual,
  localTextBackupParser,
} from "./parsers";

const STAT_KEYS =
  "goals, assists, def_con, normal_saves, penalty_saves, penalty_miss, own_goal, goal_cons";

const DIALECT_GUIDE = `دليل اللهجة المصرية الكروية للمفاتيح الإحصائية (كل الصيغ دي لازم تتحول لنفس المفتاح):
1. "goals" (هدف): جاب جون، سجل هدف، حط جون، هز الشباك، جول، جون، هدف، فنش، ركنها.
2. "assists" (أسيست): عمل أسيست، صنع الهدف، باصا، مرر، اداله الكورة، وزع، بمساعدة.
3. "def_con" (دفاع): عمل دفاع، مساهمة دفاعية، ديفينس، قطع كورة، شال كورة، تدخل دفاعي، افتكاك، تاكلينج، شتت، بلوك، خطف.
4. "normal_saves" (تصدي حارس): عمل تصدي، صد كورة، سد كورة، أنقذ، شالها، طلعها من المقص.
5. "penalty_saves" (تصدي لضربة جزاء): عمل تصدي لضربة جزاء، عمل تصدي لضربات الجزاء، صد ضربة جزاء، صد بلنتي، شال البلنتي.
6. "penalty_miss" (ضيع ضربة جزاء): ضيع ضربة جزاء، ضيع بلنتي، أهدر ضربة جزاء، شاطها برا.
7. "own_goal" (هدف عكسي): جاب جون في نفسه، هدف عكسي، هدف ذاتي، دخلها في مرماه بالغلط.
8. "goal_cons" (استقبل هدف في الحارس): دخل فيه جون، دخل فيه جون من ضربة جزاء، استقبل هدف، لبس جول، شباكه اتهزت.

قواعد إضافية:
- "سد كورة" و"صد كورة" و"السد" كلها = "normal_saves"، لأن التعرف على الكلام بيكتب صد على إنها سد.
- "ضربة جزاء" و"بلنتي" و"بنلتي" نفس المعنى، اقبلهم كلهم.
- جون من ضربة جزاء = "goals" عادي (مش مفتاح منفصل)، ولو الحارس مذكور في نفس الجملة يتسجل له "goal_cons".
- العدد: "عمل اتنين دفاع" = change 2، "عمل تلاتة تصدي" = change 3، "جاب جونين" = change 2، "هاتريك" = change 3. أي عدد قبل الإحصائية بيتحول لـ"change" للحدث ده.`;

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
- العدد اللي في الجملة بيتحول لـ"change": "عمل اتنين دفاع" = def_con change 2، "عمل تلاتة تصدي" = normal_saves change 3، "جاب جونين" = goals change 2.
- ضربة الجزاء بتتسجل من الناحيتين لو الاتنين مذكورين:
  * "رقم ٥ جاب جون ضربة جزاء" والحارس مذكور معاه = عنصر goals لصاحب الرقم ٥ + عنصر goal_cons للحارس (استقبل).
  * "رقم ٦ ضيع ضربة جزاء" والحارس مذكور = عنصر penalty_miss لصاحب الرقم ٦ + عنصر penalty_saves للحارس.
  * لو الحارس مش مذكور في الجملة، سجل الحدث الأساسي بس ومتخترعش حارس.
- لو مفيش أي لاعب من القائمة اتذكر: "success": false و"events": [] والاسم المسمع في "unmatchedName".
- المعلق بيقول أرقام اللاعبين كتير بدل أسمائهم: "رقم ٥ جاب جون"، "أسيست رقم اتنين"، "رقم ٣ ورقم ٤ بينهم تمريرة".
  * كل لاعب في القائمة له رقم مكتوب جانب اسمه. أي إشارة لرقم لازم تتحول للاعب صاحب الرقم ده من القائمة، وتكتب في "player" اسمه النهائي مش الرقم.
  * الأرقام ممكن تكون مكتوبة (5) أو عربية-هندية (٥) أو منطوقة بالحروف: واحد، اتنين، تلاتة، أربعة، خمسة، ستة، سبعة، تمانية، تسعة، عشرة، حداشر، اتناشر، تلاتاشر، أربعتاشر (وكذلك: الأول، التاني، التالت...).
  * لو الرقم مش موجود في القائمة (أكبر من آخر رقم فيها) متخترعش لاعب ومتسجلش الحدث؛ ضيفه في "unmatchedName" ولو مفيش أي حدث صالح خلي "success": false.
  * "رقم ٣ ورقم ٤ بينهم تمريرة" = لاعب ٣ صنع أسيست للاعب ٤: عنصر assists للاعب ٣ + عنصر goals للاعب ٤.`;

function buildEventsUserPrompt(spokenText: string, players: string[], numbers?: number[]): string {
  const roster = players
    .map((name, i) => {
      const num = numbers && numbers.length === players.length ? numbers[i] : i + 1;
      return `${num}. ${name}`;
    })
    .join("\n");

  return `قائمة اللاعبين المسجلين في المباراة، وكل لاعب مكتوب جنبه رقمه في الماتش (اختر الأسماء النهائية من هذه القائمة حصراً وبنفس نصها):
${roster}

أرقام اللاعبين ثابتة: أي "رقم كذا" في الكلام معناه اللاعب صاحب الرقم ده من القائمة فوق (مش رقم القميص ولا أي حاجة تانية).

الكلام المسموع من المعلق/المسجل:
"${spokenText}"

طابق الأسماء والألقاب بمرونة (مثلاً "صلاح" → "محمد صلاح"، "مرموش" → "عمر مرموش"، "زيزو" → "أحمد سيد زيزو")، وطابق الأرقام (مكتوبة أو عربية أو منطوقة بالحروف) على أرقام القائمة فوق، لكن اكتب في "player" الاسم النهائي كما هو في القائمة.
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

  // Benchmark-only: lets a guarded caller try another model without a redeploy.
  const benchModel =
    process.env.BENCH_KEY && body?.benchKey === process.env.BENCH_KEY
      ? String(body?.benchModel || "")
      : "";

  const prompt = {
    system: EVENTS_SYSTEM_PROMPT,
    user: buildEventsUserPrompt(analysisText, players, numbers),
    temperature: 0.1,
    maxTokens: 700,
  };

  let raw = "";
  let provider: "ai" | "gemini" = "ai";

  try {
    raw = await chatCompletion({ ...prompt, timeoutMs: 24000, model: benchModel || undefined });
  } catch (err: any) {
    console.warn("[/api/process-text] SovereignEG unavailable, trying Gemini:", err?.message);
    try {
      raw = await geminiChatCompletion({ ...prompt, timeoutMs: 15000 });
      provider = "gemini";
    } catch (err2: any) {
      console.warn("[/api/process-text] Gemini unavailable too, using local parser:", err2?.message);
      const localResult = localTextBackupParser(analysisText, players, numbers);
      return { status: 200, json: { ...localResult, source: "local" } };
    }
  }

  let parsed: any = {};
  try {
    parsed = cleanAndParseJson(raw);
  } catch {
    parsed = {};
  }
  const finalTranscript = (parsed.transcription || "").trim() || cleanText;

  const hasEvents = Array.isArray(parsed.events) && parsed.events.length > 0;

  // The primary provider understood nothing: give the second provider a chance
  // before dropping to the local parser.
  if (!hasEvents && !parsed.success && provider === "ai") {
    try {
      const raw2 = await geminiChatCompletion({ ...prompt, timeoutMs: 15000 });
      const parsed2 = cleanAndParseJson(raw2);
      if (Array.isArray(parsed2.events) && parsed2.events.length > 0) {
        return {
          status: 200,
          json: {
            ...parsed2,
            transcription: (parsed2.transcription || "").trim() || finalTranscript,
            source: "gemini",
          },
        };
      }
    } catch {
      // fall through to the local parser
    }

    const localCheck = localTextBackupParser(normalizeSpokenText(finalTranscript), players, numbers);
    if (localCheck.success && localCheck.events.length > 0) {
      return { status: 200, json: { ...localCheck, transcription: finalTranscript, source: "ai+local" } };
    }
  }

  return {
    status: 200,
    json: {
      ...parsed,
      transcription: finalTranscript,
      source: provider,
      ...(benchModel ? { bench: { model: benchModel, usage: lastChatUsage } } : {}),
    },
  };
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
