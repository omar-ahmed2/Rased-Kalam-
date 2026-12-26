import { Player, PlayerStats } from "../types";
import { Plus, Minus, User, Shield, Download, Image as ImageIcon, ChevronLeft, X, Send } from "lucide-react";
import { useState, useRef, useEffect } from "react";
import { toPng } from "html-to-image";
import { calculatePlayerLiveRating, getRatingColorClass } from "../utils/playerRatings";
import { cleanSheetMap } from "../utils/cleanSheet";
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
  /** The match is over: شباك نظيفة بتبان وقتها بس، وطول الماتش بتفضل صفر. */
  matchFinished?: boolean;
}

export default function StatsTable({
  players,
  onUpdateStat,
  teamName,
  teamSide = "A",
  startIndex = 1,
  collapseSignal,
  matchFinished = false,
}: StatsTableProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const [isImageExporting, setIsImageExporting] = useState(false);
  const [isSharing, setIsSharing] = useState(false);
  const [shareNote, setShareNote] = useState("");
  const [openPlayerId, setOpenPlayerId] = useState<string | null>(null);
  const prevStatsRef = useRef<Record<string, number> | null>(null);

  // Auto-open the card of whichever player just had a stat recorded (buttons, voice or AI),
  // and keep only one card open at a time.
  // Never move the page: whoever is recording stays where they are.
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
    penalty_goal: { ar: "جون من جزاء", abbrev: "PEN.G" },
  };

  // شباك نظيفة: عمود مقروء بس، بيتحسب أوتوماتيك من الأهداف اللي دخلت على الفريق.
  const cleanSheetMeta = { ar: "شباك نظيفة", abbrev: "CS" };
  const cleanSheetValues = cleanSheetMap(players, matchFinished);
  const cleanSheetTotal = players.reduce((sum, p) => sum + (cleanSheetValues[p.id] || 0), 0);
  // على الشاشة والتصدير بتظهر صح/غلط، والجمع في صفحة النجوم بيفضل عدد.
  const csLabel = (v: number) => (v > 0 ? "صح" : "غلط");
  const valueOf = (player: Player, key: keyof PlayerStats | "clean_sheet") =>
    key === "clean_sheet" ? cleanSheetValues[player.id] || 0 : player.stats?.[key] || 0;
  const metaOf = (key: keyof PlayerStats | "clean_sheet"): { ar: string; abbrev: string; isNegative?: boolean } =>
    key === "clean_sheet" ? { ...cleanSheetMeta, isNegative: false } : statMetadata[key];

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
      penalty_goal: 0,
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

  // Builds the same scorecard PNG that "حفظ كصورة" downloads, as a File so it can
  // also be handed to the phone's share sheet (WhatsApp).
  const buildScorecard = async (): Promise<{ dataUrl: string; fileName: string } | null> => {
    if (players.length === 0) return null;

    try {
      const tempContainer = document.createElement("div");
      tempContainer.id = "temp-capture-container";
      tempContainer.style.position = "fixed";
      tempContainer.style.left = "0";
      tempContainer.style.top = "0";
      tempContainer.style.zIndex = "-999999";
      tempContainer.style.opacity = "0";
      tempContainer.style.pointerEvents = "none";
      tempContainer.style.width = "1080px";
      tempContainer.style.backgroundColor = "#FFFFFF";
      tempContainer.style.color = "#0F172A";
      tempContainer.style.fontFamily = "'Thmanyah Sans', 'Cairo', system-ui, sans-serif";
      tempContainer.style.padding = "36px";
      tempContainer.style.borderRadius = "24px";
      tempContainer.style.border = "2px solid #E2E8F0";
      tempContainer.style.direction = "rtl";

      const todayString = new Date().toLocaleDateString("ar-EG", {
        weekday: "long",
        year: "numeric",
        month: "long",
        day: "numeric",
      });

      const tName = (teamName || "الفريق").trim();
      const statsKeys = [...(Object.keys(statMetadata) as (keyof PlayerStats)[]), "clean_sheet" as const];

      const tableRowsHtml = players
        .map((player, idx) => {
          const rating = calculatePlayerLiveRating(player).toFixed(1);
          const cellsHtml = statsKeys
            .map((statKey) => {
              const val = valueOf(player, statKey);
              const isNeg = metaOf(statKey).isNegative;
              const activeColColor = isNeg ? "#B91C1C" : accentHex;
              const shown = statKey === "clean_sheet" ? csLabel(val) : val;
              return `
                <td style="padding: 12px 6px; border-bottom: 1px solid #F1F5F9; text-align: center; font-family: 'JetBrains Mono', monospace; font-size: 14px; color: ${
                  val > 0 ? activeColColor : "#94A3B8"
                }; font-weight: ${val > 0 ? "800" : "500"};">
                  ${shown}
                </td>
              `;
            })
            .join("");

          return `
            <tr style="background-color: ${idx % 2 === 0 ? "#F8FAFC" : "#FFFFFF"};">
              <td style="padding: 12px 6px; border-bottom: 1px solid #F1F5F9; text-align: center; font-family: 'JetBrains Mono', monospace; font-size: 13px; color: #64748B;">
                ${idx + startIndex}
              </td>
              <td style="padding: 12px 14px; border-bottom: 1px solid #F1F5F9; text-align: right; font-size: 14px; font-weight: 800; color: #0F172A; min-width: 150px;">
                ${player.name}
              </td>
              <td style="padding: 12px 6px; border-bottom: 1px solid #F1F5F9; text-align: center; font-family: 'JetBrains Mono', monospace; font-size: 13px; font-weight: 900; color: #0F172A;">
                ${rating}
              </td>
              ${cellsHtml}
            </tr>
          `;
        })
        .join("");

      const headersHtml = statsKeys
        .map(
          (statKey) => `
          <th style="padding: 14px 6px; border-bottom: 2px solid #CBD5E1; color: #0F172A; font-size: 11px; font-weight: 900; text-align: center;">
            ${metaOf(statKey).ar}
          </th>
        `
        )
        .join("");

      const totalsCellsHtml = statsKeys
        .map((statKey) => {
          const tVal = statKey === "clean_sheet" ? cleanSheetTotal : totals[statKey] || 0;
          return `
            <td style="padding: 14px 6px; text-align: center; font-family: 'JetBrains Mono', monospace; font-size: 15px; color: #FFFFFF; font-weight: 900; background-color: #0F172A;">
              ${statKey === "clean_sheet" ? csLabel(tVal) : tVal}
            </td>
          `;
        })
        .join("");

      tempContainer.innerHTML = `
        <style>
          * { letter-spacing: normal !important; font-family: 'Thmanyah Sans', 'Cairo', sans-serif !important; }
        </style>
        <div style="display: flex; align-items: center; justify-content: space-between; background-color: ${isTeamA ? "#DCFCE7" : "#DBEAFE"}; border: 2px solid ${isTeamA ? "#4ADE80" : "#60A5FA"}; border-radius: 18px; padding: 20px 24px; margin-bottom: 20px;">
          <div>
            <h1 style="font-size: 24px; font-weight: 900; margin: 0; color: #0F172A;">${tName}</h1>
            <p style="font-size: 13px; color: #334155; font-weight: 700; margin: 4px 0 0 0;">راصد · بطاقة إحصائيات الفريق الرسمية</p>
          </div>
          <div style="text-align: left;">
            <div style="font-size: 14px; font-weight: 900; color: ${accentHex};">${totals.goals} أهداف · ${totals.assists} أسيست</div>
            <div style="font-size: 12px; color: #475569; font-weight: 700;">${todayString}</div>
          </div>
        </div>

        <table style="width: 100%; border-collapse: separate; border-spacing: 0; border: 2px solid #E2E8F0; border-radius: 16px; overflow: hidden;">
          <thead>
            <tr style="background-color: #F1F5F9;">
              <th style="padding: 14px 6px; border-bottom: 2px solid #CBD5E1; color: #475569; font-size: 11px; font-weight: 900; width: 46px; text-align: center;">#</th>
              <th style="padding: 14px 14px; border-bottom: 2px solid #CBD5E1; color: #0F172A; font-size: 12px; font-weight: 900; text-align: right;">اللاعب</th>
              <th style="padding: 14px 6px; border-bottom: 2px solid #CBD5E1; color: #0F172A; font-size: 11px; font-weight: 900; text-align: center;">التقييم</th>
              ${headersHtml}
            </tr>
          </thead>
          <tbody>
            ${tableRowsHtml}
            <tr style="font-weight: 900; background-color: #0F172A; color: #FFFFFF;">
              <td style="padding: 14px 6px; text-align: center; font-family: monospace;">∑</td>
              <td style="padding: 14px 14px; text-align: right; font-size: 13px; font-weight: 900;" colspan="2">إجمالي الفريق</td>
              ${totalsCellsHtml}
            </tr>
          </tbody>
        </table>
      `;

      document.body.appendChild(tempContainer);
      await new Promise((resolve) => setTimeout(resolve, 180));

      const imgData = await toPng(tempContainer, {
        backgroundColor: "#FFFFFF",
        width: 1080,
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

      const normalizedTeam = tName.replace(/[\/\\?%*:|"<>\s]/g, "_");
      const todayNumString = new Date().toLocaleDateString("en-US").replace(/\//g, "-");
      return { dataUrl: imgData, fileName: `Scorecard_${normalizedTeam}_${todayNumString}.png` };
    } catch (err) {
      console.error("Failed to generate scorecard image:", err);
      return null;
    }
  };

  const saveScorecardFile = (dataUrl: string, fileName: string) => {
    const link = document.createElement("a");
    link.download = fileName;
    link.href = dataUrl;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleDownloadImage = async () => {
    setIsImageExporting(true);
    try {
      const out = await buildScorecard();
      if (out) saveScorecardFile(out.dataUrl, out.fileName);
    } finally {
      setIsImageExporting(false);
    }
  };

  const WHATSAPP_NUMBER = "201111780618";

  const handleShareWhatsApp = async () => {
    if (players.length === 0 || isSharing) return;
    setIsSharing(true);
    setShareNote("");
    const message = `${(teamName || "الفريق").trim()} — إحصائيات الماتش من راصد`;
    try {
      const out = await buildScorecard();
      if (!out) return;
      const blob = await (await fetch(out.dataUrl)).blob();
      const file = new File([blob], out.fileName, { type: "image/png" });
      const nav: any = typeof navigator !== "undefined" ? navigator : null;

      if (nav?.canShare && nav?.share && nav.canShare({ files: [file] })) {
        try {
          await nav.share({ files: [file], text: message, title: message });
          setShareNote("تم فتح المشاركة");
          return;
        } catch (err: any) {
          // The user closed the share sheet: nothing else to do.
          if (err && err.name === "AbortError") return;
        }
      }

      // Fallback: download the image and open the WhatsApp chat with a ready message.
      saveScorecardFile(out.dataUrl, out.fileName);
      window.open(`https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`, "_blank", "noopener");
      setShareNote("الصورة اتحفظت — ابعتها في واتس");
    } catch (err) {
      console.error("Failed to share scorecard:", err);
      setShareNote("تعذر الإرسال — جرّب حفظ الصورة");
    } finally {
      setIsSharing(false);
      setTimeout(() => setShareNote(""), 4000);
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
      "جون من ضربة جزاء",
      "شباك نظيفة",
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
      p.stats.penalty_goal || 0,
      csLabel(cleanSheetValues[p.id] || 0),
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
      teamTotals.penalty_goal,
      csLabel(cleanSheetTotal),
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
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto sm:shrink-0">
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

            <button
              type="button"
              onClick={handleShareWhatsApp}
              disabled={isSharing}
              className="min-h-[38px] flex items-center gap-1.5 bg-[#25D366] hover:bg-[#1EBE5A] disabled:bg-slate-300 text-white font-black text-xs px-3.5 py-1.5 rounded-xl transition-colors cursor-pointer"
              id="share-whatsapp-btn"
            >
              <Send className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">{isSharing ? "جاري التجهيز..." : "ابعته على الواتس"}</span>
              <span className="sm:hidden">{isSharing ? "..." : "واتس"}</span>
            </button>
          </div>
        )}

        {shareNote && (
          <p className="w-full text-[11px] font-bold text-slate-500 mt-1">{shareNote}</p>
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

                      {/* شباك نظيفة: مقروءة بس، مفيش أزرار */}
                      {(() => {
                        const csVal = cleanSheetValues[player.id] || 0;
                        return (
                          <div
                            className={`rounded-xl border px-1 pt-1 pb-1.5 ${
                              csVal > 0
                                ? isTeamA
                                  ? "bg-[#DCFCE7]/70 border-[#4ADE80]/70"
                                  : "bg-[#DBEAFE]/70 border-[#60A5FA]/70"
                                : "bg-white border-slate-200"
                            }`}
                            id={`player-clean-sheet-${player.id}`}
                          >
                            <div className="text-center text-[10px] font-black leading-tight mb-1 text-slate-700">
                              {cleanSheetMeta.ar}
                            </div>
                            <div className="flex items-center justify-center h-7">
                              <span
                                className={`text-center font-black text-[11px] ${
                                  csVal > 0 ? accentTextClass : "text-slate-400"
                                }`}
                              >
                                {csLabel(csVal)}
                              </span>
                            </div>
                          </div>
                        );
                      })()}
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
                <th className="py-3 px-2 border-l border-slate-200 font-black text-slate-800" id="clean-sheet-header">
                  <span className="block font-black text-[11px]">{cleanSheetMeta.ar}</span>
                  <span className="block text-[9px] font-mono text-slate-400 mt-0.5">
                    {cleanSheetMeta.abbrev}
                  </span>
                </th>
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

                    {/* شباك نظيفة: مقروءة بس، بتتحسب أوتوماتيك */}
                    {(() => {
                      const csVal = cleanSheetValues[player.id] || 0;
                      return (
                        <td
                          className={`py-2 px-1 border-l border-slate-100 text-center ${
                            csVal > 0 ? accentSoftBg : ""
                          }`}
                          id={`clean-sheet-cell-${player.id}`}
                        >
                          <div className="flex items-center justify-center h-7">
                            <span
                              className={`text-center font-black text-[11px] ${
                                csVal > 0 ? accentTextClass : "text-slate-400"
                              }`}
                            >
                              {csLabel(csVal)}
                            </span>
                          </div>
                        </td>
                      );
                    })()}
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
                <td
                  className={`py-3 px-2 border-l border-white/10 text-center font-mono text-xs font-black ${
                    cleanSheetTotal > 0
                      ? isTeamA
                        ? "text-[#4ADE80]"
                        : "text-[#93C5FD]"
                      : "text-slate-400"
                  }`}
                >
                  {csLabel(cleanSheetTotal)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        </>
      )}
    </div>
  );
}
