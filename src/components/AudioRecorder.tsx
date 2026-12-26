import React, { useState, useRef, useEffect } from "react";
import {
  Mic,
  Square,
  Send,
  Loader2,
  AlertCircle,
  CheckCircle2,
  Edit3,
  Check,
  X,
  Zap,
} from "lucide-react";
import { playMicToggle } from "../utils/soundEffects";

interface AudioRecorderProps {
  players: string[];
  numbers?: number[];
  onEventsProcessed: (
    events: any[],
    transcription: string,
    unmatchedName?: string,
    success?: boolean
  ) => void;
  activeMatch: boolean;
  isOnline: boolean;
  onQueueOfflineEvent: (
    type: "audio" | "text",
    data: { text?: string; audioBase64?: string; mimeType?: string }
  ) => void;
  textAccent?: string;
  bgAccent?: string;
  hoverAccent?: string;
  badgeColor?: string;
  badgeLight?: string;
  iconColor?: string;
  inputFocus?: string;
  buttonShadow?: string;
  onRecordingStart?: () => void;
  onUndoEvents?: (events: Array<{ player: string; stat: string; change: number }>) => void;
  /** Changes on every new match: the capture log starts empty for each match. */
  resetSignal?: number;
  /** Demo lineup loaded: show a sample for every player and every stat. */
  demoSamples?: boolean;
}

const WAVE_BAR_DELAYS = [
  "0ms", "120ms", "240ms", "80ms", "300ms", "160ms",
  "40ms", "200ms", "280ms", "100ms", "220ms", "60ms",
];

const QUICK_SAMPLE_PHRASES = [
  "صلاح جاب جون",
  "مرموش أسيست",
  "بونو صد كورة",
];

/** One sample sentence per stat key, built from the player's own name. */
const DEMO_STAT_SAMPLES: Array<{ key: string; build: (name: string) => string }> = [
  { key: "goals", build: (n) => `${n} جاب جون` },
  { key: "assists", build: (n) => `${n} عمل أسيست` },
  { key: "def_con", build: (n) => `${n} قطع كورة` },
  { key: "normal_saves", build: (n) => `${n} صد كورة` },
  { key: "penalty_saves", build: (n) => `${n} صد ضربة جزاء` },
  { key: "penalty_miss", build: (n) => `${n} ضيع ضربة جزاء` },
  { key: "penalty_goal", build: (n) => `${n} جاب جون من ضربة جزاء` },
  { key: "own_goal", build: (n) => `${n} جاب هدف عكسي` },
  { key: "goal_cons", build: (n) => `${n} استقبل هدف` },
];

// The AI can be down for a moment (provider blip, redeploy): a failed sentence
// retries itself this many times, this far apart, before it waits for the player.
const MAX_TRANSIENT_RETRIES = 3;
const TRANSIENT_RETRY_MS = 20_000;

export default function AudioRecorder({
  players,
  numbers,
  onEventsProcessed,
  activeMatch,
  isOnline,
  onQueueOfflineEvent,
  onRecordingStart,
  onUndoEvents,
  resetSignal,
  demoSamples,
}: AudioRecorderProps) {
  const hasSpeechSupport =
    typeof window !== "undefined" &&
    Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);

  const [isRecording, setIsRecording] = useState(false);
  const [activeOperations, setActiveOperations] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [manualText, setManualText] = useState("");
  // Demo lineup only: which player's samples are on screen.
  const [demoSamplePlayer, setDemoSamplePlayer] = useState("");
  type CaptureStatus = "pending" | "processing" | "done" | "unknown" | "error" | "undone";
  interface CaptureItem {
    id: string;
    text: string;
    clock: string;
    status: CaptureStatus;
    events?: Array<{ player: string; stat: string; change: number }>;
    note?: string;
    source?: string;
    /** Automatic retries already spent on a server-side failure. */
    retries?: number;
  }
  const [captureLog, setCaptureLog] = useState<CaptureItem[]>(() => {
    try {
      const raw = typeof window !== "undefined" ? window.localStorage.getItem("kawera_capture_log") : null;
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? (parsed as CaptureItem[]) : [];
    } catch {
      return [];
    }
  });
  const queueBusyRef = useRef(false);
  // Hands-free: the mic stays listening on the match screen and every spoken
  // sentence is logged the moment the speaker pauses.
  const [handsFree, setHandsFree] = useState(true);
  // Two engines: the browser's Web Speech service (fast when it works) and a
  // MediaRecorder upload that is transcribed on our server (always available).
  const [micEngine, setMicEngine] = useState<"speech" | "recorder">(
    hasSpeechSupport ? "speech" : "recorder"
  );
  const mediaRecorderRef = useRef<any>(null);
  const mediaStreamRef = useRef<any>(null);
  const mediaChunksRef = useRef<any[]>([]);
  const audioCtxRef = useRef<any>(null);
  const silenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [transcribing, setTranscribing] = useState(false);
  const autoFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Keep the demo sample picker pointing at a player that is actually on the pitch.
  useEffect(() => {
    if (!demoSamples) return;
    if (players.length === 0) {
      if (demoSamplePlayer !== "") setDemoSamplePlayer("");
      return;
    }
    if (!demoSamplePlayer || !players.includes(demoSamplePlayer)) {
      setDemoSamplePlayer(players[0]);
    }
  }, [demoSamples, players.join("|"), demoSamplePlayer]);

  useEffect(() => {
    if (resetSignal === undefined) return;
    setCaptureLog([]);
    setLiveTranscript("");
    try {
      window.localStorage.setItem("kawera_capture_log", "[]");
    } catch {
      // ignore storage errors
    }
  }, [resetSignal]);

  useEffect(() => {
    try {
      window.localStorage.setItem("kawera_capture_log", JSON.stringify(captureLog));
    } catch {
      // storage full or blocked: the log still works in memory
    }
  }, [captureLog]);
  const [liveTranscript, setLiveTranscript] = useState("");
  const [lastTranscript, setLastTranscript] = useState<string | null>(null);
  const [lastEvents, setLastEvents] = useState<Array<{ player: string; explanation: string }>>([]);
  const [lastStatus, setLastStatus] = useState<"success" | "warning" | "error" | null>(null);

  const [isEditingLast, setIsEditingLast] = useState(false);
  const [editedTranscript, setEditedTranscript] = useState("");

  const speechRecognitionRef = useRef<any>(null);
  const isRecordingRef = useRef<boolean>(false);
  const accumulatedFinalRef = useRef<string>("");
  const interimRef = useRef<string>("");
  const speechTranscriptRef = useRef<string>("");
  const speechSubmitDoneRef = useRef<boolean>(false);
  // One utterance may only reach the AI once, whichever flush path fires first.
  const utteranceSeqRef = useRef<number>(0);
  const submittedSeqRef = useRef<number>(-1);
  const stopFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      isRecordingRef.current = false;
      if (stopFlushTimerRef.current) {
        clearTimeout(stopFlushTimerRef.current);
      }
      stopSpeechRecognition();
    };
  }, []);

  const stopSpeechRecognition = () => {
    if (speechRecognitionRef.current) {
      try {
        speechRecognitionRef.current.onend = null;
        speechRecognitionRef.current.onerror = null;
        speechRecognitionRef.current.stop();
      } catch {
        // ignore already stopped
      }
      speechRecognitionRef.current = null;
    }
  };

  const cleanupRecorder = () => {
    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    try {
      audioCtxRef.current?.close?.();
    } catch {}
    audioCtxRef.current = null;
    try {
      mediaStreamRef.current?.getTracks?.().forEach((t: any) => t.stop());
    } catch {}
    mediaStreamRef.current = null;
    mediaRecorderRef.current = null;
  };

  // Phones record webm/opus, which the transcription model cannot decode, so the
  // clip is decoded here and re-encoded as 16k mono WAV before it is uploaded.
  const toWavBlob = async (blob: Blob): Promise<{ blob: Blob; mimeType: string }> => {
    try {
      const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext;
      const Offline = (window as any).OfflineAudioContext || (window as any).webkitOfflineAudioContext;
      if (!Ctx || !Offline) return { blob, mimeType: blob.type || "audio/webm" };
      const arr = await blob.arrayBuffer();
      const ctx = new Ctx();
      const decoded = await ctx.decodeAudioData(arr.slice(0));
      try {
        await ctx.close();
      } catch {}
      const rate = 16000;
      const frames = Math.max(1, Math.ceil(decoded.duration * rate));
      const offline = new Offline(1, frames, rate);
      const src = offline.createBufferSource();
      src.buffer = decoded;
      src.connect(offline.destination);
      src.start();
      const rendered = await offline.startRendering();
      const samples = rendered.getChannelData(0);
      const buffer = new ArrayBuffer(44 + samples.length * 2);
      const view = new DataView(buffer);
      const writeStr = (offset: number, text: string) => {
        for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
      };
      writeStr(0, "RIFF");
      view.setUint32(4, 36 + samples.length * 2, true);
      writeStr(8, "WAVE");
      writeStr(12, "fmt ");
      view.setUint32(16, 16, true);
      view.setUint16(20, 1, true);
      view.setUint16(22, 1, true);
      view.setUint32(24, rate, true);
      view.setUint32(28, rate * 2, true);
      view.setUint16(32, 2, true);
      view.setUint16(34, 16, true);
      writeStr(36, "data");
      view.setUint32(40, samples.length * 2, true);
      let offset = 44;
      for (let i = 0; i < samples.length; i++, offset += 2) {
        const sample = Math.max(-1, Math.min(1, samples[i]));
        view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      }
      return { blob: new Blob([buffer], { type: "audio/wav" }), mimeType: "audio/wav" };
    } catch {
      return { blob, mimeType: blob.type || "audio/webm" };
    }
  };

  const transcribeClip = async (blob: Blob) => {
    if (!blob || blob.size < 600) {
      setError("مسمعتش كلام واضح — قرّب من المايك أو اكتب الحدث بالأسفل.");
      return;
    }
    setTranscribing(true);
    try {
      const converted = await toWavBlob(blob);
      const buf = await converted.blob.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let binary = "";
      const step = 0x8000;
      for (let i = 0; i < bytes.length; i += step) {
        binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + step)) as any);
      }
      const audioBase64 = btoa(binary);
      const res = await fetch("/api/transcribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ audioBase64, mimeType: converted.mimeType }),
      });
      const data = await res.json().catch(() => ({} as any));
      const text = String(data?.text || "").trim();
      if (!res.ok || !text) {
        setError("تحويل الصوت مش متاح دلوقتي — اكتب الحدث بالأسفل وسيتم تحليله فورًا.");
        return;
      }
      setError(null);
      setLiveTranscript(text);
      submitTextToAi(text);
    } catch {
      setError("تحويل الصوت مش متاح دلوقتي — اكتب الحدث بالأسفل وسيتم تحليله فورًا.");
    } finally {
      setTranscribing(false);
    }
  };

  const stopRecorder = () => {
    isRecordingRef.current = false;
    setIsRecording(false);
    try {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
        mediaRecorderRef.current.stop();
      }
    } catch {}
  };

  const startRecorder = async () => {
    if (isRecordingRef.current) return;
    try {
      onRecordingStart?.();
    } catch {}
    setError(null);
    setLiveTranscript("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      const mr = new MediaRecorder(stream);
      mediaRecorderRef.current = mr;
      mediaChunksRef.current = [];
      mr.ondataavailable = (ev: any) => {
        if (ev?.data && ev.data.size > 0) mediaChunksRef.current.push(ev.data);
      };
      mr.onstop = () => {
        const type = mr.mimeType || "audio/webm";
        const blob = new Blob(mediaChunksRef.current, { type });
        mediaChunksRef.current = [];
        cleanupRecorder();
        void transcribeClip(blob);
      };
      mr.start();
      isRecordingRef.current = true;
      setIsRecording(true);

      // Stop by itself once the speaker pauses, so the log keeps filling hands-free.
      const Ctx = (window as any).AudioContext || (window as any).webkitAudioContext;
      if (Ctx) {
        const ctx = new Ctx();
        audioCtxRef.current = ctx;
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 1024;
        src.connect(analyser);
        const data = new Uint8Array(analyser.fftSize);
        let lastLoud = Date.now();
        const started = Date.now();
        const tick = () => {
          if (!isRecordingRef.current) return;
          analyser.getByteTimeDomainData(data);
          let peak = 0;
          for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i] - 128));
          if (peak > 6) lastLoud = Date.now();
          const quietFor = Date.now() - lastLoud;
          const totalFor = Date.now() - started;
          if ((quietFor > 1500 && totalFor > 1200) || totalFor > 15000) {
            stopRecorder();
            return;
          }
          silenceTimerRef.current = setTimeout(tick, 120);
        };
        tick();
      }
    } catch {
      cleanupRecorder();
      isRecordingRef.current = false;
      setIsRecording(false);
      setError("مش قادر أوصل للمايك. اسمح للمتصفح بالوصول للميكروفون أو اكتب الحدث بالأسفل.");
    }
  };

  // A spoken sentence is submitted once: the pause-flush and the stop-flush can both
  // fire for the same words, and a second submit counts the stat a second time.
  const submitUtteranceOnce = (text: string) => {
    const seq = utteranceSeqRef.current;
    if (seq !== 0 && submittedSeqRef.current === seq) return;
    submittedSeqRef.current = seq;
    submitTextToAi(text);
  };

  // One spoken sentence -> one log entry, as soon as the speaker pauses.
  const flushUtterance = () => {
    if (autoFlushTimerRef.current) {
      clearTimeout(autoFlushTimerRef.current);
      autoFlushTimerRef.current = null;
    }
    const text = `${accumulatedFinalRef.current} ${interimRef.current}`.trim();
    accumulatedFinalRef.current = "";
    interimRef.current = "";
    speechTranscriptRef.current = "";
    setLiveTranscript("");
    if (text) submitUtteranceOnce(text);
  };

  const flushCapturedSpeech = () => {
    if (speechSubmitDoneRef.current) return;
    speechSubmitDoneRef.current = true;
    if (stopFlushTimerRef.current) {
      clearTimeout(stopFlushTimerRef.current);
      stopFlushTimerRef.current = null;
    }
    // Stopping mid-sentence used to leave the auto-flush timer armed with the same
    // text, so the sentence went to the AI twice and the stat was counted twice.
    // Cancel it and clear what it would have read.
    if (autoFlushTimerRef.current) {
      clearTimeout(autoFlushTimerRef.current);
      autoFlushTimerRef.current = null;
    }

    const captured = speechTranscriptRef.current.trim();
    accumulatedFinalRef.current = "";
    interimRef.current = "";
    speechTranscriptRef.current = "";
    setLiveTranscript("");
    if (captured) {
      submitUtteranceOnce(captured);
    } else {
      setLastStatus("warning");
      setError("لم يتم التقاط كلام واضح. تحدّث بالقرب من الميكروفون أو اكتب الحدث في المربع بالأسفل.");
    }
  };

  // Start listening by itself on the match screen (hands-free).
  useEffect(() => {
    if (!activeMatch || !handsFree) return;
    if (isRecordingRef.current) return;
    const timer = setTimeout(() => {
      if (!isRecordingRef.current) {
        try {
          if (micEngine === "recorder") void startRecorder();
          else startRecording();
        } catch {
          // the mic button stays available if the browser blocks auto-start
        }
      }
    }, 700);
    return () => clearTimeout(timer);
  }, [activeMatch, handsFree, micEngine]);

  const startRecording = () => {
    try {
      onRecordingStart?.();
    } catch {}
    setError(null);
    setIsEditingLast(false);
    if (autoFlushTimerRef.current) {
      clearTimeout(autoFlushTimerRef.current);
      autoFlushTimerRef.current = null;
    }
    accumulatedFinalRef.current = "";
    interimRef.current = "";
    speechTranscriptRef.current = "";
    speechSubmitDoneRef.current = false;
    utteranceSeqRef.current = 0;
    submittedSeqRef.current = -1;
    setLiveTranscript("");

    const SpeechRecognitionClass =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (!SpeechRecognitionClass) {
      setError("المتصفح الحالي لا يدعم التحويل الفوري من صوت لنص. استخدم مربع الكتابة المباشر بالأسفل أو متصفح Chrome.");
      return;
    }

    try {
      const rec = new SpeechRecognitionClass();
      rec.lang = "ar-EG";
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 1;

      rec.onresult = (event: any) => {
        let currentInterim = "";
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const piece = event.results[i]?.[0]?.transcript || "";
          if (event.results[i].isFinal) {
            if (piece.trim()) {
              accumulatedFinalRef.current = `${accumulatedFinalRef.current} ${piece.trim()}`.trim();
            }
          } else {
            currentInterim += piece;
          }
        }
        interimRef.current = currentInterim.trim();
        utteranceSeqRef.current += 1;
        const combined = `${accumulatedFinalRef.current} ${interimRef.current}`.trim();
        speechTranscriptRef.current = combined;
        setLiveTranscript(combined);

        if (autoFlushTimerRef.current) clearTimeout(autoFlushTimerRef.current);
        autoFlushTimerRef.current = setTimeout(() => {
          flushUtterance();
        }, 1100);
      };

      rec.onerror = (ev: any) => {
        const code = ev?.error;
        if (code === "no-speech" || code === "aborted") return;

        console.warn("[SpeechRecognition] error:", code);
        isRecordingRef.current = false;
        setIsRecording(false);
        stopSpeechRecognition();

        if (code === "not-allowed" || code === "service-not-allowed") {
          setError("يرجى السماح بالوصول للميكروفون من إعدادات المتصفح.");
        } else if (code === "network" || code === "service-not-allowed" || code === "language-not-supported") {
          // The browser's speech service is unreachable: record and transcribe on
          // our server instead, so the mic keeps working.
          setMicEngine("recorder");
          setError(null);
          void startRecorder();
        } else {
          setError("تعذر تشغيل التحويل الفوري للصوت. جرّب التحدث مجدداً أو اكتب الحدث بالأسفل.");
        }
      };

      rec.onend = () => {
        if (isRecordingRef.current && speechRecognitionRef.current === rec) {
          if (interimRef.current) {
            accumulatedFinalRef.current = `${accumulatedFinalRef.current} ${interimRef.current}`.trim();
            interimRef.current = "";
            speechTranscriptRef.current = accumulatedFinalRef.current;
          }
          try {
            rec.start();
          } catch {
            // ignore InvalidStateError
          }
        } else if (!isRecordingRef.current && !speechSubmitDoneRef.current) {
          flushCapturedSpeech();
        }
      };

      isRecordingRef.current = true;
      speechSubmitDoneRef.current = false;
      speechRecognitionRef.current = rec;
      setIsRecording(true);
      playMicToggle(true);
      rec.start();

      if (navigator.vibrate) {
        navigator.vibrate(35);
      }
    } catch (err) {
      console.warn("[AudioRecorder] Speech init failed:", err);
      isRecordingRef.current = false;
      setIsRecording(false);
      setError("تعذر تشغيل الميكروفون الفوري. اكتب الحدث في المربع بالأسفل.");
    }
  };

  const stopRecording = () => {
    isRecordingRef.current = false;
    setIsRecording(false);
    playMicToggle(false);

    if (speechRecognitionRef.current) {
      try {
        speechRecognitionRef.current.stop();
      } catch {
        // ignore
      }
    }

    stopFlushTimerRef.current = setTimeout(() => {
      speechRecognitionRef.current = null;
      flushCapturedSpeech();
    }, 180);

    if (navigator.vibrate) {
      navigator.vibrate(50);
    }
  };

  const fetchWithTimeout = async (url: string, options: RequestInit, timeoutMs = 5000) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, { ...options, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  };

  // Ask the AI for one sentence. Only the model may produce a recorded event:
  // there is no local parser anywhere behind this call.
  const requestAi = async (textVal: string): Promise<any | null> => {
    const cleaned = textVal.trim();
    if (!cleaned) return null;

    let backendFailed = false;
    try {
      // The server caps the whole AI chain (retry, key rotation, model fallback,
      // then Gemini) at about 25s, so the client waits 60s: it must never give up
      // before the server can answer.
      const response = await fetchWithTimeout(
        "/api/process-text",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: cleaned, players, numbers }),
        },
        60000
      );
      if (response.ok) {
        const result = await response.json();
        return { ...result, transcription: result.transcription || cleaned };
      }
      backendFailed = true;
    } catch {
      backendFailed = true;
    }

    // The server could not answer: never guess a stat locally, or a wrong event
    // lands in the table. Report it so the user can retry the sentence.
    return { success: false, events: [], transcription: cleaned, backendFailed };
  };

  // Every spoken or typed sentence goes into the queue and is analysed one by one.
  // Daily AI allowance ran out: keep the sentences queued and try again later
  // instead of failing silently or recording anything wrong.
  // Every model and the Gemini fallback are down: the sentence retries itself a
  // few times instead of waiting for the player to tap "إعادة تحليل".
  const [transientRetryAt, setTransientRetryAt] = useState<number | null>(null);
  useEffect(() => {
    if (!transientRetryAt) return;
    const wait = Math.max(1000, transientRetryAt - Date.now());
    const timer = setTimeout(() => {
      setCaptureLog((prev) =>
        prev.map((i) =>
          i.status === "error" && (i.note || "").includes("مش متاح")
            ? { ...i, status: "pending", note: undefined, events: undefined }
            : i
        )
      );
      setTransientRetryAt(null);
    }, wait);
    return () => clearTimeout(timer);
  }, [transientRetryAt]);

  const [autoRetryAt, setAutoRetryAt] = useState<number | null>(null);
  useEffect(() => {
    if (!autoRetryAt) return;
    const wait = Math.max(1000, autoRetryAt - Date.now());
    const timer = setTimeout(() => {
      setCaptureLog((prev) =>
        prev.map((i) => (i.status === "error" && (i.note || "").includes("البدل اليومي") ? { ...i, status: "pending" } : i))
      );
      setAutoRetryAt(null);
    }, wait);
    return () => clearTimeout(timer);
  }, [autoRetryAt]);

  const submitTextToAi = async (textVal: string) => {
    const cleaned = textVal.trim();
    if (!cleaned) return;
    // Offline: the sentence goes to the pending queue and is analysed by the AI when
    // the connection is back. Nothing is parsed or recorded on the device.
    if (!isOnline) {
      onQueueOfflineEvent("text", { text: cleaned });
      return;
    }
    const clock = new Date().toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" });
    setCaptureLog((prev) => [
      ...prev,
      {
        id: `cap-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        text: cleaned,
        clock,
        status: "pending",
      },
    ]);
  };

  // Sequential worker: one sentence at a time, in order, failures never block the queue.
  useEffect(() => {
    if (queueBusyRef.current) return;
    const next = captureLog.find((item) => item.status === "pending");
    if (!next) return;
    queueBusyRef.current = true;
    setActiveOperations((n) => n + 1);
    setError(null);
    setCaptureLog((prev) => prev.map((i) => (i.id === next.id ? { ...i, status: "processing" } : i)));

    (async () => {
      let result: any = null;
      try {
        result = await requestAi(next.text);
      } catch {
        result = null;
      }

      const events = Array.isArray(result?.events) ? result.events : [];
      // Defence in depth: a row is only written when a model produced it.
      const fromAi = result?.source === "ai" || result?.source === "gemini";
      if (result && result.success && events.length > 0 && fromAi) {
        processAiResult(result);
        setCaptureLog((prev) =>
          prev.map((i) =>
            i.id === next.id
              ? {
                  ...i,
                  status: "done",
                  source: result.source,
                  events: events.map((ev: any) => ({
                    player: ev.player,
                    stat: ev.stat,
                    change: ev.change ?? 1,
                  })),
                }
              : i
          )
        );
      } else if (result) {
        processAiResult(result);
        // A server-side failure is retried by the app itself a few times; after
        // that the sentence waits for the player with a plain retry button.
        const transientFail = Boolean(result.backendFailed) || result.source === "local";
        const transientRetries = (next.retries ?? 0) + (transientFail ? 1 : 0);
        const retryExhausted = transientRetries >= MAX_TRANSIENT_RETRIES;
        setCaptureLog((prev) =>
          prev.map((i) =>
            i.id === next.id
              ? {
                  ...i,
                  status:
                    result.quotaExhausted || result.backendFailed || result.source === "local"
                      ? "error"
                      : "unknown",
                  retries: transientFail ? transientRetries : next.retries,
                  note: result.quotaExhausted
                    ? "البدل اليومي للتحليل خلص — الكيو مستني وهيحاول تلقائيًا بعد شوية"
                    : transientFail
                    ? retryExhausted
                      ? "الـAI مش متاح دلوقتي — اضغط إعادة تحليل"
                      : "الـAI مش متاح دلوقتي — بيحاول تلقائيًا"
                    : result.unmatchedName || "مش مفهوم",
                }
              : i
          )
        );
        if (transientFail && !retryExhausted) {
          setTransientRetryAt(Date.now() + TRANSIENT_RETRY_MS);
        }
      } else {
        setCaptureLog((prev) =>
          prev.map((i) => (i.id === next.id ? { ...i, status: "error", note: "فشل التحليل" } : i))
        );
      }

      if (result?.quotaExhausted) {
        setAutoRetryAt(Date.now() + 15 * 60_000);
      }

      setActiveOperations((n) => Math.max(0, n - 1));
      queueBusyRef.current = false;
      setCaptureLog((prev) => [...prev]); // wake the worker for the next sentence
    })();
  }, [captureLog]);

  const handleSendText = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualText.trim()) return;
    try {
      onRecordingStart?.();
    } catch {}
    const textVal = manualText.trim();
    setManualText("");
    await submitTextToAi(textVal);
  };

  // One click on an example sends it straight away, so several can be fired back to back.
  const sendSamplePhrase = (phrase: string) => {
    const textVal = phrase.trim();
    if (!textVal) return;
    try {
      onRecordingStart?.();
    } catch {}
    setManualText("");
    void submitTextToAi(textVal);
  };

  const handleSaveEditedTranscript = async () => {
    if (!editedTranscript.trim()) return;
    const nextText = editedTranscript.trim();
    setIsEditingLast(false);
    await submitTextToAi(nextText);
  };

  const processAiResult = (result: any) => {
    const transcriptText = (result?.transcription || "").trim();
    if (transcriptText) {
      setLastTranscript(transcriptText);
      setEditedTranscript(transcriptText);
    }

    if (result?.success && Array.isArray(result.events) && result.events.length > 0) {
      onEventsProcessed(result.events, transcriptText, result.unmatchedName, true);
      setLastEvents(
        result.events.map((ev: any) => ({
          player: ev.player,
          explanation: ev.explanation,
        }))
      );
      setLastStatus("success");
      setError(null);
      if (navigator.vibrate) {
        navigator.vibrate([45, 35, 45]);
      }
    } else {
      setLastEvents([]);
      setLastStatus("warning");
      onEventsProcessed([], transcriptText, result?.unmatchedName || "", false);
      if (result?.unmatchedName) {
        setError(
          `تم سماع "${transcriptText || result.unmatchedName}" — لم أجد لاعباً بهذا الاسم في التشكيلة. تأكد من الاسم أو عدّله.`
        );
      } else {
        setError("تم سماع الكلام، لكن يرجى ذكر اسم اللاعب مع الحدث (مثال: صلاح جاب جون).");
      }
    }
  };

  if (!activeMatch) return null;

  return (
    <section
      className="w-full bg-white border-2 border-slate-200 rounded-3xl p-4 sm:p-6"
      id="audio-recorder-module"
      style={{ direction: "rtl" }}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 mb-4 border-b-2 border-slate-100">
        <div>
          <div className="flex items-center gap-2 text-[#16A34A] text-xs font-black mb-1">
            <Zap className="w-3.5 h-3.5 shrink-0" />
            <span>تحويل فوري صوت لنص + توزيع ذكي بالجدول</span>
          </div>
          <h3 className="text-base sm:text-lg font-black text-slate-900">
            الرصد الصوتي المباشر
          </h3>
          <p className="text-xs font-medium text-slate-500 mt-0.5">
            اتكلم بالمصري: &quot;صلاح جاب جون ومرموش أسيست&quot; — يتحوّل لنص ويتسجل في الجدول فوراً
          </p>
        </div>

        <button
          type="button"
          id="hands-free-toggle"
          onClick={() => {
            const next = !handsFree;
            setHandsFree(next);
            if (!next) stopRecording();
          }}
          className={`px-3 py-1.5 rounded-xl text-xs font-black shrink-0 border-2 transition-colors cursor-pointer ${
            handsFree && hasSpeechSupport
              ? "bg-[#16A34A] border-[#16A34A] text-white"
              : "bg-[#DCFCE7] border-[#4ADE80] text-[#052E16]"
          }`}
          aria-pressed={handsFree}
        >
          {handsFree
            ? micEngine === "recorder"
              ? "الاستماع التلقائي شغال (تحويل عندنا)"
              : "الاستماع التلقائي شغال"
            : "الاستماع التلقائي مقفول"}
        </button>
      </div>

      {/* Main Single-Tap Instant Voice Trigger */}
      <div className="flex flex-col items-center py-5 rounded-3xl bg-[#F3F4F8] border-2 border-slate-200/80 px-4">
        <button
          type="button"
          id="voice-mic-trigger"
          onClick={() => {
            if (isRecording) {
              if (micEngine === "recorder") stopRecorder();
              else stopRecording();
            } else if (micEngine === "recorder") {
              void startRecorder();
            } else {
              startRecording();
            }
          }}
          className={`w-20 h-20 sm:w-24 sm:h-24 rounded-3xl flex items-center justify-center transition-all cursor-pointer active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed ${
            isRecording
              ? "bg-red-600 hover:bg-red-700 text-white ring-4 ring-red-200"
              : "bg-[#16A34A] hover:bg-[#15803D] text-white ring-4 ring-[#BBF7D0]"
          }`}
          aria-label={isRecording ? "إيقاف الاستماع" : "بدء التحدث الفوري"}
        >
          {isRecording ? (
            <Square className="w-8 h-8 fill-white" />
          ) : (
            <Mic className="w-9 h-9" />
          )}
        </button>

        <div className="mt-3 text-center">
          {transcribing ? (
            <span className="inline-flex items-center gap-2 text-sm font-black text-[#15803D]">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>جاري تحويل الصوت لنص...</span>
            </span>
          ) : isRecording ? (
            <span className="text-sm font-black text-red-600">
              {micEngine === "recorder"
                ? "بيسجل الصوت... أول ما تسكت هيتحول ويتسجل لوحده"
                : handsFree
                ? "المايك مفتوح ومستمع... اتكلم عادي وكل جملة تتحول لسجل في لحظتها"
                : "جاري الاستماع الآن... اضغط للإيقاف والتوزيع في الجدول"}
            </span>
          ) : activeOperations > 0 ? (
            <span className="inline-flex items-center gap-2 text-sm font-black text-[#15803D]">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>جاري تقسيم الكلام وتحديث الجدول...</span>
            </span>
          ) : (
            <span className="text-sm font-black text-slate-800">
              {micEngine === "recorder"
                ? "المايك بيسجل ويرفع الصوت يتحول عندنا على السيرفر"
                : handsFree
                ? "المايك بيبدأ لوحده — لو وقف اضغط المايك"
                : "اضغط وتحدث فوراً — يتحول لنص ويتحلل"}
            </span>
          )}
        </div>

        {/* GPU-Composited CSS-Only Wave */}
        {isRecording && (
          <div
            className="flex items-end justify-center gap-1.5 h-8 w-full max-w-xs mt-3"
            id="sound-wave-columns"
          >
            {WAVE_BAR_DELAYS.map((delay, idx) => (
              <div
                key={idx}
                className="w-1.5 h-7 rounded-full bg-[#16A34A] rased-wave-bar"
                style={{ animationDelay: delay }}
              />
            ))}
          </div>
        )}

        {/* Live Arabic Speech Box while recording */}
        {isRecording && (
          <div className="w-full mt-4 bg-[#EDE9FE] border-2 border-[#A78BFA] rounded-2xl p-3.5 text-right">
            <div className="text-[11px] font-black text-[#4C1D95] mb-1">
              الكلام المكتوب لحظياً
            </div>
            <p className="text-sm sm:text-base font-black text-slate-900 min-h-[1.5rem]">
              {liveTranscript || "تحدث الآن وسيُكتب كلامك هنا مباشرة..."}
            </p>
          </div>
        )}
      </div>

      {/* Inline Manual Text Input */}
      <form
        onSubmit={handleSendText}
        className="mt-4 flex items-center gap-2"
        id="manual-ai-form"
      >
        <input
          type="text"
          id="manual-text-input"
          value={manualText}
          onChange={(e) => setManualText(e.target.value)}
          placeholder="أو اكتب الحدث (مثال: صلاح جاب جون ومرموش أسيست)..."
          className="flex-1 min-w-0 min-h-[46px] bg-[#F3F4F8] border-2 border-slate-200 focus:border-[#16A34A] focus:bg-white rounded-2xl px-3.5 py-2.5 text-sm font-bold text-slate-900 placeholder:text-slate-400 focus:outline-none transition-colors"
        />
        <button
          type="submit"
          id="manual-submit-button"
          disabled={!manualText.trim()}
          className="min-h-[46px] bg-[#0F172A] hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-400 text-white font-black text-xs sm:text-sm px-4 py-2.5 rounded-2xl flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
        >
          {activeOperations > 0 ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Send className="w-4 h-4" />
          )}
          <span>تحليل وتسجيل</span>
        </button>
      </form>

      {/* Subtle Quick Hint Strip */}
      {demoSamples && players.length > 0 ? (
        <div
          className="mt-2.5 rounded-2xl border border-slate-200 bg-[#F8FAFC] p-2.5"
          id="demo-sample-phrases"
        >
          <div className="flex items-center justify-between gap-2 mb-2">
            <span className="text-[11px] font-black text-slate-700">
              أمثلة على التشكيلة التجريبية
            </span>
            <span className="text-[10px] font-bold text-slate-400 shrink-0">
              {players.length} لاعب × {DEMO_STAT_SAMPLES.length} إحصائية
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5" id="demo-sample-players">
            {players.map((name) => (
              <button
                key={name}
                type="button"
                onClick={() => setDemoSamplePlayer(name)}
                className={`shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-black border transition-colors cursor-pointer ${
                  demoSamplePlayer === name
                    ? "bg-[#0F172A] text-white border-[#0F172A]"
                    : "bg-white text-slate-700 border-slate-200 hover:bg-[#DCFCE7]"
                }`}
              >
                {name}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-1.5 mt-1.5" id="demo-sample-phrases-list">
            {DEMO_STAT_SAMPLES.map((sample) => {
              const phrase = sample.build(demoSamplePlayer || players[0]);
              return (
                <button
                  key={sample.key}
                  type="button"
                  onClick={() => sendSamplePhrase(phrase)}
                  className="px-2.5 py-1 rounded-lg bg-white hover:bg-[#DCFCE7] hover:text-[#052E16] border border-slate-200 text-[11px] font-bold text-slate-700 transition-colors cursor-pointer"
                >
                  {phrase}
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 font-bold">
          <span>أمثلة سريعة:</span>
          {QUICK_SAMPLE_PHRASES.map((phrase) => (
            <button
              key={phrase}
              type="button"
              onClick={() => sendSamplePhrase(phrase)}
              className="px-2.5 py-1 rounded-lg bg-[#F3F4F8] hover:bg-[#DCFCE7] hover:text-[#052E16] border border-slate-200 transition-colors cursor-pointer"
            >
              {phrase}
            </button>
          ))}
        </div>
      )}

      {/* Capture log: every sentence stays visible, analysed one by one */}
      {captureLog.length > 0 && (
        <div className="mt-4 rounded-2xl border-2 border-slate-200 bg-white p-3" id="capture-log">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-black text-slate-900">سجل الرصد ({captureLog.length})</span>
            <span className="text-[10px] font-black text-slate-500">
              {captureLog.filter((i) => i.status === "pending" || i.status === "processing").length} في الطابور
            </span>
          </div>

          <div className="space-y-2 max-h-[340px] overflow-y-auto">
            {/* newest sentence on top; the queue still processes oldest first */}
            {[...captureLog].reverse().map((item) => {
              const statusMeta: Record<string, { label: string; cls: string }> = {
                pending: { label: "في الانتظار", cls: "bg-slate-100 text-slate-600 border-slate-200" },
                processing: { label: "بيتحلل", cls: "bg-amber-50 text-amber-700 border-amber-200" },
                done: { label: "اتسجل", cls: "bg-[#DCFCE7] text-[#166534] border-[#4ADE80]" },
                unknown: { label: "مش مفهوم", cls: "bg-rose-50 text-rose-700 border-rose-200" },
                error: { label: "فشل", cls: "bg-rose-50 text-rose-700 border-rose-200" },
                undone: { label: "اتلغى", cls: "bg-slate-100 text-slate-500 border-slate-200" },
              };
              const meta = statusMeta[item.status] || statusMeta.pending;
              const statLabels: Record<string, string> = {
                goals: "هدف",
                assists: "أسيست",
                def_con: "دفاع",
                normal_saves: "تصدي",
                penalty_saves: "صد جزاء",
                penalty_miss: "جزاء ضائع",
                own_goal: "هدف عكسي",
                goal_cons: "استقبل",
                penalty_goal: "جون من جزاء",
              };
              return (
                <div key={item.id} className="rounded-xl border border-slate-200 bg-[#F8FAFC] p-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-mono font-black text-slate-400 shrink-0">{item.clock}</span>
                    <span className={`text-[10px] font-black px-2 py-0.5 rounded-lg border shrink-0 ${meta.cls}`}>
                      {item.status === "processing" ? "بيتحلل…" : meta.label}
                    </span>
                  </div>
                  <p className="mt-1 text-[12px] font-black text-slate-900 leading-snug break-words">{item.text}</p>

                  {item.status === "done" && item.events && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      {item.events.map((ev, idx) => (
                        <span
                          key={idx}
                          className="text-[10px] font-black px-2 py-0.5 rounded-lg bg-[#DCFCE7] text-[#166534] border border-[#4ADE80]"
                        >
                          {ev.player} · {statLabels[ev.stat] || ev.stat} +{ev.change}
                        </span>
                      ))}
                      <button
                        type="button"
                        onClick={() => {
                          onUndoEvents?.(item.events || []);
                          setCaptureLog((prev) =>
                            prev.map((i) => (i.id === item.id ? { ...i, status: "undone", events: [] } : i))
                          );
                        }}
                        className="text-[10px] font-black px-2 py-0.5 rounded-lg bg-white text-rose-600 border border-rose-200"
                      >
                        تراجع
                      </button>
                    </div>
                  )}

                  {(item.status === "unknown" || item.status === "error") && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <span className="text-[10px] font-black text-rose-600">{item.note}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setCaptureLog((prev) =>
                            prev.map((i) =>
                              i.id === item.id ? { ...i, status: "pending", note: undefined, events: undefined } : i
                            )
                          )
                        }
                        className="text-[10px] font-black px-2 py-0.5 rounded-lg bg-white text-slate-700 border border-slate-300"
                      >
                        إعادة تحليل
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Recognized Speech & Registered Event Result Panel */}
      {(lastTranscript || error) && (
        <div
          className="mt-4 pt-4 border-t-2 border-slate-100 space-y-2.5"
          id="recording-feedback-panel"
        >
          {lastTranscript && (
            <div
              className={`rounded-2xl p-3.5 border-2 ${
                lastStatus === "success"
                  ? "bg-[#DCFCE7] border-[#4ADE80]"
                  : lastStatus === "warning"
                  ? "bg-[#FEF08A] border-[#FACC15]"
                  : "bg-slate-50 border-slate-200"
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <span className="text-xs font-black text-slate-800 flex items-center gap-1.5">
                  {lastStatus === "success" && (
                    <CheckCircle2 className="w-4 h-4 text-[#15803D] shrink-0" />
                  )}
                  <span>النص الملتقط:</span>
                </span>

                {!isEditingLast && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditedTranscript(lastTranscript);
                      setIsEditingLast(true);
                    }}
                    className="text-xs font-black text-slate-700 hover:text-[#15803D] flex items-center gap-1 cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>تعديل وإعادة التحليل</span>
                  </button>
                )}
              </div>

              {isEditingLast ? (
                <div className="flex items-center gap-2 mt-1">
                  <input
                    type="text"
                    value={editedTranscript}
                    onChange={(e) => setEditedTranscript(e.target.value)}
                    className="flex-1 min-w-0 bg-white border-2 border-slate-300 focus:border-[#16A34A] rounded-xl px-3 py-1.5 text-sm font-bold text-slate-900 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleSaveEditedTranscript}
                    className="bg-[#16A34A] hover:bg-[#15803D] text-white p-2 rounded-xl cursor-pointer"
                    title="إعادة التسجيل"
                  >
                    <Check className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsEditingLast(false)}
                    className="bg-white border-2 border-slate-200 text-slate-600 hover:text-slate-900 p-2 rounded-xl cursor-pointer"
                    title="إلغاء"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <p className="text-sm sm:text-base font-black text-slate-950">
                  &quot;{lastTranscript}&quot;
                </p>
              )}

              {lastEvents.length > 0 && (
                <div className="mt-2.5 pt-2 border-t border-black/10 flex flex-wrap gap-2">
                  {lastEvents.map((ev, idx) => (
                    <span
                      key={idx}
                      className="text-xs font-black text-[#052E16] bg-white border border-[#4ADE80] px-2.5 py-1 rounded-xl"
                    >
                      {ev.explanation}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {error && (
            <div className="p-3 bg-[#FFE4E6] border-2 border-[#FDA4AF] text-rose-950 rounded-2xl text-xs sm:text-sm font-bold flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-700" />
              <span>{error}</span>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
