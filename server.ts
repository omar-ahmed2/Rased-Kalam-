import express from "express";
import { createServer as createHttpServer } from "http";
import path from "path";
import dotenv from "dotenv";
import { GoogleGenAI, Type, ThinkingLevel } from "@google/genai";
import { createServer as createViteServer } from "vite";

dotenv.config();

// Prevent process crashes from unhandled rejections or exceptions
process.on("uncaughtException", (err) => {
  console.error("[Server Guard] Uncaught exception:", err);
});
process.on("unhandledRejection", (reason) => {
  console.error("[Server Guard] Unhandled rejection:", reason);
});

const app = express();
const PORT = 3000;

app.use(express.json({ limit: "35mb" }));

let aiClient: GoogleGenAI | null = null;
function getAi(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is not defined. Please check Settings > Secrets.");
  }
  if (!aiClient) {
    aiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
  }
  return aiClient;
}

function cleanAndParseJson(text: string): any {
  if (!text) return {};
  let cleaned = text.trim();

  if (cleaned.startsWith("```")) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  }
  cleaned = cleaned.trim();

  try {
    return JSON.parse(cleaned);
  } catch (err) {
    // Try extracting the outermost JSON object if extra text surrounded it
    const firstBrace = cleaned.indexOf("{");
    const lastBrace = cleaned.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      const sliced = cleaned.slice(firstBrace, lastBrace + 1);
      try {
        return JSON.parse(sliced);
      } catch {
        // try fixing trailing commas
        const fixed = sliced.replace(/,\s*([\]}])/g, "$1");
        return JSON.parse(fixed);
      }
    }
    throw err;
  }
}

async function generateContentWithRetry(
  params: {
    model: string;
    contents: any;
    config?: any;
  },
  maxRetries = 2
): Promise<any> {
  const modelsToTry: string[] = [params.model];
  if (params.model === "gemini-3.1-flash-lite") {
    modelsToTry.push("gemini-4-hydrogen");
  } else if (params.model === "gemini-4-hydrogen") {
    modelsToTry.push("gemini-3.1-flash-lite");
  }

  let lastError: any = null;

  for (const currentModel of modelsToTry) {
    let attempt = 0;
    let delay = 500;

    while (attempt < maxRetries) {
      try {
        const ai = getAi();
        const callConfig = { ...(params.config || {}) };
        if (currentModel === "gemini-3.1-flash-lite" && callConfig.thinkingConfig) {
          callConfig.thinkingConfig = { thinkingLevel: ThinkingLevel.MINIMAL };
        }
        const response = await ai.models.generateContent({
          model: currentModel,
          contents: params.contents,
          config: Object.keys(callConfig).length > 0 ? callConfig : undefined,
        });
        return response;
      } catch (err: any) {
        attempt++;
        lastError = err;

        const errStatus = err?.status || err?.statusCode || err?.code || err?.error?.code;
        const errorDetails = ((err?.message || "") + " " + String(err)).toLowerCase();
        const isNotFound = errStatus === 404 || errorDetails.includes("not_found");
        const isAuthError = errStatus === 401 || errStatus === 403 || errorDetails.includes("api_key_invalid") || errorDetails.includes("permission_denied");
        const isQuotaExceeded =
          errStatus === 429 ||
          errorDetails.includes("429") ||
          errorDetails.includes("resource_exhausted") ||
          errorDetails.includes("quota");
        const isTransient =
          errStatus === 503 ||
          errorDetails.includes("503") ||
          errorDetails.includes("unavailable") ||
          errorDetails.includes("overloaded");

        // Never retry auth errors
        if (isAuthError) {
          throw err;
        }

        const isLastModel = currentModel === modelsToTry[modelsToTry.length - 1];
        if ((isNotFound || isTransient || isQuotaExceeded) && !isLastModel) {
          console.warn(`[Gemini API] Model "${currentModel}" failed (${errStatus || "error"}), trying fallback...`);
          break;
        }

        if ((isTransient || isQuotaExceeded) && attempt < maxRetries) {
          await new Promise((resolve) => setTimeout(resolve, delay));
          delay *= 2;
        } else {
          break;
        }
      }
    }
  }

  throw lastError || new Error("Gemini API request failed across all models.");
}

function normalizeArabic(str: string): string {
  return (str || "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/[ىي]/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/ـ/g, "")
    .replace(/[ًٌٍَُِّْ]/g, "")
    .replace(/[.,،؛:!?؟"'()[\]{}<>«»/\\|@#$%^&*_+=~`-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

function localTextBackupParser(text: string, players: string[]) {
  const textClean = (text || "").trim();
  if (!textClean || players.length === 0) {
    return {
      transcription: textClean,
      success: false,
      unmatchedName: textClean || undefined,
      events: [] as Array<{ player: string; stat: string; change: number; explanation: string }>,
    };
  }

  const rawClauses = textClean
    .split(/(?:\s+ثم\s+|\s*[،,;]\s*|\s+و(?=\S))/)
    .map((c) => c.trim())
    .filter(Boolean);
  const clauses = rawClauses.length > 1 ? rawClauses : [textClean];
  const events: Array<{ player: string; stat: string; change: number; explanation: string }> = [];

  const findPlayersInClause = (normClause: string) => {
    const matches: Array<{ player: string; index: number }> = [];
    const used = new Set<string>();
    const words = normClause.split(" ").filter(Boolean);
    const sorted = [...players].sort((a, b) => b.length - a.length);

    for (const p of sorted) {
      const np = normalizeArabic(p.toLowerCase());
      if (!np) continue;
      const idx = normClause.indexOf(np);
      if (idx !== -1 && !used.has(p)) {
        matches.push({ player: p, index: idx });
        used.add(p);
      }
    }

    for (const p of sorted) {
      if (used.has(p)) continue;
      const np = normalizeArabic(p.toLowerCase());
      const tokens = np.split(" ").filter((t) => t.length >= 2);
      let bestIdx = -1;
      for (const rawWord of words) {
        const candidates = [rawWord];
        if (rawWord.length >= 4 && /^[لبو]/.test(rawWord)) candidates.push(rawWord.slice(1));
        if (rawWord.startsWith("ال") && rawWord.length >= 4) candidates.push(rawWord.slice(2));
        for (const w of candidates) {
          for (const t of tokens) {
            const tNoAl = t.startsWith("ال") && t.length >= 4 ? t.slice(2) : t;
            if (
              w === t ||
              w === tNoAl ||
              (w.length >= 3 && t.length >= 3 && (t.includes(w) || w.includes(t))) ||
              (w.length >= 4 && t.length >= 4 && levenshtein(w, t) <= 1) ||
              (w.length >= 5 && tNoAl.length >= 4 && levenshtein(w, tNoAl) <= 1)
            ) {
              bestIdx = normClause.indexOf(rawWord);
              break;
            }
          }
          if (bestIdx !== -1) break;
        }
        if (bestIdx !== -1) break;
      }
      if (bestIdx !== -1) {
        matches.push({ player: p, index: bestIdx });
        used.add(p);
      }
    }

    matches.sort((a, b) => a.index - b.index);
    return matches;
  };

  const detectStat = (normClause: string) => {
    const has = (ks: string[]) => ks.some((k) => normClause.includes(normalizeArabic(k)));
    if (has(["صد ضربه جزاء", "صد بلنتي", "شال بلنتي", "شال ضربه جزاء", "مسك بلنتي", "تصدى لبلنتي"])) {
      return { stat: "penalty_saves", label: "تصدى لضربة جزاء" };
    }
    if (has(["ضيع ضربه جزاء", "ضيع بلنتي", "اضاع ضربه جزاء", "اهدر ضربه جزاء", "ضيع جزاء", "البلنتي ضاع"])) {
      return { stat: "penalty_miss", label: "أضاع ضربة جزاء" };
    }
    if (has(["في مرماه", "هدف عكسي", "جون عكسي", "هدف ذاتي", "في نفسه", "جول عكسي"])) {
      return { stat: "own_goal", label: "سجل هدفاً عكسياً" };
    }
    if (has(["استقبل هدف", "استقبل جول", "دخل فيه جون", "دخل فيه جول", "اهتزت شباكه", "لبس جون"])) {
      return { stat: "goal_cons", label: "استقبل هدفاً" };
    }
    if (has(["اسيست", "أسيست", "صنع", "صناعه", "باصا", "باسا", "باصي", "مرر", "بمساعده", "مساعده", "صلحها"])) {
      return { stat: "assists", label: "صنع هدفاً (أسيست)" };
    }
    if (has(["قطع", "افتكاك", "تشتيت", "شتت", "تاكلينج", "دفاع", "عرقله", "ضغط", "بلوك", "خلص", "خطف"])) {
      return { stat: "def_con", label: "قام بتدخل دفاعي" };
    }
    if (has(["تصدي", "تصدى", "صد", "انقاذ", "انقذ", "شال", "مسك الكوره", "حاشها"])) {
      return { stat: "normal_saves", label: "تصدى لكرة خطيرة" };
    }
    return { stat: "goals", label: "سجل هدفاً" };
  };

  const detectCount = (normClause: string) => {
    if (["جونين", "جولين", "هدفين", "اسيستين", "تصديين", "مرتين", "اتنين", "2"].some((w) => normClause.includes(normalizeArabic(w)))) return 2;
    if (["تلات", "ثلاث", "هاتريك", "٣", "3"].some((w) => normClause.includes(normalizeArabic(w)))) return 3;
    if (["اربع", "٤", "4"].some((w) => normClause.includes(normalizeArabic(w)))) return 4;
    return 1;
  };

  for (const clause of clauses) {
    const normClause = normalizeArabic(clause.toLowerCase());
    const found = findPlayersInClause(normClause);
    if (found.length === 0) continue;

    const hasGoalWord = ["هدف", "جول", "جون", "سجل", "احرز", "جاب", "حط"].some((k) => normClause.includes(normalizeArabic(k)));
    const hasAssistWord = ["اسيست", "صنع", "صناعه", "باصا", "باسا", "باصي", "مرر", "بمساعده", "مساعده", "لعبها"].some((k) => normClause.includes(normalizeArabic(k)));

    if (found.length >= 2 && (hasGoalWord || hasAssistWord)) {
      const p1 = found[0].player;
      const p2 = found[1].player;
      const assistFirst = ["صنع", "مرر", "باصا", "باسا", "باصي", "عمل اسيست"].some((k) => normClause.includes(normalizeArabic(k))) &&
        !normClause.includes("بمساعده") && !normClause.includes("من اسيست");
      const scorer = assistFirst ? p2 : p1;
      const assister = assistFirst ? p1 : p2;
      events.push({ player: scorer, stat: "goals", change: 1, explanation: `سجل ${scorer} هدفاً.` });
      events.push({ player: assister, stat: "assists", change: 1, explanation: `صنع ${assister} الهدف لـ ${scorer}.` });
    } else {
      const { stat, label } = detectStat(normClause);
      const count = detectCount(normClause);
      events.push({
        player: found[0].player,
        stat,
        change: count,
        explanation: `${label} — ${found[0].player}${count > 1 ? ` (×${count})` : ""}.`,
      });
    }
  }

  return {
    transcription: textClean,
    success: events.length > 0,
    unmatchedName: events.length === 0 ? textClean : undefined,
    events,
  };
}

function buildFastTextSplitPrompt(spokenText: string, players: string[]) {
  return `قسّم الجملة التالية بالعامية المصرية إلى أحداث كروية لجدول الإحصائيات فوراً.
اللاعبون المسجلون (اختر الاسم المطابق حرفياً فقط): [${players.join(" | ")}]
النص: "${spokenText}"

المفاتيح الإحصائية:
- goals: جاب جون، سجل، هدف، جول، حطها، فنش، جونين (change=2)، هاتريك (change=3)
- assists: أسيست، صنع، باصا، مرر، بمساعدة
- def_con: قطع الكورة، افتكاك، شتت، دافع، تاكلينج، بلوك، خطف
- normal_saves: تصدى، صد، شال الكورة، أنقذ
- penalty_saves: صد بلنتي، صد ضربة جزاء، شال البلنتي
- penalty_miss: ضيع بلنتي، أهدر ضربة جزاء
- own_goal: هدف عكسي، جون في نفسه
- goal_cons: استقبل هدف، دخل فيه جون

قواعد:
1) أعد transcription كما هو.
2) إذا تعددت اللقطات ("صلاح جاب جون وعمر عمل أسيست") استخرج كل حدث في مصفوفة events.
3) لو "فلان جاب جون من أسيست علان" -> +1 goals لفلان و +1 assists لعلان.
4) طابق الألقاب والأسماء الأولى بمرونة (مثلاً "صلاح" -> "محمد صلاح"، "مرموش" -> "عمر مرموش").
5) إذا لم يطابق أي لاعب اجعل success=false وضع الاسم في unmatchedName.`;
}

function buildEgyptianEventPrompt(spokenText: string, players: string[]) {
  return `أنت خبير تحليل أحداث مباريات كرة القدم باللهجة المصرية العامية لمشروع "راصد".
مهمتك: فهم الكلام المنطوق أو المكتوب بالعامية المصرية بدقة ١٠٠٪ وتحويله إلى إحصائيات للاعبين المسجلين فقط.

قائمة أسماء اللاعبين المسجلين في المباراة (يجب اختيار الأسماء النهائية من هذه القائمة حصراً وبنفس نصها):
[${players.join(" | ")}]

الكلام المسموع من المعلق/المسجل:
"${spokenText}"

دليل اللهجة المصرية الكروية للمفاتيح الإحصائية:
1. "goals" (تسجيل هدف): جاب جون، سجل جول، حط جون، هز الشباك، ركنها، شاطها ودخلت، جول، جون، هدف، قذيفة، فنش، جاب اتنين/جونين (change: 2)، هاتريك (change: 3).
2. "assists" (صناعة هدف / أسيست): عمل اسيست، باصا، باصاله، صنع، مرر، اداله الكورة، على طبق من فضة، وزع، صلحها، لعبها لـ، بمساعدة.
3. "def_con" (تدخل دفاعي): قطع الكورة، افتكاك، تاكلينج، شتت، تشتيت، بلوك، خلص الهجمة، أنقذ هجمة، دافع، قفل عليه، خطف الكورة، زحلق وقطع.
4. "normal_saves" (تصدي حارس مرمى): صد الكورة، شالها، طلعها من المقص، أنقذ، تصدي، مسك الكورة، طار عليها، حاشها، ردها.
5. "penalty_saves" (تصدي لضربة جزاء): صد بلنتي، صد ضربة جزاء، شال البلنتي، مسك البنالتي، تصدى لركلة جزاء.
6. "penalty_miss" (إضاعة ضربة جزاء): ضيع بلنتي، ضيع ضربة جزاء، شاطها برا، أهدر، في العارضة، البلنتي ضاع.
7. "own_goal" (هدف عكسي): جاب جون في نفسه، هدف عكسي، هدف ذاتي، دخلها في مرماه بالغلط.
8. "goal_cons" (استقبال هدف في الحارس): دخل فيه جون، استقبل هدف، لبس جول، شباكه اتهزت.

قواعد دقيقة ومهمة جداً:
- احتفظ بالنص في حقل "transcription" كما قيل بالضبط بالعامية المصرية الواضحة دون اختراع.
- إذا ذُكرت أكثر من لقطة في جملة واحدة (مثل: "صلاح جاب جون ومرموش عمل اسيست وعاشور قطع الكورة")، استخرج كل حدث كعنصر مستقل في مصفوفة "events"!
- إذا قيل "صلاح جاب جون من اسيست مرموش" أو "عمر سجل بمساعدة أحمد": أضف (+1 goals) للهداف وأضف (+1 assists) للصانع.
- إذا ذكر عدد (مثل "جونين"، "هدفين"، "تلات تصديات"): اجعل "change" يساوي 2 أو 3 حسب المذكور.
- طابق الأسماء بمرونة شديدة (مثلاً: "احمد" -> "أحمد"، "مصطفي" -> "مصطفى محمد"، "مرموش" -> "عمر مرموش"، "تريزيجي" -> "تريزيجيه"، "زيزو" -> "أحمد سيد زيزو"، "بونو" -> "ياسين بونو"، "حكيمي" -> "أشرف حكيمي").
- إذا لم تجد أي اسم لاعب من القائمة المسجلة إطلاقاً، ضع الاسم الذي سمعته في "unmatchedName" واجعل "success": false.
`;
}

const MATCH_EVENT_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    transcription: {
      type: Type.STRING,
      description: "النص المنطوق باللغة العربية العامية المصرية بدقة كما سُمع",
    },
    success: {
      type: Type.BOOLEAN,
      description: "هل تم استخلاص حدث واحد على الأقل لأحد اللاعبين المسجلين؟",
    },
    unmatchedName: {
      type: Type.STRING,
      description: "الاسم الذي لم تتم مطابقته مع قائمة اللاعبين إن وجد",
    },
    events: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          player: {
            type: Type.STRING,
            description: "اسم اللاعب مطابقاً تماماً للقائمة المسجلة",
          },
          stat: {
            type: Type.STRING,
            description: "goals, assists, def_con, normal_saves, penalty_saves, penalty_miss, own_goal, goal_cons",
          },
          change: {
            type: Type.INTEGER,
            description: "الزيادة الرقمية (عادة 1 أو 2 أو 3)",
          },
          explanation: {
            type: Type.STRING,
            description: "وصف عربي قصير وواضح للحدث",
          },
        },
        required: ["player", "stat", "change", "explanation"],
      },
    },
  },
  required: ["transcription", "success", "events"],
};

// Healthcheck endpoint
app.get("/api/health", (_req, res) => {
  res.json({ status: "ok", time: new Date().toISOString() });
});

// Process voice action directly via multimodal gemini-4-hydrogen (Egyptian Arabic audio -> transcript + structured events)
app.post("/api/process-audio", async (req, res) => {
  const { audio, mimeType, players, hintTranscript } = req.body || {};

  if (!audio || typeof audio !== "string") {
    return res.status(400).json({ error: "بيانات الصوت مفقودة." });
  }
  if (!players || !Array.isArray(players) || players.length === 0) {
    return res.status(400).json({ error: "لا توجد قائمة لاعبين مسجلة للمطابقة." });
  }

  const audioPart = {
    inlineData: {
      mimeType: (mimeType || "audio/webm").split(";")[0].trim() || "audio/webm",
      data: audio,
    },
  };

  try {
    const cleanHint = typeof hintTranscript === "string" ? hintTranscript.trim() : "";
    const audioPrompt = buildEgyptianEventPrompt(
      cleanHint
        ? `(استمع للتسجيل الصوتي المرفق وفرّغه حرفياً بالعامية المصرية في حقل transcription؛ النص الإرشادي من المتصفح إن ساعدك: "${cleanHint}")`
        : "(استمع للتسجيل الصوتي المرفق بعناية وفرّغ الكلام المنطوق حرفياً بالعامية المصرية في حقل transcription ثم استخرج الأحداث)",
      players
    );

    const response = await generateContentWithRetry({
      model: "gemini-4-hydrogen",
      contents: { parts: [audioPart, { text: audioPrompt }] },
      config: {
        responseMimeType: "application/json",
        responseSchema: MATCH_EVENT_RESPONSE_SCHEMA,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });

    const parsed = cleanAndParseJson(response.text || "{}");
    const finalTranscript = (parsed.transcription || "").trim() || cleanHint;

    // If model returned a real transcript but missed structured events, enrich via local Egyptian NLP backup
    if (finalTranscript && (!Array.isArray(parsed.events) || parsed.events.length === 0) && !parsed.success) {
      const localCheck = localTextBackupParser(finalTranscript, players);
      if (localCheck.success && localCheck.events.length > 0) {
        return res.json({
          ...localCheck,
          transcription: finalTranscript,
        });
      }
    }

    return res.json({
      ...parsed,
      transcription: finalTranscript,
    });
  } catch (err: any) {
    console.error("[/api/process-audio] Error:", err?.message || err);

    // If the browser Web Speech API captured real spoken words, parse them cleanly while noting offline/fallback
    if (hintTranscript && typeof hintTranscript === "string" && hintTranscript.trim().length > 1) {
      const localResult = localTextBackupParser(hintTranscript.trim(), players);
      return res.json(localResult);
    }

    const msg = String(err?.message || "").toLowerCase();
    const isAuth = msg.includes("api_key") || msg.includes("permission_denied") || err?.status === 403;
    const isQuota = msg.includes("429") || msg.includes("resource_exhausted") || msg.includes("quota");

    return res.status(isAuth ? 401 : isQuota ? 429 : 500).json({
      error: isAuth
        ? "مفتاح Gemini API غير صالح أو غير مفعّل في Settings > Secrets."
        : isQuota
        ? "تم الوصول للحد الأقصى للطلبات حالياً. يمكنك الكتابة يدوياً وسيتم التسجيل فوراً."
        : "تعذر تحليل التسجيل الصوتي الآن. حاول التحدث بوضوح أو استخدم الإدخال الكتابي.",
    });
  }
});

// Process text action ultra-fast with gemini-3.1-flash-lite (+ instant local fallback)
app.post("/api/process-text", async (req, res) => {
  const { text, players } = req.body || {};

  if (!text || typeof text !== "string" || !text.trim()) {
    return res.status(400).json({ error: "النص المدخل فارغ." });
  }
  if (!players || !Array.isArray(players) || players.length === 0) {
    return res.status(400).json({ error: "لا توجد قائمة لاعبين مسجلة." });
  }

  const cleanText = text.trim();

  try {
    const response = await generateContentWithRetry(
      {
        model: "gemini-3.1-flash-lite",
        contents: buildFastTextSplitPrompt(cleanText, players),
        config: {
          responseMimeType: "application/json",
          responseSchema: MATCH_EVENT_RESPONSE_SCHEMA,
          thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
        },
      },
      1
    );

    const parsed = cleanAndParseJson(response.text || "{}");
    const finalTranscript = parsed.transcription?.trim() || cleanText;

    if ((!Array.isArray(parsed.events) || parsed.events.length === 0) && !parsed.success) {
      const localCheck = localTextBackupParser(finalTranscript, players);
      if (localCheck.success && localCheck.events.length > 0) {
        return res.json({
          ...localCheck,
          transcription: finalTranscript,
        });
      }
    }

    return res.json({
      ...parsed,
      transcription: finalTranscript,
    });
  } catch (err: any) {
    console.warn("[/api/process-text] Using local Egyptian NLP fallback:", err?.message);
    const localResult = localTextBackupParser(cleanText, players);
    return res.json(localResult);
  }
});

function localGeneralBackupParser(text: string, category: string, speaker: string, role: string) {
  const normText = (text || "").trim();
  const textLower = normalizeArabic(normText.toLowerCase());
  let severity: "low" | "mid" | "critical" | "success" = "low";
  let mainTopic = "مذكرة عامة في البطولة";

  if (["اصابه", "طرد", "مستشفي", "خناقه", "مشكله", "تاجيل", "اشتباك", "احتجاج"].some((k) => textLower.includes(k))) {
    severity = "critical";
    mainTopic = "حالة طارئة أو انضباطية";
  } else if (["انذار", "كارت", "تنبيه", "تعديل", "حكم"].some((k) => textLower.includes(k))) {
    severity = "mid";
    mainTopic = "ملاحظة تحكيمية أو إدارية";
  } else if (["فوز", "انتصار", "ممتاز", "رائع", "مكافاه", "بطل"].some((k) => textLower.includes(k))) {
    severity = "success";
    mainTopic = "إشادة وتقرير إيجابي";
  } else if (category === "incident") {
    severity = "critical";
    mainTopic = "تقرير مخالفة أو حادثة";
  } else if (category === "referee") {
    severity = "mid";
    mainTopic = "قرار أو ملاحظة تحكيمية";
  } else if (category === "tactical") {
    severity = "low";
    mainTopic = "ملاحظة فنية وتكتيكية";
  }

  return {
    transcription: normText,
    mainTopic,
    severity,
    summary: `تم توثيق المذكرة بواسطة ${speaker || "المنظم"} (${role || "إداري"}): "${normText}"`,
    actionPoints: [
      `مراجعة الملاحظة المسجلة من ${speaker || "المسؤول"}`,
      "متابعة التنفيذ مع اللجنة المنظمة قبل الجولة القادمة",
    ],
  };
}

const GENERAL_DICTATION_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    transcription: { type: Type.STRING },
    mainTopic: { type: Type.STRING },
    severity: { type: Type.STRING },
    summary: { type: Type.STRING },
    actionPoints: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
  },
  required: ["transcription", "mainTopic", "severity", "summary", "actionPoints"],
};

// Process general tournament audio dictation
app.post("/api/process-general-audio", async (req, res) => {
  const { audio, mimeType, category, categoryLabel, speaker, role, hintTranscript } = req.body || {};

  if (!audio || typeof audio !== "string") {
    return res.status(400).json({ error: "بيانات الصوت مفقودة." });
  }

  const audioPart = {
    inlineData: {
      mimeType: (mimeType || "audio/webm").split(";")[0],
      data: audio,
    },
  };

  try {
    const cleanHint = typeof hintTranscript === "string" ? hintTranscript.trim() : "";
    const extractionPrompt = `أنت منظم بطولات كرة قدم محترف في تطبيق "راصد".
المتحدث: "${speaker || "منظم البطولة"}" (${role || "مشرف"})
الفئة: "${categoryLabel || category || "عامة"}"
استمع جيداً للتسجيل الصوتي المرفق بالعامية المصرية وفرّغه حرفياً في حقل transcription ثم حلله.${
      cleanHint ? `\nنص إرشادي أولي من المتصفح (اعتمد على الصوت المسموع): "${cleanHint}"` : ""
    }

المطلوب استخراج JSON منظم يحتوي على:
- transcription: النص المنطوق بالعامية المصرية بدقة.
- mainTopic: عنوان مختصر للموضوع.
- severity: واحدة من "low" | "mid" | "critical" | "success".
- summary: ملخص عربي واضح وموجز.
- actionPoints: مصفوفة من 2 إلى 3 خطوات عملية.`;

    const response = await generateContentWithRetry({
      model: "gemini-4-hydrogen",
      contents: { parts: [audioPart, { text: extractionPrompt }] },
      config: {
        responseMimeType: "application/json",
        responseSchema: GENERAL_DICTATION_SCHEMA,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });

    const parsed = cleanAndParseJson(response.text || "{}");
    return res.json({
      ...parsed,
      transcription: parsed.transcription?.trim() || cleanHint,
    });
  } catch (err: any) {
    console.error("[/api/process-general-audio] Error:", err?.message);
    if (hintTranscript && typeof hintTranscript === "string" && hintTranscript.trim()) {
      return res.json(localGeneralBackupParser(hintTranscript.trim(), category, speaker, role));
    }
    return res.status(500).json({
      error: "تعذر معالجة التسجيل الصوتي الآن. تأكد من الاتصال أو اكتب الملاحظة يدوياً.",
    });
  }
});

// Process general tournament text input
app.post("/api/process-general-text", async (req, res) => {
  const { text, category, categoryLabel, speaker, role } = req.body || {};

  if (!text || typeof text !== "string" || !text.trim()) {
    return res.status(400).json({ error: "النص المدخل فارغ." });
  }

  try {
    const promptText = `أنت منظم بطولات كرة قدم محترف في تطبيق "راصد".
المتحدث: "${speaker || "مسؤول البطولة"}" (${role || "منظم"})
الفئة: "${categoryLabel || category || "عامة"}"
النص: "${text.trim()}"

استخرج JSON يحتوي على:
- transcription: النص المدخل كما هو.
- mainTopic: عنوان رئيسي مختصر.
- severity: "low" | "mid" | "critical" | "success".
- summary: ملخص موجز وواضح.
- actionPoints: قائمة من 2 إلى 3 خطوات تنفيذية.`;

    const response = await generateContentWithRetry(
      {
        model: "gemini-3.1-flash-lite",
        contents: promptText,
        config: {
          responseMimeType: "application/json",
          responseSchema: GENERAL_DICTATION_SCHEMA,
          thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
        },
      },
      1
    );

    return res.json(cleanAndParseJson(response.text || "{}"));
  } catch (err: any) {
    console.warn("[/api/process-general-text] Fallback to local parser:", err?.message);
    return res.json(localGeneralBackupParser(text.trim(), category, speaker, role));
  }
});

// Generate post-match coach, comedic grill & tactical insights
app.post("/api/generate-insights", async (req, res) => {
  const { teamNameA, playersA, teamNameB, playersB, events } = req.body || {};
  try {
    const formatRoster = (list: any[]) =>
      (list || [])
        .map((p: any) => {
          const s = p.stats || {};
          return `- ${p.name}: أهداف ${s.goals || 0}, أسيست ${s.assists || 0}, دفاع ${s.def_con || 0}, تصديات ${s.normal_saves || 0}, صد جزاء ${s.penalty_saves || 0}, إضاعة جزاء ${s.penalty_miss || 0}, هدف عكسي ${s.own_goal || 0}, استقبل ${s.goal_cons || 0}`;
        })
        .join("\n");

    const scoreA =
      (playersA || []).reduce((s: number, p: any) => s + (p.stats?.goals || 0), 0) +
      (playersB || []).reduce((s: number, p: any) => s + (p.stats?.own_goal || 0), 0);
    const scoreB =
      (playersB || []).reduce((s: number, p: any) => s + (p.stats?.goals || 0), 0) +
      (playersA || []).reduce((s: number, p: any) => s + (p.stats?.own_goal || 0), 0);

    const formattedEvents = (events || [])
      .map((ev: any) => `[${ev.timestamp}] ${ev.explanation} (${ev.transcription})`)
      .join("\n");

    const promptText = `أنت مقدم ومحلل استوديو كروي مصري ساخر وحماسي (أسلوب Grill كروي ممتع وخفيف الدم + نصائح تكتيكية ذكية).
النتيجة النهائية: ${teamNameA || "الفريق الأول"} (${scoreA}) - (${scoreB}) ${teamNameB || "الفريق الثاني"}

قائمة "${teamNameA || "الفريق الأول"}":
${formatRoster(playersA)}

قائمة "${teamNameB || "الفريق الثاني"}":
${formatRoster(playersB)}

الأحداث المسجلة:
${formattedEvents || "لا توجد أحداث مسجلة"}

المطلوب تحليل ممتع وحيوي بالعامية المصرية الفصيحة الكروية داخل JSON منظم بدقة.
قواعد تنسيق صارمة:
- ممنوع نهائياً استخدام رموز Markdown مثل ** أو ### أو * أو _ في أي نص. اكتب جملاً عربية صافية وواضحة فقط.
- اعتمد على أرقام وأسماء اللاعبين الحقيقية المذكورة أعلاه.
- اجعل فقرة الشواء (grillRoast) عبارة عن 3 أو 4 قفشات كوميدية حماسية لطيفة تشوي الأخطاء وتمدح اللقطات المجنونة بأسلوب خفيف الظل.
- قدّم في adviceA و adviceB نصائح فنية حقيقية مختصرة (نقطة قوة، نقطة ضعف، نصيحة للماتش الجاي).`;

    const teamAdviceSchema = {
      type: Type.OBJECT,
      properties: {
        headline: { type: Type.STRING },
        strength: { type: Type.STRING },
        weakness: { type: Type.STRING },
        tip: { type: Type.STRING },
      },
      required: ["headline", "strength", "weakness", "tip"],
    };

    const response = await generateContentWithRetry({
      model: "gemini-4-hydrogen",
      contents: promptText,
      config: {
        responseMimeType: "application/json",
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            matchSummary: { type: Type.STRING },
            grillRoast: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            insightsA: { type: Type.STRING },
            insightsB: { type: Type.STRING },
            adviceA: teamAdviceSchema,
            adviceB: teamAdviceSchema,
            overallMvpName: { type: Type.STRING },
            overallMvpReason: { type: Type.STRING },
            overallMvpTeam: { type: Type.STRING },
          },
          required: [
            "matchSummary",
            "grillRoast",
            "insightsA",
            "insightsB",
            "adviceA",
            "adviceB",
            "overallMvpName",
            "overallMvpReason",
            "overallMvpTeam",
          ],
        },
      },
    });

    const parsed = cleanAndParseJson(response.text || "{}");
    const scrub = (s: any) => (typeof s === "string" ? s.replace(/\*\*/g, "").replace(/^#{1,6}\s*/gm, "").trim() : "");
    return res.json({
      ...parsed,
      matchSummary: scrub(parsed.matchSummary),
      grillRoast: Array.isArray(parsed.grillRoast) ? parsed.grillRoast.map(scrub).filter(Boolean) : [],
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
    });
  } catch (err: any) {
    console.warn("[/api/generate-insights] Fallback to local insights:", err?.message);
    return res.json(
      localGenerateMatchInsightsDual(
        teamNameA || "الفريق الأول",
        playersA || [],
        teamNameB || "الفريق الثاني",
        playersB || [],
        events || []
      )
    );
  }
});

function localGenerateMatchInsightsDual(
  teamNameA: string,
  playersA: any[],
  teamNameB: string,
  playersB: any[],
  events: any[]
) {
  let bestPlayerName = "";
  let bestPlayerTeam = "";
  let bestPlayerScore = -999;
  let maxGoals = 0;

  const findStats = (players: any[], tName: string) => {
    let goals = 0;
    let assists = 0;
    let saves = 0;
    let def = 0;
    let ownGoals = 0;
    let missPlayer = "";
    (players || []).forEach((p: any) => {
      const s = p.stats || {};
      goals += s.goals || 0;
      assists += s.assists || 0;
      saves += (s.normal_saves || 0) + (s.penalty_saves || 0);
      def += s.def_con || 0;
      ownGoals += s.own_goal || 0;
      if ((s.penalty_miss || 0) > 0 && !missPlayer) missPlayer = p.name;

      const score =
        (s.goals || 0) * 4 +
        (s.assists || 0) * 3 +
        (s.def_con || 0) * 1.5 +
        (s.normal_saves || 0) * 1.5 +
        (s.penalty_saves || 0) * 3 -
        (s.penalty_miss || 0) * 2 -
        (s.own_goal || 0) * 3 -
        (s.goal_cons || 0) * 1;
      if (score > bestPlayerScore) {
        bestPlayerScore = score;
        bestPlayerName = p.name;
        bestPlayerTeam = tName;
      }
      if ((s.goals || 0) > maxGoals) maxGoals = s.goals;
    });
    return { goals, assists, saves, def, ownGoals, missPlayer };
  };

  const sumA = findStats(playersA, teamNameA);
  const sumB = findStats(playersB, teamNameB);
  const scoreA = sumA.goals + sumB.ownGoals;
  const scoreB = sumB.goals + sumA.ownGoals;

  return {
    matchSummary:
      events && events.length > 0
        ? `موقعة نارية بين ${teamNameA} و${teamNameB} انتهت (${scoreA} - ${scoreB}) وسط ${events.length} أحداث مثيرة.`
        : `مباراة متكافئة بين ${teamNameA} و${teamNameB} (${scoreA} - ${scoreB}) مع انضباط واضح في الملعب.`,
    grillRoast: [
      sumA.missPlayer || sumB.missPlayer
        ? `${sumA.missPlayer || sumB.missPlayer} ضيّع ركلة جزاء هتفضل في ذكريات الجروب لفترة طويلة!`
        : `الإيقاع كان سريع جداً النهاردة، بس آخر 10 دقايق الكل كان بيلعب على البخار!`,
      scoreA !== scoreB
        ? `${scoreA > scoreB ? teamNameA : teamNameB} خلّص الكلام بدري وفرض كلمته في الملعب.`
        : `تعادل عادل خلى الفريقين يروحوا البيت من غير ما حد يزعل التاني!`,
      `التركيز في استغلال الكرات الثابتة هيفرق جامد في الماتش اللي جاي.`,
    ],
    insightsA: `أداء منضبط من ${teamNameA} (${sumA.goals} أهداف، ${sumA.assists} أسيست، ${sumA.saves} تصديات).`,
    insightsB: `روح عالية من ${teamNameB} (${sumB.goals} أهداف، ${sumB.assists} أسيست، ${sumB.saves} تصديات).`,
    adviceA: {
      headline: `تحليل ${teamNameA}`,
      strength: `سجل ${sumA.goals} أهداف وصنع ${sumA.assists} فرص حاسمة.`,
      weakness: scoreB >= 3 ? `استقبال ${scoreB} أهداف يتطلب تنظيماً دفاعياً أكبر.` : `بعض التسرع أمام المرمى.`,
      tip: "تثبيت التشكيل واستغلال الانطلاقات المبكرة من الأطراف.",
    },
    adviceB: {
      headline: `تحليل ${teamNameB}`,
      strength: `صمود وتنظيم مع ${sumB.def} تدخلات دفاعية و${sumB.saves} تصديات.`,
      weakness: scoreA >= 3 ? `اهتزاز الشباك ${scoreA} مرات صعّب مهمة العودة.` : `بطء نسبي في التحول الهجومي.`,
      tip: "تقليل المساحات في العمق وزيادة التسديد من خارج المنطقة.",
    },
    overallMvpName: bestPlayerName || "نجم اللقاء",
    overallMvpReason: maxGoals > 0 ? `بفضل أهدافه الحاسمة (${maxGoals}) وتأثيره القوي في النتيجة.` : "بفضل مجهوده الكبير وتأثيره في الملعب.",
    overallMvpTeam: bestPlayerTeam || teamNameA,
  };
}

// Express JSON error handler
app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error("Express error caught:", err);
  if (res.headersSent) return;
  res.status(err?.status || 500).json({
    error: err?.message || "حدث خطأ غير متوقع في الخادم.",
  });
});

async function startServer() {
  const httpServer = createHttpServer(app);

  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: { server: httpServer },
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(
      express.static(distPath, {
        setHeaders: (res, filePath) => {
          const base = path.basename(filePath);
          if (base === "sw.js" || base === "registerSW.js" || base === "index.html" || base === "manifest.webmanifest") {
            res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
          }
        },
      })
    );
    app.get("*", (_req, res) => {
      res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running in ${process.env.NODE_ENV || "development"} mode on port ${PORT}`);
  });
}

startServer();
