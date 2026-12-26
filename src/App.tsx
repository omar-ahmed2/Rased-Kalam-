import React, { useState, useEffect, useRef } from "react";
import {
  Trophy,
  Users,
  Play,
  Pause,
  RotateCcw,
  Trash2,
  Plus,
  Calendar,
  ArrowRight,
  UserPlus,
  TrendingUp,
  Activity,
  Volume2,
  Award,
  CheckCircle,
  AlertCircle,
  Loader2,
  RefreshCw,
  History,
  Shield,
  Zap,
  Upload,
  Download,
  FileImage,
  Image as ImageIcon,
  Mic,
  X,
  Check,
  Wifi,
  WifiOff,
  Star,
  Shuffle,
  VolumeX,
  Flame,
  Lightbulb,
  AlertTriangle,
  Sparkles,
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { toPng } from "html-to-image";
import {
  Player,
  PlayerStats,
  MatchEvent,
  initialStats,
  MatchHistoryItem,
  MatchInsightsReport,
} from "./types";
import AudioRecorder from "./components/AudioRecorder";
import PlayersLeaderboardView from "./components/PlayersLeaderboardView";
import SquadsBuilderView from "./components/SquadsBuilderView";
import MatchHistoryView from "./components/MatchHistoryView";
import StatsTable from "./components/StatsTable";
import { PWAInstallButton } from "./components/PWAInstallButton";
import {
  localGenerateMatchInsightsDual,
  stripMarkdownStars,
} from "./utils/localProcessor";
import { calculateMatchMomentum } from "./utils/momentum";
import { getRatingColorClass, calculatePlayerLiveRating } from "./utils/playerRatings";
import {
  isSoundEnabled,
  setSoundEnabled,
  playWhistle,
  playGoalHorn,
} from "./utils/soundEffects";
import {
  safeStorageGet,
  safeStorageGetString,
  safeStorageSet,
  safeStorageRemove,
} from "./utils/safeStorage";
import heroStadiumImg from "./assets/images/hero_stadium_backdrop_1795375016369.jpg";
import grillStudioImg from "./assets/images/grill_studio_card_1795375017296.jpg";
import mvpTrophyImg from "./assets/images/mvp_trophy_badge_1795375017279.jpg";
import bentoPitchImg from "./assets/images/bento_pitch_card_1795375017077.jpg";

const INITIAL_DEMO_PLAYERS_A = [
  "محمد صلاح",
  "عمر مرموش",
  "مصطفى محمد",
  "تريزيجيه",
  "محمد النني",
  "إمام عاشور",
  "أحمد سيد زيزو",
];
const INITIAL_DEMO_PLAYERS_B = [
  "ساديو ماني",
  "رياض محرز",
  "أشرف حكيمي",
  "ياسين بونو",
  "سفيان أمرابط",
  "حكيم زياش",
  "بغداد بونجاح",
];

const renderMarkdownLines = (text: string) => {
  if (!text) {
    return <p className="text-slate-500 italic text-sm">لا يوجد محتوى متوفر حالياً لهذه الفقرة.</p>;
  }
  return text.split("\n").map((line, i) => {
    const trimmed = line.trim();
    if (!trimmed) return <div key={i} className="h-1.5" />;
    if (trimmed.startsWith("###")) {
      return (
        <h4 key={i} className="text-sm sm:text-base font-black text-[#15803D] mt-3 mb-1">
          {stripMarkdownStars(trimmed)}
        </h4>
      );
    }
    if (trimmed.startsWith("##")) {
      return (
        <h3
          key={i}
          className="text-base sm:text-lg font-black text-slate-900 mt-4 mb-2 pb-1.5 border-b-2 border-slate-100"
        >
          {stripMarkdownStars(trimmed)}
        </h3>
      );
    }
    if (trimmed.startsWith("**")) {
      return (
        <p key={i} className="font-black text-[#15803D] my-1 text-sm">
          {stripMarkdownStars(trimmed)}
        </p>
      );
    }
    if (trimmed.startsWith("-") || trimmed.startsWith("•")) {
      return (
        <li
          key={i}
          className="list-none pr-4 relative before:content-['•'] before:absolute before:right-0 before:text-[#16A34A] before:font-black my-1 text-slate-800 font-bold text-sm leading-relaxed"
        >
          {stripMarkdownStars(trimmed.replace(/^[-•]\s*/, ""))}
        </li>
      );
    }
    return (
      <p key={i} className="text-slate-800 font-medium my-1 text-sm leading-relaxed">
        {stripMarkdownStars(trimmed)}
      </p>
    );
  });
};

const normalizeInsightsReport = (
  raw: MatchInsightsReport | string | null | undefined,
  tA: string,
  pA: Player[],
  tB: string,
  pB: Player[],
  evs: MatchEvent[]
): MatchInsightsReport | null => {
  if (!raw) return null;
  const fallback = localGenerateMatchInsightsDual(tA, pA, tB, pB, evs);

  if (typeof raw === "string") {
    return {
      ...fallback,
      matchSummary: stripMarkdownStars(raw) || fallback.matchSummary,
    };
  }

  return {
    matchSummary: stripMarkdownStars(raw.matchSummary || "") || fallback.matchSummary,
    grillRoast:
      Array.isArray(raw.grillRoast) && raw.grillRoast.length > 0
        ? raw.grillRoast.map((r) => stripMarkdownStars(r)).filter(Boolean)
        : fallback.grillRoast,
    insightsA: stripMarkdownStars(raw.insightsA || "") || fallback.insightsA,
    insightsB: stripMarkdownStars(raw.insightsB || "") || fallback.insightsB,
    adviceA: raw.adviceA
      ? {
          headline: stripMarkdownStars(raw.adviceA.headline),
          strength: stripMarkdownStars(raw.adviceA.strength),
          weakness: stripMarkdownStars(raw.adviceA.weakness),
          tip: stripMarkdownStars(raw.adviceA.tip),
        }
      : fallback.adviceA,
    adviceB: raw.adviceB
      ? {
          headline: stripMarkdownStars(raw.adviceB.headline),
          strength: stripMarkdownStars(raw.adviceB.strength),
          weakness: stripMarkdownStars(raw.adviceB.weakness),
          tip: stripMarkdownStars(raw.adviceB.tip),
        }
      : fallback.adviceB,
    overallMvpName: stripMarkdownStars(raw.overallMvpName || "") || fallback.overallMvpName,
    overallMvpReason: stripMarkdownStars(raw.overallMvpReason || "") || fallback.overallMvpReason,
    overallMvpTeam: stripMarkdownStars(raw.overallMvpTeam || "") || fallback.overallMvpTeam,
  };
};


interface OfflineQueueItem {
  id: string;
  timestamp: string;
  matchTimeInSeconds: number;
  type: "audio" | "text";
  textData?: string;
  audioBase64?: string;
  mimeType?: string;
  recordedAt: string;
}

interface ToastNotice {
  type: "success" | "error" | "info";
  text: string;
}

export default function App() {
  const [teamNameA, setTeamNameA] = useState(
    () =>
      safeStorageGetString("kawera_team_name_a", "") ||
      safeStorageGetString("kawera_team_name", "شياطين الجزيرة")
  );
  const [teamNameB, setTeamNameB] = useState(() =>
    safeStorageGetString("kawera_team_name_b", "عمالقة الهضاب")
  );

  // شكل الماتش: فريق واحد (تركيز على فريقك) أو فريقين. وعدد اللاعبين اختياري (٥–٧).
  // Bumped on every new match so the capture log starts empty.
  const [captureLogResetSignal, setCaptureLogResetSignal] = useState(0);

  const [matchMode, setMatchMode] = useState<"single" | "dual">(() =>
    safeStorageGetString("kawera_match_mode", "dual") === "single" ? "single" : "dual"
  );
  const [teamSize, setTeamSize] = useState<number>(() => {
    const v = parseInt(safeStorageGetString("kawera_team_size", "7"), 10);
    return v === 5 || v === 6 || v === 7 ? v : 7;
  });

  const [playersA, setPlayersA] = useState<Player[]>(() => {
    const a = safeStorageGet<Player[]>("kawera_players_a", []);
    if (Array.isArray(a) && a.length > 0) return a;
    const legacy = safeStorageGet<Player[]>("kawera_players", []);
    return Array.isArray(legacy) ? legacy : [];
  });
  const [playersB, setPlayersB] = useState<Player[]>(() => {
    const b = safeStorageGet<Player[]>("kawera_players_b", []);
    return Array.isArray(b) ? b : [];
  });

  // True while the lineup on the pitch is exactly the ready-made demo lineup.
  // Only then does the recorder show the full player-by-player sample list;
  // a real lineup keeps the plain three hints.
  const demoLineupActive = (() => {
    const names = [...playersA, ...playersB].map((p) => p.name);
    if (names.length === 0) return false;
    const allowed = new Set<string>([...INITIAL_DEMO_PLAYERS_A, ...INITIAL_DEMO_PLAYERS_B]);
    return names.every((name) => allowed.has(name));
  })();

  const [currentTab, setCurrentTab] = useState<"match" | "leaders" | "squads" | "history">("match");

  const [newPlayerNameA, setNewPlayerNameA] = useState("");
  const [newPlayerNameB, setNewPlayerNameB] = useState("");
  const [activeFeedTab, setActiveFeedTab] = useState<"feed" | "momentum" | "highlights" | "mvp">("feed");

  const [statsCollapseSignal, setStatsCollapseSignal] = useState(0);
  const [matchStatus, setMatchStatus] = useState<"setup" | "active" | "finished">(() => {
    const val = safeStorageGetString("kawera_match_status", "setup");
    return val === "active" || val === "finished" ? val : "setup";
  });
  const [events, setEvents] = useState<MatchEvent[]>(() => {
    const ev = safeStorageGet<MatchEvent[]>("kawera_events", []);
    return Array.isArray(ev) ? ev : [];
  });

  const [matchTime, setMatchTime] = useState(() => {
    const raw = safeStorageGetString("kawera_match_time", "0");
    const n = parseInt(raw, 10);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  });
  const [isTimerRunning, setIsTimerRunning] = useState(() => {
    const running = safeStorageGetString("kawera_timer_running", "false") === "true";
    const status = safeStorageGetString("kawera_match_status", "setup");
    return running && status === "active";
  });
  const timerIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const [aiInsights, setAiInsights] = useState<MatchInsightsReport | string | null>(() =>
    safeStorageGet("kawera_ai_insights", null)
  );

  const [isGeneratingInsights, setIsGeneratingInsights] = useState(false);
  const [insightsError, setInsightsError] = useState<string | null>(null);
  const [activeInsightTab, setActiveInsightTab] = useState<
    "grill" | "summary" | "coachA" | "coachB" | "mvp"
  >("grill");
  const [soundEnabled, setSoundEnabledState] = useState<boolean>(() => isSoundEnabled());

  const toggleSound = () => {
    setSoundEnabledState((prev) => {
      const next = !prev;
      setSoundEnabled(next);
      return next;
    });
  };

  const [matchHistory, setMatchHistory] = useState<MatchHistoryItem[]>(() => {
    const list = safeStorageGet<MatchHistoryItem[]>("kawera_match_history", []);
    return Array.isArray(list) ? list : [];
  });
  const [viewingHistoryInsights, setViewingHistoryInsights] = useState<MatchHistoryItem | null>(null);
  const [historyModalTab, setHistoryModalTab] = useState<
    "insights" | "events" | "ratings" | "momentum" | "uploads"
  >("insights");

  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== "undefined" ? navigator.onLine : true));
  const [offlineQueue, setOfflineQueue] = useState<OfflineQueueItem[]>(() => {
    const q = safeStorageGet<OfflineQueueItem[]>("kawera_offline_queue", []);
    return Array.isArray(q) ? q : [];
  });
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  // Non-blocking UI feedback & inline confirmation states (ZERO alert() / confirm())
  const [toast, setToast] = useState<ToastNotice | null>(null);
  const toastTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [confirmingDeleteEventId, setConfirmingDeleteEventId] = useState<string | null>(null);
  const [confirmingDeleteFileKey, setConfirmingDeleteFileKey] = useState<string | null>(null);
  const [confirmingRestartQueueMode, setConfirmingRestartQueueMode] = useState<"keep" | "fresh" | null>(null);
  const [isExportingImage, setIsExportingImage] = useState(false);

  const showToast = (type: ToastNotice["type"], text: string) => {
    setToast({ type, text });
    if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    toastTimeoutRef.current = setTimeout(() => {
      setToast(null);
    }, 4500);
  };

  useEffect(() => {
    return () => {
      if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    };
  }, []);

  // Safe localStorage persistence effects

  useEffect(() => {
    safeStorageSet("kawera_team_name_a", teamNameA);
  }, [teamNameA]);

  useEffect(() => {
    safeStorageSet("kawera_team_name_b", teamNameB);
  }, [teamNameB]);

  useEffect(() => {
    safeStorageSet("kawera_match_mode", matchMode);
  }, [matchMode]);

  useEffect(() => {
    safeStorageSet("kawera_team_size", String(teamSize));
  }, [teamSize]);

  useEffect(() => {
    safeStorageSet("kawera_players_a", playersA);
  }, [playersA]);

  useEffect(() => {
    safeStorageSet("kawera_players_b", playersB);
  }, [playersB]);

  useEffect(() => {
    safeStorageSet("kawera_match_status", matchStatus);
  }, [matchStatus]);

  useEffect(() => {
    safeStorageSet("kawera_events", events);
  }, [events]);

  useEffect(() => {
    safeStorageSet("kawera_match_time", matchTime.toString());
  }, [matchTime]);

  useEffect(() => {
    safeStorageSet("kawera_timer_running", isTimerRunning.toString());
  }, [isTimerRunning]);

  useEffect(() => {
    if (aiInsights) {
      safeStorageSet("kawera_ai_insights", aiInsights);
    } else {
      safeStorageRemove("kawera_ai_insights");
    }
  }, [aiInsights]);

  useEffect(() => {
    safeStorageSet("kawera_offline_queue", offlineQueue);
  }, [offlineQueue]);

  useEffect(() => {
    safeStorageSet("kawera_match_history", matchHistory);
  }, [matchHistory]);

  // Online connection monitor
  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  const formatTime = (secs: number) => {
    const safe = Math.max(0, Number(secs) || 0);
    const min = Math.floor(safe / 60);
    const sec = safe % 60;
    return `${min.toString().padStart(2, "0")}:${sec.toString().padStart(2, "0")}`;
  };

  // Timer interval
  useEffect(() => {
    if (isTimerRunning && matchStatus === "active") {
      timerIntervalRef.current = setInterval(() => {
        setMatchTime((prev) => prev + 1);
      }, 1000);
    } else if (timerIntervalRef.current) {
      clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    return () => {
      if (timerIntervalRef.current) {
        clearInterval(timerIntervalRef.current);
        timerIntervalRef.current = null;
      }
    };
  }, [isTimerRunning, matchStatus]);

  const handleQueueEvent = (
    type: "audio" | "text",
    data: { text?: string; audioBase64?: string; mimeType?: string }
  ) => {
    const itemId = `offline-${Date.now()}`;
    const stamp = formatTime(matchTime);

    const placeholderEvent: MatchEvent = {
      id: `placeholder-${itemId}`,
      timestamp: stamp,
      transcription: data.text || "مقطع صوتي محفوظ بدون إنترنت (بانتظار المزامنة)",
      explanation: data.text
        ? `معلق للمزامنة: "${data.text}"`
        : "لقطة صوتية محفوظة محلياً وبانتظار توفر الشبكة",
      updates: [],
    };

    setEvents((prev) => [placeholderEvent, ...prev]);

    const newItem: OfflineQueueItem = {
      id: itemId,
      timestamp: stamp,
      matchTimeInSeconds: matchTime,
      type,
      textData: data.text,
      audioBase64: data.audioBase64,
      mimeType: data.mimeType,
      recordedAt: new Date().toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" }),
    };

    setOfflineQueue((prev) => [...prev, newItem]);
    showToast("info", "تم حفظ الحدث محلياً وسيُرفع تلقائياً عند توفر الاتصال.");
  };

  const triggerAutomaticSync = async (forceQueue?: OfflineQueueItem[]) => {
    const queueToProcess = forceQueue || offlineQueue;
    if (queueToProcess.length === 0 || isSyncing) return;

    setIsSyncing(true);
    setSyncError(null);
    const successfullySyncedIds: string[] = [];
    const currentPlayers = [...playersA, ...playersB];
    let latestPlayersA = playersA;
    let latestPlayersB = playersB;

    for (const item of queueToProcess) {
      try {
        let result: any;
        if (item.type === "text" && item.textData) {
          let backendSuccess = false;
          try {
            if (isOnline) {
              const controller = new AbortController();
              const tid = setTimeout(() => controller.abort(), 60000);
              const response = await fetch("/api/process-text", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  text: item.textData,
                  players: currentPlayers.map((p) => p.name),
                }),
                signal: controller.signal,
              });
              clearTimeout(tid);
              if (response.ok) {
                result = await response.json();
                backendSuccess = true;
              }
            }
          } catch (e) {
            console.warn("Synced text backend call failed:", e);
          }
          if (!backendSuccess) {
            // Pure AI: no local parser. The sentence stays in the queue and is retried
            // when the AI can answer, instead of recording a guessed event.
            throw new Error("تعذر الوصول للتحليل — الحدث لسه في القائمة وهيترفع لما الاتصال يرجع");
          }
        } else if (item.type === "audio" && item.audioBase64) {
          // Voice is transcribed on the device now (Web Speech API), so queued
          // audio clips are legacy entries: ask the user to retype or re-record.
          result = {
            transcription: "تسجيل صوتي قديم في قائمة الانتظار",
            success: false,
            unmatchedName: "الصوت بيتحول لنص على الجهاز — أعد تسجيل الحدث أو اكتبه",
            events: [],
          };
        } else {
          result = {
            transcription: "بيانات غير مكتملة",
            success: false,
            unmatchedName: "بيانات غير صالحة",
            events: [],
          };
        }

        const stamp = item.timestamp;

        if (result.success && Array.isArray(result.events) && result.events.length > 0) {
          const { updates: matchEventUpdates, nextA, nextB } = computeTeamSyncedUpdates(
            result.events,
            latestPlayersA,
            latestPlayersB
          );
          latestPlayersA = nextA;
          latestPlayersB = nextB;
          setPlayersA(nextA);
          setPlayersB(nextB);

          const combinedExplanation = result.events.map((e: any) => e.explanation).join(" و ");
          setEvents((prevEvents) => {
            const hasPlaceholder = prevEvents.some((ev) => ev.id === `placeholder-${item.id}`);
            if (hasPlaceholder) {
              return prevEvents.map((ev) =>
                ev.id === `placeholder-${item.id}`
                  ? {
                      id: `event-${Date.now()}-${item.id}`,
                      timestamp: stamp,
                      transcription: result.transcription,
                      explanation: combinedExplanation,
                      updates: matchEventUpdates,
                    }
                  : ev
              );
            }
            return [
              {
                id: `event-${Date.now()}-${item.id}`,
                timestamp: stamp,
                transcription: result.transcription,
                explanation: combinedExplanation,
                updates: matchEventUpdates,
              },
              ...prevEvents,
            ];
          });
        } else {
          setEvents((prevEvents) =>
            prevEvents.map((ev) =>
              ev.id === `placeholder-${item.id}`
                ? {
                    id: `event-${Date.now()}-${item.id}`,
                    timestamp: stamp,
                    transcription: result.transcription || item.textData || "صوت مسجل",
                    explanation: result.unmatchedName
                      ? `تم رصد "${result.unmatchedName}" ولم يطابق أي لاعب في القائمة.`
                      : "لم يتم استخراج حدث إحصائي واضح من التسجيل.",
                    updates: [],
                  }
                : ev
            )
          );
        }

        successfullySyncedIds.push(item.id);
      } catch (err: any) {
        console.error("Error syncing item:", item.id, err);
        setSyncError(`فشل مزامنة الحدث المعلق: ${err?.message || "خطأ غير متوقع"}`);
        break;
      }
    }

    if (successfullySyncedIds.length > 0) {
      setOfflineQueue((prev) => prev.filter((item) => !successfullySyncedIds.includes(item.id)));
      showToast("success", `تمت مزامنة ${successfullySyncedIds.length} حدث بنجاح.`);
    }
    setIsSyncing(false);
  };

  useEffect(() => {
    if (isOnline && offlineQueue.length > 0 && !isSyncing) {
      triggerAutomaticSync();
    }
  }, [isOnline, offlineQueue.length]);

  const handleLoadDemoPlayers = () => {
    const demoArrayA: Player[] = INITIAL_DEMO_PLAYERS_A.slice(0, teamSize).map((name, i) => ({
      id: `player-A-${Date.now()}-${i}`,
      name,
      stats: initialStats(),
    }));
    const demoArrayB: Player[] = (matchMode === "single" ? [] : INITIAL_DEMO_PLAYERS_B.slice(0, teamSize)).map(
      (name, i) => ({
        id: `player-B-${Date.now()}-${i}`,
        name,
        stats: initialStats(),
      })
    );
    setPlayersA(demoArrayA);
    setPlayersB(demoArrayB);
    showToast(
      "success",
      matchMode === "single" ? "تم تحميل تشكيلة فريقك الجاهزة." : "تم تحميل تشكيلة الفريقين الجاهزة بنجاح."
    );
  };

  const handleStartMatch = () => {
    const single = matchMode === "single";
    if (!teamNameA.trim()) {
      showToast("error", "اكتب اسم الفريق الأول الأول.");
      return;
    }
    if (!single && !teamNameB.trim()) {
      showToast("error", "يرجى إدخال اسم الفريق الأول والفريق الثاني أولاً.");
      return;
    }
    if (single && !teamNameB.trim()) {
      setTeamNameB("الخصم");
    }
    if (single ? playersA.length === 0 : playersA.length === 0 && playersB.length === 0) {
      showToast("error", "يرجى إضافة لاعب واحد على الأقل أو استخدام التشكيلة الجاهزة.");
      return;
    }
    if (!single && playersB.length === 0) {
      showToast("error", "في ماتش الفريقين لازم تضيف لاعبين للفريق التاني، أو حوّل لماتش فريق واحد.");
      return;
    }
    playWhistle();
    setCaptureLogResetSignal((n) => n + 1);
    setMatchStatus("active");
    setMatchTime(0);
    setIsTimerRunning(true);
    setEvents([]);
  };

  const handleAddPlayer = (teamId: "A" | "B", nameInputValue: string) => {
    const cleaned = nameInputValue.trim();
    if (!cleaned) return;

    const currentCount = teamId === "A" ? playersA.length : playersB.length;
    if (currentCount >= teamSize) {
      showToast(
        "error",
        `الحد ${teamSize} لاعبين للفريق. غيّر العدد من اختيار عدد اللاعبين فوق لو محتاج.`
      );
      return;
    }

    const allPlayersCombined = [...playersA, ...playersB];
    if (allPlayersCombined.some((p) => p.name.trim() === cleaned)) {
      showToast("error", `اللاعب "${cleaned}" مضاف بالفعل في أحد الفريقين.`);
      return;
    }

    const newPlayer: Player = {
      id: `player-${teamId}-${Date.now()}`,
      name: cleaned,
      stats: initialStats(),
    };

    if (teamId === "A") {
      setPlayersA((prev) => [...prev, newPlayer]);
      setNewPlayerNameA("");
    } else {
      setPlayersB((prev) => [...prev, newPlayer]);
      setNewPlayerNameB("");
    }
  };

  const handleDeletePlayer = (teamId: "A" | "B", id: string) => {
    if (teamId === "A") {
      setPlayersA((prev) => prev.filter((p) => p.id !== id));
    } else {
      setPlayersB((prev) => prev.filter((p) => p.id !== id));
    }
  };

  const computeTeamSyncedUpdates = (
    aiEvents: any[],
    rosterA: Player[],
    rosterB: Player[]
  ) => {
    const matchEventUpdates: MatchEvent["updates"] = [];
    let concededForA = 0;
    let concededForB = 0;
    const explicitConcededByPlayerId: Record<string, number> = {};

    aiEvents.forEach((evt) => {
      const pA = rosterA.find((p) => p.name === evt.player);
      const pB = rosterB.find((p) => p.name === evt.player);
      const p = pA || pB;
      if (!p) return;

      const statKey = evt.stat as keyof PlayerStats;
      const changeVal = Number(evt.change) || 0;
      const teamSide: "A" | "B" = pA ? "A" : "B";

      matchEventUpdates.push({
        playerId: p.id,
        playerName: p.name,
        stat: statKey,
        change: changeVal,
        team: teamSide,
      });

      if (statKey === "goals" || statKey === "penalty_goal") {
        if (teamSide === "A") concededForB += changeVal;
        else concededForA += changeVal;
      } else if (statKey === "own_goal") {
        if (teamSide === "A") concededForA += changeVal;
        else concededForB += changeVal;
      } else if (statKey === "goal_cons") {
        explicitConcededByPlayerId[p.id] =
          (explicitConcededByPlayerId[p.id] || 0) + changeVal;
      }
    });

    if (concededForA !== 0) {
      rosterA.forEach((p) => {
        const extra = concededForA - (explicitConcededByPlayerId[p.id] || 0);
        if (extra > 0) {
          matchEventUpdates.push({
            playerId: p.id,
            playerName: p.name,
            stat: "goal_cons",
            change: extra,
            team: "A",
            isTeamConcedeSync: true,
          });
        }
      });
    }

    if (concededForB !== 0) {
      rosterB.forEach((p) => {
        const extra = concededForB - (explicitConcededByPlayerId[p.id] || 0);
        if (extra > 0) {
          matchEventUpdates.push({
            playerId: p.id,
            playerName: p.name,
            stat: "goal_cons",
            change: extra,
            team: "B",
            isTeamConcedeSync: true,
          });
        }
      });
    }

    const applyUpdatesToRoster = (roster: Player[]) =>
      roster.map((p) => {
        const playerUpds = matchEventUpdates.filter((u) => u.playerId === p.id);
        if (playerUpds.length === 0) return p;
        const newStats = { ...p.stats };
        playerUpds.forEach((u) => {
          newStats[u.stat] = Math.max(0, (newStats[u.stat] || 0) + u.change);
        });
        return { ...p, stats: newStats };
      });

    return {
      updates: matchEventUpdates,
      nextA: applyUpdatesToRoster(rosterA),
      nextB: applyUpdatesToRoster(rosterB),
    };
  };

  // Undo the events a logged sentence produced (from the capture log in the recorder).
  const handleUndoCaptureEvents = (events: Array<{ player: string; stat: string; change: number }>) => {
    (events || []).forEach((ev) => {
      const target =
        playersA.find((p) => p.name === ev.player) || playersB.find((p) => p.name === ev.player);
      if (!target) return;
      handleUpdateStat(target.id, ev.stat as keyof PlayerStats, -(ev.change || 1));
    });
  };

  const handleUpdateStat = (playerId: string, stat: keyof PlayerStats, change: number) => {
    const inA = playersA.some((p) => p.id === playerId);
    const targetRoster = inA ? playersA : playersB;
    const targetPlayer = targetRoster.find((p) => p.id === playerId);
    if (!targetPlayer) return;

    const oldVal = targetPlayer.stats[stat] || 0;
    const newVal = Math.max(0, oldVal + change);
    const actualDelta = newVal - oldVal;

    const updateOwnRoster = (prev: Player[]) =>
      prev.map((p) => {
        const nextStats = { ...p.stats };
        if (p.id === playerId) {
          nextStats[stat] = newVal;
          // جون من ضربة جزاء هو جون واحد: بيتحسب في عمود الجزاء وفي الأهداف كمان، مرة واحدة.
          if (stat === "penalty_goal" && actualDelta !== 0) {
            nextStats.goals = Math.max(0, (nextStats.goals || 0) + actualDelta);
          }
        }
        if (stat === "own_goal" && actualDelta !== 0) {
          nextStats.goal_cons = Math.max(0, (nextStats.goal_cons || 0) + actualDelta);
        }
        return p.id === playerId || (stat === "own_goal" && actualDelta !== 0)
          ? { ...p, stats: nextStats }
          : p;
      });

    const updateOppositeRoster = (prev: Player[]) => {
      if ((stat !== "goals" && stat !== "penalty_goal") || actualDelta === 0) return prev;
      return prev.map((p) => ({
        ...p,
        stats: {
          ...p.stats,
          goal_cons: Math.max(0, (p.stats.goal_cons || 0) + actualDelta),
        },
      }));
    };

    if (inA) {
      setPlayersA(updateOwnRoster);
      if ((stat === "goals" || stat === "penalty_goal") && actualDelta !== 0) {
        setPlayersB(updateOppositeRoster);
      }
    } else {
      setPlayersB(updateOwnRoster);
      if ((stat === "goals" || stat === "penalty_goal") && actualDelta !== 0) {
        setPlayersA(updateOppositeRoster);
      }
    }
  };

  const handleEventsProcessed = (
    aiEvents: any[],
    transcription: string,
    unmatchedName?: string,
    success?: boolean
  ) => {
    const stamp = formatTime(matchTime);

    if (success && Array.isArray(aiEvents) && aiEvents.length > 0) {
      const { updates: matchEventUpdates, nextA, nextB } = computeTeamSyncedUpdates(
        aiEvents,
        playersA,
        playersB
      );

      setPlayersA(nextA);
      setPlayersB(nextB);

      if (matchEventUpdates.some((u) => u.stat === "goals" && u.change > 0)) {
        playGoalHorn();
      }

      const combinedExplanation = aiEvents.map((e) => e.explanation).join(" و ");
      const newEvent: MatchEvent = {
        id: `event-${Date.now()}`,
        timestamp: stamp,
        transcription,
        explanation: combinedExplanation,
        updates: matchEventUpdates,
      };
      setEvents((prev) => [newEvent, ...prev]);
    } else {
      const newEvent: MatchEvent = {
        id: `event-${Date.now()}`,
        timestamp: stamp,
        transcription: transcription || "صوت غير واضح",
        explanation: unmatchedName
          ? `تم التعرف على الاسم "${unmatchedName}" ولكنه غير موجود في قائمة اللاعبين.`
          : "لم يتم استخراج حدث إحصائي واضح من التعليق. تأكد من ذكر اسم اللاعب والحدث.",
        updates: [],
        rawText: unmatchedName,
      };
      setEvents((prev) => [newEvent, ...prev]);
    }
  };

  const handleDeleteEvent = (eventId: string) => {
    const targetEvent = events.find((e) => e.id === eventId);
    if (!targetEvent) return;

    const rollbackTeam = (prevPlayers: Player[]) =>
      prevPlayers.map((p) => {
        const matchingUpdates = targetEvent.updates.filter((upd) => upd.playerId === p.id);
        if (matchingUpdates.length === 0) return p;
        const newStats = { ...p.stats };
        matchingUpdates.forEach((upd) => {
          const statKey = upd.stat as keyof PlayerStats;
          newStats[statKey] = Math.max(0, (newStats[statKey] || 0) - upd.change);
        });
        return { ...p, stats: newStats };
      });

    setPlayersA(rollbackTeam);
    setPlayersB(rollbackTeam);
    setEvents((prev) => prev.filter((e) => e.id !== eventId));
    setConfirmingDeleteEventId(null);
    showToast("info", "تم حذف الحدث والتراجع عن نقاطه.");
  };

  const calculateMVP = (): { name: string; score: number; teamName: string } | null => {
    const combined = [
      ...playersA.map((p) => ({ ...p, teamName: teamNameA })),
      ...playersB.map((p) => ({ ...p, teamName: teamNameB })),
    ];
    if (combined.length === 0) return null;

    let bestPlayer = combined[0];
    let highestScore = -999;

    combined.forEach((p) => {
      const s = p.stats;
      const score =
        s.goals * 4 +
        s.assists * 3 +
        s.def_con * 1.5 +
        s.normal_saves * 1.5 +
        s.penalty_saves * 3 -
        s.penalty_miss * 2 -
        s.own_goal * 3 -
        s.goal_cons * 1;

      if (score > highestScore) {
        highestScore = score;
        bestPlayer = p;
      }
    });

    return { name: bestPlayer.name, score: highestScore, teamName: bestPlayer.teamName };
  };

  const mvp = calculateMVP();

  const handleEndMatch = async () => {
    playWhistle();
    setIsTimerRunning(false);
    setMatchStatus("finished");
    setIsGeneratingInsights(true);
    setAiInsights(null);
    setInsightsError(null);
    setActiveInsightTab("grill");

    const scoreA =
      playersA.reduce((sum, p) => sum + p.stats.goals, 0) +
      playersB.reduce((sum, p) => sum + p.stats.own_goal, 0);
    const scoreB =
      playersB.reduce((sum, p) => sum + p.stats.goals, 0) +
      playersA.reduce((sum, p) => sum + p.stats.own_goal, 0);
    const calculatedMvp = calculateMVP();

    const newHistoryItem: MatchHistoryItem = {
      id: "match_" + Date.now(),
      date: new Date().toLocaleDateString("ar-EG", {
        weekday: "long",
        year: "numeric",
        month: "long",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }),
      teamNameA: teamNameA || "شياطين الجزيرة",
      teamNameB: teamNameB || "عمالقة الهضاب",
      scoreA,
      scoreB,
      duration: matchTime,
      mvp: calculatedMvp
        ? { name: calculatedMvp.name, teamName: calculatedMvp.teamName, score: calculatedMvp.score }
        : null,
      playersA: JSON.parse(JSON.stringify(playersA)),
      playersB: JSON.parse(JSON.stringify(playersB)),
      eventsCount: events.length,
      events: JSON.parse(JSON.stringify(events)),
    };

    setMatchHistory((prev) => [newHistoryItem, ...prev]);

    try {
      if (isOnline) {
        const controller = new AbortController();
        const tid = setTimeout(() => controller.abort(), 25000);
        const response = await fetch("/api/generate-insights", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            teamNameA: teamNameA || "شياطين الجزيرة",
            playersA: playersA || [],
            teamNameB: teamNameB || "عمالقة الهضاب",
            playersB: playersB || [],
            events: events.filter((e) => e.updates.length > 0),
          }),
          signal: controller.signal,
        });
        clearTimeout(tid);

        if (response.ok) {
          const data = await response.json();
          if (data && (data.matchSummary || data.insightsA || data.insightsB)) {
            setAiInsights(data);
            setMatchHistory((prev) =>
              prev.map((item) =>
                item.id === newHistoryItem.id ? { ...item, aiInsightsSummary: data } : item
              )
            );
            return;
          }
        }
      }

      const localReport = localGenerateMatchInsightsDual(
        teamNameA || "شياطين الجزيرة",
        playersA || [],
        teamNameB || "عمالقة الهضاب",
        playersB || [],
        events.filter((e) => e.updates.length > 0)
      );
      setAiInsights(localReport);
      setMatchHistory((prev) =>
        prev.map((item) =>
          item.id === newHistoryItem.id ? { ...item, aiInsightsSummary: localReport } : item
        )
      );
    } catch (err) {
      console.warn("Server insights generation failed, falling back to local analyzer:", err);
      try {
        const localReport = localGenerateMatchInsightsDual(
          teamNameA || "شياطين الجزيرة",
          playersA || [],
          teamNameB || "عمالقة الهضاب",
          playersB || [],
          events.filter((e) => e.updates.length > 0)
        );
        setAiInsights(localReport);
        setMatchHistory((prev) =>
          prev.map((item) =>
            item.id === newHistoryItem.id ? { ...item, aiInsightsSummary: localReport } : item
          )
        );
      } catch (fallbackErr) {
        console.error("Fallback insights error:", fallbackErr);
        setInsightsError("تعذر تجهيز التحليل الفني لهذه المباراة.");
      }
    } finally {
      setIsGeneratingInsights(false);
    }
  };

  const handleApplyBalancedSplit = (
    nameA: string,
    listA: string[],
    nameB: string,
    listB: string[]
  ) => {
    setTeamNameA(nameA.trim() || "الفريق الأخضر");
    setTeamNameB(nameB.trim() || "الفريق الأزرق");
    setPlayersA(
      listA.map((name, idx) => ({
        id: `player-A-${Date.now()}-${idx}`,
        name,
        stats: initialStats(),
      }))
    );
    setPlayersB(
      listB.map((name, idx) => ({
        id: `player-B-${Date.now()}-${idx}`,
        name,
        stats: initialStats(),
      }))
    );
    setEvents([]);
    setMatchTime(0);
    setIsTimerRunning(false);
    setAiInsights(null);
    setMatchStatus("setup");
    setCurrentTab("match");
    showToast("success", "تم اعتماد التقسيمة المتوازنة في المباراة بنجاح.");
  };

  const handleLoadSquadToTeam = (
    teamSide: "A" | "B",
    squadName: string,
    playerNames: string[]
  ) => {
    const formatted: Player[] = playerNames.map((name, idx) => ({
      id: `player-${teamSide}-${Date.now()}-${idx}`,
      name,
      stats: initialStats(),
    }));
    if (teamSide === "A") {
      setTeamNameA(squadName);
      setPlayersA(formatted);
    } else {
      setTeamNameB(squadName);
      setPlayersB(formatted);
    }
    setMatchStatus("setup");
    setCurrentTab("match");
    showToast("success", `تم تحميل قائمة "${squadName}" (${formatted.length} لاعب).`);
  };

  // Light Mode offscreen PNG generator for Full Match Report
  const generateCombinedReportOffscreenElement = (item: any): HTMLDivElement => {
    const tempContainer = document.createElement("div");
    tempContainer.id = "temp-capture-combined-container";
    tempContainer.style.position = "fixed";
    tempContainer.style.left = "0";
    tempContainer.style.top = "0";
    tempContainer.style.zIndex = "-999999";
    tempContainer.style.opacity = "0";
    tempContainer.style.pointerEvents = "none";
    tempContainer.style.width = "1024px";
    tempContainer.style.backgroundColor = "#FFFFFF";
    tempContainer.style.color = "#0F172A";
    tempContainer.style.fontFamily = "'Thmanyah Sans', 'Cairo', sans-serif";
    tempContainer.style.padding = "40px";
    tempContainer.style.borderRadius = "20px";
    tempContainer.style.border = "1px solid #E2E8F0";
    tempContainer.style.direction = "rtl";

    const goalsA = item.playersA ? item.playersA.reduce((s: number, p: any) => s + (p.stats?.goals || 0), 0) : 0;
    const goalsB = item.playersB ? item.playersB.reduce((s: number, p: any) => s + (p.stats?.goals || 0), 0) : 0;
    const ownGoalsA = item.playersA ? item.playersA.reduce((s: number, p: any) => s + (p.stats?.own_goal || 0), 0) : 0;
    const ownGoalsB = item.playersB ? item.playersB.reduce((s: number, p: any) => s + (p.stats?.own_goal || 0), 0) : 0;
    const finalScoreA = goalsA + ownGoalsB;
    const finalScoreB = goalsB + ownGoalsA;

    const sumStat = (players: any[] | undefined, key: string) =>
      players ? players.reduce((sum, p) => sum + (p.stats?.[key] || 0), 0) : 0;

    const statRows = [
      { label: "إجمالي الأهداف", a: finalScoreA, b: finalScoreB },
      { label: "التمريرات الحاسمة (أسيست)", a: sumStat(item.playersA, "assists"), b: sumStat(item.playersB, "assists") },
      { label: "الدفاع والافتكاك", a: sumStat(item.playersA, "def_con"), b: sumStat(item.playersB, "def_con") },
      { label: "تصديات الحارس", a: sumStat(item.playersA, "normal_saves"), b: sumStat(item.playersB, "normal_saves") },
      { label: "تصدي ركلات الجزاء", a: sumStat(item.playersA, "penalty_saves"), b: sumStat(item.playersB, "penalty_saves") },
      { label: "ركلات جزاء مهدرة", a: sumStat(item.playersA, "penalty_miss"), b: sumStat(item.playersB, "penalty_miss") },
    ];

    const comparisonHtml = statRows
      .map((row) => {
        const total = row.a + row.b;
        const pctA = total > 0 ? (row.a / total) * 100 : 50;
        const pctB = total > 0 ? (row.b / total) * 100 : 50;
        return `
          <div style="margin-bottom: 12px; direction: rtl;">
            <div style="display: flex; justify-content: space-between; font-size: 13px; font-weight: 800; margin-bottom: 4px;">
              <span style="color: #15803D; font-family: monospace;">${row.a}</span>
              <span style="color: #475569;">${row.label}</span>
              <span style="color: #1D4ED8; font-family: monospace;">${row.b}</span>
            </div>
            <div style="height: 8px; width: 100%; border-radius: 9999px; overflow: hidden; background-color: #F1F5F9; display: flex;">
              <div style="width: ${pctA}%; background-color: #15803D; height: 100%;"></div>
              <div style="width: ${pctB}%; background-color: #1D4ED8; height: 100%;"></div>
            </div>
          </div>
        `;
      })
      .join("");

    const statKeys = ["goals", "assists", "def_con", "normal_saves", "penalty_saves", "penalty_miss", "own_goal", "goal_cons", "penalty_goal"];
    const statHeaderCols = `
      <th style="padding: 10px 4px; border-bottom: 2px solid #E2E8F0; color: #475569; font-size: 11px; font-weight: 800; text-align: center;">الأهداف</th>
      <th style="padding: 10px 4px; border-bottom: 2px solid #E2E8F0; color: #475569; font-size: 11px; font-weight: 800; text-align: center;">أسيست</th>
      <th style="padding: 10px 4px; border-bottom: 2px solid #E2E8F0; color: #475569; font-size: 11px; font-weight: 800; text-align: center;">دفاع</th>
      <th style="padding: 10px 4px; border-bottom: 2px solid #E2E8F0; color: #475569; font-size: 11px; font-weight: 800; text-align: center;">تصدي</th>
      <th style="padding: 10px 4px; border-bottom: 2px solid #E2E8F0; color: #475569; font-size: 11px; font-weight: 800; text-align: center;">صد جزاء</th>
      <th style="padding: 10px 4px; border-bottom: 2px solid #E2E8F0; color: #475569; font-size: 11px; font-weight: 800; text-align: center;">إهدار</th>
      <th style="padding: 10px 4px; border-bottom: 2px solid #E2E8F0; color: #475569; font-size: 11px; font-weight: 800; text-align: center;">عكسي</th>
      <th style="padding: 10px 4px; border-bottom: 2px solid #E2E8F0; color: #475569; font-size: 11px; font-weight: 800; text-align: center;">استقبل</th>
      <th style="padding: 10px 4px; border-bottom: 2px solid #E2E8F0; color: #475569; font-size: 11px; font-weight: 800; text-align: center;">شباك نظيفة</th>
    `;

    // شباك نظيفة أوتوماتيك في التقرير: حارس فريق خلّص الماتش من غير أهداف.
    const reportCleanSheet = (players: any[] | undefined, p: any) => {
      const conceded = (players || []).reduce((m: number, x: any) => Math.max(m, x.stats?.goal_cons || 0), 0);
      const saves = (p?.stats?.normal_saves || 0) + (p?.stats?.penalty_saves || 0);
      return conceded === 0 && saves > 0 ? 1 : 0;
    };
    const reportCleanSheets = (players: any[] | undefined) =>
      (players || []).reduce((n: number, p: any) => n + reportCleanSheet(players, p), 0);

    const makeTableRows = (players: any[] | undefined, startIndex: number, accentHex: string) => {
      if (!players) return "";
      return players
        .map((p, idx) => {
          const csVal = reportCleanSheet(players, p);
          const cells = statKeys
            .map((key) => {
              const val = p.stats?.[key] || 0;
              return `<td style="padding: 10px 4px; border-bottom: 1px solid #F1F5F9; font-family: monospace; font-size: 14px; text-align: center; color: ${val > 0 ? accentHex : "#94A3B8"}; font-weight: ${val > 0 ? "800" : "500"};">${val}</td>`;
            })
            .join("") +
            `<td style="padding: 10px 4px; border-bottom: 1px solid #F1F5F9; font-family: monospace; font-size: 14px; text-align: center; color: ${csVal > 0 ? accentHex : "#94A3B8"}; font-weight: ${csVal > 0 ? "800" : "500"};">${csVal > 0 ? "صح" : "غلط"}</td>`;
          return `
            <tr style="background-color: ${idx % 2 === 0 ? "#F8FAFC" : "#FFFFFF"};">
              <td style="padding: 10px 4px; border-bottom: 1px solid #F1F5F9; text-align: center; color: #64748B; font-size: 12px;">${idx + startIndex}</td>
              <td style="padding: 10px 8px; border-bottom: 1px solid #F1F5F9; text-align: right; font-weight: 700; font-size: 13px; color: #0F172A;">${p.name}</td>
              ${cells}
            </tr>
          `;
        })
        .join("");
    };

    const calcTotals = (players: any[] | undefined) => {
      const tot: any = { goals: 0, assists: 0, def_con: 0, normal_saves: 0, penalty_saves: 0, penalty_miss: 0, own_goal: 0, goal_cons: 0, penalty_goal: 0 };
      if (!players) return tot;
      players.forEach((p) => {
        statKeys.forEach((k) => {
          if (k === "goal_cons") {
            tot.goal_cons = Math.max(tot.goal_cons, p.stats?.goal_cons || 0);
          } else {
            tot[k] += p.stats?.[k] || 0;
          }
        });
      });
      return tot;
    };

    const makeTotalsRow = (totals: any, accentHex: string, cleanSheets = 0) => {
      const cells = statKeys
        .map(
          (key) =>
            `<td style="padding: 10px 4px; text-align: center; font-family: monospace; font-size: 14px; font-weight: 900; color: ${accentHex};">${totals[key] || 0}</td>`
        )
        .join("") +
        `<td style="padding: 10px 4px; text-align: center; font-family: monospace; font-size: 14px; font-weight: 900; color: ${accentHex};">${cleanSheets > 0 ? "صح" : "غلط"}</td>`;
      return `
        <tr style="background-color: #F1F5F9; font-weight: 900;">
          <td style="padding: 10px 4px; text-align: center; font-family: monospace; color: ${accentHex};">∑</td>
          <td style="padding: 10px 8px; text-align: right; color: #0F172A;">الإجمالي</td>
          ${cells}
        </tr>
      `;
    };

    const normalizedReport = normalizeInsightsReport(
      item.aiInsightsSummary,
      item.teamNameA || "الفريق الأول",
      item.playersA || [],
      item.teamNameB || "الفريق الثاني",
      item.playersB || [],
      item.events || []
    );

    const matchSummaryHtml = normalizedReport?.matchSummary || "لا يتوفر ملخص مسجل.";
    const grillRoastHtml = (normalizedReport?.grillRoast || [])
      .map(
        (line) =>
          `<div style="background-color: #FFF1F2; border: 1px solid #FECDD3; border-radius: 10px; padding: 10px 12px; font-size: 12.5px; font-weight: 800; color: #881337;">${line}</div>`
      )
      .join("");
    const insightsA_Html = normalizedReport?.insightsA || "لا يتوفر تحليل فني مسجل.";
    const insightsB_Html = normalizedReport?.insightsB || "لا يتوفر تحليل فني مسجل.";
    const mvpName = normalizedReport?.overallMvpName || item.mvp?.name || "أفضل لاعب في اللقاء";
    const mvpReason = normalizedReport?.overallMvpReason || "أداء مميز وتأثير قوي في مجريات المباراة.";
    const mvpTeam = normalizedReport?.overallMvpTeam || item.mvp?.teamName || "";

    tempContainer.innerHTML = `
      <style>
        * { letter-spacing: normal !important; font-family: 'Thmanyah Sans', 'Cairo', sans-serif !important; }
      </style>
      <div style="display: flex; align-items: center; justify-content: space-between; border-bottom: 2px solid #E2E8F0; padding-bottom: 20px; margin-bottom: 24px;">
        <div>
          <h1 style="font-size: 24px; font-weight: 900; margin: 0 0 4px 0; color: #0F172A;">راصد • التقرير الرسمي للمباراة</h1>
          <p style="font-size: 13px; color: #475569; margin: 0; font-weight: 600;">${item.date || ""}</p>
        </div>
        <div style="background-color: #15803D; color: #FFFFFF; font-weight: 800; font-size: 12px; padding: 6px 14px; border-radius: 10px;">تقرير إحصائي متكامل</div>
      </div>

      <div style="background-color: #14532D; color: #FFFFFF; border-radius: 16px; padding: 24px; margin-bottom: 24px; display: flex; align-items: center; justify-content: space-between;">
        <div style="text-align: right; flex: 1;">
          <span style="color: #BBF7D0; font-size: 11px; font-weight: 700;">الفريق الأول</span>
          <h2 style="color: #FFFFFF; font-size: 20px; font-weight: 900; margin: 4px 0 0 0;">${item.teamNameA}</h2>
        </div>
        <div style="display: flex; align-items: center; gap: 20px; font-family: monospace;">
          <span style="font-size: 42px; font-weight: 900; color: #FFFFFF;">${finalScoreA}</span>
          <span style="font-size: 16px; color: #86EFAC; font-weight: 700;">-</span>
          <span style="font-size: 42px; font-weight: 900; color: #FFFFFF;">${finalScoreB}</span>
        </div>
        <div style="text-align: left; flex: 1;">
          <span style="color: #BFDBFE; font-size: 11px; font-weight: 700;">الفريق الثاني</span>
          <h2 style="color: #FFFFFF; font-size: 20px; font-weight: 900; margin: 4px 0 0 0; text-align: left;">${item.teamNameB}</h2>
        </div>
      </div>

      <div style="background-color: #FEF08A; border: 2px solid #FACC15; border-radius: 16px; padding: 18px; margin-bottom: 24px;">
        <div style="font-size: 13px; font-weight: 900; color: #78350F; margin-bottom: 6px;">رجل المباراة (MVP)</div>
        <div style="font-size: 18px; font-weight: 900; color: #0F172A; margin-bottom: 4px;">${mvpName} ${mvpTeam ? `<span style="font-size: 13px; color: #92400E;">(${mvpTeam})</span>` : ""}</div>
        <div style="font-size: 13px; color: #451A03; font-weight: 700; line-height: 1.5;">${mvpReason}</div>
      </div>

      <div style="background-color: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 16px; padding: 20px; margin-bottom: 24px;">
        <h3 style="font-size: 15px; font-weight: 900; color: #0F172A; margin: 0 0 14px 0;">مقارنة الفريقين</h3>
        ${comparisonHtml}
      </div>

      <div style="background-color: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 16px; padding: 20px; margin-bottom: 24px;">
        <h3 style="font-size: 15px; font-weight: 900; color: #0F172A; margin: 0 0 12px 0;">استوديو الجريل والتحليل الفني</h3>
        <p style="font-size: 13px; color: #334155; font-weight: 700; line-height: 1.6; margin: 0 0 14px 0; white-space: pre-wrap;">${matchSummaryHtml}</p>
        ${grillRoastHtml ? `<div style="display: flex; flex-direction: column; gap: 8px; margin-bottom: 16px;">${grillRoastHtml}</div>` : ""}
        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 16px;">
          <div style="background-color: #DCFCE7; border: 1px solid #4ADE80; border-radius: 12px; padding: 14px;">
            <h4 style="font-size: 13px; font-weight: 900; color: #052E16; margin: 0 0 6px 0;">${item.teamNameA}</h4>
            <p style="font-size: 12.5px; color: #14532D; font-weight: 700; line-height: 1.6; margin: 0; white-space: pre-wrap;">${insightsA_Html}</p>
            ${normalizedReport?.adviceA?.tip ? `<p style="font-size: 12px; color: #052E16; font-weight: 900; margin: 8px 0 0 0; padding-top: 8px; border-top: 1px solid rgba(0,0,0,0.1);">نصيحة الماتش الجاي: ${normalizedReport.adviceA.tip}</p>` : ""}
          </div>
          <div style="background-color: #DBEAFE; border: 1px solid #60A5FA; border-radius: 12px; padding: 14px;">
            <h4 style="font-size: 13px; font-weight: 900; color: #0F172A; margin: 0 0 6px 0;">${item.teamNameB}</h4>
            <p style="font-size: 12.5px; color: #1E3A8A; font-weight: 700; line-height: 1.6; margin: 0; white-space: pre-wrap;">${insightsB_Html}</p>
            ${normalizedReport?.adviceB?.tip ? `<p style="font-size: 12px; color: #0F172A; font-weight: 900; margin: 8px 0 0 0; padding-top: 8px; border-top: 1px solid rgba(0,0,0,0.1);">نصيحة الماتش الجاي: ${normalizedReport.adviceB.tip}</p>` : ""}
          </div>
        </div>
      </div>

      <div style="background-color: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 16px; padding: 20px; margin-bottom: 20px;">
        <h3 style="font-size: 15px; font-weight: 900; color: #15803D; margin: 0 0 12px 0;">إحصائيات ${item.teamNameA}</h3>
        <table style="width: 100%; border-collapse: collapse;">
          <thead>
            <tr style="background-color: #F8FAFC;">
              <th style="padding: 10px 4px; border-bottom: 2px solid #E2E8F0; color: #64748B; font-size: 11px; width: 36px;">#</th>
              <th style="padding: 10px 8px; border-bottom: 2px solid #E2E8F0; color: #475569; font-size: 11px; text-align: right;">اللاعب</th>
              ${statHeaderCols}
            </tr>
          </thead>
          <tbody>
            ${makeTableRows(item.playersA, 1, "#15803D")}
            ${makeTotalsRow(calcTotals(item.playersA), "#15803D", reportCleanSheets(item.playersA))}
          </tbody>
        </table>
      </div>

      <div style="background-color: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 16px; padding: 20px;">
        <h3 style="font-size: 15px; font-weight: 900; color: #1D4ED8; margin: 0 0 12px 0;">إحصائيات ${item.teamNameB}</h3>
        <table style="width: 100%; border-collapse: collapse;">
          <thead>
            <tr style="background-color: #F8FAFC;">
              <th style="padding: 10px 4px; border-bottom: 2px solid #E2E8F0; color: #64748B; font-size: 11px; width: 36px;">#</th>
              <th style="padding: 10px 8px; border-bottom: 2px solid #E2E8F0; color: #475569; font-size: 11px; text-align: right;">اللاعب</th>
              ${statHeaderCols}
            </tr>
          </thead>
          <tbody>
            ${makeTableRows(item.playersB, 8, "#1D4ED8")}
            ${makeTotalsRow(calcTotals(item.playersB), "#1D4ED8", reportCleanSheets(item.playersB))}
          </tbody>
        </table>
      </div>
    `;

    return tempContainer;
  };

  const handleDownloadUnifiedReportImage = async (item: any) => {
    if (!item || isExportingImage) return;
    setIsExportingImage(true);
    let tempElement: HTMLDivElement | null = null;
    try {
      tempElement = generateCombinedReportOffscreenElement(item);
      document.body.appendChild(tempElement);
      await new Promise((resolve) => setTimeout(resolve, 350));

      const image = await toPng(tempElement, {
        backgroundColor: "#FFFFFF",
        width: 1024,
        height: tempElement.offsetHeight,
        pixelRatio: 2,
        skipFonts: true,
        style: {
          position: "relative",
          left: "0",
          top: "0",
          opacity: "1",
          zIndex: "auto",
          transform: "scale(1)",
        },
      });

      const link = document.createElement("a");
      const cleanLabel = `${item.teamNameA || "TeamA"}_vs_${item.teamNameB || "TeamB"}`.replace(
        /[\/\\?%*:|"<>\s]/g,
        "_"
      );
      link.download = `Rased_Match_Report_${cleanLabel}.png`;
      link.href = image;
      link.click();
      showToast("success", "تم تنزيل صورة تقرير المباراة بنجاح.");
    } catch (err) {
      console.error("Failed to download combined report image:", err);
      showToast("error", "تعذر تصدير صورة التقرير. يرجى المحاولة مرة أخرى.");
    } finally {
      if (tempElement && document.body.contains(tempElement)) {
        document.body.removeChild(tempElement);
      }
      setIsExportingImage(false);
    }
  };

  const generateCoachInsightOffscreenElement = (insightsText: string): HTMLDivElement => {
    const tempContainer = document.createElement("div");
    tempContainer.id = "temp-capture-insights-container";
    tempContainer.style.position = "fixed";
    tempContainer.style.left = "0";
    tempContainer.style.top = "0";
    tempContainer.style.zIndex = "-999999";
    tempContainer.style.opacity = "0";
    tempContainer.style.pointerEvents = "none";
    tempContainer.style.width = "850px";
    tempContainer.style.backgroundColor = "#FFFFFF";
    tempContainer.style.color = "#0F172A";
    tempContainer.style.fontFamily = "'Thmanyah Sans', 'Cairo', sans-serif";
    tempContainer.style.padding = "40px";
    tempContainer.style.borderRadius = "20px";
    tempContainer.style.border = "1px solid #E2E8F0";
    tempContainer.style.direction = "rtl";

    const todayString = new Date().toLocaleDateString("ar-EG", {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
    });

    const tName = `${teamNameA || "الفريق الأول"} ضد ${teamNameB || "الفريق الثاني"}`;

    const contentHtml = insightsText
      .split("\n")
      .map((line) => {
        const trimmed = line.trim();
        if (!trimmed) return "<div style='height: 8px;'></div>";
        if (trimmed.startsWith("###")) {
          return `<h4 style="font-size: 16px; font-weight: 800; color: #15803D; margin-top: 18px; margin-bottom: 8px;">${trimmed.replace(/^###\s*/, "")}</h4>`;
        }
        if (trimmed.startsWith("##")) {
          return `<h3 style="font-size: 19px; font-weight: 900; color: #0F172A; margin-top: 24px; margin-bottom: 10px; border-bottom: 2px solid #E2E8F0; padding-bottom: 6px;">${trimmed.replace(/^##\s*/, "")}</h3>`;
        }
        if (trimmed.startsWith("**")) {
          return `<p style="font-size: 15px; font-weight: 800; color: #15803D; margin: 6px 0;">${trimmed.replace(/\*\*/g, "")}</p>`;
        }
        if (trimmed.startsWith("-")) {
          return `<li style="list-style-type: none; padding-right: 16px; position: relative; margin: 6px 0; color: #334155; font-size: 14px; line-height: 1.6;">• ${trimmed.substring(1).trim()}</li>`;
        }
        return `<p style="font-size: 14px; color: #334155; margin: 6px 0; line-height: 1.7;">${trimmed}</p>`;
      })
      .join("");

    tempContainer.innerHTML = `
      <style>
        * { letter-spacing: normal !important; font-family: 'Thmanyah Sans', 'Cairo', sans-serif !important; }
      </style>
      <div style="display: flex; align-items: center; justify-content: space-between; border-bottom: 2px solid #E2E8F0; padding-bottom: 20px; margin-bottom: 20px;">
        <div>
          <h1 style="font-size: 22px; font-weight: 900; margin: 0 0 4px 0; color: #0F172A;">تقرير المحلل الفني للمباراة</h1>
          <p style="font-size: 13px; color: #475569; margin: 0;">${tName}</p>
        </div>
        <div style="font-size: 12px; color: #64748B; font-weight: 600;">${todayString}</div>
      </div>
      <div>${contentHtml}</div>
    `;

    return tempContainer;
  };

  const handleDownloadCoachInsightImage = async () => {
    if (!aiInsights || isExportingImage) return;
    setIsExportingImage(true);
    let tempContainer: HTMLDivElement | null = null;
    try {
      const normalized = normalizeInsightsReport(
        aiInsights,
        teamNameA,
        playersA,
        teamNameB,
        playersB,
        events
      );
      const reportText = !normalized
        ? ""
        : `
## ملخص المباراة
${normalized.matchSummary}

## الجريل والتحفيل الكوميدي
${(normalized.grillRoast || []).map((r) => `- ${r}`).join("\n")}

## التقرير الفني لـ ${teamNameA}
${normalized.insightsA}
${normalized.adviceA ? `**نقطة القوة:** ${normalized.adviceA.strength}\n**تحت الميكروسكوب:** ${normalized.adviceA.weakness}\n**روشتة الماتش الجاي:** ${normalized.adviceA.tip}` : ""}

## التقرير الفني لـ ${teamNameB}
${normalized.insightsB}
${normalized.adviceB ? `**نقطة القوة:** ${normalized.adviceB.strength}\n**تحت الميكروسكوب:** ${normalized.adviceB.weakness}\n**روشتة الماتش الجاي:** ${normalized.adviceB.tip}` : ""}

## نجم المباراة (MVP)
**اللاعب:** ${normalized.overallMvpName} (${normalized.overallMvpTeam})
**التقييم:** ${normalized.overallMvpReason}
          `.trim();

      tempContainer = generateCoachInsightOffscreenElement(reportText);
      document.body.appendChild(tempContainer);
      await new Promise((resolve) => setTimeout(resolve, 350));

      const image = await toPng(tempContainer, {
        backgroundColor: "#FFFFFF",
        width: 850,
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
        },
      });

      const link = document.createElement("a");
      link.download = `Coach_Insights_${teamNameA || "TeamA"}_vs_${teamNameB || "TeamB"}.png`;
      link.href = image;
      link.click();
      showToast("success", "تم حفظ صورة التحليل الفني.");
    } catch (err) {
      console.error("Failed to export coach insights image:", err);
      showToast("error", "تعذر تصدير صورة التحليل الفني.");
    } finally {
      if (tempContainer && document.body.contains(tempContainer)) {
        document.body.removeChild(tempContainer);
      }
      setIsExportingImage(false);
    }
  };

  const handleUploadReportFile = (
    e: React.ChangeEvent<HTMLInputElement>,
    matchId: string,
    slot: "statsReportA" | "statsReportB" | "managerReportA" | "managerReportB"
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Limit to 1.5MB for safe localStorage JSON persistence
    if (file.size > 1.5 * 1024 * 1024) {
      showToast("error", "حجم الملف كبير جداً للتخزين المحلي. الحد الأقصى 1.5 ميجابايت.");
      return;
    }

    const reader = new FileReader();
    reader.onload = (event) => {
      const base64 = event.target?.result as string;
      const urlKey = `${slot}Url`;
      const nameKey = `${slot}Name`;

      const nextHistory = matchHistory.map((item) =>
        item.id === matchId ? { ...item, [urlKey]: base64, [nameKey]: file.name } : item
      );

      if (!safeStorageSet("kawera_match_history", nextHistory)) {
        showToast("error", "مساحة التخزين ممتلئة. احذف بعض المرفقات القديمة أولاً.");
        return;
      }

      setMatchHistory(nextHistory);
      setViewingHistoryInsights((prev) =>
        prev && prev.id === matchId ? { ...prev, [urlKey]: base64, [nameKey]: file.name } : prev
      );
      showToast("success", `تم إرفاق "${file.name}" بنجاح.`);
    };
    reader.readAsDataURL(file);
  };

  const handleDeleteReportFile = (
    matchId: string,
    slot: "statsReportA" | "statsReportB" | "managerReportA" | "managerReportB"
  ) => {
    const urlKey = `${slot}Url`;
    const nameKey = `${slot}Name`;

    setMatchHistory((prev) =>
      prev.map((item) => {
        if (item.id !== matchId) return item;
        const cloned: any = { ...item };
        delete cloned[urlKey];
        delete cloned[nameKey];
        return cloned;
      })
    );

    setViewingHistoryInsights((prev) => {
      if (!prev || prev.id !== matchId) return prev;
      const cloned: any = { ...prev };
      delete cloned[urlKey];
      delete cloned[nameKey];
      return cloned;
    });
    setConfirmingDeleteFileKey(null);
    showToast("info", "تم حذف المرفق.");
  };

  const handleDownloadUploadedFile = (base64Url: string, fileName: string) => {
    const link = document.createElement("a");
    link.href = base64Url;
    link.download = fileName;
    link.click();
  };

  const handleDeleteHistoryEvent = (matchId: string, eventId: string) => {
    setMatchHistory((prev) =>
      prev.map((item) => {
        if (item.id !== matchId) return item;
        const filteredEvents = (item.events || []).filter((e) => e.id !== eventId);
        return { ...item, events: filteredEvents, eventsCount: filteredEvents.length };
      })
    );
    setViewingHistoryInsights((prev) => {
      if (!prev || prev.id !== matchId) return prev;
      const filteredEvents = (prev.events || []).filter((e) => e.id !== eventId);
      return { ...prev, events: filteredEvents, eventsCount: filteredEvents.length };
    });
    setConfirmingDeleteEventId(null);
  };

  const executeRestart = (keepPlayers: boolean) => {
    setMatchStatus("setup");
    setMatchTime(0);
    setIsTimerRunning(false);
    setEvents([]);
    setAiInsights(null);
    setOfflineQueue([]);
    setSyncError(null);
    setConfirmingRestartQueueMode(null);
    if (!keepPlayers) {
      setPlayersA([]);
      setPlayersB([]);
    } else {
      setPlayersA((prev) => prev.map((p) => ({ ...p, stats: initialStats() })));
      setPlayersB((prev) => prev.map((p) => ({ ...p, stats: initialStats() })));
    }
  };

  const handleRestart = (keepPlayers: boolean) => {
    if (offlineQueue.length > 0) {
      setConfirmingRestartQueueMode(keepPlayers ? "keep" : "fresh");
      return;
    }
    executeRestart(keepPlayers);
  };

  // Live Score calculation
  const liveScoreA =
    playersA.reduce((sum, p) => sum + p.stats.goals, 0) +
    playersB.reduce((sum, p) => sum + p.stats.own_goal, 0);
  const liveScoreB =
    playersB.reduce((sum, p) => sum + p.stats.goals, 0) +
    playersA.reduce((sum, p) => sum + p.stats.own_goal, 0);

  return (
    <div
      className="min-h-screen bg-[#F3F4F8] text-slate-900 flex flex-col antialiased"
      id="rased-app-shell"
      dir="rtl"
    >
      {/* Mobile App Top Bar + Desktop 3-Zone Navigation Header */}
      <header
        className="bg-white/95 backdrop-blur-md border-b-2 border-slate-200 sticky top-0 z-30"
        id="navbar-header"
      >
        {/* Mobile Compact App Bar (< lg) */}
        <div className="flex lg:hidden items-center justify-between h-14 px-4 gap-2">
          <button
            type="button"
            onClick={() => setCurrentTab("match")}
            className="flex items-center gap-2.5 min-w-0 cursor-pointer"
          >
            <img
              src="/rased-icon.webp"
              alt="راصد"
              className="w-9 h-9 rounded-xl object-cover bg-white border-2 border-slate-200 shrink-0"
            />
            <h1 className="text-lg font-black text-slate-900 leading-none tracking-tight whitespace-nowrap">
              راصد
            </h1>
          </button>

          <div className="flex items-center gap-2 shrink-0">
            {matchStatus === "active" && (
              <button
                type="button"
                onClick={() => setCurrentTab("match")}
                className="h-9 px-3 rounded-xl bg-[#DCFCE7] border-2 border-[#4ADE80] text-[#052E16] font-mono tabular-nums text-xs font-black flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Activity className="w-3.5 h-3.5 text-[#16A34A]" />
                <span>{formatTime(matchTime)}</span>
              </button>
            )}
            <button
              type="button"
              onClick={toggleSound}
              aria-label={soundEnabled ? "كتم مؤثرات الملعب" : "تشغيل مؤثرات الملعب"}
              className={`w-9 h-9 rounded-xl border-2 flex items-center justify-center cursor-pointer transition-colors shrink-0 ${
                soundEnabled
                  ? "bg-[#DCFCE7] border-[#4ADE80] text-[#052E16]"
                  : "bg-slate-100 border-slate-200 text-slate-500"
              }`}
            >
              {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>
            <PWAInstallButton compact />
            {!isOnline && (
              <span className="inline-flex items-center gap-1 h-9 px-2.5 rounded-xl bg-[#FEF08A] border-2 border-[#FACC15] text-slate-900 text-[11px] font-black whitespace-nowrap">
                <WifiOff className="w-3.5 h-3.5" />
                <span>أوفلاين</span>
              </span>
            )}
          </div>
        </div>

        {/* Desktop 3-Zone Top Bar (lg+) */}
        <div className="hidden lg:flex items-center justify-between gap-8 h-16 px-6 max-w-7xl mx-auto">
          {/* Zone 1: Brand Identity */}
          <button
            type="button"
            onClick={() => setCurrentTab("match")}
            className="flex items-center gap-3 shrink-0 cursor-pointer text-right"
          >
            <img
              src="/rased-icon.webp"
              alt="راصد"
              className="w-10 h-10 rounded-xl object-cover bg-white border-2 border-slate-200 shrink-0"
            />
            <span className="text-xl font-black text-slate-900 leading-none tracking-tight whitespace-nowrap">
              راصد
            </span>
          </button>

          {/* Zone 2: Primary Navigation (4 Single-Line Links, clean unboxed bottom underline) */}
          <nav className="flex items-center gap-2 h-full" aria-label="التنقل الرئيسي">
            <button
              type="button"
              onClick={() => setCurrentTab("match")}
              className={`h-full px-3.5 text-sm font-black transition-colors cursor-pointer flex items-center gap-2 whitespace-nowrap shrink-0 border-b-[3px] ${
                currentTab === "match"
                  ? "border-[#16A34A] text-slate-900"
                  : "border-transparent text-slate-500 hover:text-slate-900"
              }`}
            >
              <Activity className={`w-4 h-4 shrink-0 ${currentTab === "match" ? "text-[#16A34A]" : ""}`} />
              <span>المباراة</span>
            </button>

            <button
              type="button"
              onClick={() => setCurrentTab("leaders")}
              className={`h-full px-3.5 text-sm font-black transition-colors cursor-pointer flex items-center gap-2 whitespace-nowrap shrink-0 border-b-[3px] ${
                currentTab === "leaders"
                  ? "border-[#6D28D9] text-slate-900"
                  : "border-transparent text-slate-500 hover:text-slate-900"
              }`}
            >
              <Star className={`w-4 h-4 shrink-0 ${currentTab === "leaders" ? "text-[#6D28D9]" : ""}`} />
              <span>النجوم</span>
            </button>

            <button
              type="button"
              onClick={() => setCurrentTab("squads")}
              className={`h-full px-3.5 text-sm font-black transition-colors cursor-pointer flex items-center gap-2 whitespace-nowrap shrink-0 border-b-[3px] ${
                currentTab === "squads"
                  ? "border-[#EAB308] text-slate-900"
                  : "border-transparent text-slate-500 hover:text-slate-900"
              }`}
            >
              <Shuffle className={`w-4 h-4 shrink-0 ${currentTab === "squads" ? "text-[#CA8A04]" : ""}`} />
              <span>التقسيمة</span>
            </button>

            <button
              type="button"
              onClick={() => setCurrentTab("history")}
              className={`h-full px-3.5 text-sm font-black transition-colors cursor-pointer flex items-center gap-2 whitespace-nowrap shrink-0 border-b-[3px] ${
                currentTab === "history"
                  ? "border-[#2563EB] text-slate-900"
                  : "border-transparent text-slate-500 hover:text-slate-900"
              }`}
            >
              <History className={`w-4 h-4 shrink-0 ${currentTab === "history" ? "text-[#2563EB]" : ""}`} />
              <span>السجل</span>
              {matchHistory.length > 0 && (
                <span
                  className={`font-mono text-[11px] px-1.5 py-0.5 rounded-md ${
                    currentTab === "history"
                      ? "bg-[#2563EB] text-white"
                      : "bg-slate-200 text-slate-700"
                  }`}
                >
                  {matchHistory.length}
                </span>
              )}
            </button>
          </nav>

          {/* Zone 3: Utility Status & Install */}
          <div className="flex items-center gap-2.5 shrink-0">
            {matchStatus === "active" && currentTab !== "match" && (
              <button
                type="button"
                onClick={() => setCurrentTab("match")}
                className="h-10 px-3.5 rounded-xl bg-[#DCFCE7] border-2 border-[#4ADE80] text-[#052E16] text-xs font-black font-mono tabular-nums flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Activity className="w-3.5 h-3.5 text-[#16A34A]" />
                <span>جارية · {formatTime(matchTime)}</span>
              </button>
            )}

            <button
              type="button"
              onClick={toggleSound}
              title={soundEnabled ? "إيقاف أصوات الملعب" : "تفعيل أصوات الملعب"}
              className={`h-10 px-3 rounded-xl border-2 text-xs font-black flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
                soundEnabled
                  ? "bg-[#DCFCE7] border-[#4ADE80] text-[#052E16]"
                  : "bg-slate-100 border-slate-200 text-slate-600"
              }`}
            >
              {soundEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
              <span>{soundEnabled ? "الأصوات" : "صامت"}</span>
            </button>

            <PWAInstallButton />

            {offlineQueue.length > 0 && (
              <span className="px-2.5 py-1.5 rounded-xl bg-[#FEF08A] border-2 border-[#FACC15] text-slate-900 text-xs font-black whitespace-nowrap">
                {offlineQueue.length} معلق
              </span>
            )}

            <span
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-black whitespace-nowrap ${
                isOnline
                  ? "bg-slate-100 text-slate-800"
                  : "bg-[#FEF08A] text-slate-900 border-2 border-[#FACC15]"
              }`}
            >
              {isOnline ? (
                <Wifi className="w-3.5 h-3.5 text-[#16A34A]" />
              ) : (
                <WifiOff className="w-3.5 h-3.5 text-amber-700" />
              )}
              <span>{isOnline ? "متصل" : "أوفلاين"}</span>
            </span>
          </div>
        </div>
      </header>

      {/* Non-blocking Toast Banner */}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            className="max-w-3xl w-full mx-auto px-3 sm:px-6 pt-3 sticky top-[60px] lg:top-[68px] z-40"
          >
            <div
              className={`rounded-2xl px-4 py-3 border shadow-md flex items-center justify-between gap-3 text-xs sm:text-sm font-bold ${
                toast.type === "error"
                  ? "bg-red-50 border-red-200 text-red-800"
                  : toast.type === "success"
                  ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                  : "bg-white border-slate-200 text-slate-800"
              }`}
            >
              <div className="flex items-center gap-2">
                {toast.type === "error" ? (
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                ) : (
                  <CheckCircle className="w-4 h-4 text-emerald-700 shrink-0" />
                )}
                <span>{toast.text}</span>
              </div>
              <button
                type="button"
                onClick={() => setToast(null)}
                className="p-1.5 rounded-lg hover:bg-black/5 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Main Container (padded at bottom on mobile so Fixed Bottom Tab Bar never overlaps) */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-3.5 sm:px-6 pt-4 pb-24 lg:py-6">
          {/* LEADERS TAB (النجوم) */}
          {currentTab === "leaders" && (
            <motion.div
              key="leaders-tab"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.12 }}
            >
              <PlayersLeaderboardView
                matchHistory={matchHistory}
                livePlayersA={playersA}
                livePlayersB={playersB}
                matchStatus={matchStatus}
                onGoToMatch={() => setCurrentTab("match")}
              />
            </motion.div>
          )}

          {/* SQUADS & SPLITTER TAB (التقسيمة والفرق) */}
          {currentTab === "squads" && (
            <motion.div
              key="squads-tab"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.12 }}
            >
              <SquadsBuilderView
                matchHistory={matchHistory}
                currentTeamNameA={teamNameA}
                currentTeamNameB={teamNameB}
                currentPlayersA={playersA}
                currentPlayersB={playersB}
                onApplyBalancedSplit={handleApplyBalancedSplit}
                onLoadSquadToTeam={handleLoadSquadToTeam}
              />
            </motion.div>
          )}

          {/* HISTORY TAB */}
          {currentTab === "history" && (
            <motion.div
              key="history-tab"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.12 }}
            >
              <MatchHistoryView
                matchHistory={matchHistory}
                onClearHistory={() => {
                  setMatchHistory([]);
                  showToast("info", "تم مسح سجل المباريات.");
                }}
                onViewDetails={(item) => {
                  setViewingHistoryInsights(item);
                  setHistoryModalTab("insights");
                }}
              />
            </motion.div>
          )}

          {/* MATCH TAB */}
          {currentTab === "match" && (
            <>
              {/* ========== 1. SETUP SCREEN (Bold Saturated Solid Bento Grid) ========== */}
              {matchStatus === "setup" && (
                <motion.div
                  key="setup-screen"
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.12 }}
                  className="space-y-4 sm:space-y-5"
                  id="setup-screen-wrapper"
                >
                  {/* Row 1: Ink Black Hero Bento + 2x2 Bold Saturated Bento Tiles */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                    {/* Hero Launch Bento Card with Stadium Floodlights Photo Backdrop */}
                    <div className="lg:col-span-7 relative overflow-hidden bg-[#0F172A] text-white rounded-3xl p-6 sm:p-7 flex flex-col justify-between gap-6 border-2 border-slate-900">
                      <img
                        src={heroStadiumImg}
                        alt=""
                        aria-hidden="true"
                        className="absolute inset-0 w-full h-full object-cover opacity-35 pointer-events-none"
                      />
                      <div className="absolute inset-0 bg-[#0F172A]/72 pointer-events-none" />
                      <div className="relative z-10 space-y-2.5">
                        <span className="inline-flex items-center gap-2 text-[#4ADE80] text-xs font-black tracking-wide">
                          <Mic className="w-4 h-4 shrink-0" />
                          <span>تحويل فوري صوت لنص · استوديو الجريل</span>
                        </span>
                        <h2 className="text-2xl sm:text-3xl font-black text-white tracking-tight">
                          تجهيز ورصد المباراة
                        </h2>
                        <p className="text-xs sm:text-sm text-slate-200 leading-relaxed max-w-xl font-medium">
                          أضف قائمتي الفريقين أو وزّع اللاعبين بالعدل من التقسيمة الذكية، ثم ابدأ المباراة ليتحول كلامك لنص ويتوزع في الجدول فوراً.
                        </p>
                      </div>

                      <div className="relative z-10 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                        <button
                          type="button"
                          onClick={handleStartMatch}
                          className="min-h-[50px] px-6 py-3 rounded-2xl bg-[#22C55E] hover:bg-[#16A34A] text-[#052E16] text-sm font-black cursor-pointer transition-colors flex items-center justify-center gap-2"
                        >
                          <Play className="w-4 h-4 fill-[#052E16]" />
                          <span>ابدأ المباراة الآن</span>
                        </button>

                        <button
                          type="button"
                          onClick={handleLoadDemoPlayers}
                          className="min-h-[50px] px-5 py-3 rounded-2xl bg-[#FACC15] hover:bg-[#EAB308] text-[#0F172A] text-sm font-black cursor-pointer transition-colors"
                        >
                          تشكيلة جاهزة سريعة
                        </button>
                      </div>
                    </div>

                    {/* 2x2 Saturated Solid Bento Tiles */}
                    <div className="lg:col-span-5 grid grid-cols-2 gap-3.5">
                      <div className="bg-[#DCFCE7] border-2 border-[#4ADE80] rounded-3xl p-4 flex flex-col justify-between min-h-[126px]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-black text-[#052E16] truncate">
                            {teamNameA || "الفريق الأول"}
                          </span>
                          <span className="w-9 h-9 rounded-xl bg-[#16A34A] text-white flex items-center justify-center shrink-0">
                            <Users className="w-4 h-4" />
                          </span>
                        </div>
                        <div className="mt-2">
                          <span className="text-3xl font-black font-mono tabular-nums text-[#052E16]">
                            {playersA.length}
                          </span>
                          <span className="text-xs font-black text-[#14532D] mr-1.5">لاعب</span>
                        </div>
                      </div>

                      <div
                        className="bg-[#DBEAFE] border-2 border-[#60A5FA] rounded-3xl p-4 flex flex-col justify-between min-h-[126px]"
                        style={{ display: matchMode === "single" ? "none" : undefined }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-black text-[#0F172A] truncate">
                            {teamNameB || "الفريق الثاني"}
                          </span>
                          <span className="w-9 h-9 rounded-xl bg-[#2563EB] text-white flex items-center justify-center shrink-0">
                            <Shield className="w-4 h-4" />
                          </span>
                        </div>
                        <div className="mt-2">
                          <span className="text-3xl font-black font-mono tabular-nums text-[#0F172A]">
                            {playersB.length}
                          </span>
                          <span className="text-xs font-black text-[#1E40AF] mr-1.5">لاعب</span>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => setCurrentTab("squads")}
                        className="bg-[#FEF08A] hover:bg-[#FDE047] border-2 border-[#FACC15] rounded-3xl p-4 flex flex-col justify-between text-right min-h-[126px] transition-colors cursor-pointer"
                      >
                        <div className="flex items-center justify-between w-full gap-2">
                          <span className="text-xs font-black text-slate-900">
                            التقسيمة والفرق
                          </span>
                          <span className="w-9 h-9 rounded-xl bg-[#0F172A] text-[#FACC15] flex items-center justify-center shrink-0">
                            <Shuffle className="w-4 h-4" />
                          </span>
                        </div>
                        <p className="text-xs font-extrabold text-amber-950 mt-2">
                          توزيع متوازن وفرق محفوظة
                        </p>
                      </button>

                      <button
                        type="button"
                        onClick={() => setCurrentTab("leaders")}
                        data-tile="leaders"
                        className={`relative overflow-hidden bg-[#14532D] hover:bg-[#166534] border-2 border-[#16A34A] text-white rounded-3xl p-4 flex flex-col justify-between text-right min-h-[126px] transition-colors cursor-pointer ${
                          matchMode === "single" ? "col-span-2" : ""
                        }`}
                      >
                        <img
                          src={bentoPitchImg}
                          alt=""
                          aria-hidden="true"
                          className="absolute inset-0 w-full h-full object-cover opacity-35 pointer-events-none"
                        />
                        <div className="absolute inset-0 bg-[#14532D]/70 pointer-events-none" />
                        <div className="relative z-10 flex items-center justify-between w-full gap-2">
                          <span className="text-xs font-black text-[#BBF7D0]">
                            النجوم والهدافين
                          </span>
                          <span className="w-9 h-9 rounded-xl bg-[#FACC15] text-[#0F172A] flex items-center justify-center shrink-0">
                            <Star className="w-4 h-4" />
                          </span>
                        </div>
                        <p className="relative z-10 text-xs font-black text-white mt-2">
                          السجل التراكمي · {matchHistory.length} مباراة
                        </p>
                      </button>
                    </div>
                  </div>

                  {/* Match shape: one team or two, and optional team size (5-7) */}
                  <div
                    className="bg-white border-2 border-[#E2E8F0] rounded-3xl p-4 sm:p-5 space-y-4"
                    id="match-shape-controls"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <span className="block text-xs font-black text-slate-900 mb-2">
                          شكل الماتش
                        </span>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => setMatchMode("single")}
                            className={`min-h-[44px] px-3 rounded-2xl text-xs sm:text-sm font-black cursor-pointer transition-colors border-2 ${
                              matchMode === "single"
                                ? "bg-[#16A34A] border-[#16A34A] text-white"
                                : "bg-white border-[#E2E8F0] text-slate-700 hover:border-[#16A34A]"
                            }`}
                          >
                            فريق واحد
                          </button>
                          <button
                            type="button"
                            onClick={() => setMatchMode("dual")}
                            className={`min-h-[44px] px-3 rounded-2xl text-xs sm:text-sm font-black cursor-pointer transition-colors border-2 ${
                              matchMode === "dual"
                                ? "bg-[#0F172A] border-[#0F172A] text-white"
                                : "bg-white border-[#E2E8F0] text-slate-700 hover:border-[#0F172A]"
                            }`}
                          >
                            فريقين
                          </button>
                        </div>
                      </div>

                      <div>
                        <span className="block text-xs font-black text-slate-900 mb-2">
                          عدد اللاعبين في الفريق{" "}
                          <span className="text-slate-400 font-bold">(اختياري)</span>
                        </span>
                        <div className="grid grid-cols-3 gap-2">
                          {[5, 6, 7].map((n) => (
                            <button
                              key={n}
                              type="button"
                              onClick={() => setTeamSize(n)}
                              className={`min-h-[44px] px-3 rounded-2xl text-sm font-black font-mono cursor-pointer transition-colors border-2 ${
                                teamSize === n
                                  ? "bg-[#0F172A] border-[#0F172A] text-white"
                                  : "bg-white border-[#E2E8F0] text-slate-700 hover:border-[#0F172A]"
                              }`}
                            >
                              {n}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    <p className="text-[11px] font-bold text-slate-500 leading-relaxed">
                      {matchMode === "single"
                        ? "ماتش فريق واحد: سجّل إحصائيات فريقك بس، واسم الخصم للنتيجة فقط."
                        : "ماتش فريقين: الفريق الأول أرقامه ١–٧ والتاني ٨–١٤. لو الفريق أصغر من العدد، آخر أرقام هتفضل فاضية."}
                    </p>

                    {matchMode === "single" && (
                      <div>
                        <label className="block text-xs font-black text-slate-900 mb-1.5">
                          اسم الخصم (اختياري)
                        </label>
                        <input
                          type="text"
                          value={teamNameB}
                          onChange={(e) => setTeamNameB(e.target.value)}
                          placeholder="مثلاً: فريق الشارع"
                          className="w-full min-h-[44px] px-3.5 py-2.5 rounded-2xl bg-white border-2 border-[#E2E8F0] text-slate-900 font-bold text-sm focus:outline-none focus:border-[#0F172A] transition-colors"
                        />
                      </div>
                    )}
                  </div>

                  {/* Row 2: Dual Saturated Color-Blocked Team Roster Bento Cards (No Inner Scroll Traps) */}
                  <div
                    className={`grid grid-cols-1 ${matchMode === "dual" ? "lg:grid-cols-2" : ""} gap-4`}
                    id="dual-setup-grid"
                  >
                    {/* Team A Saturated Mint Bento Card */}
                    <div className="bg-[#DCFCE7] border-2 border-[#4ADE80] rounded-3xl p-5 sm:p-6 flex flex-col gap-4">
                      <div className="flex items-center justify-between border-b-2 border-[#86EFAC] pb-3">
                        <h3 className="font-black text-[#052E16] text-base sm:text-lg">
                          الفريق الأول (أخضر)
                        </h3>
                        <span className="text-xs font-black text-[#14532D] font-mono tabular-nums">
                          {playersA.length} / {teamSize} لاعب
                        </span>
                      </div>

                      <div>
                        <label className="block text-xs font-black text-[#052E16] mb-1.5">
                          اسم الفريق الأول
                        </label>
                        <input
                          type="text"
                          value={teamNameA}
                          onChange={(e) => setTeamNameA(e.target.value)}
                          placeholder="أدخل اسم الفريق الأول..."
                          className="w-full min-h-[44px] px-3.5 py-2.5 rounded-2xl bg-white border-2 border-[#86EFAC] text-slate-900 font-bold text-sm focus:outline-none focus:border-[#16A34A] transition-colors"
                        />
                      </div>

                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          handleAddPlayer("A", newPlayerNameA);
                        }}
                        className="flex gap-2"
                      >
                        <input
                          type="text"
                          value={newPlayerNameA}
                          onChange={(e) => setNewPlayerNameA(e.target.value)}
                          placeholder="أضف اسم لاعب (مثلاً: محمد صلاح)..."
                          className="flex-1 min-w-0 min-h-[44px] px-3.5 py-2.5 rounded-2xl bg-white border-2 border-[#86EFAC] text-slate-900 text-sm font-medium focus:outline-none focus:border-[#16A34A] transition-colors"
                        />
                        <button
                          type="submit"
                          disabled={!newPlayerNameA.trim()}
                          className="min-h-[44px] px-4 py-2.5 rounded-2xl bg-[#16A34A] hover:bg-[#15803D] disabled:bg-white/60 disabled:text-slate-400 text-white font-black text-xs sm:text-sm cursor-pointer transition-colors flex items-center gap-1 shrink-0"
                        >
                          <Plus className="w-4 h-4" />
                          <span>إضافة</span>
                        </button>
                      </form>

                      <div className="space-y-2">
                        {playersA.length === 0 ? (
                          <div className="py-8 text-center text-[#14532D] bg-white/80 border-2 border-dashed border-[#4ADE80] rounded-2xl">
                            <UserPlus className="w-7 h-7 mx-auto mb-1.5 opacity-75" />
                            <p className="text-xs font-bold">لا يوجد لاعبون في الفريق الأول بعد</p>
                          </div>
                        ) : (
                          playersA.map((p, idx) => (
                            <div
                              key={p.id}
                              className="flex items-center justify-between px-3.5 py-2.5 rounded-2xl bg-white border border-[#86EFAC]"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <span className="w-7 h-7 rounded-xl bg-[#16A34A] text-white text-xs font-mono font-black flex items-center justify-center shrink-0">
                                  {idx + 1}
                                </span>
                                <span className="text-sm font-extrabold text-slate-900 truncate">
                                  {p.name}
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() => handleDeletePlayer("A", p.id)}
                                className="p-2 rounded-xl text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer"
                                title="حذف اللاعب"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          ))
                        )}
                      </div>
                    </div>

                    {/* Team B Saturated Cobalt Bento Card */}
                    <div
                      className="bg-[#DBEAFE] border-2 border-[#60A5FA] rounded-3xl p-5 sm:p-6 flex flex-col gap-4"
                      style={{ display: matchMode === "single" ? "none" : undefined }}
                    >
                      <div className="flex items-center justify-between border-b-2 border-[#93C5FD] pb-3">
                        <h3 className="font-black text-[#0F172A] text-base sm:text-lg">
                          الفريق الثاني (أزرق)
                        </h3>
                        <span className="text-xs font-black text-[#1E40AF] font-mono tabular-nums">
                          {playersB.length} / {teamSize} لاعب
                        </span>
                      </div>

                      <div>
                        <label className="block text-xs font-black text-[#0F172A] mb-1.5">
                          اسم الفريق الثاني
                        </label>
                        <input
                          type="text"
                          value={teamNameB}
                          onChange={(e) => setTeamNameB(e.target.value)}
                          placeholder="أدخل اسم الفريق الثاني..."
                          className="w-full min-h-[44px] px-3.5 py-2.5 rounded-2xl bg-white border-2 border-[#93C5FD] text-slate-900 font-bold text-sm focus:outline-none focus:border-[#2563EB] transition-colors"
                        />
                      </div>

                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          handleAddPlayer("B", newPlayerNameB);
                        }}
                        className="flex gap-2"
                      >
                        <input
                          type="text"
                          value={newPlayerNameB}
                          onChange={(e) => setNewPlayerNameB(e.target.value)}
                          placeholder="أضف اسم لاعب (مثلاً: رياض محرز)..."
                          className="flex-1 min-w-0 min-h-[44px] px-3.5 py-2.5 rounded-2xl bg-white border-2 border-[#93C5FD] text-slate-900 text-sm font-medium focus:outline-none focus:border-[#2563EB] transition-colors"
                        />
                        <button
                          type="submit"
                          disabled={!newPlayerNameB.trim()}
                          className="min-h-[44px] px-4 py-2.5 rounded-2xl bg-[#2563EB] hover:bg-[#1D4ED8] disabled:bg-white/60 disabled:text-slate-400 text-white font-black text-xs sm:text-sm cursor-pointer transition-colors flex items-center gap-1 shrink-0"
                        >
                          <Plus className="w-4 h-4" />
                          <span>إضافة</span>
                        </button>
                      </form>

                      <div className="space-y-2">
                        {playersB.length === 0 ? (
                          <div className="py-8 text-center text-[#1E40AF] bg-white/80 border-2 border-dashed border-[#60A5FA] rounded-2xl">
                            <UserPlus className="w-7 h-7 mx-auto mb-1.5 opacity-75" />
                            <p className="text-xs font-bold">لا يوجد لاعبون في الفريق الثاني بعد</p>
                          </div>
                        ) : (
                          playersB.map((p, idx) => (
                            <div
                              key={p.id}
                              className="flex items-center justify-between px-3.5 py-2.5 rounded-2xl bg-white border border-[#93C5FD]"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <span className="w-7 h-7 rounded-xl bg-[#2563EB] text-white text-xs font-mono font-black flex items-center justify-center shrink-0">
                                  {idx + 8}
                                </span>
                                <span className="text-sm font-extrabold text-slate-900 truncate">
                                  {p.name}
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() => handleDeletePlayer("B", p.id)}
                                className="p-2 rounded-xl text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer"
                                title="حذف اللاعب"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  </div>
                </motion.div>
              )}

              {/* ========== 2. ACTIVE MATCH SCREEN ========== */}
              {matchStatus === "active" && (
                <motion.div
                  key="active-screen"
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.12 }}
                  className="space-y-4 sm:space-y-5"
                  id="active-match-wrapper"
                >
                  {/* Stadium Turf Live Scoreboard Banner */}
                  <div className="bg-[#052E16] text-white rounded-3xl p-5 sm:p-6 border-2 border-[#16A34A] relative overflow-hidden">
                    <img
                      src={heroStadiumImg}
                      alt=""
                      aria-hidden="true"
                      className="absolute inset-0 w-full h-full object-cover opacity-35 pointer-events-none"
                    />
                    <div className="absolute inset-0 bg-[#052E16]/75 pointer-events-none" />

                    <div className="relative z-10 grid grid-cols-1 md:grid-cols-3 items-center gap-4">
                      {/* Team A */}
                      <div className="flex items-center justify-between md:justify-start gap-4 bg-black/20 md:bg-transparent px-4 py-2.5 md:p-0 rounded-xl">
                        <div className="min-w-0">
                          <span className="text-[11px] text-emerald-200 font-bold block">
                            الفريق الأول
                          </span>
                          <h2 className="text-lg sm:text-xl font-black text-white truncate">
                            {teamNameA}
                          </h2>
                        </div>
                        <span className="text-4xl sm:text-5xl font-black font-mono tabular-nums text-white">
                          {liveScoreA}
                        </span>
                      </div>

                      {/* Clock & Controls */}
                      <div className="flex flex-col items-center gap-2.5">
                        <div className="px-5 py-1.5 rounded-xl bg-black/30 border border-white/15 font-mono tabular-nums text-2xl sm:text-3xl font-black tracking-tight text-white">
                          {formatTime(matchTime)}
                        </div>
                        <div className="flex flex-wrap items-center justify-center gap-2">
                          <button
                            type="button"
                            onClick={() => setIsTimerRunning((r) => !r)}
                            className="px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-bold flex items-center gap-1 cursor-pointer transition-colors"
                          >
                            {isTimerRunning ? (
                              <>
                                <Pause className="w-3.5 h-3.5" />
                                <span>إيقاف مؤقت</span>
                              </>
                            ) : (
                              <>
                                <Play className="w-3.5 h-3.5" />
                                <span>استئناف</span>
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => setMatchTime(0)}
                            className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-bold flex items-center gap-1 cursor-pointer transition-colors"
                            title="تصفير الوقت"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>00:00</span>
                          </button>

                          <button
                            type="button"
                            onClick={handleEndMatch}
                            className="px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-black cursor-pointer transition-colors"
                          >
                            إنهاء المباراة
                          </button>
                        </div>
                      </div>

                      {/* Team B */}
                      <div
                        className="flex items-center justify-between md:justify-end gap-4 bg-black/20 md:bg-transparent px-4 py-2.5 md:p-0 rounded-xl"
                        style={{ display: matchMode === "single" ? "none" : undefined }}
                      >
                        <span className="text-4xl sm:text-5xl font-black font-mono tabular-nums text-white md:order-1">
                          {liveScoreB}
                        </span>
                        <div className="min-w-0 md:text-left md:order-2">
                          <span className="text-[11px] text-blue-200 font-bold block">
                            الفريق الثاني
                          </span>
                          <h2 className="text-lg sm:text-xl font-black text-white truncate">
                            {teamNameB}
                          </h2>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Main Active Match Grid */}
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-6" id="match-live-grid">
                    {/* Left/Major Column: AI Audio Recorder + Stats Tables */}
                    <div className="lg:col-span-2 min-w-0 flex flex-col gap-6">
                      <AudioRecorder
                        players={[...playersA.map((p) => p.name), ...playersB.map((p) => p.name)]}
                        numbers={[...playersA.map((_, i) => i + 1), ...playersB.map((_, i) => 8 + i)]}
                        onEventsProcessed={handleEventsProcessed}
                        activeMatch={matchStatus === "active"}
                        isOnline={isOnline}
                        onQueueOfflineEvent={handleQueueEvent}
                        onRecordingStart={() => setStatsCollapseSignal((n) => n + 1)}
                        onUndoEvents={handleUndoCaptureEvents}
                        resetSignal={captureLogResetSignal}
                        demoSamples={demoLineupActive}
                      />

                      <StatsTable
                        players={playersA}
                        onUpdateStat={handleUpdateStat}
                        teamName={teamNameA}
                        teamSide="A"
                        startIndex={1}
                        collapseSignal={statsCollapseSignal}
                        matchFinished={matchStatus === "finished"}
                      />

                      {matchMode === "dual" && (
                        <StatsTable
                          players={playersB}
                          onUpdateStat={handleUpdateStat}
                          teamName={teamNameB}
                          teamSide="B"
                          startIndex={8}
                          collapseSignal={statsCollapseSignal}
                          matchFinished={matchStatus === "finished"}
                        />
                      )}
                    </div>

                    {/* Right/Side Column: Offline Queue + Live Timeline */}
                    <div className="lg:col-span-1 min-w-0 flex flex-col gap-6">
                      {offlineQueue.length > 0 && (
                        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 shadow-sm space-y-3">
                          <div className="flex items-center justify-between border-b border-amber-200 pb-2.5">
                            <div className="flex items-center gap-2 text-amber-900">
                              <RefreshCw className={`w-4 h-4 ${isSyncing ? "animate-spin" : ""}`} />
                              <h3 className="font-extrabold text-xs">
                                أحداث معلقة ({offlineQueue.length})
                              </h3>
                            </div>
                            {isOnline ? (
                              <button
                                type="button"
                                onClick={() => triggerAutomaticSync()}
                                disabled={isSyncing}
                                className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11px] cursor-pointer disabled:opacity-50"
                              >
                                {isSyncing ? "جاري المزامنة..." : "زامن الآن"}
                              </button>
                            ) : (
                              <span className="text-[11px] text-amber-700 font-bold">
                                بانتظار الاتصال
                              </span>
                            )}
                          </div>

                          {syncError && (
                            <div className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs space-y-2">
                              <p>{syncError}</p>
                              <div className="flex flex-wrap gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    const [first, ...rest] = offlineQueue;
                                    if (first) {
                                      setOfflineQueue(rest);
                                      setSyncError(null);
                                      setEvents((prev) =>
                                        prev.filter((ev) => ev.id !== `placeholder-${first.id}`)
                                      );
                                    }
                                  }}
                                  className="px-2 py-1 rounded-md bg-red-600 text-white text-[11px] font-bold cursor-pointer"
                                >
                                  تخطي هذا الحدث
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOfflineQueue([]);
                                    setSyncError(null);
                                    setEvents((prev) =>
                                      prev.filter((ev) => !ev.id.startsWith("placeholder-"))
                                    );
                                  }}
                                  className="px-2 py-1 rounded-md bg-white border border-slate-200 text-slate-700 text-[11px] font-bold cursor-pointer"
                                >
                                  مسح الطابور
                                </button>
                              </div>
                            </div>
                          )}

                          <div className="max-h-40 overflow-y-auto space-y-2">
                            {offlineQueue.map((item) => (
                              <div
                                key={item.id}
                                className="bg-white border border-amber-200 rounded-xl p-2.5 text-xs"
                              >
                                <span className="text-[10px] text-slate-500 font-mono block">
                                  {item.timestamp} · {item.recordedAt}
                                </span>
                                <p className="font-bold text-slate-800 mt-0.5">
                                  {item.type === "text"
                                    ? `نص: "${item.textData}"`
                                    : "تسجيل صوتي محفوظ محلياً"}
                                </p>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Live Feed Card */}
                      <div className="bg-white border border-slate-200/80 rounded-3xl p-4 sm:p-5 shadow-xs flex-1 flex flex-col lg:min-h-[420px]">
                        <div className="grid grid-cols-4 gap-1 p-1 bg-slate-100 rounded-xl border border-slate-200 mb-4">
                          <button
                            type="button"
                            onClick={() => setActiveFeedTab("feed")}
                            className={`py-2 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                              activeFeedTab === "feed"
                                ? "bg-white text-emerald-800 shadow-xs"
                                : "text-slate-500 hover:text-slate-900"
                            }`}
                          >
                            الأحداث
                          </button>
                          <button
                            type="button"
                            onClick={() => setActiveFeedTab("momentum")}
                            className={`py-2 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                              activeFeedTab === "momentum"
                                ? "bg-white text-emerald-800 shadow-xs"
                                : "text-slate-500 hover:text-slate-900"
                            }`}
                          >
                            الزخم
                          </button>
                          <button
                            type="button"
                            onClick={() => setActiveFeedTab("highlights")}
                            className={`py-2 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                              activeFeedTab === "highlights"
                                ? "bg-white text-emerald-800 shadow-xs"
                                : "text-slate-500 hover:text-slate-900"
                            }`}
                          >
                            الأهداف
                          </button>
                          <button
                            type="button"
                            onClick={() => setActiveFeedTab("mvp")}
                            className={`py-2 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                              activeFeedTab === "mvp"
                                ? "bg-white text-emerald-800 shadow-xs"
                                : "text-slate-500 hover:text-slate-900"
                            }`}
                          >
                            الأفضل
                          </button>
                        </div>

                        {activeFeedTab === "feed" && (
                          <div className="flex-1 flex flex-col">
                            <div className="flex items-center justify-between mb-3 pb-2 border-b border-slate-100">
                              <span className="text-xs font-black text-slate-900">
                                سجل أحداث المباراة
                              </span>
                              <span className="text-xs text-slate-600 font-mono font-black">
                                {events.length} حدث
                              </span>
                            </div>

                            {events.length === 0 ? (
                              <div className="flex-1 flex flex-col items-center justify-center text-center p-6 text-slate-400">
                                <Volume2 className="w-10 h-10 mb-2 opacity-60" />
                                <p className="text-sm font-bold text-slate-600">
                                  لم يُسجل أي حدث حتى الآن
                                </p>
                                <p className="text-xs text-slate-500 mt-1 max-w-xs leading-relaxed">
                                  اضغط على زر الميكروفون وقل ما حدث في الملعب بالعامية المصرية.
                                </p>
                              </div>
                            ) : (
                              <div className="flex-1 overflow-y-auto no-scrollbar space-y-2.5 max-h-[540px]">
                                {events.map((ev) => {
                                  const hasUpdates = ev.updates && ev.updates.length > 0;
                                  const isConfirming = confirmingDeleteEventId === ev.id;
                                  return (
                                    <div
                                      key={ev.id}
                                      className={`rounded-xl p-3.5 border text-sm ${
                                        hasUpdates
                                          ? "bg-slate-50 border-slate-200"
                                          : "bg-amber-50/70 border-amber-200"
                                      }`}
                                    >
                                      <div className="flex justify-between items-center gap-2 mb-1.5">
                                        <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded-md bg-white border border-slate-200 text-slate-700">
                                          {ev.timestamp}
                                        </span>

                                        {!isConfirming ? (
                                          <button
                                            type="button"
                                            onClick={() => setConfirmingDeleteEventId(ev.id)}
                                            className="p-1 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer"
                                            title="حذف الحدث"
                                          >
                                            <Trash2 className="w-3.5 h-3.5" />
                                          </button>
                                        ) : (
                                          <div className="flex items-center gap-1">
                                            <button
                                              type="button"
                                              onClick={() => handleDeleteEvent(ev.id)}
                                              className="px-2 py-0.5 rounded bg-red-600 text-white text-[10px] font-bold cursor-pointer"
                                            >
                                              تراجع واحذف
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => setConfirmingDeleteEventId(null)}
                                              className="px-2 py-0.5 rounded bg-slate-200 text-slate-700 text-[10px] font-bold cursor-pointer"
                                            >
                                              إلغاء
                                            </button>
                                          </div>
                                        )}
                                      </div>

                                      <p className="font-bold text-slate-900 text-xs sm:text-sm leading-relaxed">
                                        {ev.explanation}
                                      </p>

                                      <div className="text-[11px] text-slate-500 border-t border-slate-200/80 pt-1.5 mt-2">
                                        <span>الكلام المسموع: &quot;{ev.transcription}&quot;</span>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        )}

                        {activeFeedTab === "momentum" && (
                          <div className="flex-1 flex flex-col gap-4">
                            {(() => {
                              const points = calculateMatchMomentum(events);
                              const width = 320;
                              const height = 130;
                              const padding = 16;
                              const centerY = height / 2;
                              const step = (width - padding * 2) / Math.max(1, points.length - 1);
                              const maxVal = Math.max(...points.map((p) => Math.abs(p.val)), 4);
                              const scale = (height / 2 - padding) / maxVal;

                              return (
                                <>
                                  <div className="flex justify-between items-center text-[11px] font-bold px-1">
                                    <span className="text-emerald-700">
                                      ▲ ضغط {teamNameA || "الأول"}
                                    </span>
                                    <span className="text-blue-700">
                                      ▼ ضغط {teamNameB || "الثاني"}
                                    </span>
                                  </div>

                                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
                                    <svg
                                      viewBox={`0 0 ${width} ${height}`}
                                      className="w-full h-[120px] overflow-visible"
                                    >
                                      <line
                                        x1={padding}
                                        y1={centerY}
                                        x2={width - padding}
                                        y2={centerY}
                                        stroke="#CBD5E1"
                                        strokeWidth="1.5"
                                        strokeDasharray="4,4"
                                      />
                                      {points.map((p, idx) => {
                                        const x = padding + idx * step;
                                        const barHeight = p.val * scale;
                                        const color = p.val >= 0 ? "#15803D" : "#1D4ED8";
                                        return (
                                          <g key={idx}>
                                            <line
                                              x1={x}
                                              y1={centerY}
                                              x2={x}
                                              y2={centerY - barHeight}
                                              stroke={color}
                                              strokeWidth="4"
                                              strokeLinecap="round"
                                            />
                                            <circle cx={x} cy={centerY - barHeight} r="2.5" fill={color} />
                                          </g>
                                        );
                                      })}
                                    </svg>
                                  </div>

                                  <p className="text-xs text-slate-500 leading-relaxed bg-slate-50 border border-slate-200 rounded-xl p-3">
                                    يوضح الرسم فترات سيطرة كل فريق بناءً على الأهداف والفرص والافتكاكات الدفاعية.
                                  </p>
                                </>
                              );
                            })()}
                          </div>
                        )}

                        {activeFeedTab === "highlights" && (
                          <div className="flex-1 flex flex-col">
                            <span className="text-xs font-extrabold text-slate-800 pb-2 mb-3 border-b border-slate-100">
                              الأهداف واللقطات الحاسمة
                            </span>
                            {events.filter(
                              (e) =>
                                e.updates &&
                                e.updates.some((u) =>
                                  ["goals", "own_goal", "penalty_saves", "penalty_miss"].includes(
                                    u.stat
                                  )
                                )
                            ).length === 0 ? (
                              <div className="flex-1 flex flex-col items-center justify-center text-center p-6 text-slate-400">
                                <Trophy className="w-9 h-9 mb-2 opacity-60" />
                                <p className="text-xs font-semibold text-slate-500">
                                  لم تُسجل أهداف أو ركلات جزاء حتى الآن.
                                </p>
                              </div>
                            ) : (
                              <div className="space-y-2.5 overflow-y-auto max-h-[420px]">
                                {events
                                  .filter(
                                    (e) =>
                                      e.updates &&
                                      e.updates.some((u) =>
                                        [
                                          "goals",
                                          "own_goal",
                                          "penalty_saves",
                                          "penalty_miss",
                                        ].includes(u.stat)
                                      )
                                  )
                                  .map((ev) => (
                                    <div
                                      key={ev.id}
                                      className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center gap-3"
                                    >
                                      <span className="px-2 py-1 rounded-lg bg-emerald-700 text-white font-mono font-bold text-xs shrink-0">
                                        {ev.timestamp}
                                      </span>
                                      <p className="text-xs font-bold text-slate-800 flex-1">
                                        {ev.explanation}
                                      </p>
                                    </div>
                                  ))}
                              </div>
                            )}
                          </div>
                        )}

                        {activeFeedTab === "mvp" && (
                          <div className="flex-1 flex flex-col justify-center">
                            {(() => {
                              const currentMvp = calculateMVP();
                              if (!currentMvp || currentMvp.score === -999) {
                                return (
                                  <div className="text-center p-6 text-slate-400">
                                    <Award className="w-10 h-10 mx-auto mb-2 opacity-60" />
                                    <p className="text-xs font-semibold text-slate-500">
                                      سيظهر أفضل لاعب في المباراة فور تسجيل أولى الإحصائيات.
                                    </p>
                                  </div>
                                );
                              }
                              const ratingVal = Math.max(
                                3.0,
                                Math.min(10.0, 6.0 + currentMvp.score / 3.5)
                              );
                              const style = getRatingColorClass(ratingVal);
                              return (
                                <div className="bg-amber-50/70 border border-amber-200 rounded-2xl p-4 space-y-3">
                                  <div className="flex items-center justify-between gap-3">
                                    <div>
                                      <span className="text-[11px] font-bold text-amber-800 block">
                                        أفضل لاعب حتى الآن
                                      </span>
                                      <h4 className="text-base font-black text-slate-900 mt-0.5">
                                        {currentMvp.name}
                                      </h4>
                                      <p className="text-xs text-slate-600">{currentMvp.teamName}</p>
                                    </div>
                                    <span
                                      className={`text-base px-3 py-1 rounded-xl font-mono font-black border ${style.bg} ${style.text} ${style.border}`}
                                    >
                                      {ratingVal.toFixed(1)}
                                    </span>
                                  </div>
                                  <p className="text-xs text-slate-600 border-t border-amber-200/70 pt-2">
                                    مجموع النقاط الفعالة:{" "}
                                    <strong className="font-mono text-amber-900">
                                      {currentMvp.score.toFixed(1)}
                                    </strong>
                                  </p>
                                </div>
                              );
                            })()}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </motion.div>
              )}

              {/* ========== 3. POST-MATCH REPORT SCREEN ========== */}
              {matchStatus === "finished" && (
                <motion.div
                  key="finished-screen"
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.12 }}
                  className="space-y-6"
                  id="finished-screen-wrapper"
                >
                  {/* Restart confirmation when offline queue has unsynced events */}
                  {confirmingRestartQueueMode && (
                    <div className="bg-red-50 border border-red-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <p className="text-xs sm:text-sm font-bold text-red-900">
                        يوجد {offlineQueue.length} أحداث معلقة لم تتم مزامنتها بعد. هل تريد تصفير المباراة وحذفها؟
                      </p>
                      <div className="flex gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => executeRestart(confirmingRestartQueueMode === "keep")}
                          className="px-3.5 py-1.5 rounded-lg bg-red-600 text-white text-xs font-bold cursor-pointer"
                        >
                          نعم، تصفير
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmingRestartQueueMode(null)}
                          className="px-3.5 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                        >
                          تراجع
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Stadium Final Scoreboard Card */}
                  <div className="relative overflow-hidden bg-[#052E16] text-white rounded-3xl p-6 sm:p-8 border-2 border-[#16A34A]">
                    <img
                      src={heroStadiumImg}
                      alt=""
                      aria-hidden="true"
                      className="absolute inset-0 w-full h-full object-cover opacity-30 pointer-events-none"
                    />
                    <div className="absolute inset-0 bg-[#052E16]/78 pointer-events-none" />
                    <div className="relative z-10 text-center mb-5">
                      <span className="inline-block px-3 py-1 rounded-xl bg-white/15 text-[#BBF7D0] text-xs font-black mb-2">
                        النتيجة النهائية · {formatTime(matchTime)}
                      </span>
                      <h2 className="text-2xl sm:text-3xl font-black text-white">
                        انتهت المباراة
                      </h2>
                    </div>

                    <div className="relative z-10 grid grid-cols-1 md:grid-cols-3 items-center gap-6 max-w-4xl mx-auto">
                      {/* Team A Scorers */}
                      <div className="text-center md:text-right">
                        <h3 className="text-xl font-black text-white">{teamNameA}</h3>
                        <div className="mt-2 flex flex-wrap gap-1.5 justify-center md:justify-start">
                          {playersA
                            .filter((p) => p.stats.goals > 0)
                            .map((p) => (
                              <span
                                key={p.id}
                                className="text-xs bg-white/15 px-2.5 py-0.5 rounded-lg text-white font-semibold"
                              >
                                {p.name} {p.stats.goals > 1 ? `(${p.stats.goals})` : ""}
                              </span>
                            ))}
                          {playersB
                            .filter((p) => p.stats.own_goal > 0)
                            .map((p) => (
                              <span
                                key={p.id}
                                className="text-xs bg-red-500/30 px-2.5 py-0.5 rounded-lg text-white font-semibold"
                              >
                                {p.name} (عكسي)
                              </span>
                            ))}
                        </div>
                      </div>

                      {/* Score Numbers */}
                      <div className="flex items-center justify-center gap-5 font-mono tabular-nums">
                        <div className="w-20 h-20 rounded-2xl bg-black/40 border-2 border-white/25 flex items-center justify-center text-4xl sm:text-5xl font-black">
                          {liveScoreA}
                        </div>
                        <span className="text-xl text-[#4ADE80] font-black">-</span>
                        <div className="w-20 h-20 rounded-2xl bg-black/40 border-2 border-white/25 flex items-center justify-center text-4xl sm:text-5xl font-black">
                          {liveScoreB}
                        </div>
                      </div>

                      {/* Team B Scorers */}
                      <div className="text-center md:text-left">
                        <h3 className="text-xl font-black text-white">{teamNameB}</h3>
                        <div className="mt-2 flex flex-wrap gap-1.5 justify-center md:justify-end">
                          {playersB
                            .filter((p) => p.stats.goals > 0)
                            .map((p) => (
                              <span
                                key={p.id}
                                className="text-xs bg-white/15 px-2.5 py-0.5 rounded-lg text-white font-semibold"
                              >
                                {p.name} {p.stats.goals > 1 ? `(${p.stats.goals})` : ""}
                              </span>
                            ))}
                          {playersA
                            .filter((p) => p.stats.own_goal > 0)
                            .map((p) => (
                              <span
                                key={p.id}
                                className="text-xs bg-red-500/30 px-2.5 py-0.5 rounded-lg text-white font-semibold"
                              >
                                {p.name} (عكسي)
                              </span>
                            ))}
                        </div>
                      </div>
                    </div>

                    {/* Action Buttons */}
                    <div className="relative z-10 flex flex-wrap items-center justify-center gap-3 mt-7 pt-5 border-t border-white/15">
                      <button
                        type="button"
                        disabled={isExportingImage}
                        onClick={() =>
                          handleDownloadUnifiedReportImage({
                            id: "current_" + Date.now(),
                            date: new Date().toLocaleDateString("ar-EG", {
                              weekday: "long",
                              year: "numeric",
                              month: "long",
                              day: "numeric",
                            }),
                            teamNameA,
                            teamNameB,
                            scoreA: liveScoreA,
                            scoreB: liveScoreB,
                            duration: matchTime,
                            playersA,
                            playersB,
                            mvp,
                            aiInsightsSummary: aiInsights || null,
                          })
                        }
                        className="px-5 py-2.5 rounded-xl bg-white text-emerald-900 hover:bg-emerald-50 text-xs sm:text-sm font-black flex items-center gap-2 cursor-pointer transition-colors disabled:opacity-60"
                      >
                        <FileImage className="w-4 h-4" />
                        <span>{isExportingImage ? "جاري التجهيز..." : "تحميل التقرير كصورة"}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleRestart(true)}
                        className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-bold flex items-center gap-2 cursor-pointer transition-colors"
                      >
                        <RotateCcw className="w-4 h-4" />
                        <span>إعادة بنفس التشكيلة</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleRestart(false)}
                        className="px-5 py-2.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs sm:text-sm font-bold flex items-center gap-2 cursor-pointer transition-colors"
                      >
                        <ArrowRight className="w-4 h-4" />
                        <span>مباراة جديدة</span>
                      </button>
                    </div>
                  </div>

                  {/* MVP + Team Comparison Saturated Solid Bento Grid */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-5">
                    {/* MVP Stadium Yellow Bento Card */}
                    <div className="bg-[#FEF08A] border-2 border-[#FACC15] rounded-3xl p-6 flex flex-col items-center justify-center text-center">
                      <span className="text-xs font-black text-amber-950 mb-3">
                        رجل المباراة (MVP)
                      </span>
                      {mvp ? (
                        <>
                          <div className="w-20 h-20 rounded-2xl overflow-hidden border-2 border-[#0F172A] mb-3 bg-[#0F172A]">
                            <img
                              src={mvpTrophyImg}
                              alt="نجم المباراة"
                              className="w-full h-full object-cover"
                            />
                          </div>
                          <h3 className="text-xl font-black text-slate-900">{mvp.name}</h3>
                          <p className="text-xs text-amber-950 font-black mt-1">{mvp.teamName}</p>
                          <div className="w-full mt-5 bg-white border border-[#FACC15] rounded-2xl p-3.5 text-xs space-y-2">
                            {(() => {
                              const found = [...playersA, ...playersB].find(
                                (p) => p.name === mvp.name
                              );
                              if (!found) return null;
                              return (
                                <>
                                  <div className="flex justify-between">
                                    <span className="text-slate-600 font-bold">الأهداف</span>
                                    <span className="font-mono font-black text-slate-900">
                                      {found.stats.goals}
                                    </span>
                                  </div>
                                  <div className="flex justify-between">
                                    <span className="text-slate-600 font-bold">التمريرات الحاسمة</span>
                                    <span className="font-mono font-black text-slate-900">
                                      {found.stats.assists}
                                    </span>
                                  </div>
                                  <div className="flex justify-between">
                                    <span className="text-slate-600 font-bold">الدفاع والافتكاك</span>
                                    <span className="font-mono font-black text-slate-900">
                                      {found.stats.def_con}
                                    </span>
                                  </div>
                                  <div className="flex justify-between">
                                    <span className="text-slate-600 font-bold">التصديات</span>
                                    <span className="font-mono font-black text-slate-900">
                                      {found.stats.normal_saves + found.stats.penalty_saves}
                                    </span>
                                  </div>
                                </>
                              );
                            })()}
                          </div>
                        </>
                      ) : (
                        <p className="text-sm text-amber-950 font-bold">لا تتوفر بيانات لاعبين.</p>
                      )}
                    </div>

                    {/* Comparison Card */}
                    <div className="md:col-span-2 bg-white border-2 border-slate-200 rounded-3xl p-5 sm:p-6">
                      <div className="flex items-center justify-between border-b-2 border-slate-100 pb-3 mb-4">
                        <div className="flex items-center gap-2">
                          <TrendingUp className="w-5 h-5 text-[#16A34A]" />
                          <h3 className="font-black text-slate-900 text-base">
                            مقارنة إحصائيات الفريقين
                          </h3>
                        </div>
                        <span className="text-xs font-mono font-black text-slate-600">
                          {formatTime(matchTime)}
                        </span>
                      </div>

                      <div className="grid grid-cols-3 text-xs font-black mb-3">
                        <span className="text-[#15803D] truncate">{teamNameA}</span>
                        <span className="text-center text-slate-400">الإحصائية</span>
                        <span className="text-left text-[#1D4ED8] truncate">{teamNameB}</span>
                      </div>

                      <div className="space-y-3">
                        {[
                          { label: "النتيجة النهائية", a: liveScoreA, b: liveScoreB },
                          {
                            label: "التمريرات الحاسمة",
                            a: playersA.reduce((s, p) => s + p.stats.assists, 0),
                            b: playersB.reduce((s, p) => s + p.stats.assists, 0),
                          },
                          {
                            label: "التصديات",
                            a: playersA.reduce(
                              (s, p) => s + p.stats.normal_saves + p.stats.penalty_saves,
                              0
                            ),
                            b: playersB.reduce(
                              (s, p) => s + p.stats.normal_saves + p.stats.penalty_saves,
                              0
                            ),
                          },
                          {
                            label: "الدفاع والافتكاك",
                            a: playersA.reduce((s, p) => s + p.stats.def_con, 0),
                            b: playersB.reduce((s, p) => s + p.stats.def_con, 0),
                          },
                          {
                            label: "ركلات جزاء مهدرة",
                            a: playersA.reduce((s, p) => s + p.stats.penalty_miss, 0),
                            b: playersB.reduce((s, p) => s + p.stats.penalty_miss, 0),
                          },
                        ].map((row) => {
                          const total = row.a + row.b;
                          const pctA = total > 0 ? (row.a / total) * 100 : 50;
                          const pctB = total > 0 ? (row.b / total) * 100 : 50;
                          return (
                            <div key={row.label} className="space-y-1">
                              <div className="flex justify-between text-xs font-black">
                                <span className="font-mono text-[#15803D]">{row.a}</span>
                                <span className="text-slate-700">{row.label}</span>
                                <span className="font-mono text-[#1D4ED8]">{row.b}</span>
                              </div>
                              <div className="h-2.5 w-full bg-slate-100 rounded-full overflow-hidden flex">
                                <div style={{ width: `${pctA}%` }} className="bg-[#16A34A] h-full" />
                                <div style={{ width: `${pctB}%` }} className="bg-[#2563EB] h-full" />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* THE GRILL & TACTICAL STUDIO Bento Module */}
                  <div className="bg-white border-2 border-slate-200 rounded-3xl overflow-hidden">
                    {/* Studio Broadcast Banner Header */}
                    <div className="relative overflow-hidden bg-[#0F172A] text-white p-5 sm:p-6">
                      <img
                        src={grillStudioImg}
                        alt=""
                        aria-hidden="true"
                        className="absolute inset-0 w-full h-full object-cover opacity-40 pointer-events-none"
                      />
                      <div className="absolute inset-0 bg-[#0F172A]/78 pointer-events-none" />
                      <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2 text-[#FACC15] text-xs font-black">
                            <Flame className="w-4 h-4 shrink-0" />
                            <span>استوديو الجريل والتحليل الفني</span>
                          </div>
                          <h3 className="text-xl sm:text-2xl font-black text-white">
                            تحفيل، تكتيك، وروشتة الماتش الجاي
                          </h3>
                        </div>

                        {aiInsights && !isGeneratingInsights && (
                          <button
                            type="button"
                            disabled={isExportingImage}
                            onClick={handleDownloadCoachInsightImage}
                            className="min-h-[42px] text-xs bg-[#FACC15] hover:bg-[#EAB308] text-[#0F172A] px-4 py-2 rounded-2xl font-black flex items-center gap-1.5 cursor-pointer self-start sm:self-auto shrink-0"
                          >
                            <ImageIcon className="w-4 h-4" />
                            <span>تحميل التحليل كصورة</span>
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="p-5 sm:p-6 space-y-5">
                      {isGeneratingInsights ? (
                        <div className="flex flex-col items-center justify-center py-10 gap-2.5 text-slate-500">
                          <Loader2 className="w-7 h-7 text-[#16A34A] animate-spin" />
                          <p className="text-sm font-black text-slate-900">
                            جاري إشعال الجريل وتجهيز التحليل التكتيكي...
                          </p>
                        </div>
                      ) : insightsError ? (
                        <div className="p-4 bg-[#FFE4E6] border-2 border-[#FDA4AF] text-rose-950 rounded-2xl text-xs font-black flex items-center gap-2">
                          <AlertCircle className="w-4 h-4 shrink-0" />
                          <span>{insightsError}</span>
                        </div>
                      ) : (() => {
                        const report = normalizeInsightsReport(
                          aiInsights,
                          teamNameA,
                          playersA,
                          teamNameB,
                          playersB,
                          events
                        );
                        if (!report) {
                          return <p className="text-sm text-slate-500 font-bold">لا تتوفر تحليلات حالياً.</p>;
                        }

                        return (
                          <div className="space-y-4">
                            {/* Studio Segmented Tabs */}
                            <div className="flex flex-wrap gap-2 border-b-2 border-slate-100 pb-3.5">
                              <button
                                type="button"
                                onClick={() => setActiveInsightTab("grill")}
                                className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-black cursor-pointer transition-colors flex items-center gap-1.5 ${
                                  activeInsightTab === "grill"
                                    ? "bg-[#E11D48] text-white"
                                    : "bg-[#FFE4E6] text-rose-950 hover:bg-[#FECDD3]"
                                }`}
                              >
                                <Flame className="w-3.5 h-3.5" />
                                <span>الجريل والتحفيل</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => setActiveInsightTab("summary")}
                                className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-black cursor-pointer transition-colors flex items-center gap-1.5 ${
                                  activeInsightTab === "summary"
                                    ? "bg-[#0F172A] text-white"
                                    : "bg-[#F3F4F8] text-slate-800 hover:bg-slate-200"
                                }`}
                              >
                                <Sparkles className="w-3.5 h-3.5" />
                                <span>ملخص اللقاء</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => setActiveInsightTab("coachA")}
                                className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-black cursor-pointer transition-colors flex items-center gap-1.5 ${
                                  activeInsightTab === "coachA"
                                    ? "bg-[#16A34A] text-white"
                                    : "bg-[#DCFCE7] text-[#052E16] hover:bg-[#BBF7D0]"
                                }`}
                              >
                                <Shield className="w-3.5 h-3.5" />
                                <span>روشتة {teamNameA}</span>
                              </button>

                              {matchMode === "dual" && (
                                <button
                                  type="button"
                                  onClick={() => setActiveInsightTab("coachB")}
                                  className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-black cursor-pointer transition-colors flex items-center gap-1.5 ${
                                    activeInsightTab === "coachB"
                                      ? "bg-[#2563EB] text-white"
                                      : "bg-[#DBEAFE] text-[#0F172A] hover:bg-[#BFDBFE]"
                                  }`}
                                >
                                  <Zap className="w-3.5 h-3.5" />
                                  <span>روشتة {teamNameB}</span>
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() => setActiveInsightTab("mvp")}
                                className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-black cursor-pointer transition-colors flex items-center gap-1.5 ${
                                  activeInsightTab === "mvp"
                                    ? "bg-[#CA8A04] text-white"
                                    : "bg-[#FEF08A] text-amber-950 hover:bg-[#FDE047]"
                                }`}
                              >
                                <Trophy className="w-3.5 h-3.5" />
                                <span>نجم المباراة</span>
                              </button>
                            </div>

                            {/* Tab 1: THE GRILL (Comedic Banter + Match Hype) */}
                            {activeInsightTab === "grill" && (
                              <div className="space-y-4">
                                <div className="bg-[#FEF08A] border-2 border-[#FACC15] rounded-2xl p-4">
                                  <span className="text-xs font-black text-amber-950 block mb-1">
                                    عنوان السهرة
                                  </span>
                                  <p className="text-sm sm:text-base font-black text-slate-950 leading-relaxed">
                                    {report.matchSummary}
                                  </p>
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                                  {(report.grillRoast || []).map((roast, idx) => {
                                    const tilePalette =
                                      idx % 3 === 0
                                        ? "bg-[#FFE4E6] border-[#FDA4AF] text-rose-950"
                                        : idx % 3 === 1
                                        ? "bg-[#EDE9FE] border-[#A78BFA] text-[#2E1065]"
                                        : "bg-[#DCFCE7] border-[#4ADE80] text-[#052E16]";
                                    return (
                                      <div
                                        key={idx}
                                        className={`border-2 rounded-2xl p-4 flex items-start gap-3 ${tilePalette}`}
                                      >
                                        <span className="w-8 h-8 rounded-xl bg-[#0F172A] text-[#FACC15] font-mono font-black text-xs flex items-center justify-center shrink-0">
                                          #{idx + 1}
                                        </span>
                                        <p className="text-xs sm:text-sm font-black leading-relaxed">
                                          {roast}
                                        </p>
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            )}

                            {/* Tab 2: MATCH SUMMARY */}
                            {activeInsightTab === "summary" && (
                              <div className="bg-[#F3F4F8] border-2 border-slate-200 rounded-2xl p-5 space-y-3">
                                <h4 className="text-sm font-black text-slate-900">
                                  قصة المباراة من الاستوديو
                                </h4>
                                <div className="space-y-1">{renderMarkdownLines(report.matchSummary)}</div>
                              </div>
                            )}

                            {/* Tab 3: TEAM A ADVICE BENTO */}
                            {activeInsightTab === "coachA" && (
                              <div className="space-y-4">
                                {report.adviceA && (
                                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                                    <div className="bg-[#DCFCE7] border-2 border-[#4ADE80] rounded-2xl p-4 space-y-1.5">
                                      <div className="flex items-center gap-1.5 text-xs font-black text-[#052E16]">
                                        <CheckCircle className="w-4 h-4 text-[#16A34A]" />
                                        <span>نقطة القوة</span>
                                      </div>
                                      <p className="text-xs sm:text-sm font-bold text-[#14532D] leading-relaxed">
                                        {report.adviceA.strength}
                                      </p>
                                    </div>
                                    <div className="bg-[#FFE4E6] border-2 border-[#FDA4AF] rounded-2xl p-4 space-y-1.5">
                                      <div className="flex items-center gap-1.5 text-xs font-black text-rose-950">
                                        <AlertTriangle className="w-4 h-4 text-rose-700" />
                                        <span>ثغرة تحتاج علاج</span>
                                      </div>
                                      <p className="text-xs sm:text-sm font-bold text-rose-900 leading-relaxed">
                                        {report.adviceA.weakness}
                                      </p>
                                    </div>
                                    <div className="bg-[#FEF08A] border-2 border-[#FACC15] rounded-2xl p-4 space-y-1.5">
                                      <div className="flex items-center gap-1.5 text-xs font-black text-amber-950">
                                        <Lightbulb className="w-4 h-4 text-amber-800" />
                                        <span>روشتة الماتش الجاي</span>
                                      </div>
                                      <p className="text-xs sm:text-sm font-bold text-slate-950 leading-relaxed">
                                        {report.adviceA.tip}
                                      </p>
                                    </div>
                                  </div>
                                )}
                                <div className="bg-[#F3F4F8] border-2 border-slate-200 rounded-2xl p-4 sm:p-5">
                                  <h4 className="text-sm font-black text-[#052E16] mb-2">
                                    {report.adviceA?.headline || `تحليل ${teamNameA}`}
                                  </h4>
                                  {renderMarkdownLines(report.insightsA)}
                                </div>
                              </div>
                            )}

                            {/* Tab 4: TEAM B ADVICE BENTO */}
                            {activeInsightTab === "coachB" && (
                              <div className="space-y-4">
                                {report.adviceB && (
                                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                                    <div className="bg-[#DBEAFE] border-2 border-[#60A5FA] rounded-2xl p-4 space-y-1.5">
                                      <div className="flex items-center gap-1.5 text-xs font-black text-[#0F172A]">
                                        <CheckCircle className="w-4 h-4 text-[#2563EB]" />
                                        <span>نقطة القوة</span>
                                      </div>
                                      <p className="text-xs sm:text-sm font-bold text-[#1E40AF] leading-relaxed">
                                        {report.adviceB.strength}
                                      </p>
                                    </div>
                                    <div className="bg-[#FFE4E6] border-2 border-[#FDA4AF] rounded-2xl p-4 space-y-1.5">
                                      <div className="flex items-center gap-1.5 text-xs font-black text-rose-950">
                                        <AlertTriangle className="w-4 h-4 text-rose-700" />
                                        <span>ثغرة تحتاج علاج</span>
                                      </div>
                                      <p className="text-xs sm:text-sm font-bold text-rose-900 leading-relaxed">
                                        {report.adviceB.weakness}
                                      </p>
                                    </div>
                                    <div className="bg-[#FEF08A] border-2 border-[#FACC15] rounded-2xl p-4 space-y-1.5">
                                      <div className="flex items-center gap-1.5 text-xs font-black text-amber-950">
                                        <Lightbulb className="w-4 h-4 text-amber-800" />
                                        <span>روشتة الماتش الجاي</span>
                                      </div>
                                      <p className="text-xs sm:text-sm font-bold text-slate-950 leading-relaxed">
                                        {report.adviceB.tip}
                                      </p>
                                    </div>
                                  </div>
                                )}
                                <div className="bg-[#F3F4F8] border-2 border-slate-200 rounded-2xl p-4 sm:p-5">
                                  <h4 className="text-sm font-black text-[#0F172A] mb-2">
                                    {report.adviceB?.headline || `تحليل ${teamNameB}`}
                                  </h4>
                                  {renderMarkdownLines(report.insightsB)}
                                </div>
                              </div>
                            )}

                            {/* Tab 5: MVP SPOTLIGHT */}
                            {activeInsightTab === "mvp" && (
                              <div className="bg-[#FEF08A] border-2 border-[#FACC15] rounded-2xl p-6 flex flex-col sm:flex-row items-center gap-5">
                                <div className="w-24 h-24 rounded-2xl overflow-hidden border-2 border-[#0F172A] shrink-0 bg-[#0F172A]">
                                  <img
                                    src={mvpTrophyImg}
                                    alt="نجم المباراة"
                                    className="w-full h-full object-cover"
                                  />
                                </div>
                                <div className="text-center sm:text-right space-y-1.5">
                                  <span className="text-xs font-black text-amber-950">
                                    نجم السهرة (MVP) · {report.overallMvpTeam}
                                  </span>
                                  <h4 className="text-2xl font-black text-slate-950">
                                    {report.overallMvpName}
                                  </h4>
                                  <p className="text-sm font-bold text-slate-900 leading-relaxed">
                                    {report.overallMvpReason}
                                  </p>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  </div>

                  {/* Final Full Stats Tables */}
                  <div className="space-y-6">
                    <StatsTable
                      players={playersA}
                      onUpdateStat={handleUpdateStat}
                      teamName={teamNameA}
                      teamSide="A"
                      startIndex={1}
                      matchFinished={matchStatus === "finished"}
                    />
                    {matchMode === "dual" && (
                      <StatsTable
                        players={playersB}
                        onUpdateStat={handleUpdateStat}
                        teamName={teamNameB}
                        teamSide="B"
                        startIndex={8}
                        matchFinished={matchStatus === "finished"}
                      />
                    )}
                  </div>
                </motion.div>
              )}
            </>
          )}
        </main>

      {/* HISTORIC MATCH DETAILS MODAL */}
      <AnimatePresence>
        {viewingHistoryInsights && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs z-50 flex items-end sm:items-center justify-center p-0 sm:p-4"
            onClick={() => setViewingHistoryInsights(null)}
          >
            <motion.div
              initial={{ scale: 0.97, y: 16 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.97, y: 16 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white border border-slate-200 w-full max-w-4xl max-h-[90vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl p-5 sm:p-7 flex flex-col gap-5 shadow-xl pb-safe"
              dir="rtl"
            >
              {/* Modal Header */}
              <div className="flex items-center justify-between border-b border-slate-100 pb-4">
                <div className="min-w-0">
                  <h3 className="font-black text-slate-900 text-base sm:text-lg truncate">
                    تفاصيل المباراة
                  </h3>
                  <p className="text-xs text-slate-500 font-semibold mt-0.5 truncate flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5" />
                    <span>{viewingHistoryInsights.date}</span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setViewingHistoryInsights(null)}
                  className="w-8 h-8 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Modal Score Banner */}
              <div className="pitch-turf-bg text-white rounded-xl p-4 sm:p-5 flex items-center justify-between gap-4">
                <div className="flex-1 text-right min-w-0">
                  <span className="text-[11px] text-emerald-200 font-bold block">الفريق الأول</span>
                  <span className="text-sm sm:text-base font-black truncate block">
                    {viewingHistoryInsights.teamNameA}
                  </span>
                </div>
                <div className="flex items-center gap-3 font-mono tabular-nums shrink-0">
                  <span className="text-3xl font-black">{viewingHistoryInsights.scoreA}</span>
                  <span className="text-emerald-200 font-bold">-</span>
                  <span className="text-3xl font-black">{viewingHistoryInsights.scoreB}</span>
                </div>
                <div className="flex-1 text-left min-w-0">
                  <span className="text-[11px] text-blue-200 font-bold block">الفريق الثاني</span>
                  <span className="text-sm sm:text-base font-black truncate block">
                    {viewingHistoryInsights.teamNameB}
                  </span>
                </div>
              </div>

              {/* Quick Summary Strip */}
              <div className="grid grid-cols-3 gap-3 text-center">
                <div className="bg-slate-50 border border-slate-200 p-3 rounded-xl">
                  <span className="text-[11px] text-slate-500 block font-bold">المدة</span>
                  <span className="text-base font-mono font-black text-slate-900">
                    {formatTime(viewingHistoryInsights.duration)}
                  </span>
                </div>
                <div className="bg-slate-50 border border-slate-200 p-3 rounded-xl">
                  <span className="text-[11px] text-slate-500 block font-bold">الأحداث</span>
                  <span className="text-base font-mono font-black text-slate-900">
                    {viewingHistoryInsights.eventsCount}
                  </span>
                </div>
                <div className="bg-amber-50 border border-amber-200 p-3 rounded-xl">
                  <span className="text-[11px] text-amber-700 block font-bold">الأفضل</span>
                  <span className="text-xs font-black text-amber-900 truncate block mt-0.5">
                    {viewingHistoryInsights.mvp?.name || "—"}
                  </span>
                </div>
              </div>

              <div className="flex justify-center">
                <button
                  type="button"
                  disabled={isExportingImage}
                  onClick={() => handleDownloadUnifiedReportImage(viewingHistoryInsights)}
                  className="px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold flex items-center gap-2 cursor-pointer transition-colors disabled:opacity-60"
                >
                  <FileImage className="w-4 h-4" />
                  <span>{isExportingImage ? "جاري التصدير..." : "تنزيل التقرير كصورة"}</span>
                </button>
              </div>

              {/* Modal Tabs */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-1 p-1 bg-slate-100 rounded-xl border border-slate-200">
                {[
                  { id: "insights", label: "التحليل الفني" },
                  { id: "events", label: "سجل الأحداث" },
                  { id: "ratings", label: "التقييمات" },
                  { id: "momentum", label: "منحنى الزخم" },
                  { id: "uploads", label: "المرفقات" },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setHistoryModalTab(tab.id as any)}
                    className={`py-2 px-2 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                      historyModalTab === tab.id
                        ? "bg-white text-emerald-800 shadow-xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {/* Modal Tab Panels */}
              {historyModalTab === "insights" && (
                <div className="space-y-4">
                  {(() => {
                    const histReport = normalizeInsightsReport(
                      viewingHistoryInsights.aiInsightsSummary,
                      viewingHistoryInsights.teamNameA,
                      viewingHistoryInsights.playersA || [],
                      viewingHistoryInsights.teamNameB,
                      viewingHistoryInsights.playersB || [],
                      viewingHistoryInsights.events || []
                    );
                    if (!histReport) {
                      return (
                        <div className="text-center py-8 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-500 font-semibold">
                          لا يتوفر تحليل فني محفوظ لهذه المباراة.
                        </div>
                      );
                    }
                    return (
                      <>
                        <div className="p-4 bg-[#FEF08A] border-2 border-[#FACC15] rounded-2xl">
                          <span className="text-xs text-amber-950 font-black block mb-1">
                            ملخص الاستوديو
                          </span>
                          <p className="text-xs sm:text-sm text-slate-950 font-bold leading-relaxed">
                            {histReport.matchSummary}
                          </p>
                        </div>

                        {histReport.grillRoast && histReport.grillRoast.length > 0 && (
                          <div className="space-y-2">
                            <span className="text-xs font-black text-rose-800 flex items-center gap-1.5">
                              <Flame className="w-3.5 h-3.5" />
                              <span>الجريل والتحفيل الكوميدي</span>
                            </span>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                              {histReport.grillRoast.map((r, i) => (
                                <div
                                  key={i}
                                  className="p-3 bg-[#FFE4E6] border-2 border-[#FDA4AF] rounded-2xl text-xs font-black text-rose-950 leading-relaxed"
                                >
                                  {r}
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          <div className="p-4 bg-[#DCFCE7] border-2 border-[#4ADE80] rounded-2xl space-y-2">
                            <span className="text-xs text-[#052E16] font-black block">
                              {viewingHistoryInsights.teamNameA}
                            </span>
                            <p className="text-xs text-[#14532D] font-bold leading-relaxed">
                              {histReport.insightsA}
                            </p>
                            {histReport.adviceA?.tip && (
                              <p className="text-[11px] font-black text-[#052E16] pt-2 border-t border-black/10">
                                نصيحة: {histReport.adviceA.tip}
                              </p>
                            )}
                          </div>
                          <div className="p-4 bg-[#DBEAFE] border-2 border-[#60A5FA] rounded-2xl space-y-2">
                            <span className="text-xs text-[#0F172A] font-black block">
                              {viewingHistoryInsights.teamNameB}
                            </span>
                            <p className="text-xs text-[#1E3A8A] font-bold leading-relaxed">
                              {histReport.insightsB}
                            </p>
                            {histReport.adviceB?.tip && (
                              <p className="text-[11px] font-black text-[#0F172A] pt-2 border-t border-black/10">
                                نصيحة: {histReport.adviceB.tip}
                              </p>
                            )}
                          </div>
                        </div>
                      </>
                    );
                  })()}
                </div>
              )}

              {historyModalTab === "events" && (
                <div className="space-y-3 max-h-[42vh] overflow-y-auto">
                  {!viewingHistoryInsights.events || viewingHistoryInsights.events.length === 0 ? (
                    <div className="text-center py-8 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-500">
                      لا توجد أحداث مسجلة لهذه المباراة.
                    </div>
                  ) : (
                    viewingHistoryInsights.events.map((ev, idx) => {
                      const isConfirming = confirmingDeleteEventId === ev.id;
                      return (
                        <div
                          key={ev.id || idx}
                          className="bg-slate-50 border border-slate-200 p-3.5 rounded-xl text-xs space-y-1.5"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-mono font-bold px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-700">
                              {ev.timestamp}
                            </span>
                            {!isConfirming ? (
                              <button
                                type="button"
                                onClick={() => setConfirmingDeleteEventId(ev.id)}
                                className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            ) : (
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleDeleteHistoryEvent(viewingHistoryInsights.id, ev.id)
                                  }
                                  className="px-2 py-0.5 rounded bg-red-600 text-white text-[10px] font-bold cursor-pointer"
                                >
                                  حذف
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmingDeleteEventId(null)}
                                  className="px-2 py-0.5 rounded bg-slate-200 text-slate-700 text-[10px] font-bold cursor-pointer"
                                >
                                  إلغاء
                                </button>
                              </div>
                            )}
                          </div>
                          <p className="font-bold text-slate-900">{ev.explanation}</p>
                          <p className="text-slate-500">النص: &quot;{ev.transcription}&quot;</p>
                        </div>
                      );
                    })
                  )}
                </div>
              )}

              {historyModalTab === "ratings" && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {[
                    {
                      title: viewingHistoryInsights.teamNameA,
                      players: viewingHistoryInsights.playersA,
                      start: 1,
                      accent: "text-emerald-700",
                    },
                    {
                      title: viewingHistoryInsights.teamNameB,
                      players: viewingHistoryInsights.playersB,
                      start: 8,
                      accent: "text-blue-700",
                    },
                  ].map((group) => (
                    <div
                      key={group.title}
                      className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2.5"
                    >
                      <h4 className={`text-xs font-black ${group.accent}`}>{group.title}</h4>
                      <div className="space-y-2 max-h-[35vh] overflow-y-auto">
                        {group.players.map((p, idx) => {
                          const rate = calculatePlayerLiveRating(p, false);
                          const style = getRatingColorClass(rate);
                          return (
                            <div
                              key={p.id}
                              className="flex items-center justify-between gap-2 bg-white border border-slate-200 px-3 py-2 rounded-lg"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="text-[11px] font-mono text-slate-500 font-bold">
                                  {idx + group.start}
                                </span>
                                <span
                                  className={`text-[11px] px-1.5 py-0.5 rounded font-mono font-black border ${style.bg} ${style.text} ${style.border}`}
                                >
                                  {rate.toFixed(1)}
                                </span>
                                <span className="text-xs font-bold text-slate-900 truncate">
                                  {p.name}
                                </span>
                              </div>
                              <span className="text-[11px] font-mono text-slate-500 shrink-0">
                                {p.stats.goals} هدف · {p.stats.assists} أسيست
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {historyModalTab === "momentum" &&
                (() => {
                  const mPoints = calculateMatchMomentum(viewingHistoryInsights.events || []);
                  const chartWidth = 460;
                  const chartHeight = 140;
                  const pad = 20;
                  const midY = chartHeight / 2;
                  const gapX = (chartWidth - pad * 2) / Math.max(1, mPoints.length - 1);
                  const maxAbsolute = Math.max(...mPoints.map((p) => Math.abs(p.val)), 4);
                  const scaleMultiplier = (chartHeight / 2 - pad) / maxAbsolute;

                  return (
                    <div className="space-y-3">
                      <div className="flex justify-between text-xs font-bold">
                        <span className="text-emerald-700">
                          ▲ {viewingHistoryInsights.teamNameA}
                        </span>
                        <span className="text-blue-700">
                          ▼ {viewingHistoryInsights.teamNameB}
                        </span>
                      </div>
                      <div className="bg-slate-50 border border-slate-200 rounded-xl p-4">
                        <svg
                          viewBox={`0 0 ${chartWidth} ${chartHeight}`}
                          className="w-full h-[140px] overflow-visible"
                        >
                          <line
                            x1={pad}
                            y1={midY}
                            x2={chartWidth - pad}
                            y2={midY}
                            stroke="#CBD5E1"
                            strokeWidth="1.5"
                            strokeDasharray="3,3"
                          />
                          {mPoints.map((item, idx) => {
                            const posX = pad + idx * gapX;
                            const valY = item.val * scaleMultiplier;
                            const barColor = item.val >= 0 ? "#15803D" : "#1D4ED8";
                            return (
                              <g key={idx}>
                                <line
                                  x1={posX}
                                  y1={midY}
                                  x2={posX}
                                  y2={midY - valY}
                                  stroke={barColor}
                                  strokeWidth="4"
                                  strokeLinecap="round"
                                />
                                <circle cx={posX} cy={midY - valY} r="2.5" fill={barColor} />
                              </g>
                            );
                          })}
                        </svg>
                      </div>
                    </div>
                  );
                })()}

              {historyModalTab === "uploads" && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {(
                    [
                      { slot: "statsReportA", label: `تقرير إحصائيات ${viewingHistoryInsights.teamNameA}` },
                      { slot: "statsReportB", label: `تقرير إحصائيات ${viewingHistoryInsights.teamNameB}` },
                      { slot: "managerReportA", label: `مذكرة مدرب ${viewingHistoryInsights.teamNameA}` },
                      { slot: "managerReportB", label: `مذكرة مدرب ${viewingHistoryInsights.teamNameB}` },
                    ] as const
                  ).map(({ slot, label }) => {
                    const url = (viewingHistoryInsights as any)[`${slot}Url`];
                    const name = (viewingHistoryInsights as any)[`${slot}Name`];
                    const fileKey = `${viewingHistoryInsights.id}-${slot}`;
                    const isConfirming = confirmingDeleteFileKey === fileKey;

                    return (
                      <div
                        key={slot}
                        className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-3"
                      >
                        <span className="text-xs font-extrabold text-slate-800 block">{label}</span>
                        {url ? (
                          <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-2">
                            <p className="text-xs font-bold text-slate-800 truncate">{name}</p>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => handleDownloadUploadedFile(url, name || slot)}
                                className="flex-1 bg-slate-100 hover:bg-slate-200 text-slate-800 px-3 py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                              >
                                <Download className="w-3.5 h-3.5 text-emerald-700" />
                                <span>تنزيل</span>
                              </button>
                              {!isConfirming ? (
                                <button
                                  type="button"
                                  onClick={() => setConfirmingDeleteFileKey(fileKey)}
                                  className="p-1.5 rounded-lg bg-red-50 text-red-600 hover:bg-red-100 cursor-pointer"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              ) : (
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleDeleteReportFile(viewingHistoryInsights.id, slot)
                                    }
                                    className="p-1.5 rounded-lg bg-red-600 text-white cursor-pointer"
                                  >
                                    <Check className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmingDeleteFileKey(null)}
                                    className="p-1.5 rounded-lg bg-slate-200 text-slate-700 cursor-pointer"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>
                        ) : (
                          <label className="border-2 border-dashed border-slate-300 hover:border-emerald-700 bg-white rounded-xl p-5 flex flex-col items-center justify-center gap-1.5 cursor-pointer transition-colors">
                            <Upload className="w-5 h-5 text-slate-400" />
                            <span className="text-xs font-bold text-slate-700">رفع ملف مرفق</span>
                            <span className="text-[11px] text-slate-400">بحد أقصى 1.5 ميجابايت</span>
                            <input
                              type="file"
                              className="hidden"
                              onChange={(e) =>
                                handleUploadReportFile(e, viewingHistoryInsights.id, slot)
                              }
                            />
                          </label>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Clean Desktop Footer (hidden on mobile where Bottom Tab Bar anchors the UI) */}
      <footer className="hidden lg:block bg-white border-t border-slate-200 py-4 text-center text-xs text-slate-500 mt-8">
        <p className="font-semibold">
          راصد · رصد وتحليل مباريات كرة القدم بالصوت © {new Date().getFullYear()}
        </p>
      </footer>

      {/* Fixed Mobile Bottom Tab Bar (< lg) */}
      <nav
        aria-label="التنقل الرئيسي"
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-md border-t-2 border-slate-200 pb-safe"
        id="mobile-bottom-nav"
      >
        <div className="grid grid-cols-4 h-16">
          {[
            { id: "match" as const, label: "المباراة", icon: Activity, activeColor: "text-[#16A34A]", barColor: "bg-[#16A34A]" },
            { id: "leaders" as const, label: "النجوم", icon: Star, activeColor: "text-[#6D28D9]", barColor: "bg-[#6D28D9]" },
            { id: "squads" as const, label: "التقسيمة", icon: Shuffle, activeColor: "text-[#CA8A04]", barColor: "bg-[#EAB308]" },
            { id: "history" as const, label: "السجل", icon: History, count: matchHistory.length, activeColor: "text-[#2563EB]", barColor: "bg-[#2563EB]" },
          ].map((tab) => {
            const Icon = tab.icon;
            const isActive = currentTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCurrentTab(tab.id)}
                className={`relative min-h-[44px] flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                  isActive ? tab.activeColor : "text-slate-500 hover:text-slate-900"
                }`}
              >
                {isActive && (
                  <span className={`absolute top-0 w-10 h-1 rounded-b-full ${tab.barColor}`} />
                )}
                <div className="relative">
                  <Icon className={`w-5 h-5 ${isActive ? "stroke-[2.4]" : ""}`} />
                  {tab.count && tab.count > 0 ? (
                    <span className="absolute -top-1.5 -left-2.5 min-w-[16px] h-4 px-1 rounded-full bg-[#2563EB] text-white text-[9px] font-mono font-bold flex items-center justify-center">
                      {tab.count > 99 ? "99+" : tab.count}
                    </span>
                  ) : null}
                </div>
                <span className={`text-[11px] leading-none ${isActive ? "font-black" : "font-bold"}`}>
                  {tab.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
