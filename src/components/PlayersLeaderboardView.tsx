import React, { useMemo, useState } from "react";
import { Search, Trophy, Target, Shield, Hand, Star, ArrowUpLeft } from "lucide-react";
import { MatchHistoryItem, Player } from "../types";
import { calculatePlayerLiveRating, getRatingColorClass } from "../utils/playerRatings";

interface PlayersLeaderboardViewProps {
  matchHistory: MatchHistoryItem[];
  livePlayersA: Player[];
  livePlayersB: Player[];
  matchStatus: "setup" | "active" | "finished";
  onGoToMatch: () => void;
}

interface AggregatedPlayer {
  key: string;
  name: string;
  matches: number;
  goals: number;
  assists: number;
  contributions: number;
  def_con: number;
  saves: number;
  penalty_saves: number;
  own_goal: number;
  goal_cons: number;
  penalty_goal: number;
  clean_sheets: number;
  mvpCount: number;
  avgRating: number;
}

type SortFilter = "goals" | "penalty_goal" | "clean_sheet" | "assists" | "contributions" | "saves" | "def_con" | "rating";

const normalizeName = (name: string) =>
  (name || "")
    .trim()
    .replace(/\s+/g, " ")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/[ىي]/g, "ي")
    .toLowerCase();

export default function PlayersLeaderboardView({
  matchHistory,
  livePlayersA,
  livePlayersB,
  matchStatus,
  onGoToMatch,
}: PlayersLeaderboardViewProps) {
  const [sortBy, setSortBy] = useState<SortFilter>("goals");
  const [searchQuery, setSearchQuery] = useState("");

  const leaderboard = useMemo<AggregatedPlayer[]>(() => {
    const map = new Map<
      string,
      AggregatedPlayer & { ratingSum: number }
    >();

    const ingestRoster = (roster: Player[], mvpName?: string | null) => {
      roster.forEach((p) => {
        const cleanName = (p.name || "").trim();
        if (!cleanName) return;
        const key = normalizeName(cleanName);
        const s = p.stats || {
          goals: 0,
          assists: 0,
          def_con: 0,
          normal_saves: 0,
          penalty_saves: 0,
          penalty_miss: 0,
          own_goal: 0,
          goal_cons: 0,
          penalty_goal: 0,
          clean_sheet: 0,
        };
        const matchRating = calculatePlayerLiveRating(p);
        const existing = map.get(key);
        const isMvp = mvpName && normalizeName(mvpName) === key ? 1 : 0;

        if (!existing) {
          map.set(key, {
            key,
            name: cleanName,
            matches: 1,
            goals: s.goals || 0,
            assists: s.assists || 0,
            contributions: (s.goals || 0) + (s.assists || 0),
            def_con: s.def_con || 0,
            saves: (s.normal_saves || 0) + (s.penalty_saves || 0),
            penalty_saves: s.penalty_saves || 0,
            own_goal: s.own_goal || 0,
            goal_cons: s.goal_cons || 0,
            penalty_goal: s.penalty_goal || 0,
            // شباك نظيفة: ماسك ماتش مخدش فيه ولا جون
            // العدّاد اليدوي في جدول الماتش هو الأساس، والقاعدة القديمة للباك كات
            clean_sheets:
              (s.clean_sheet || 0) > 0
                ? s.clean_sheet || 0
                : (s.normal_saves || 0) + (s.penalty_saves || 0) > 0 && (s.goal_cons || 0) === 0
                ? 1
                : 0,
            mvpCount: isMvp,
            ratingSum: matchRating,
            avgRating: matchRating,
          });
        } else {
          existing.matches += 1;
          existing.goals += s.goals || 0;
          existing.assists += s.assists || 0;
          existing.contributions += (s.goals || 0) + (s.assists || 0);
          existing.def_con += s.def_con || 0;
          existing.saves += (s.normal_saves || 0) + (s.penalty_saves || 0);
          existing.penalty_saves += s.penalty_saves || 0;
          existing.own_goal += s.own_goal || 0;
          existing.goal_cons += s.goal_cons || 0;
          existing.penalty_goal += s.penalty_goal || 0;
          if ((s.clean_sheet || 0) > 0) {
            existing.clean_sheets += s.clean_sheet || 0;
          } else if ((s.normal_saves || 0) + (s.penalty_saves || 0) > 0 && (s.goal_cons || 0) === 0) {
            existing.clean_sheets += 1;
          }
          existing.mvpCount += isMvp;
          existing.ratingSum += matchRating;
          existing.avgRating = Math.round((existing.ratingSum / existing.matches) * 10) / 10;
        }
      });
    };

    matchHistory.forEach((m) => {
      const mvpName = m.aiInsightsSummary?.overallMvpName || m.mvp?.name || null;
      ingestRoster([...(m.playersA || []), ...(m.playersB || [])], mvpName);
    });

    if (matchStatus === "active") {
      ingestRoster([...livePlayersA, ...livePlayersB], null);
    }

    return Array.from(map.values()).map(({ ratingSum: _rs, ...rest }) => rest);
  }, [matchHistory, livePlayersA, livePlayersB, matchStatus]);

  const leaders = useMemo(() => {
    const byGoals = [...leaderboard].sort((a, b) => b.goals - a.goals || b.avgRating - a.avgRating)[0];
    const byAssists = [...leaderboard].sort((a, b) => b.assists - a.assists || b.avgRating - a.avgRating)[0];
    const bySaves = [...leaderboard].sort((a, b) => b.saves - a.saves || b.avgRating - a.avgRating)[0];
    const byRating = [...leaderboard].sort((a, b) => b.avgRating - a.avgRating || b.mvpCount - a.mvpCount)[0];
    return { byGoals, byAssists, bySaves, byRating };
  }, [leaderboard]);

  const filteredAndSorted = useMemo(() => {
    const q = normalizeName(searchQuery);
    const list = q
      ? leaderboard.filter((p) => normalizeName(p.name).includes(q))
      : [...leaderboard];

    list.sort((a, b) => {
      if (sortBy === "goals") return b.goals - a.goals || b.contributions - a.contributions;
      if (sortBy === "assists") return b.assists - a.assists || b.contributions - a.contributions;
      if (sortBy === "contributions") return b.contributions - a.contributions || b.goals - a.goals;
      if (sortBy === "saves") return b.saves - a.saves || b.penalty_saves - a.penalty_saves;
      if (sortBy === "def_con") return b.def_con - a.def_con || b.avgRating - a.avgRating;
      return b.avgRating - a.avgRating || b.mvpCount - a.mvpCount;
    });

    return list;
  }, [leaderboard, sortBy, searchQuery]);

  const totalMatchesCount = matchHistory.length + (matchStatus === "active" ? 1 : 0);

  return (
    <div className="space-y-4 sm:space-y-5" dir="rtl" id="players-leaderboard-view">
      {/* Row 1: Saturated Solid Bento Header + KPI Strip */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* Ink Black Anchor Tile */}
        <div className="lg:col-span-5 bg-[#0F172A] text-white rounded-3xl p-5 sm:p-6 flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <p className="text-xs font-bold text-[#4ADE80]">
              ترتيب النجوم التراكمي · {totalMatchesCount} مباراة مرصودة
            </p>
            <h2 className="text-2xl sm:text-3xl font-black tracking-tight text-white">
              إحصائيات وهدافو الملاعب
            </h2>
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
              تجميع تلقائي لكل أهداف وتصديات وتقييمات اللاعبين من كل مبارياتك المسجلة والمباراة الجارية.
            </p>
          </div>

          <div className="flex items-center justify-between pt-3 border-t border-white/10 text-xs">
            <span className="text-slate-300 font-semibold">
              إجمالي اللاعبين: <strong className="font-mono tabular-nums text-white">{leaderboard.length}</strong>
            </span>
            <button
              type="button"
              onClick={onGoToMatch}
              className="min-h-[40px] px-4 py-2 rounded-2xl bg-[#22C55E] hover:bg-[#16A34A] text-[#052E16] font-black text-xs cursor-pointer transition-colors flex items-center gap-1.5 whitespace-nowrap"
            >
              <span>رصد مباراة</span>
              <ArrowUpLeft className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* 2x2 Bold Saturated Solid Color Bento Tiles */}
        <div className="lg:col-span-7 grid grid-cols-2 gap-3 sm:gap-4">
          {/* Vibrant Emerald Tile: Top Scorer */}
          <div className="bg-[#DCFCE7] border border-[#86EFAC] rounded-3xl p-4 sm:p-5 flex flex-col justify-between">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold text-[#14532D]">الهدّاف الأول</span>
              <span className="w-8 h-8 rounded-xl bg-[#16A34A] text-white flex items-center justify-center shrink-0">
                <Target className="w-4 h-4" />
              </span>
            </div>
            <div className="mt-3">
              <p className="text-base sm:text-lg font-black text-[#052E16] truncate">
                {leaders.byGoals ? leaders.byGoals.name : "—"}
              </p>
              <p className="text-xs font-bold text-[#166534] font-mono tabular-nums mt-0.5">
                {leaders.byGoals ? `${leaders.byGoals.goals} هدف` : "بانتظار الأهداف"}
              </p>
            </div>
          </div>

          {/* Vibrant Cobalt Tile: Top Playmaker */}
          <div className="bg-[#DBEAFE] border border-[#93C5FD] rounded-3xl p-4 sm:p-5 flex flex-col justify-between">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold text-[#1E3A8A]">ملك الأسيست</span>
              <span className="w-8 h-8 rounded-xl bg-[#2563EB] text-white flex items-center justify-center shrink-0">
                <Trophy className="w-4 h-4" />
              </span>
            </div>
            <div className="mt-3">
              <p className="text-base sm:text-lg font-black text-[#172554] truncate">
                {leaders.byAssists ? leaders.byAssists.name : "—"}
              </p>
              <p className="text-xs font-bold text-[#1D4ED8] font-mono tabular-nums mt-0.5">
                {leaders.byAssists ? `${leaders.byAssists.assists} أسيست` : "بانتظار الصناعة"}
              </p>
            </div>
          </div>

          {/* Vibrant Violet Tile: Top Keeper */}
          <div className="bg-[#EDE9FE] border border-[#C4B5FD] rounded-3xl p-4 sm:p-5 flex flex-col justify-between">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold text-[#4C1D95]">سد المرمى</span>
              <span className="w-8 h-8 rounded-xl bg-[#7C3AED] text-white flex items-center justify-center shrink-0">
                <Hand className="w-4 h-4" />
              </span>
            </div>
            <div className="mt-3">
              <p className="text-base sm:text-lg font-black text-[#2E1065] truncate">
                {leaders.bySaves ? leaders.bySaves.name : "—"}
              </p>
              <p className="text-xs font-bold text-[#5B21B6] font-mono tabular-nums mt-0.5">
                {leaders.bySaves ? `${leaders.bySaves.saves} تصدي` : "بانتظار التصديات"}
              </p>
            </div>
          </div>

          {/* Vibrant Stadium Gold Tile: Highest Rated */}
          <div className="bg-[#FEF08A] border border-[#FACC15] rounded-3xl p-4 sm:p-5 flex flex-col justify-between">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold text-[#713F12]">الأعلى تقييماً</span>
              <span className="w-8 h-8 rounded-xl bg-[#CA8A04] text-white flex items-center justify-center shrink-0">
                <Star className="w-4 h-4" />
              </span>
            </div>
            <div className="mt-3">
              <p className="text-base sm:text-lg font-black text-[#422006] truncate">
                {leaders.byRating ? leaders.byRating.name : "—"}
              </p>
              <p className="text-xs font-bold text-[#854D0E] font-mono tabular-nums mt-0.5">
                {leaders.byRating ? `تقييم ${leaders.byRating.avgRating.toFixed(1)}` : "بانتظار التقييم"}
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Row 2: Controls + Full Leaderboard Table */}
      <div className="bg-white border border-slate-200 rounded-3xl p-4 sm:p-6 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          {/* Interactive Sort Segmented Controls */}
          <div className="flex flex-wrap items-center gap-1.5 bg-[#F3F4F8] p-1 rounded-2xl border border-slate-200/80">
            {(
              [
                { id: "goals", label: "الهدافين" },
                { id: "penalty_goal", label: "جون من جزاء" },
                { id: "clean_sheet", label: "شباك نظيفة" },
                { id: "assists", label: "الأسيست" },
                { id: "contributions", label: "المساهمات" },
                { id: "saves", label: "التصديات" },
                { id: "def_con", label: "الدفاع" },
                { id: "rating", label: "التقييم" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSortBy(opt.id)}
                className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-bold cursor-pointer transition-colors whitespace-nowrap ${
                  sortBy === opt.id
                    ? "bg-[#0F172A] text-white"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Search */}
          <div className="relative w-full md:w-64 shrink-0">
            <Search className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="ابحث باسم اللاعب..."
              className="w-full min-h-[44px] bg-[#F3F4F8] border border-slate-200 focus:border-[#0F172A] focus:bg-white rounded-2xl pr-10 pl-3.5 py-2 text-sm font-medium text-slate-900 focus:outline-none transition-colors"
            />
          </div>
        </div>

        {filteredAndSorted.length === 0 ? (
          <div className="py-14 text-center border border-dashed border-slate-300 rounded-2xl bg-[#F6F7FB]">
            <Shield className="w-10 h-10 text-slate-400 mx-auto mb-2.5" />
            <p className="text-sm font-extrabold text-slate-800">
              {leaderboard.length === 0
                ? "لا توجد بيانات لاعبين مسجلة بعد"
                : "لا يوجد لاعب بهذا الاسم"}
            </p>
            <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
              {leaderboard.length === 0
                ? "ابدأ مباراة في صفحة المباراة وسجّل أحداث اللاعبين لتظهر إحصائياتهم التراكمية هنا."
                : "جرّب البحث باسم آخر."}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-slate-200">
            <table className="w-full min-w-[680px] border-collapse text-center text-xs tabular-nums">
              <thead>
                <tr className="bg-[#F3F4F8] text-slate-700 border-b border-slate-200">
                  <th className="py-3.5 px-3 font-mono font-bold w-12">#</th>
                  <th className="py-3.5 px-3 text-right font-extrabold min-w-[150px]">اللاعب</th>
                  <th className="py-3.5 px-2.5 font-extrabold">مباريات</th>
                  <th className="py-3.5 px-2.5 font-extrabold text-emerald-800">أهداف</th>
                  <th className="py-3.5 px-2.5 font-extrabold text-blue-800">أسيست</th>
                  <th className="py-3.5 px-2.5 font-extrabold">مساهمات</th>
                  <th className="py-3.5 px-2.5 font-extrabold">دفاع</th>
                  <th className="py-3.5 px-2.5 font-extrabold text-violet-800">تصديات</th>
                  <th className="py-3.5 px-2.5 font-extrabold text-emerald-800">جون جزاء</th>
                  <th className="py-3.5 px-2.5 font-extrabold text-sky-800">شباك نظيفة</th>
                  <th className="py-3.5 px-2.5 font-extrabold text-amber-800">MVP</th>
                  <th className="py-3.5 px-3 font-extrabold">التقييم</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {filteredAndSorted.map((p, idx) => {
                  const ratingCls = getRatingColorClass(p.avgRating);
                  return (
                    <tr key={p.key} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 px-3 font-mono font-black text-slate-500">
                        {idx + 1}
                      </td>
                      <td className="py-3 px-3 text-right font-extrabold text-slate-900 text-sm">
                        {p.name}
                      </td>
                      <td className="py-3 px-2.5 font-mono font-bold text-slate-600">{p.matches}</td>
                      <td className="py-3 px-2.5 font-mono font-black text-emerald-700 text-sm">
                        {p.goals}
                      </td>
                      <td className="py-3 px-2.5 font-mono font-black text-blue-700 text-sm">
                        {p.assists}
                      </td>
                      <td className="py-3 px-2.5 font-mono font-extrabold text-slate-900">
                        {p.contributions}
                      </td>
                      <td className="py-3 px-2.5 font-mono font-bold text-slate-700">{p.def_con}</td>
                      <td className="py-3 px-2.5 font-mono font-bold text-violet-700">{p.saves}</td>
                      <td className="py-3 px-2.5 font-mono font-black text-emerald-700">{p.penalty_goal}</td>
                      <td className="py-3 px-2.5 font-mono font-black text-sky-700">{p.clean_sheets}</td>
                      <td className="py-3 px-2.5 font-mono font-black text-amber-700">
                        {p.mvpCount}
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-lg border font-mono font-extrabold text-xs ${ratingCls.bg} ${ratingCls.text} ${ratingCls.border}`}
                        >
                          {p.avgRating.toFixed(1)}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
