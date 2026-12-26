// راصد — shared server logic (works in the local Express dev server and in
// Vercel serverless functions). All AI work goes through SovereignEG.

// The AI chain has to finish inside this window: 3 keys x 13s + Gemini 10s = 49s.
export const config = { maxDuration: 60 };

// ---- server/textlog.ts (inlined: Vercel does not bundle relative imports) ----
// Durable log of every sentence that reaches the text-processing path.
// One small JSON object per request, written as its own blob under a dated
// prefix (textlog/YYYY-MM-DD/<ts>-<rand>.json), so a day's rows export in
// order without read-modify-write races.
// The write is fire-and-forget with a short timeout: logging must never slow
// down or break a recording request.

const BLOB_ENDPOINT = "https://blob.vercel-storage.com";
const WRITE_TIMEOUT_MS = 1500;

interface TextLogRow {
  ts: string;
  text: string;
  players: string[];
  numbers: number[] | null;
  roster_size: number;
  provider: "ai" | "gemini" | "none";
  model: string;
  ok: boolean;
  chain_failed: boolean;
  quota_exhausted: boolean;
  latency_ms: number;
  build: string;
  response: any;
}

function blobLoggingEnabled(): boolean {
  return Boolean((process.env.BLOB_READ_WRITE_TOKEN || "").trim());
}

/** Fire-and-forget: never awaited by the request path. */
function logTextRequest(row: TextLogRow): void {
  const token = (process.env.BLOB_READ_WRITE_TOKEN || "").trim();
  if (!token) return;

  const day = row.ts.slice(0, 10);
  const name = `textlog/${day}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), WRITE_TIMEOUT_MS);
    fetch(`${BLOB_ENDPOINT}/${name}`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${token}`,
        "x-content-type": "application/json",
        "x-add-random-suffix": "0",
        "x-cache-control-max-age": "31536000",
        "x-vercel-blob-access": "private",
        "x-api-version": "7",
      },
      body: JSON.stringify(row),
      signal: controller.signal,
    })
      .catch(() => {})
      .finally(() => clearTimeout(timer));
  } catch {
    // never let logging break a request
  }
}

// ---- end server/textlog.ts ----

// Pure parsing / fallback helpers for راصد (no external AI calls).
// Extracted from the original server.ts so both the dev server and the
// Vercel serverless functions can share them.

export function cleanAndParseJson(text: string): any {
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

const AR_NUMBER_WORDS: Record<string, number> = {
  "واحد": 1, "واحده": 1, "اول": 1, "الاول": 1,
  "اتنين": 2, "اثنين": 2, "تاني": 2, "التاني": 2,
  "تلاته": 3, "ثلاثه": 3, "تالت": 3, "التالت": 3,
  "اربعه": 4, "رابع": 4, "الرابع": 4,
  "خمسه": 5, "خامس": 5, "الخامس": 5,
  "سته": 6, "سادس": 6, "السادس": 6,
  "سبعه": 7, "سابع": 7, "السابع": 7,
  "تمانيه": 8, "ثمانيه": 8, "تامن": 8, "الثامن": 8,
  "تسعه": 9, "تاسع": 9, "التاسع": 9,
  "عشره": 10, "عاشر": 10, "العاشر": 10,
  "حداشر": 11, "احداشر": 11, "الحادي عشر": 11,
  "اتناشر": 12, "اتناعشر": 12, "اثناعشر": 12, "الثاني عشر": 12,
  "تلاتاشر": 13, "تلتاشر": 13, "الثالث عشر": 13,
  "اربعطاشر": 14, "اربعتاشر": 14, "الرابع عشر": 14,
};

const AR_DIGITS = "٠١٢٣٤٥٦٧٨٩";

function toAsciiDigits(str: string): string {
  return (str || "")
    .replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)));
}

/** Fixes the words speech recognition gets wrong before any analysis. */
export function normalizeSpokenText(text: string): string {
  return (text || "")
    .replace(/(^|\s)سد(?=\s|$)/g, "$1صد")
    .replace(/(^|\s)السد(?=\s|$)/g, "$1الصد")
    .replace(/(^|\s)بنلتي(?=\s|$)/g, "$1بلنتي")
    .replace(/\s+/g, " ")
    .trim();
}

export function localTextBackupParser(text: string, players: string[], numbers?: number[]) {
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

  // "رقم ٥" / "رقم خمسة" / "الرقم ١٢" -> the player who wears that number in this match.
  const findPlayersByNumber = (normClause: string) => {
    const matches: Array<{ player: string; index: number }> = [];
    const ascii = normalizeArabic(toAsciiDigits(normClause));
    const tokens = ascii.split(" ").filter(Boolean);
    const usedNumbers = new Set<number>();

    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      if (t !== "رقم" && t !== "الرقم" && t !== "نمره" && t !== "نمرة") continue;
      let value: number | null = null;
      let consumed = 1;
      const next = tokens[i + 1];
      if (next) {
        if (/^[0-9]{1,2}$/.test(next)) {
          value = parseInt(next, 10);
        } else if (AR_NUMBER_WORDS[next] !== undefined) {
          value = AR_NUMBER_WORDS[next];
        } else if (tokens[i + 2] && AR_NUMBER_WORDS[`${next} ${tokens[i + 2]}`] !== undefined) {
          value = AR_NUMBER_WORDS[`${next} ${tokens[i + 2]}`];
          consumed = 2;
        }
      }
      if (value === null) continue;
      i += consumed;

      const idx =
        numbers && numbers.length === players.length
          ? numbers.findIndex((n) => n === value)
          : value - 1;
      if (idx < 0 || idx >= players.length) continue; // unknown number: never invent a player
      const player = players[idx];
      if (usedNumbers.has(value)) continue;
      usedNumbers.add(value);
      matches.push({ player, index: ascii.indexOf(t) });
    }

    return matches;
  };

  const detectStat = (normClause: string) => {
    const has = (ks: string[]) => ks.some((k) => normClause.includes(normalizeArabic(k)));
    if (has(["صد ضربه جزاء", "صد بلنتي", "شال بلنتي", "شال ضربه جزاء", "مسك بلنتي", "تصدى لبلنتي", "تصدي لضربه جزاء", "عمل تصدي لضربه جزاء"])) {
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
    if (has(["قطع", "افتكاك", "تشتيت", "شتت", "تاكلينج", "دفاع", "عرقله", "ضغط", "بلوك", "خلص", "خطف", "عمل دفاع", "اتنين دفاع"])) {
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
    const byName = findPlayersInClause(normClause);
    const byNumber = findPlayersByNumber(normClause);
    const merged: Array<{ player: string; index: number }> = [];
    const seenPlayers = new Set<string>();
    [...byName, ...byNumber]
      .sort((a, b) => a.index - b.index)
      .forEach((m) => {
        if (seenPlayers.has(m.player)) return;
        seenPlayers.add(m.player);
        merged.push(m);
      });
    const found = merged;
    if (found.length === 0) continue;

    const hasAnyStatWord = [
      "هدف", "جول", "جون", "سجل", "احرز", "جاب", "حط", "اسيست", "صنع", "صناعه", "باصا", "باسا",
      "باصي", "مرر", "بمساعده", "مساعده", "قطع", "افتكاك", "تشتيت", "شتت", "تاكلينج", "دفاع",
      "عرقله", "ضغط", "بلوك", "خلص", "خطف", "تصدي", "تصدى", "صد", "انقاذ", "انقذ", "شال",
      "مسك الكوره", "حاشها", "بلنتي", "جزاء", "عكسي", "ذاتي", "استقبل", "اهتزت", "لبس",
    ].some((k) => normClause.includes(normalizeArabic(k)));
    if (!hasAnyStatWord) continue; // unclear clause: record nothing instead of inventing a goal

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


export function localGenerateMatchInsightsDual(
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


// SovereignEG client — OpenAI-compatible chat completions.
// Docs: https://backend.sovereigneg.com/v1/chat/completions (Bearer key).
// The API key comes from the SOVEREIGN_API_KEY environment variable only.

const DEFAULT_BASE_URL = "https://backend.sovereigneg.com/v1";
const DEFAULT_MODEL = "deepseek-v4-flash";
const DEFAULT_MODEL_2 = "SovereignEG/Qwen3.8-27B-FP8";

export class SovereignError extends Error {
  status: number;
  constructor(message: string, status = 500) {
    super(message);
    this.name = "SovereignError";
    this.status = status;
  }
}

/**
 * Keys are tried in order: a key that answers 402 (no credit/allowance) or 429
 * (rate limit) goes on cooldown and the next key takes the request, so recording
 * keeps working without anyone noticing.
 */
const KEY_COOLDOWN_MS: Record<number, number> = { 402: 10 * 60_000, 429: 60_000, 401: 30 * 60_000 };
const keyCooldownUntil = new Map<string, number>();

export function getSovereignKeys(): string[] {
  const keys = [
    process.env.SOVEREIGN_API_KEY,
    process.env.SOVEREIGN_API_KEY_2,
    process.env.SOVEREIGN_API_KEY_3,
  ]
    .map((k) => (k || "").trim())
    .filter(Boolean);
  return Array.from(new Set(keys));
}

function orderedKeys(): string[] {
  const now = Date.now();
  const all = getSovereignKeys();
  const ready = all.filter((k) => (keyCooldownUntil.get(k) || 0) <= now);
  // If every key is cooling down, still try them in order rather than failing flat.
  return ready.length ? ready : all;
}

export function markKeyCooldown(key: string, status: number) {
  const ms = KEY_COOLDOWN_MS[status] ?? 0;
  if (ms > 0) keyCooldownUntil.set(key, Date.now() + ms);
}

export function getSovereignConfig() {
  return {
    apiKey: (process.env.SOVEREIGN_API_KEY || "").trim(),
    baseUrl: (process.env.SOVEREIGN_BASE_URL || DEFAULT_BASE_URL).trim().replace(/\/+$/, ""),
    model: (process.env.SOVEREIGN_MODEL || DEFAULT_MODEL).trim(),
    // Ordered model chain: the accurate fast model first, then the one the daily
    // allowance covers for free, then Gemini (see below).
    modelChain: [
      (process.env.SOVEREIGN_MODEL || DEFAULT_MODEL).trim(),
      (process.env.SOVEREIGN_MODEL_2 || DEFAULT_MODEL_2).trim(),
    ].filter((m, i, a) => Boolean(m) && a.indexOf(m) === i),
  };
}

function extractContent(content: any): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part: any) => (typeof part === "string" ? part : part?.text || ""))
      .join("")
      .trim();
  }
  return "";
}

export interface ChatOptions {
  system: string;
  user: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  /** Benchmark-only override (guarded by BENCH_KEY in the handler). */
  model?: string;
}

/** Token usage of the last chat completion (used by the benchmark endpoint). */
export let lastChatUsage: any = null;

/** One chat completion against SovereignEG. Returns the raw assistant text. */
export async function chatCompletion({
  system,
  user,
  temperature = 0.2,
  maxTokens = 800,
  timeoutMs = 24000,
  model: modelOverride,
}: ChatOptions): Promise<string> {
  const cfg = getSovereignConfig();
  const { baseUrl } = cfg;
  const keys = orderedKeys();
  const models = modelOverride ? [modelOverride] : cfg.modelChain;

  if (!keys.length) {
    throw new SovereignError("SOVEREIGN_API_KEY is not set", 401);
  }

  let lastError: any = null;

  for (const model of models) {
  for (const apiKey of keys) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
          temperature,
          max_tokens: maxTokens,
          stream: false,
        }),
        signal: controller.signal,
      });

      const raw = await response.text();

      if (!response.ok) {
        markKeyCooldown(apiKey, response.status);
        const err = new SovereignError(
          `SovereignEG HTTP ${response.status}: ${raw.slice(0, 240)}`,
          response.status
        );
        lastError = err;
        if (response.status === 401 || response.status === 402 || response.status === 429) {
          continue;
        }
        break; // hard failure on this model: try the next model in the chain
      }

      let data: any;
      try {
        data = JSON.parse(raw);
      } catch {
        throw new SovereignError(`SovereignEG returned non-JSON: ${raw.slice(0, 160)}`, 502);
      }

      lastChatUsage = data?.usage || null;

      const content = extractContent(data?.choices?.[0]?.message?.content);
      if (!content) {
        lastError = new SovereignError("SovereignEG returned an empty completion", 502);
        continue;
      }
      return content;
    } catch (err: any) {
      if (err?.name === "AbortError") {
        lastError = new SovereignError(`SovereignEG timed out after ${timeoutMs}ms`, 504);
        continue;
      }
      lastError = err;
      if (err instanceof SovereignError && (err.status === 401 || err.status === 402 || err.status === 429)) {
        continue;
      }
      break; // hard failure on this model: try the next model in the chain
    } finally {
      clearTimeout(timer);
    }
  }
  }

  throw lastError || new SovereignError("SovereignEG unavailable", 502);
}

// ---------------------------------------------------------------------------
// Fallback provider: Google Gemini (free tier only). Used when SovereignEG is
// rate-limited, out of credit, failing or too slow, so understanding keeps the
// same quality instead of dropping to the local parser.
// ---------------------------------------------------------------------------

const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
const DEFAULT_GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

export function getGeminiConfig() {
  return {
    apiKey: (process.env.GEMINI_API_KEY || "").trim(),
    model: (process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL).trim(),
    baseUrl: (process.env.GEMINI_BASE_URL || DEFAULT_GEMINI_BASE_URL).trim().replace(/\/+$/, ""),
  };
}

export async function geminiChatCompletion({
  system,
  user,
  temperature = 0.1,
  maxTokens = 1200,
  timeoutMs = 20000,
}: ChatOptions): Promise<string> {
  const cfg = getGeminiConfig();
  if (!cfg.apiKey) {
    throw new SovereignError("GEMINI_API_KEY is not configured", 503);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(
      `${cfg.baseUrl}/models/${encodeURIComponent(cfg.model)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: "user", parts: [{ text: user }] }],
          generationConfig: {
            temperature,
            maxOutputTokens: maxTokens,
            responseMimeType: "application/json",
          },
        }),
        signal: controller.signal,
      }
    );

    const raw = await res.text();
    if (!res.ok) {
      throw new SovereignError(`Gemini ${res.status}: ${raw.slice(0, 200)}`, res.status);
    }

    let data: any;
    try {
      data = JSON.parse(raw);
    } catch {
      throw new SovereignError(`Gemini returned non-JSON: ${raw.slice(0, 160)}`, 502);
    }

    const parts = data?.candidates?.[0]?.content?.parts;
    const content = Array.isArray(parts)
      ? parts.map((p: any) => (typeof p?.text === "string" ? p.text : "")).join("")
      : "";
    if (!content.trim()) {
      throw new SovereignError("Gemini returned an empty completion", 502);
    }
    return content;
  } catch (err: any) {
    if (err?.name === "AbortError") {
      throw new SovereignError(`Gemini timed out after ${timeoutMs}ms`, 504);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

const STAT_KEYS =
  "goals, assists, def_con, normal_saves, penalty_saves, penalty_miss, own_goal, goal_cons, penalty_goal";

const EVENTS_SYSTEM_PROMPT = `أنت محلل أحداث مباريات كرة بالعامية المصرية لمشروع "راصد". حوّل الكلام المنطوق لإحصائيات للاعبين المسجلين فقط.

مفاتيح الإحصاء:
goals: جاب جون، سجل، حط جون، هز الشباك، جونين=2، هاتريك=3
assists: أسيست، صنع الهدف، باصا، مرر، اداله الكورة
def_con: دفاع، مساهمة دفاعية، ديفينس، قطع كورة، شال كورة، تدخل دفاعي، تاكلينج، شتت
normal_saves: تصدي، صد كورة، سد كورة، أنقذ، شالها
penalty_saves: صد ضربة جزاء، صد بلنتي، شال البلنتي، تصدي لضربات الجزاء
penalty_miss: ضيع ضربة جزاء، ضيع بلنتي، أهدر
penalty_goal: جون من ضربة جزاء، سجل بلنتي، جون من بلنتي، حطها من الجزاء — ده جون كمان: سجّله في goals و penalty_goal مع بعض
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
  penalty_goal: "جون من ضربة جزاء",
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
  const { model, modelChain, baseUrl, apiKey } = getSovereignConfig();
  return {
    status: "ok",
    ai: "sovereigneg",
    model,
    modelChain,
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

function readJsonBody(req: any): any {
  const body = req?.body;
  if (body && typeof body === "object") return body;
  if (typeof body === "string" && body.trim()) {
    try { return JSON.parse(body); } catch { return {}; }
  }
  return {};
}
export default async function handler(req: any, res: any) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  const body = await readJsonBody(req);
  const result = await handleProcessText(body);
  return res.status(result.status).json(result.json);
}
