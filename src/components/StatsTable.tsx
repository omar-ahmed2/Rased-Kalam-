import { Player, PlayerStats } from "../types";
import { Plus, Minus, User, Shield, Download, Image as ImageIcon, ChevronLeft, X } from "lucide-react";
import { useState, useRef, useEffect } from "react";
import { toPng } from "html-to-image";
import { calculatePlayerLiveRating, getRatingColorClass } from "../utils/playerRatings";
import { playGoalHorn, playStatClick } from "../utils/soundEffects";

interface StatsTableProps {
  players: Player[];
  onUpdateStat: (playerId: string, stat: keyof PlayerStats, change: number) => void;
  teamName?: string;
  teamSide?: "A" | "B";
  textAccent?: string;
  bgAccent?: string;
  hoverAccent?: string;
  borderAccent?: string;
  badgeColor?: string;
  badgeLight?: string;
  iconColor?: string;
  startIndex?: number;
  collapseSignal?: number;
}

export default function StatsTable({
  players,
  onUpdateStat,
  teamName,
  teamSide = "A",
  startIndex = 1,
  collapseSignal,
}: StatsTableProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const [isImageExporting, setIsImageExporting] = useState(false);
  const [openPlayerId, setOpenPlayerId] = useState<string | null>(null);
  const prevStatsRef = useRef<Record<string, number> | null>(null);

  // Auto-open the card of whichever player just had a stat recorded (buttons, voice or AI),
  // and keep only one card open at a time.
  useEffect(() => {
    const sums: Record<string, number> = {};
    players.forEach((p) => {
      sums[p.id] = Object.values(p.stats || {}).reduce((a, b) => a + (Number(b) || 0), 0);
    });
    const prev = prevStatsRef.current;
    prevStatsRef.current = sums;
    if (!prev) return;
    let changedId: string | null = null;
    players.forEach((p) => {
      if (prev[p.id] !== undefined && sums[p.id] !== prev[p.id]) changedId = p.id;
    });
    if (!changedId) return;
    setOpenPlayerId(changedId);
    const el = document.getElementById(`player-card-${changedId}`);
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }, [players]);

  // A new recording started: close whatever card was open so the next stat opens cleanly.
  useEffect(() => {
    if (collapseSignal === undefined) return;
    setOpenPlayerId(null);
  }, [collapseSignal]);

  const isTeamA = teamSide === "A";
  const accentHex = isTeamA ? "#15803D" : "#1D4ED8";
  const accentTextClass = isTeamA ? "text-[#15803D]" : "text-[#1D4ED8]";
  const accentBgClass = isTeamA ? "bg-[#16A34A]" : "bg-[#2563EB]";
  const accentHoverClass = isTeamA ? "hover:bg-[#15803D]" : "hover:bg-[#1D4ED8]";
  const accentSoftBg = isTeamA ? "bg-[#DCFCE7]/60" : "bg-[#DBEAFE]/60";

  const statMetadata: {
    [key in keyof PlayerStats]: { ar: string; abbrev: string; isNegative?: boolean };
  } = {
    goals: { ar: "الأهداف", abbrev: "GOALS" },
    assists: { ar: "الأسيست", abbrev: "AST" },
    def_con: { ar: "الدفاع", abbrev: "DEF" },
    normal_saves: { ar: "تصدي", abbrev: "SAVES" },
    penalty_saves: { ar: "صد جزاء", abbrev: "PEN.S" },
    penalty_miss: { ar: "جزاء ضائع", abbrev: "PEN.M", isNegative: true },
    own_goal: { ar: "هدف عكسي", abbrev: "OWN", isNegative: true },
    goal_cons: { ar: "استقبل", abbrev: "GA", isNegative: true },
  };

  const calculateTotals = () => {
    const totals: PlayerStats = {
      goals: 0,
      assists: 0,
      def_con: 0,
      normal_saves: 0,
      penalty_saves: 0,
      penalty_miss: 0,
      own_goal: 0,
      goal_cons: 0,
    };

    players.forEach((p) => {
      (Object.keys(totals) as (keyof PlayerStats)[]).forEach((key) => {
        if (key === "goal_cons") {
          totals.goal_cons = Math.max(totals.goal_cons, p.stats?.goal_cons || 0);
        } else {
          totals[key] += p.stats?.[key] || 0;
        }
      });
    });

    return totals;
  };

  const totals = calculateTotals();

  const handleStatButton = (playerId: string, stat: keyof PlayerStats, change: number) => {
    if (stat === "goals" && change > 0) {
      playGoalHorn();
    } else {
      playStatClick(change > 0);
    }
    onUpdateStat(playerId, stat, change);
  };

  const handleDownloadImage = async () => {
    if (players.length === 0) return;
    setIsImageExporting(true);

    try {
      const todayString = new Date().toLocaleDateString("ar-EG", {
        weekday: "long",
        year: "numeric",
        month: "long",
        day: "numeric",
      });

      const tName = (teamName || "الفريق").trim();
      const statsKeys = Object.keys(statMetadata) as (keyof PlayerStats)[];

      const shortLabel: Record<string, string> = {
        goals: "أهداف",
        assists: "أسيست",
        def_con: "دفاع",
        normal_saves: "تصدي",
        penalty_saves: "صد جزاء",
        penalty_miss: "جزاء ضائع",
        own_goal: "عكسي",
        goal_cons: "استقبل",
      };

      const ratingPill = (rating: number) => {
        if (rating >= 8) return { bg: "#DCFCE7", fg: "#15803D" };
        if (rating >= 7) return { bg: "#ECFDF3", fg: "#15803D" };
        if (rating >= 6) return { bg: "#FEF3C7", fg: "#B45309" };
        return { bg: "#FEE2E2", fg: "#B91C1C" };
      };

      const topGoals = Math.max(0, ...players.map((p) => p.stats?.goals || 0));

      const headersHtml = statsKeys
        .map(
          (statKey) => `
          <th style="padding: 12px 4px; color: #475569; font-size: 12px; font-weight: 900; text-align: center; white-space: nowrap;">
            ${shortLabel[statKey] || statMetadata[statKey].ar}
          </th>
        `
        )
        .join("");

      const tableRowsHtml = players
        .map((player, idx) => {
          const ratingNum = calculatePlayerLiveRating(player);
          const pill = ratingPill(ratingNum);
          const isTop = topGoals > 0 && (player.stats?.goals || 0) === topGoals;
          const cellsHtml = statsKeys
            .map((statKey) => {
              const val = player.stats?.[statKey] || 0;
              const isNeg = statMetadata[statKey].isNegative;
              const color = val > 0 ? (isNeg ? "#B91C1C" : "#0F172A") : "#CBD5E1";
              return `
                <td style="padding: 13px 4px; text-align: center; font-family: 'JetBrains Mono', monospace; font-size: 16px; color: ${color}; font-weight: ${val > 0 ? "900" : "500"};">
                  ${val}
                </td>
              `;
            })
            .join("");

          return `
            <tr style="background-color: ${idx % 2 === 0 ? "#FFFFFF" : "#F8FAFC"};">
              <td style="padding: 13px 6px; text-align: center; font-family: 'JetBrains Mono', monospace; font-size: 13px; color: #94A3B8; font-weight: 700;">
                ${idx + startIndex}
              </td>
              <td style="padding: 13px 12px; text-align: right; font-size: 15px; font-weight: 800; color: #0F172A; white-space: nowrap;">
                ${player.name}${isTop ? ' <span style="font-size: 12px;">⚽</span>' : ""}
              </td>
              <td style="padding: 13px 6px; text-align: center;">
                <span style="display: inline-block; min-width: 48px; padding: 3px 8px; border-radius: 10px; background-color: ${pill.bg}; color: ${pill.fg}; font-family: 'JetBrains Mono', monospace; font-size: 14px; font-weight: 900;">
                  ${ratingNum.toFixed(1)}
                </span>
              </td>
              ${cellsHtml}
            </tr>
          `;
        })
        .join("");

      const totalsCellsHtml = statsKeys
        .map((statKey) => {
          const tVal = totals[statKey] || 0;
          return `
            <td style="padding: 14px 4px; text-align: center; font-family: 'JetBrains Mono', monospace; font-size: 16px; color: #FFFFFF; font-weight: 900;">
              ${tVal}
            </td>
          `;
        })
        .join("");

      const headlineStats: [string, number][] = [
        ["أهداف", totals.goals],
        ["أسيست", totals.assists],
        ["تصديات", (totals.normal_saves || 0) + (totals.penalty_saves || 0)],
      ];
      const headlineHtml = headlineStats
        .map(
          ([label, val]) => `
            <div style="background: rgba(255,255,255,0.14); border-radius: 14px; padding: 8px 12px; text-align: center; min-width: 74px;">
              <div style="font-family: 'JetBrains Mono', monospace; font-size: 22px; font-weight: 900; color: #FFFFFF;">${val}</div>
              <div style="font-size: 10px; font-weight: 800; color: rgba(255,255,255,0.85); white-space: nowrap;">${label}</div>
            </div>
          `
        )
        .join("");

      const tempContainer = document.createElement("div");
      tempContainer.id = "temp-capture-container";
      tempContainer.style.position = "fixed";
      tempContainer.style.left = "0";
      tempContainer.style.top = "0";
      tempContainer.style.zIndex = "-999999";
      tempContainer.style.opacity = "0";
      tempContainer.style.pointerEvents = "none";
      tempContainer.style.width = "1000px";
      tempContainer.style.backgroundColor = "#FFFFFF";
      tempContainer.style.color = "#0F172A";
      tempContainer.style.fontFamily = "'Thmanyah Sans', 'Cairo', system-ui, sans-serif";
      tempContainer.style.borderRadius = "28px";
      tempContainer.style.overflow = "hidden";
      tempContainer.style.direction = "rtl";

      tempContainer.innerHTML = `
        <style>
          * { letter-spacing: normal !important; box-sizing: border-box; font-family: 'Thmanyah Sans', 'Cairo', sans-serif !important; }
        </style>
        <div style="background: linear-gradient(135deg, #052E16, #15803D); padding: 24px 26px;">
          <div style="display: flex; align-items: center; gap: 20px;">
            <div style="flex: 1 1 auto; min-width: 0;">
              <span style="display: inline-block; background: rgba(255,255,255,0.16); border-radius: 999px; padding: 4px 12px; font-size: 11px; font-weight: 900; color: #FFFFFF; white-space: nowrap;">راصد · بطاقة إحصائيات</span>
              <h1 style="font-size: 28px; line-height: 1.35; font-weight: 900; margin: 8px 0 2px 0; color: #FFFFFF; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${tName}</h1>
              <p style="font-size: 12px; font-weight: 700; color: rgba(255,255,255,0.85); margin: 0; white-space: nowrap;">${todayString} · ${players.length} لاعب</p>
            </div>
            <div style="flex: 0 0 auto; display: flex; gap: 8px;">${headlineHtml}</div>
          </div>
        </div>

        <div style="padding: 22px 28px 6px 28px;">
          <table style="width: 100%; border-collapse: collapse;">
            <thead>
              <tr style="background-color: #F1F5F9;">
                <th style="padding: 12px 6px; color: #64748B; font-size: 11px; font-weight: 900; width: 44px;">#</th>
                <th style="padding: 12px 12px; color: #0F172A; font-size: 12px; font-weight: 900; text-align: right;">اللاعب</th>
                <th style="padding: 12px 6px; color: #0F172A; font-size: 12px; font-weight: 900; text-align: center;">التقييم</th>
                ${headersHtml}
              </tr>
            </thead>
            <tbody>
              ${tableRowsHtml}
              <tr style="background-color: #0F172A;">
                <td style="padding: 14px 6px; text-align: center; color: #94A3B8; font-weight: 900;">∑</td>
                <td style="padding: 14px 12px; text-align: right; color: #FFFFFF; font-size: 13px; font-weight: 900;">إجمالي الفريق</td>
                <td style="padding: 14px 6px;"></td>
                ${totalsCellsHtml}
              </tr>
            </tbody>
          </table>
        </div>

        <div style="display: flex; align-items: center; justify-content: space-between; padding: 10px 28px 20px 28px;">
          <span style="font-size: 10px; font-weight: 800; color: #94A3B8; white-space: nowrap;">أهداف · أسيست · دفاع · تصدي · صد جزاء · جزاء ضائع · عكسي · استقبل</span>
          <span style="font-size: 11px; font-weight: 900; color: #15803D;">rased</span>
        </div>
      `;

      document.body.appendChild(tempContainer);
      await new Promise((resolve) => setTimeout(resolve, 220));

      const imgData = await toPng(tempContainer, {
        backgroundColor: "#FFFFFF",
        width: 1000,
        height: tempContainer.offsetHeight,
        pixelRatio: 2,
        skipFonts: true,
        style: {
          position: "relative",
          left: "0",
          top: "0",
          opacity: "1",
          zIndex: "auto",
          transform: "scale(1)",
          transformOrigin: "top right",
        },
      });

      document.body.removeChild(tempContainer);

      const link = document.createElement("a");
      const normalizedTeam = tName.replace(/[\/\\?%*:|"<>\s]/g, "_");
      const todayNumString = new Date().toLocaleDateString("en-US").replace(/\//g, "-");
      link.download = `Rased_${normalizedTeam}_${todayNumString}.png`;
      link.href = imgData;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch (err) {
      console.error("Failed to generate scorecard image:", err);
    } finally {
      setIsImageExporting(false);
    }
  };

  const handleDownloadCSV = () => {
    const headers = [
      "اسم اللاعب",
      "التقييم",
      "الأهداف",
      "الأسيست",
      "الدفاع",
      "تصديات",
      "تصدي جزاء",
      "جزاء ضائع",
      "هدف عكسي",
      "استقبل أهداف",
    ];

    const rows = players.map((p) => [
      p.name,
      calculatePlayerLiveRating(p).toFixed(1),
      p.stats.goals || 0,
      p.stats.assists || 0,
      p.stats.def_con || 0,
      p.stats.normal_saves || 0,
      p.stats.penalty_saves || 0,
      p.stats.penalty_miss || 0,
      p.stats.own_goal || 0,
      p.stats.goal_cons || 0,
    ]);

    const teamTotals = calculateTotals();
    const totalsRow = [
      "إجمالي الفريق",
      "—",
      teamTotals.goals,
      teamTotals.assists,
      teamTotals.def_con,
      teamTotals.normal_saves,
      teamTotals.penalty_saves,
      teamTotals.penalty_miss,
      teamTotals.own_goal,
      teamTotals.goal_cons,
    ];

    const csvContent = [headers, ...rows, totalsRow]
      .map((line) => line.map((f) => `"${String(f).replace(/"/g, '""')}"`).join(","))
      .join("\n");

    const blob = new Blob(["\uFEFF" + csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    const normalizedTeam = (teamName || "Team").trim().replace(/[\/\\?%*:|"<>\s]/g, "_");
    const today = new Date().toLocaleDateString("ar-EG").replace(/\//g, "-");
    link.setAttribute("download", `إحصائيات_${normalizedTeam}_${today}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const statKeys = Object.keys(statMetadata) as (keyof PlayerStats)[];

  return (
    <div
      ref={cardRef}
      className="w-full min-w-0 flex flex-col bg-white border-2 border-slate-200 rounded-3xl p-4 sm:p-5"
      id="stats-dashboard-card"
    >
      {/* Pro Sports Broadcast Header Strip */}
      <div
        className={`flex flex-col sm:flex-row sm:justify-between sm:items-center gap-3 mb-4 p-4 rounded-2xl border-2 ${
          isTeamA ? "bg-[#DCFCE7] border-[#4ADE80]" : "bg-[#DBEAFE] border-[#60A5FA]"
        }`}
        style={{ direction: "rtl" }}
      >
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className={`text-base sm:text-lg font-black ${isTeamA ? "text-[#052E16]" : "text-[#0F172A]"}`}>
              {teamName || "الفريق"}
            </h2>
            <span className="text-[11px] font-black font-mono tabular-nums px-2 py-0.5 rounded-lg bg-white border border-black/10 text-slate-900">
              {players.length} لاعب
            </span>
          </div>
          <div className={`flex flex-wrap items-center gap-3 text-xs font-extrabold ${isTeamA ? "text-[#14532D]" : "text-[#1E40AF]"}`}>
            <span>الأهداف: <strong className="font-mono">{totals.goals}</strong></span>
            <span>·</span>
            <span>الأسيست: <strong className="font-mono">{totals.assists}</strong></span>
            <span>·</span>
            <span>التصديات: <strong className="font-mono">{totals.normal_saves + totals.penalty_saves}</strong></span>
          </div>
        </div>

        {players.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleDownloadCSV}
              className="min-h-[38px] flex items-center gap-1.5 bg-white hover:bg-slate-50 border-2 border-black/10 text-slate-800 font-black text-xs px-3 py-1.5 rounded-xl transition-colors cursor-pointer"
              id="download-csv-btn"
            >
              <Download className="w-3.5 h-3.5 text-slate-700 shrink-0" />
              <span>ملف CSV</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadImage}
              disabled={isImageExporting}
              className={`min-h-[38px] flex items-center gap-1.5 ${accentBgClass} ${accentHoverClass} disabled:bg-slate-300 text-white font-black text-xs px-3.5 py-1.5 rounded-xl transition-colors cursor-pointer`}
              id="download-image-btn"
            >
              <ImageIcon className="w-3.5 h-3.5 shrink-0" />
              <span>{isImageExporting ? "جاري التصدير..." : "حفظ كصورة"}</span>
            </button>
          </div>
        )}
      </div>

      {players.length === 0 ? (
        <div
          className="flex flex-col items-center justify-center p-8 border-2 border-dashed border-slate-300 rounded-2xl bg-[#F3F4F8]"
          id="empty-table-state"
          style={{ direction: "rtl" }}
        >
          <User className="w-9 h-9 text-slate-400 mb-2" />
          <p className="text-slate-700 text-sm font-black">لا يوجد لاعبون مسجلون في هذا الفريق</p>
        </div>
      ) : (
        <>
        {/* Mobile-first player cards (no clipped columns, no floating buttons) */}
        {/* Mobile: compact rows (number + name only). Tapping a row expands it in place. */}
        <div className="md:hidden space-y-2" id="stats-mobile-cards" style={{ direction: "rtl" }}>
          {players.map((player, index) => {
            const isOpen = openPlayerId === player.id;
            const liveRating = calculatePlayerLiveRating(player);
            const ratingColors = getRatingColorClass(liveRating);
            return (
              <div
                key={player.id}
                className={`rounded-2xl border-2 bg-white overflow-hidden transition-colors ${
                  isOpen
                    ? isTeamA
                      ? "border-[#4ADE80]"
                      : "border-[#60A5FA]"
                    : "border-slate-200"
                }`}
                id={`player-card-${player.id}`}
              >
                <button
                  type="button"
                  onClick={() => setOpenPlayerId(isOpen ? null : player.id)}
                  className="w-full min-h-[56px] flex items-center justify-between gap-2 px-3 py-2.5 text-right active:bg-slate-50 transition-colors"
                  id={`player-row-${player.id}`}
                  aria-expanded={isOpen}
                  aria-label={`${isOpen ? "إغلاق" : "فتح"} إحصائيات ${player.name}`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`w-8 h-8 shrink-0 rounded-lg ${accentBgClass} text-white font-mono font-black text-sm flex items-center justify-center`}
                    >
                      {index + startIndex}
                    </span>
                    <span className="truncate text-sm font-black text-slate-900">{player.name}</span>
                  </span>
                  <ChevronLeft
                    className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                      isOpen ? "-rotate-90" : ""
                    }`}
                  />
                </button>

                {isOpen && (
                  <div className="border-t border-slate-200 p-2" id={`player-panel-${player.id}`}>
                    <div className="flex items-center justify-between gap-2 px-1 pb-2">
                      <span
                        className={`text-[11px] px-2 py-0.5 rounded-lg font-mono font-black border ${ratingColors.bg} ${ratingColors.text} ${ratingColors.border}`}
                      >
                        التقييم {liveRating.toFixed(1)}
                      </span>
                      <button
                        type="button"
                        onClick={() => setOpenPlayerId(null)}
                        aria-label="إغلاق"
                        className="h-8 px-2.5 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-black flex items-center gap-1 active:bg-slate-200"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>إغلاق</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      {statKeys.map((statKey) => {
                        const val = player.stats?.[statKey] || 0;
                        const isNeg = statMetadata[statKey].isNegative;
                        const cellTone =
                          val > 0
                            ? isNeg
                              ? "bg-rose-50 border-rose-200"
                              : isTeamA
                              ? "bg-[#DCFCE7]/70 border-[#4ADE80]/70"
                              : "bg-[#DBEAFE]/70 border-[#60A5FA]/70"
                            : "bg-white border-slate-200";
                        return (
                          <div key={statKey} className={`rounded-xl border px-1 pt-1 pb-1.5 ${cellTone}`}>
                            <div
                              className={`text-center text-[10px] font-black leading-tight mb-1 ${
                                isNeg ? "text-rose-800" : "text-slate-700"
                              }`}
                            >
                              {statMetadata[statKey].ar}
                            </div>
                            <div className="flex items-center justify-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleStatButton(player.id, statKey, -1)}
                                disabled={val <= 0}
                                className="w-7 h-7 rounded-md flex items-center justify-center bg-white text-slate-600 border border-slate-200 active:bg-red-50 disabled:opacity-30 disabled:cursor-not-allowed shrink-0"
                                aria-label={`إنقاص ${statMetadata[statKey].ar}`}
                              >
                                <Minus className="w-3.5 h-3.5" />
                              </button>
                              <span
                                className={`w-5 text-center font-mono font-black text-sm ${
                                  val > 0 ? (isNeg ? "text-rose-700" : accentTextClass) : "text-slate-400"
                                }`}
                              >
                                {val}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleStatButton(player.id, statKey, 1)}
                                className="w-7 h-7 rounded-md flex items-center justify-center bg-white text-slate-700 border border-slate-200 active:bg-emerald-50 shrink-0"
                                aria-label={`زيادة ${statMetadata[statKey].ar}`}
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            );
          })}

          <div className="rounded-2xl bg-[#0F172A] text-white px-3 py-2.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 shrink-0">
              <Shield className="w-4 h-4 text-[#4ADE80] shrink-0" />
              <span className="text-xs font-black">إجمالي الفريق</span>
            </div>
            <div className="flex flex-wrap justify-end gap-x-3 gap-y-1 text-[11px] font-mono font-black">
              <span>أهداف {totals.goals}</span>
              <span>أسيست {totals.assists}</span>
              <span>تصدي {totals.normal_saves + totals.penalty_saves}</span>
            </div>
          </div>
        </div>

        <div
          className="hidden md:block w-full min-w-0 overflow-x-auto rounded-2xl border-2 border-slate-200"
          id="stats-responsive-wrapper"
        >
          <table
            className="w-full min-w-[820px] border-collapse text-center text-xs select-none tabular-nums"
            style={{ direction: "rtl" }}
          >
            <thead>
              <tr className="bg-[#F3F4F8] text-slate-800 border-b-2 border-slate-200">
                <th className="py-3 px-2 text-center border-l border-slate-200 w-10 font-mono font-black">
                  #
                </th>
                <th className="py-3 px-3 border-l-2 border-slate-200 text-right font-black min-w-[160px] max-w-[200px] sticky right-0 bg-[#F3F4F8] z-10 text-slate-900">
                  اللاعب والتقييم
                </th>
                {(Object.keys(statMetadata) as (keyof PlayerStats)[]).map((statKey) => {
                  const meta = statMetadata[statKey];
                  return (
                    <th
                      key={statKey}
                      className={`py-3 px-2 border-l border-slate-200 font-black ${
                        meta.isNegative ? "text-rose-800 bg-rose-50/40" : "text-slate-800"
                      }`}
                    >
                      <span className="block font-black text-[11px]">{meta.ar}</span>
                      <span className="block text-[9px] font-mono text-slate-400 mt-0.5">
                        {meta.abbrev}
                      </span>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {players.map((player, index) => {
                const liveRating = calculatePlayerLiveRating(player);
                const ratingColors = getRatingColorClass(liveRating);
                const isStriped = index % 2 === 1;
                return (
                  <tr
                    key={player.id}
                    className={`hover:bg-slate-50 transition-colors ${
                      isStriped ? "bg-slate-50/40" : "bg-white"
                    }`}
                  >
                    <td className="py-2.5 px-2 text-center text-slate-400 font-black border-l border-slate-100 font-mono">
                      {index + startIndex}
                    </td>

                    <td
                      className={`py-2.5 px-3 border-l-2 border-slate-200 text-right font-black text-slate-900 sticky right-0 z-10 ${
                        isStriped ? "bg-[#F9FAFB]" : "bg-white"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs sm:text-sm font-black">{player.name}</span>
                        <span
                          className={`text-[11px] px-2 py-0.5 rounded-lg font-mono font-black shrink-0 border ${ratingColors.bg} ${ratingColors.text} ${ratingColors.border}`}
                        >
                          {liveRating.toFixed(1)}
                        </span>
                      </div>
                    </td>

                    {(Object.keys(statMetadata) as (keyof PlayerStats)[]).map((statKey) => {
                      const val = player.stats?.[statKey] || 0;
                      const isNeg = statMetadata[statKey].isNegative;
                      const activeCellBg =
                        val > 0 ? (isNeg ? "bg-rose-50/80" : accentSoftBg) : "";
                      const activeValText =
                        val > 0
                          ? isNeg
                            ? "text-rose-700"
                            : accentTextClass
                          : "text-slate-400";

                      return (
                        <td
                          key={statKey}
                          className={`py-2 px-1 border-l border-slate-100 text-center ${activeCellBg}`}
                        >
                          <div className="flex items-center justify-center gap-1 h-7">
                            <button
                              type="button"
                              onClick={() => handleStatButton(player.id, statKey, -1)}
                              disabled={val <= 0}
                              className="w-7 h-7 sm:w-6 sm:h-6 rounded-lg flex items-center justify-center bg-white hover:bg-red-50 text-slate-500 hover:text-red-600 border border-slate-200 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer shrink-0 transition-colors"
                              aria-label={`إنقاص ${statMetadata[statKey].ar}`}
                            >
                              <Minus className="w-3 h-3" />
                            </button>

                            <span className={`w-5 text-center font-mono font-black text-xs ${activeValText}`}>
                              {val}
                            </span>

                            <button
                              type="button"
                              onClick={() => handleStatButton(player.id, statKey, 1)}
                              className="w-7 h-7 sm:w-6 sm:h-6 rounded-lg flex items-center justify-center bg-white hover:bg-emerald-50 text-slate-700 hover:text-emerald-700 border border-slate-200 cursor-pointer shrink-0 transition-colors"
                              aria-label={`زيادة ${statMetadata[statKey].ar}`}
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}

              {/* Pro Ink-Black Totals Row */}
              <tr className="bg-[#0F172A] text-white font-black">
                <td className="py-3 px-3 text-right border-l border-white/10" colSpan={2}>
                  <div className="flex items-center gap-2 text-white">
                    <Shield className="w-4 h-4 text-[#4ADE80] shrink-0" />
                    <span className="text-xs font-black">إجمالي الفريق</span>
                  </div>
                </td>
                {(Object.keys(statMetadata) as (keyof PlayerStats)[]).map((statKey) => {
                  const totalVal = totals[statKey] || 0;
                  const isNeg = statMetadata[statKey].isNegative;
                  return (
                    <td
                      key={statKey}
                      className={`py-3 px-2 border-l border-white/10 text-center font-mono text-xs font-black ${
                        totalVal > 0
                          ? isNeg
                            ? "text-[#FDA4AF]"
                            : isTeamA
                            ? "text-[#4ADE80]"
                            : "text-[#93C5FD]"
                          : "text-slate-400"
                      }`}
                    >
                      {totalVal}
                    </td>
                  );
                })}
              </tr>
            </tbody>
          </table>
        </div>
        </>
      )}
    </div>
  );
}
