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

export function localTextBackupParser(text: string, players: string[]) {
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

