export type UserRole = 'fan' | 'admin';

export interface UserPublic {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  createdAt: string;
}

export interface MatchTeam {
  name: string;
  shortName: string;
  color: string;
  players?: string[];
  bowlers?: string[];
}

export interface MatchScoreSnapshot {
  matchId: string;
  cycle: number;
  status: 'live' | 'upcoming' | 'innings_break' | 'completed';
  currentInnings: 1 | 2;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  battingTeam: string;
  battingShort: string;
  bowlingTeam: string;
  bowlingShort: string;
  target: number | null;
  requiredRuns: number | null;
  requiredRunRate: number | null;
  ballsRemaining: number | null;
  resultText: string | null;
  nextPredictOver: number | null;
  nextPredictInnings: 1 | 2;
  lastSeq: number;
}

export interface MatchSummaryItem {
  id: string;
  title: string;
  venue: string;
  format: string;
  oversPerInnings: number;
  status: MatchScoreSnapshot['status'];
  isDemo: boolean;
  simulatorPaused: boolean;
  teamA: MatchTeam;
  teamB: MatchTeam;
  score: MatchScoreSnapshot;
}

export interface BallRecord {
  seq: number;
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  over: number;
  ballInOver: number;
  isLegal: boolean;
  runs: number;
  batterRuns: number;
  extras: number;
  extraType: 'wide' | 'noball' | 'bye' | 'legbye' | null;
  isWicket: boolean;
  wicketType: string | null;
  dismissedBatter: string | null;
  batter: string;
  nonStriker: string;
  bowler: string;
  commentary: string;
  commentarySource: 'llm' | 'template' | 'pending';
  createdAt: string;
  score?: MatchScoreSnapshot;
}

export interface BatterStats {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  isOut: boolean;
  dismissal: string | null;
  onStrike: boolean;
}

export interface BowlerStats {
  name: string;
  legalBalls: number;
  overs: string;
  runs: number;
  wickets: number;
  wides: number;
  noBalls: number;
  economy: number;
}

export interface FallOfWicket {
  wicketNumber: number;
  batter: string;
  score: number;
  overs: string;
  bowler: string;
  type: string;
}

export interface OverSummary {
  over: number;
  runs: number;
  wickets: number;
  legalBalls: number;
  complete: boolean;
  tokens: string[];
}

export interface InningsScorecard {
  innings: 1 | 2;
  battingTeam: MatchTeam;
  bowlingTeam: MatchTeam;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  extras: {
    total: number;
    wides: number;
    noBalls: number;
    byes: number;
    legByes: number;
  };
  batters: BatterStats[];
  bowlers: BowlerStats[];
  fallOfWickets: FallOfWicket[];
  overSummaries: OverSummary[];
  recentBalls: string[];
  currentStriker: string | null;
  currentNonStriker: string | null;
  currentBowler: string | null;
  isComplete: boolean;
}

export interface InningsSummaryRecord {
  innings: 1 | 2;
  cycle: number;
  summary: string;
  highlights: string[];
  source: 'llm' | 'grounded-engine';
  createdAt: string;
}

export interface MatchDetailResponse {
  match: {
    id: string;
    title: string;
    venue: string;
    format: string;
    oversPerInnings: number;
    status: MatchScoreSnapshot['status'];
    cycle: number;
    isDemo: boolean;
    simulatorPaused: boolean;
    teamA: MatchTeam;
    teamB: MatchTeam;
  };
  score: MatchScoreSnapshot;
  innings1: InningsScorecard;
  innings2: InningsScorecard;
  summaries: InningsSummaryRecord[];
  balls: BallRecord[];
}

export type PredictionBucket = '0-5' | '6-10' | '11+';

export interface PredictionRecord {
  id: number;
  matchId: string;
  cycle: number;
  userId: string;
  userName: string;
  innings: 1 | 2;
  over: number;
  bucket: PredictionBucket;
  actualRuns: number | null;
  actualBucket: PredictionBucket | null;
  points: number | null;
  status: 'pending' | 'scored';
  createdAt: string;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
  exactHits: number;
  adjacentHits: number;
  totalScored: number;
}

export interface ChatMessage {
  id: number;
  matchId: string;
  userId: string;
  userName: string;
  text: string;
  createdAt: string;
}

export interface AskResponse {
  answer: string;
  grounded: boolean;
  refused: boolean;
  source: 'llm' | 'grounded-engine';
  factsUsed: string[];
}
