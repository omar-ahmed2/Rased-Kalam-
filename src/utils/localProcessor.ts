// Purely client-side Egyptian Arabic NLP and local football match stats insights generator

export function normalizeArabic(str: string): string {
  return (str || "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/[ىي]/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/ـ/g, "") // tatweel
    .replace(/[ًٌٍَُِّْ]/g, "") // diacritics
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
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
    }
  }
  return dp[m][n];
}

export interface ParseResultEvent {
  player: string;
  stat: string;
  change: number;
  explanation: string;
}

export interface ParseResult {
  transcription: string;
  success: boolean;
  unmatchedName?: string;
  events: ParseResultEvent[];
}

function findPlayersInClause(normClause: string, players: string[]): Array<{ player: string; index: number }> {
  const matches: Array<{ player: string; index: number }> = [];
  const usedPlayers = new Set<string>();
  const words = normClause.split(" ").filter(Boolean);

  // 1. Exact full-name substring match (longest names first)
  const sortedPlayers = [...players].sort((a, b) => b.length - a.length);
  for (const player of sortedPlayers) {
    const normP = normalizeArabic(player.toLowerCase());
    if (!normP) continue;
    const idx = normClause.indexOf(normP);
    if (idx !== -1 && !usedPlayers.has(player)) {
      matches.push({ player, index: idx });
      usedPlayers.add(player);
    }
  }

  // 2. Token-by-token match (first name / last name / stripped "ال" prefix) + fuzzy Levenshtein
  for (const player of sortedPlayers) {
    if (usedPlayers.has(player)) continue;
    const normP = normalizeArabic(player.toLowerCase());
    const playerTokens = normP.split(" ").filter(t => t.length >= 2);

    let bestIdx = -1;
    for (let wIdx = 0; wIdx < words.length; wIdx++) {
      const rawWord = words[wIdx];
      // Strip common attached Arabic prepositions (ل، ب، و) if word is long enough
      const candidates = [rawWord];
      if (rawWord.length >= 4 && /^[لبو]/.test(rawWord)) {
        candidates.push(rawWord.slice(1));
      }
      if (rawWord.startsWith("ال") && rawWord.length >= 4) {
        candidates.push(rawWord.slice(2));
      }

      for (const word of candidates) {
        for (const token of playerTokens) {
          const tokenNoAl = token.startsWith("ال") && token.length >= 4 ? token.slice(2) : token;
          if (
            word === token ||
            word === tokenNoAl ||
            (word.length >= 3 && token.length >= 3 && (token.includes(word) || word.includes(token))) ||
            (word.length >= 4 && token.length >= 4 && levenshtein(word, token) <= 1) ||
            (word.length >= 5 && tokenNoAl.length >= 4 && levenshtein(word, tokenNoAl) <= 1)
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
      matches.push({ player, index: bestIdx });
      usedPlayers.add(player);
    }
  }

  // Sort by appearance order in speech
  matches.sort((a, b) => a.index - b.index);
  return matches;
}

function detectActionCount(normClause: string): number {
  const dualWords = ["جونين", "جولين", "هدفين", "اسيستين", "تمريرتين", "تصديين", "بلنتيين", "مرتين", "اتنين", "اثنين", "2"];
  if (dualWords.some(w => normClause.includes(normalizeArabic(w)))) return 2;
  const threeWords = ["تلات", "ثلاث", "تلاته", "ثلاثه", "هاتريك", "٣", "3"];
  if (threeWords.some(w => normClause.includes(normalizeArabic(w)))) return 3;
  const fourWords = ["اربع", "اربعه", "سوبر هاتريك", "٤", "4"];
  if (fourWords.some(w => normClause.includes(normalizeArabic(w)))) return 4;
  return 1;
}

function detectStatInClause(normClause: string): { stat: string; verbLabel: string } {
  const hasAny = (keywords: string[]) =>
    keywords.some(k => normClause.includes(normalizeArabic(k)));

  const penaltySaves = [
    "صد ضربه جزاء", "صد بلنتي", "شال بلنتي", "شال ضربه جزاء", "مسك بلنتي",
    "تصدى لضربه جزاء", "تصدى لبلنتي", "صد بنالتي", "جزاء صد", "انقذ بلنتي"
  ];
  const penaltyMiss = [
    "ضيع ضربه جزاء", "ضيع بلنتي", "اضاع ضربه جزاء", "اهدر ضربه جزاء",
    "ضيع بنالتي", "شاط بلنتي برا", "البلنتي ضاع", "ضربه جزاء ضائعه", "ضيع جزاء"
  ];
  const ownGoal = [
    "في مرماه", "هدف عكسي", "جون عكسي", "هدف ذاتي", "في نفسه",
    "في فريقه", "جول عكسي", "بالغلط في مرماه", "دخلها في جونه"
  ];
  const goalCons = [
    "استقبل هدف", "استقبل جول", "دخل فيه جون", "دخل فيه جول", "دخل في مرماه",
    "اهتزت شباكه", "شباكه اتهزت", "لبس جون", "لبس جول", "اتسجل فيه"
  ];
  const assists = [
    "اسيست", "أسيست", "صنع", "صناعه", "باصا", "باسا", "باصي", "مرر",
    "بمساعده", "مساعده", "اداله", "عمله كوره", "صلحها", "وزع", "عرضيه هدف"
  ];
  const defCon = [
    "قطع", "افتكاك", "تشتيت", "شتت", "تاكلينج", "تاكلنج", "دفاع", "دافع",
    "عرقله", "ضغط", "بلوك", "خلص", "انقذ هجمه", "خطف الكوره", "قفل عليه", "زحلق"
  ];
  const saves = [
    "تصدي", "تصدى", "صد", "انقاذ", "انقذ", "شال", "مسك الكوره", "طار عليها",
    "حاشها", "رد الكوره", "طلعها من المقص", "منع هدف"
  ];
  const goals = [
    "هدف", "اهداف", "جول", "جون", "جونين", "هدفين", "سجل", "احرز", "جاب",
    "حطها", "حط جون", "حط جول", "ركنها", "هز الشباك", "قذيفه", "فنش"
  ];

  if (hasAny(penaltySaves)) return { stat: "penalty_saves", verbLabel: "تصدى لضربة جزاء" };
  if (hasAny(penaltyMiss)) return { stat: "penalty_miss", verbLabel: "أضاع ضربة جزاء" };
  if (hasAny(ownGoal)) return { stat: "own_goal", verbLabel: "سجل هدفاً عكسياً" };
  if (hasAny(goalCons)) return { stat: "goal_cons", verbLabel: "استقبل هدفاً" };
  if (hasAny(assists)) return { stat: "assists", verbLabel: "صنع هدفاً (أسيست)" };
  if (hasAny(defCon)) return { stat: "def_con", verbLabel: "قام بتدخل دفاعي" };
  if (hasAny(saves)) return { stat: "normal_saves", verbLabel: "تصدى لكرة خطيرة" };
  if (hasAny(goals)) return { stat: "goals", verbLabel: "سجل هدفاً" };

  return { stat: "goals", verbLabel: "سجل لقطة حاسمة" };
}

const SPOKEN_NUMBERS: Record<string, number> = {
  واحد: 1, اتنين: 2, اثنين: 2, اتنان: 2, تلاته: 3, ثلاثه: 3, تلات: 3, ثلاث: 3,
  اربعه: 4, اربع: 4, خمسه: 5, خمس: 5, سته: 6, ست: 6, سبعه: 7, سبع: 7,
  تمانيه: 8, تمانيه_8: 8, تمانية: 8, تمن: 8, تسعه: 9, تسع: 9, عشره: 10, عشر: 10,
  حداشر: 11, اتناشر: 12, تلاتاشر: 13, اربعتاشر: 14,
};

/** "رقم ٤" / "رقم اربعة" -> the player who wears that number in this match. */
export function resolveSpokenNumbers(text: string, players: string[], numbers?: number[]): string {
  if (!text) return text;
  return text.replace(/(?:رقم|الرقم|نمره|نمرة)\s+([^\s،,.!?]+)/g, (whole, token: string) => {
    let value: number | null = null;
    if (/^[0-9]+$/.test(token)) {
      value = parseInt(token, 10);
    } else if (/^[٠-٩]+$/.test(token)) {
      value = parseInt(token.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))), 10);
    } else {
      const key = normalizeArabic(token);
      value = SPOKEN_NUMBERS[key] ?? null;
    }
    if (value === null || Number.isNaN(value)) return whole;
    const idx = numbers && numbers.length === players.length ? numbers.indexOf(value) : value - 1;
    if (idx < 0 || idx >= players.length) return whole;
    return players[idx];
  });
}

export function localTextParser(text: string, players: string[], numbers?: number[]): ParseResult {
  const textClean = resolveSpokenNumbers((text || "").trim(), players, numbers);
  if (!textClean || players.length === 0) {
    return {
      transcription: textClean,
      success: false,
      unmatchedName: textClean || undefined,
      events: [],
    };
  }

  // Split multi-event compound sentences on "ثم" or "،" or " و " when multiple clauses exist
  const rawClauses = textClean
    .split(/(?:\s+ثم\s+|\s*[،,;]\s*|\s+و(?=\S))/)
    .map(c => c.trim())
    .filter(Boolean);

  const clauses = rawClauses.length > 1 ? rawClauses : [textClean];
  const events: ParseResultEvent[] = [];

  for (const clause of clauses) {
    const normClause = normalizeArabic(clause.toLowerCase());
    const matchedPlayers = findPlayersInClause(normClause, players);

    if (matchedPlayers.length === 0) continue;

    // Check if clause expresses an assist + goal combo ("صلاح جاب جون من اسيست مرموش" or "مرموش باصا لصلاح وجاب جون")
    const hasGoalWord = ["هدف", "جول", "جون", "سجل", "احرز", "جاب", "حط"].some(k =>
      normClause.includes(normalizeArabic(k))
    );
    const hasAssistWord = ["اسيست", "صنع", "صناعه", "باصا", "باسا", "باصي", "مرر", "بمساعده", "مساعده", "لعبها"].some(k =>
      normClause.includes(normalizeArabic(k))
    );

    if (matchedPlayers.length >= 2 && (hasGoalWord || hasAssistWord)) {
      // Determine who assisted and who scored based on phrasing
      const p1 = matchedPlayers[0].player;
      const p2 = matchedPlayers[1].player;
      const assistFirstPhrases = ["صنع", "مرر", "باصا", "باسا", "باصي", "عمل اسيست", "لعبها ل"];
      const assistIsFirst =
        assistFirstPhrases.some(k => normClause.includes(normalizeArabic(k))) &&
        !normClause.includes("بمساعده") &&
        !normClause.includes("من اسيست") &&
        !normClause.includes("اسيست من");

      const scorer = assistIsFirst ? p2 : p1;
      const assister = assistIsFirst ? p1 : p2;

      events.push({
        player: scorer,
        stat: "goals",
        change: 1,
        explanation: `سجل ${scorer} هدفاً في الشباك.`,
      });
      events.push({
        player: assister,
        stat: "assists",
        change: 1,
        explanation: `صنع ${assister} الهدف بتمريرة حاسمة لـ ${scorer}.`,
      });
    } else {
      const { stat, verbLabel } = detectStatInClause(normClause);
      const count = detectActionCount(normClause);
      events.push({
        player: matchedPlayers[0].player,
        stat,
        change: count,
        explanation: `${verbLabel} — ${matchedPlayers[0].player}${count > 1 ? ` (×${count})` : ""}.`,
      });
    }
  }

  // If splitting missed a 2-player single-sentence combo across clauses (e.g. "صلاح جاب جون ومرموش عمل اسيست" handled above,
  // or "صلاح جاب جون بمساعدة مرموش" handled as 1 clause), fallback check on whole text if events is empty:
  if (events.length === 0) {
    const normFull = normalizeArabic(textClean.toLowerCase());
    const wholeMatches = findPlayersInClause(normFull, players);
    if (wholeMatches.length > 0) {
      const { stat, verbLabel } = detectStatInClause(normFull);
      const count = detectActionCount(normFull);
      events.push({
        player: wholeMatches[0].player,
        stat,
        change: count,
        explanation: `${verbLabel} — ${wholeMatches[0].player}${count > 1 ? ` (×${count})` : ""}.`,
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

export function localGenerateMatchInsights(teamName: string, players: any[], events: any[]): string {
  let topScorer = "";
  let maxGoals = 0;
  let topAssister = "";
  let maxAssists = 0;
  let topDefender = "";
  let maxDef = 0;
  let topGoalkeeper = "";
  let maxSaves = 0;

  players.forEach((p: any) => {
    const s = p.stats || {};
    if ((s.goals || 0) > maxGoals) {
      maxGoals = s.goals;
      topScorer = p.name;
    }
    if ((s.assists || 0) > maxAssists) {
      maxAssists = s.assists;
      topAssister = p.name;
    }
    if ((s.def_con || 0) > maxDef) {
      maxDef = s.def_con;
      topDefender = p.name;
    }
    if ((s.normal_saves || 0) > maxSaves) {
      maxSaves = s.normal_saves;
      topGoalkeeper = p.name;
    }
  });

  let mvp = "الفريق ككل";
  let mvpReason = "الروح الجماعية واللعب المنظم طوال المباراة.";

  if (topScorer && maxGoals >= 2) {
    mvp = topScorer;
    mvpReason = `سجل ${maxGoals} أهداف حاسمة حسمت نتيجة اللقاء.`;
  } else if (topScorer && topAssister && topScorer === topAssister) {
    mvp = topScorer;
    mvpReason = `تألق بالتسجيل والصناعة معاً في أرض الملعب.`;
  } else if (topScorer) {
    mvp = topScorer;
    mvpReason = `أحرز هدفاً مؤثراً في مجريات المباراة.`;
  } else if (topGoalkeeper && maxSaves >= 2) {
    mvp = topGoalkeeper;
    mvpReason = `أنقذ مرماه بـ ${maxSaves} تصديات مهمة.`;
  } else if (topDefender && maxDef >= 2) {
    mvp = topDefender;
    mvpReason = `قدّم أداءً دفاعياً صلباً بـ ${maxDef} تدخلات ناجحة.`;
  }

  const matchSummary = events && events.length > 0
    ? `شهدت المباراة ${events.length} لقطة وأحداث مؤثرة بين اللاعبين.`
    : `مباراة متوازنة تكتيكياً مع التزام دفاعي من الفريقين.`;

  return `### تقرير الأداء الفني لفريق **${teamName || "الفريق"}**

${matchSummary}

### نجم المباراة (MVP)
- **${mvp}**: ${mvpReason}

### أبرز الملاحظات
- **الهجوم**: ${topScorer ? `تألق **${topScorer}** أمام المرمى.` : "ضغط هجومي متواصل على دفاع المنافس."}
- **صناعة اللعب**: ${topAssister ? `صنع **${topAssister}** الفارق بتمريراته.` : "تحركات متوازنة في وسط الملعب."}
- **الدفاع والحراسة**: ${topDefender ? `نجح **${topDefender}** في قطع الهجمات.` : "تنظيم دفاعي جيد."} ${topGoalkeeper ? `وتألق الحارس **${topGoalkeeper}** في حماية الشباك.` : ""}`;
}

export function stripMarkdownStars(raw: string): string {
  return (raw || "")
    .replace(/\*\*/g, "")
    .replace(/^#{1,6}\s*/gm, "")
    .replace(/`+/g, "")
    .trim();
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

  const summarizeTeam = (players: any[], tName: string) => {
    let goals = 0;
    let assists = 0;
    let def = 0;
    let saves = 0;
    let penMiss = 0;
    let ownGoals = 0;
    let conceded = 0;
    let topScorer = "";
    let topScorerGoals = 0;
    let topKeeper = "";
    let topKeeperSaves = 0;
    let missPlayer = "";
    let ownGoalPlayer = "";

    (players || []).forEach((p: any) => {
      const s = p.stats || {};
      const g = s.goals || 0;
      const a = s.assists || 0;
      const d = s.def_con || 0;
      const sv = (s.normal_saves || 0) + (s.penalty_saves || 0);
      const pm = s.penalty_miss || 0;
      const og = s.own_goal || 0;
      const gc = s.goal_cons || 0;

      goals += g;
      assists += a;
      def += d;
      saves += sv;
      penMiss += pm;
      ownGoals += og;
      conceded = Math.max(conceded, gc);

      if (g > topScorerGoals) {
        topScorerGoals = g;
        topScorer = p.name;
      }
      if (sv > topKeeperSaves) {
        topKeeperSaves = sv;
        topKeeper = p.name;
      }
      if (pm > 0 && !missPlayer) missPlayer = p.name;
      if (og > 0 && !ownGoalPlayer) ownGoalPlayer = p.name;

      const score =
        g * 4 +
        a * 3 +
        d * 1.5 +
        (s.normal_saves || 0) * 1.5 +
        (s.penalty_saves || 0) * 3 -
        pm * 2 -
        og * 3 -
        gc * 1;

      if (score > bestPlayerScore) {
        bestPlayerScore = score;
        bestPlayerName = p.name;
        bestPlayerTeam = tName;
      }
      if (g > maxGoals) maxGoals = g;
    });

    return {
      goals,
      assists,
      def,
      saves,
      penMiss,
      ownGoals,
      conceded,
      topScorer,
      topScorerGoals,
      topKeeper,
      topKeeperSaves,
      missPlayer,
      ownGoalPlayer,
    };
  };

  const sumA = summarizeTeam(playersA, teamNameA);
  const sumB = summarizeTeam(playersB, teamNameB);
  const finalScoreA = sumA.goals + sumB.ownGoals;
  const finalScoreB = sumB.goals + sumA.ownGoals;

  const mvpName = bestPlayerName || "نجم الملعب";
  const mvpTeam = bestPlayerTeam || teamNameA;
  const mvpReason =
    maxGoals >= 2
      ? `عمل حفلة أهداف في الماتش بـ ${maxGoals} أهداف وقاد فريقه بكل ثقة.`
      : maxGoals === 1
      ? `حسم اللقطات الكبيرة وساب بصمة واضحة في نتيجة اللقاء.`
      : `مجهوده البدني والتزامه التكتيكي خلّاه الأفضل في الملعب النهاردة.`;

  const diff = Math.abs(finalScoreA - finalScoreB);
  const winnerName =
    finalScoreA > finalScoreB ? teamNameA : finalScoreB > finalScoreA ? teamNameB : "";
  const loserName =
    finalScoreA > finalScoreB ? teamNameB : finalScoreB > finalScoreA ? teamNameA : "";

  const matchSummary =
    finalScoreA === finalScoreB
      ? `ملحمة كروية متكافئة بين ${teamNameA} و${teamNameB} انتهت بالتعادل (${finalScoreA} - ${finalScoreB}) بعد ${events?.length || 0} لقطات مثيرة حبست الأنفاس!`
      : diff >= 3
      ? `ليلة استعراض وسيطرة كاملة! ${winnerName} اكتسح ${loserName} بنتيجة (${finalScoreA} - ${finalScoreB}) وقدم عرضاً نارياً وسط هتافات الجماهير.`
      : `موقعة شرسة خطف فيها ${winnerName} الفوز من ${loserName} بنتيجة (${finalScoreA} - ${finalScoreB}) بتفاصيل صغيرة وحماس حتى آخر ثانية.`;

  const grillRoast: string[] = [];
  if (sumA.missPlayer || sumB.missPlayer) {
    const culprit = sumA.missPlayer || sumB.missPlayer;
    grillRoast.push(
      `${culprit} ضيع ضربة جزاء كانت أسهل من شربة الماية.. محتاجين نركّب شبكة أوسع في الماتش الجاي!`
    );
  }
  if (sumA.ownGoalPlayer || sumB.ownGoalPlayer) {
    const ogMan = sumA.ownGoalPlayer || sumB.ownGoalPlayer;
    grillRoast.push(
      `${ogMan} اتلخبط في الاتجاهات وسجل في مرماه بالغلط — الفريق المنافس بيشكرك على الهدية المجانية!`
    );
  }
  if (diff >= 3 && loserName) {
    grillRoast.push(
      `دفاع ${loserName} النهاردة كان فاتح بوابة العبور على البحري واستقبل أهداف بالجملة.. لازم قعدة مصارحة قبل الجولة الجاية!`
    );
  }
  if (sumA.topScorerGoals >= 2 || sumB.topScorerGoals >= 2) {
    const bomber = sumA.topScorerGoals >= sumB.topScorerGoals ? sumA.topScorer : sumB.topScorer;
    grillRoast.push(
      `${bomber} نازل الملعب ومعاه رخصة قناص.. أي كورة بتوصله بتتحول جول فوراً بدون استئذان!`
    );
  }
  if (sumA.topKeeperSaves >= 2 || sumB.topKeeperSaves >= 2) {
    const wall = sumA.topKeeperSaves >= sumB.topKeeperSaves ? sumA.topKeeper : sumB.topKeeper;
    grillRoast.push(
      `الحارس ${wall} قفل الجون بالضبة والمفتاح وشال كور كانت رايحة تسكن الشباك!`
    );
  }
  if (grillRoast.length < 3) {
    grillRoast.push(
      `خط الوسط في الماتش ده جري قد ماراثون كامل.. بس اللياقة كانت بتستأذن وتمشي في آخر عشر دقايق!`
    );
  }
  if (grillRoast.length < 3) {
    grillRoast.push(
      `المهاجمين كانوا بيدوروا على اللقطة الجمالية، بس اللمسة الأخيرة محتاجة تركيز أكثر قدام الجون.`
    );
  }

  const buildAdvice = (
    tName: string,
    mine: ReturnType<typeof summarizeTeam>,
    oppScore: number,
    myScore: number
  ) => ({
    headline:
      myScore > oppScore
        ? `غرفة ${tName}: فوز مستحق ورسالة قوية`
        : myScore < oppScore
        ? `غرفة ${tName}: درس قاسي ومراجعة سريعة`
        : `غرفة ${tName}: نقطة بطعم القتال`,
    strength:
      mine.goals >= 2
        ? `فاعلية هجومية ممتازة بـ ${mine.goals} أهداف و${mine.assists} تمريرات حاسمة.`
        : mine.saves >= 2
        ? `تألق لافت في حراسة المرمى مع ${mine.saves} تصديات أنقذت الفريق.`
        : `روح قتالية والتزام دفاعي بـ ${mine.def} تدخلات ناجحة في الملعب.`,
    weakness:
      oppScore >= 3
        ? `اهتزاز الشباك ${oppScore} مرات يوضح وجود ثغرات في التمركز الخلفي والارتداد.`
        : mine.goals === 0
        ? `العقم التهديفي وغياب الحلول الحاسمة في الثلث الأخير من الملعب.`
        : `بعض التسرع في التمرير تحت الضغط في لحظات التحول السريع.`,
    tip:
      oppScore > myScore
        ? `قفل المساحات بين المدافعين واللعب بلمسة واحدة لتفادي المرتدات السريعة.`
        : `استغلال الثنائي الهجومي مبكراً وعدم إهدار الكرات السهلة لحسم الماتش بدري.`,
  });

  const adviceA = buildAdvice(teamNameA, sumA, finalScoreB, finalScoreA);
  const adviceB = buildAdvice(teamNameB, sumB, finalScoreA, finalScoreB);

  return {
    matchSummary,
    grillRoast: grillRoast.slice(0, 4),
    insightsA: `${adviceA.strength} ${adviceA.weakness} النصيحة الذهبية: ${adviceA.tip}`,
    insightsB: `${adviceB.strength} ${adviceB.weakness} النصيحة الذهبية: ${adviceB.tip}`,
    adviceA,
    adviceB,
    overallMvpName: mvpName,
    overallMvpReason: mvpReason,
    overallMvpTeam: mvpTeam,
  };
}
