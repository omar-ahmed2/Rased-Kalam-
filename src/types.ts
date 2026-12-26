export interface PlayerStats {
  goals: number;
  assists: number;
  def_con: number;
  normal_saves: number;
  penalty_saves: number;
  penalty_miss: number;
  own_goal: number;
  goal_cons: number;
  penalty_goal: number;
  clean_sheet: number;
}

export interface Player {
  id: string;
  name: string;
  stats: PlayerStats;
}

export interface MatchEvent {
  id: string;
  timestamp: string; // MM:SS or HH:MM:SS format corresponding to match timer
  transcription: string; // The Arabic transcription parsed by AI
  explanation: string; // Readable text describing the event (e.g., "عمر سجل هدفاً بمساعدة أحمد")
  rawText?: string;
  updates: {
    playerId: string;
    playerName: string;
    stat: keyof PlayerStats;
    change: number;
    team: 'A' | 'B';
    isTeamConcedeSync?: boolean;
  }[];
}

export interface MatchState {
  teamName: string;
  players: Player[];
  status: 'setup' | 'active' | 'finished';
  events: MatchEvent[];
  startedAt: number | null; // Timestamp
  duration: number; // in seconds
}

export const initialStats = (): PlayerStats => ({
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
});

export interface TeamCoachAdvice {
  headline: string;
  strength: string;
  weakness: string;
  tip: string;
}

export interface MatchInsightsReport {
  matchSummary: string;
  grillRoast?: string[];
  insightsA: string;
  insightsB: string;
  adviceA?: TeamCoachAdvice;
  adviceB?: TeamCoachAdvice;
  overallMvpName: string;
  overallMvpReason: string;
  overallMvpTeam: string;
}

export interface MatchHistoryItem {
  id: string;
  date: string;
  teamNameA: string;
  teamNameB: string;
  scoreA: number;
  scoreB: number;
  duration: number;
  mvp: { name: string; teamName: string; score: number } | null;
  playersA: Player[];
  playersB: Player[];
  eventsCount: number;
  aiInsightsSummary?: MatchInsightsReport | any;
  events?: MatchEvent[];
  statsReportAUrl?: string;
  statsReportAName?: string;
  statsReportBUrl?: string;
  statsReportBName?: string;
  managerReportAUrl?: string;
  managerReportAName?: string;
  managerReportBUrl?: string;
  managerReportBName?: string;
}

export interface GroupTeam {
  id: string;
  name: string;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDifference: number;
  points: number;
}

export interface GroupMatch {
  id: string;
  teamAId: string;
  teamBId: string;
  scoreA?: number | null;
  scoreB?: number | null;
  played: boolean;
  scheduledFriday?: number;
  scheduledSlot?: string;
  pitch?: number;
}

export interface TournamentGroup {
  id: string; // 'A' | 'B' | 'C' | 'D'
  name: string;
  teams: GroupTeam[];
  matches: GroupMatch[];
}

export interface TournamentVoiceLog {
  id: string;
  createdAt: string; // ISO date string
  timestamp: string; // readable Arabic format e.g. '١٢ يونيو ٢٠٢٦ ٠١:٢٥ م'
  category: "incident" | "general" | "interview" | "referee" | "rule" | "tactical";
  categoryLabel: string;
  speaker: string;
  role: string;
  audioBase64?: string; // Persistent audio file payload
  audioUrl?: string; // Blob URL representing recorded audio
  transcription: string;
  aiInsights?: {
    severity: "low" | "mid" | "critical" | "success";
    mainTopic: string;
    actionPoints: string[];
    summary: string;
  };
}


