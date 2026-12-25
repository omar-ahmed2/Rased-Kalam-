import React, { useMemo, useState, useEffect } from "react";
import {
  Shuffle,
  Plus,
  Trash2,
  BookmarkPlus,
  Users,
  ArrowUpLeft,
  Check,
  X,
} from "lucide-react";
import { MatchHistoryItem, Player } from "../types";
import { calculatePlayerLiveRating } from "../utils/playerRatings";
import { safeStorageGet, safeStorageSet } from "../utils/safeStorage";

export interface SavedSquad {
  id: string;
  name: string;
  players: string[];
  createdAt: string;
}

interface SquadsBuilderViewProps {
  matchHistory: MatchHistoryItem[];
  currentTeamNameA: string;
  currentTeamNameB: string;
  currentPlayersA: Player[];
  currentPlayersB: Player[];
  onApplyBalancedSplit: (
    nameA: string,
    listA: string[],
    nameB: string,
    listB: string[]
  ) => void;
  onLoadSquadToTeam: (teamSide: "A" | "B", squadName: string, players: string[]) => void;
}

const SAVED_SQUADS_KEY = "rased_saved_squads";

const normalizeName = (name: string) =>
  (name || "")
    .trim()
    .replace(/\s+/g, " ")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/[ىي]/g, "ي")
    .toLowerCase();

export default function SquadsBuilderView({
  matchHistory,
  currentTeamNameA,
  currentTeamNameB,
  currentPlayersA,
  currentPlayersB,
  onApplyBalancedSplit,
  onLoadSquadToTeam,
}: SquadsBuilderViewProps) {
  const [savedSquads, setSavedSquads] = useState<SavedSquad[]>(() => {
    const raw = safeStorageGet<SavedSquad[]>(SAVED_SQUADS_KEY, []);
    return Array.isArray(raw) ? raw : [];
  });

  // Fair Splitter State
  const [poolInput, setPoolInput] = useState("");
  const [poolPlayers, setPoolPlayers] = useState<string[]>(() => {
    const combined = [...currentPlayersA, ...currentPlayersB].map((p) => p.name);
    return Array.from(new Set(combined));
  });
  const [splitNameA, setSplitNameA] = useState(currentTeamNameA || "الفريق الأخضر");
  const [splitNameB, setSplitNameB] = useState(currentTeamNameB || "الفريق الأزرق");
  const [splitResult, setSplitResult] = useState<{
    teamA: { name: string; rating: number }[];
    teamB: { name: string; rating: number }[];
    avgA: number;
    avgB: number;
  } | null>(null);

  // New Squad Saver State
  const [newSquadName, setNewSquadName] = useState("");
  const [newSquadPlayersText, setNewSquadPlayersText] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    safeStorageSet(SAVED_SQUADS_KEY, savedSquads);
  }, [savedSquads]);

  // Historical average ratings for every known player
  const knownRatings = useMemo<Map<string, { displayName: string; avg: number }>>(() => {
    const map = new Map<string, { displayName: string; sum: number; count: number }>();
    matchHistory.forEach((m) => {
      [...(m.playersA || []), ...(m.playersB || [])].forEach((p) => {
        const clean = (p.name || "").trim();
        if (!clean) return;
        const key = normalizeName(clean);
        const r = calculatePlayerLiveRating(p);
        const prev = map.get(key);
        if (!prev) {
          map.set(key, { displayName: clean, sum: r, count: 1 });
        } else {
          prev.sum += r;
          prev.count += 1;
        }
      });
    });
    const out = new Map<string, { displayName: string; avg: number }>();
    map.forEach((v, k) => {
      out.set(k, {
        displayName: v.displayName,
        avg: Math.round((v.sum / v.count) * 10) / 10,
      });
    });
    return out;
  }, [matchHistory]);

  const knownPlayerChips = useMemo<string[]>(() => {
    const names: string[] = [];
    knownRatings.forEach((v) => {
      names.push(v.displayName);
    });
    return names;
  }, [knownRatings]);

  const getPlayerRating = (name: string) => {
    return knownRatings.get(normalizeName(name))?.avg ?? 6.0;
  };

  const showTempNotice = (msg: string) => {
    setNotice(msg);
    setTimeout(() => {
      setNotice((prev) => (prev === msg ? null : prev));
    }, 3500);
  };

  const handleAddToPool = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const parts = poolInput
      .split(/[\n،,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 0) return;

    setPoolPlayers((prev) => {
      const next = [...prev];
      parts.forEach((name) => {
        if (!next.some((existing) => normalizeName(existing) === normalizeName(name))) {
          next.push(name);
        }
      });
      return next;
    });
    setPoolInput("");
  };

  const toggleKnownPlayerInPool = (name: string) => {
    setPoolPlayers((prev) => {
      const exists = prev.some((p) => normalizeName(p) === normalizeName(name));
      if (exists) {
        return prev.filter((p) => normalizeName(p) !== normalizeName(name));
      }
      return [...prev, name];
    });
  };

  const runFairSplit = () => {
    if (poolPlayers.length < 2) {
      showTempNotice("أضف لاعبين اثنين على الأقل لعمل تقسيمة متوازنة.");
      return;
    }

    // Add tiny random jitter (0..0.09) so equal-rated players shuffle nicely across clicks
    const scored = poolPlayers
      .map((name) => ({
        name,
        rating: getPlayerRating(name),
        sortKey: getPlayerRating(name) + Math.random() * 0.08,
      }))
      .sort((a, b) => b.sortKey - a.sortKey);

    const teamA: { name: string; rating: number }[] = [];
    const teamB: { name: string; rating: number }[] = [];
    let sumA = 0;
    let sumB = 0;

    scored.forEach((p) => {
      const maxPerTeam = Math.ceil(scored.length / 2);
      if (teamA.length >= maxPerTeam) {
        teamB.push({ name: p.name, rating: p.rating });
        sumB += p.rating;
      } else if (teamB.length >= maxPerTeam) {
        teamA.push({ name: p.name, rating: p.rating });
        sumA += p.rating;
      } else if (sumA <= sumB) {
        teamA.push({ name: p.name, rating: p.rating });
        sumA += p.rating;
      } else {
        teamB.push({ name: p.name, rating: p.rating });
        sumB += p.rating;
      }
    });

    setSplitResult({
      teamA,
      teamB,
      avgA: teamA.length ? Math.round((sumA / teamA.length) * 10) / 10 : 0,
      avgB: teamB.length ? Math.round((sumB / teamB.length) * 10) / 10 : 0,
    });
  };

  const handleSaveCurrentTeam = (side: "A" | "B") => {
    const tName = (side === "A" ? currentTeamNameA : currentTeamNameB).trim() || (side === "A" ? "الفريق الأول" : "الفريق الثاني");
    const list = (side === "A" ? currentPlayersA : currentPlayersB).map((p) => p.name);
    if (list.length === 0) {
      showTempNotice(`لا يوجد لاعبون في ${tName} لحفظهم.`);
      return;
    }

    const fresh: SavedSquad = {
      id: `squad_${Date.now()}`,
      name: tName,
      players: list,
      createdAt: new Date().toLocaleDateString("ar-EG"),
    };
    setSavedSquads((prev) => [fresh, ...prev]);
    showTempNotice(`تم حفظ قائمة "${tName}" بنجاح.`);
  };

  const handleCreateSquad = (e: React.FormEvent) => {
    e.preventDefault();
    const sName = newSquadName.trim();
    const list = newSquadPlayersText
      .split(/[\n،,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (!sName || list.length === 0) {
      showTempNotice("أدخل اسم الفريق وأسماء اللاعبين أولاً.");
      return;
    }

    const fresh: SavedSquad = {
      id: `squad_${Date.now()}`,
      name: sName,
      players: Array.from(new Set(list)),
      createdAt: new Date().toLocaleDateString("ar-EG"),
    };
    setSavedSquads((prev) => [fresh, ...prev]);
    setNewSquadName("");
    setNewSquadPlayersText("");
    showTempNotice(`تم حفظ فريق "${sName}" في قائمتك.`);
  };

  const handleDeleteSquad = (id: string) => {
    setSavedSquads((prev) => prev.filter((s) => s.id !== id));
  };

  return (
    <div className="space-y-4 sm:space-y-5" dir="rtl" id="squads-builder-view">
      {notice && (
        <div className="p-3.5 rounded-2xl bg-[#0F172A] text-white text-xs sm:text-sm font-bold flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Check className="w-4 h-4 text-[#4ADE80] shrink-0" />
            <span>{notice}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="p-1 rounded-lg hover:bg-white/10 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Row 1: Smart Fair Team Splitter (Ink + Saturated Emerald & Cobalt Bento) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* Left: Player Pool Builder */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-3xl p-5 sm:p-6 flex flex-col justify-between gap-4">
          <div className="space-y-1.5">
            <p className="text-xs font-extrabold text-emerald-700">
              تقسيمة الماتش التلقائية
            </p>
            <h2 className="text-xl sm:text-2xl font-black text-slate-900">
              توزيع فرقتين متوازنتين حسب التقييم
            </h2>
            <p className="text-xs sm:text-sm text-slate-500">
              اجمع أسماء الحاضرين للمباراة وسيقوم راصد بتقسيمهم إلى فرقتين متكافئتين اعتماداً على مستواهم في المباريات السابقة.
            </p>
          </div>

          <form onSubmit={handleAddToPool} className="flex gap-2">
            <input
              type="text"
              value={poolInput}
              onChange={(e) => setPoolInput(e.target.value)}
              placeholder="أضف اسماً أو عدة أسماء مفصولة بفاصلة..."
              className="flex-1 min-w-0 min-h-[44px] px-3.5 py-2 rounded-2xl bg-[#F3F4F8] border border-slate-200 focus:border-[#0F172A] focus:bg-white text-sm font-medium text-slate-900 focus:outline-none"
            />
            <button
              type="submit"
              disabled={!poolInput.trim()}
              className="min-h-[44px] px-4 py-2 rounded-2xl bg-[#0F172A] hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-400 text-white text-xs sm:text-sm font-bold cursor-pointer flex items-center gap-1.5 shrink-0 whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>إضافة</span>
            </button>
          </form>

          {/* Quick Add from Match History Players */}
          {knownPlayerChips.length > 0 && (
            <div className="space-y-2">
              <span className="text-xs font-bold text-slate-600 block">
                اختر بسرعة من لاعبي مبارياتك السابقة:
              </span>
              <div className="flex flex-wrap gap-1.5">
                {knownPlayerChips.slice(0, 16).map((name) => {
                  const selected = poolPlayers.some(
                    (p) => normalizeName(p) === normalizeName(name)
                  );
                  return (
                    <button
                      key={name}
                      type="button"
                      onClick={() => toggleKnownPlayerInPool(name)}
                      className={`min-h-[36px] px-3 py-1 rounded-xl text-xs font-bold border cursor-pointer transition-colors ${
                        selected
                          ? "bg-[#DCFCE7] border-[#86EFAC] text-[#14532D]"
                          : "bg-[#F3F4F8] border-slate-200 text-slate-700 hover:bg-slate-200/70"
                      }`}
                    >
                      {selected ? "✓ " : "+ "}
                      {name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Selected Pool List */}
          <div className="bg-[#F3F4F8] border border-slate-200/80 rounded-2xl p-3.5 space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-extrabold text-slate-800">
                قائمة المشاركين (<span className="font-mono tabular-nums">{poolPlayers.length}</span> لاعب)
              </span>
              {poolPlayers.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setPoolPlayers([]);
                    setSplitResult(null);
                  }}
                  className="text-red-600 font-bold hover:underline cursor-pointer"
                >
                  تفريغ القائمة
                </button>
              )}
            </div>

            {poolPlayers.length === 0 ? (
              <p className="text-xs text-slate-500 py-3 text-center">
                أضف لاعبين بالأعلى للبدء في التقسيمة.
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {poolPlayers.map((name) => (
                  <div
                    key={name}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-800"
                  >
                    <span>{name}</span>
                    <span className="text-[10px] font-mono text-emerald-700">
                      {getPlayerRating(name).toFixed(1)}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setPoolPlayers((prev) => prev.filter((p) => p !== name))
                      }
                      className="text-slate-400 hover:text-red-600 cursor-pointer p-0.5"
                      aria-label={`إزالة ${name}`}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <input
              type="text"
              value={splitNameA}
              onChange={(e) => setSplitNameA(e.target.value)}
              placeholder="اسم الفريق الأول"
              className="min-h-[42px] px-3.5 py-2 rounded-2xl bg-[#DCFCE7]/50 border border-[#86EFAC] text-xs sm:text-sm font-bold text-[#14532D] focus:outline-none"
            />
            <input
              type="text"
              value={splitNameB}
              onChange={(e) => setSplitNameB(e.target.value)}
              placeholder="اسم الفريق الثاني"
              className="min-h-[42px] px-3.5 py-2 rounded-2xl bg-[#DBEAFE]/50 border border-[#93C5FD] text-xs sm:text-sm font-bold text-[#1E3A8A] focus:outline-none"
            />
          </div>

          <button
            type="button"
            onClick={runFairSplit}
            disabled={poolPlayers.length < 2}
            className="min-h-[48px] w-full rounded-2xl bg-[#16A34A] hover:bg-[#15803D] disabled:bg-slate-200 disabled:text-slate-400 text-white font-black text-sm cursor-pointer transition-colors flex items-center justify-center gap-2"
          >
            <Shuffle className="w-4 h-4" />
            <span>وزّع تقسيمة متوازنة الآن</span>
          </button>
        </div>

        {/* Right: Split Output / Saturated Preview Bento */}
        <div className="lg:col-span-5 bg-[#0F172A] text-white rounded-3xl p-5 sm:p-6 flex flex-col justify-between gap-4">
          <div className="space-y-1">
            <p className="text-xs font-bold text-[#FACC15]">نتيجة التقسيمة</p>
            <h3 className="text-lg sm:text-xl font-black text-white">
              توازن الفريقين المقترح
            </h3>
          </div>

          {!splitResult ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center py-8 border border-dashed border-white/15 rounded-2xl px-4">
              <Users className="w-9 h-9 text-slate-400 mb-2" />
              <p className="text-sm font-bold text-slate-200">
                اضغط على &quot;وزّع تقسيمة متوازنة&quot;
              </p>
              <p className="text-xs text-slate-400 mt-1">
                ستظهر هنا تشكيلتا الفريقين مع متوسط تقييم كل فريق قبل بدء المباراة.
              </p>
            </div>
          ) : (
            <div className="space-y-3 flex-1">
              {/* Team A Box */}
              <div className="bg-[#DCFCE7] text-[#052E16] rounded-2xl p-3.5 space-y-2">
                <div className="flex items-center justify-between text-xs font-black">
                  <span>{splitNameA || "الفريق الأول"}</span>
                  <span className="font-mono tabular-nums">
                    متوسط {splitResult.avgA.toFixed(1)} · {splitResult.teamA.length} لاعب
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {splitResult.teamA.map((p) => (
                    <span
                      key={p.name}
                      className="px-2.5 py-1 rounded-lg bg-white text-[#14532D] text-xs font-extrabold"
                    >
                      {p.name}
                    </span>
                  ))}
                </div>
              </div>

              {/* Team B Box */}
              <div className="bg-[#DBEAFE] text-[#172554] rounded-2xl p-3.5 space-y-2">
                <div className="flex items-center justify-between text-xs font-black">
                  <span>{splitNameB || "الفريق الثاني"}</span>
                  <span className="font-mono tabular-nums">
                    متوسط {splitResult.avgB.toFixed(1)} · {splitResult.teamB.length} لاعب
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {splitResult.teamB.map((p) => (
                    <span
                      key={p.name}
                      className="px-2.5 py-1 rounded-lg bg-white text-[#1E3A8A] text-xs font-extrabold"
                    >
                      {p.name}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          )}

          <button
            type="button"
            disabled={!splitResult}
            onClick={() => {
              if (!splitResult) return;
              onApplyBalancedSplit(
                splitNameA.trim() || "الفريق الأول",
                splitResult.teamA.map((p) => p.name),
                splitNameB.trim() || "الفريق الثاني",
                splitResult.teamB.map((p) => p.name)
              );
            }}
            className="min-h-[48px] w-full rounded-2xl bg-[#FACC15] hover:bg-[#EAB308] disabled:bg-white/10 disabled:text-slate-500 text-[#422006] font-black text-sm cursor-pointer transition-colors flex items-center justify-center gap-2"
          >
            <span>اعتماد التشكيلتين والبدء في المباراة</span>
            <ArrowUpLeft className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Row 2: Saved Squads Library (Save current teams or reuse favorite squads) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Create / Quick Save Card (Violet Saturated Bento) */}
        <div className="lg:col-span-5 bg-[#EDE9FE] border border-[#C4B5FD] rounded-3xl p-5 sm:p-6 space-y-4">
          <div className="space-y-1">
            <p className="text-xs font-extrabold text-[#5B21B6]">قوائم الفرق الدائمة</p>
            <h3 className="text-lg font-black text-[#2E1065]">احفظ فريقك بأسماء لاعبيه</h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => handleSaveCurrentTeam("A")}
              className="min-h-[42px] px-3 py-2 rounded-2xl bg-white hover:bg-emerald-50 border border-[#C4B5FD] text-xs font-extrabold text-[#14532D] cursor-pointer flex items-center justify-center gap-1.5"
            >
              <BookmarkPlus className="w-4 h-4 text-emerald-700 shrink-0" />
              <span className="truncate">حفظ {currentTeamNameA || "الأول"}</span>
            </button>
            <button
              type="button"
              onClick={() => handleSaveCurrentTeam("B")}
              className="min-h-[42px] px-3 py-2 rounded-2xl bg-white hover:bg-blue-50 border border-[#C4B5FD] text-xs font-extrabold text-[#1E3A8A] cursor-pointer flex items-center justify-center gap-1.5"
            >
              <BookmarkPlus className="w-4 h-4 text-blue-700 shrink-0" />
              <span className="truncate">حفظ {currentTeamNameB || "الثاني"}</span>
            </button>
          </div>

          <form onSubmit={handleCreateSquad} className="space-y-2.5 pt-2 border-t border-[#C4B5FD]/70">
            <input
              type="text"
              value={newSquadName}
              onChange={(e) => setNewSquadName(e.target.value)}
              placeholder="اسم القائمة الجديدة (مثلاً: فريق الجمعة)..."
              className="w-full min-h-[44px] px-3.5 py-2 rounded-2xl bg-white border border-[#C4B5FD] text-sm font-bold text-slate-900 focus:outline-none focus:border-[#5B21B6]"
            />
            <textarea
              rows={3}
              value={newSquadPlayersText}
              onChange={(e) => setNewSquadPlayersText(e.target.value)}
              placeholder="أسماء اللاعبين (كل اسم في سطر أو بينهم فاصلة)..."
              className="w-full px-3.5 py-2.5 rounded-2xl bg-white border border-[#C4B5FD] text-sm font-medium text-slate-900 focus:outline-none focus:border-[#5B21B6] resize-none"
            />
            <button
              type="submit"
              className="min-h-[44px] w-full rounded-2xl bg-[#6D28D9] hover:bg-[#5B21B6] text-white font-black text-xs sm:text-sm cursor-pointer transition-colors"
            >
              حفظ القائمة الجديدة
            </button>
          </form>
        </div>

        {/* Saved Squads Grid */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-3xl p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base sm:text-lg font-black text-slate-900">
              الفرق المحفوظة ({savedSquads.length})
            </h3>
          </div>

          {savedSquads.length === 0 ? (
            <div className="py-10 text-center border border-dashed border-slate-300 rounded-2xl bg-[#F3F4F8]">
              <Users className="w-8 h-8 text-slate-400 mx-auto mb-2" />
              <p className="text-sm font-bold text-slate-700">لا توجد فرق محفوظة بعد</p>
              <p className="text-xs text-slate-500 mt-1">
                احفظ أي تشكيلة من اليمين لتستدعيها في أي مباراة بضغطة واحدة.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {savedSquads.map((squad) => (
                <div
                  key={squad.id}
                  className="bg-[#F3F4F8] border border-slate-200 rounded-2xl p-4 flex flex-col justify-between gap-3"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h4 className="font-black text-slate-900 text-sm">{squad.name}</h4>
                        <p className="text-[11px] text-slate-500 font-semibold mt-0.5">
                          {squad.players.length} لاعب · {squad.createdAt}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteSquad(squad.id)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                        title="حذف الفريق"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                    <p className="text-xs text-slate-700 font-semibold mt-2 leading-relaxed">
                      {squad.players.join(" · ")}
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200/80">
                    <button
                      type="button"
                      onClick={() => onLoadSquadToTeam("A", squad.name, squad.players)}
                      className="min-h-[38px] px-2.5 py-1.5 rounded-xl bg-[#DCFCE7] hover:bg-[#BBF7D0] border border-[#86EFAC] text-[#14532D] text-xs font-extrabold cursor-pointer"
                    >
                      تعيين كفريق أول
                    </button>
                    <button
                      type="button"
                      onClick={() => onLoadSquadToTeam("B", squad.name, squad.players)}
                      className="min-h-[38px] px-2.5 py-1.5 rounded-xl bg-[#DBEAFE] hover:bg-[#BFDBFE] border border-[#93C5FD] text-[#1E3A8A] text-xs font-extrabold cursor-pointer"
                    >
                      تعيين كفريق ثاني
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
