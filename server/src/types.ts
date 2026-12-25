export type UserRole = 'fan' | 'admin';

export interface UserPublic {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  createdAt: string;
}

export interface AuthTokenPayload {
  sub: string;
  email: string;
  name: string;
  role: UserRole;
  iat: number;
  exp: number;
}

export type ExtraType = 'wide' | 'noball' | 'bye' | 'legbye' | null;
export type PredictionBucket = '0-5' | '6-10' | '11+';
export type MatchStatus = 'live' | 'upcoming' | 'innings_break' | 'completed';

export interface MatchTeam {
  name: string;
  shortName: string;
  color: string;
  players: string[];
  bowlers: string[];
}

export interface MatchRecord {
  id: string;
  title: string;
  venue: string;
  format: string;
  oversPerInnings: number;
  status: MatchStatus;
  cycle: number;
  nextSeq: number;
  teamA: MatchTeam;
  teamB: MatchTeam;
  isDemo: boolean;
  simulatorPaused: boolean;
  createdAt: string;
}

export interface BallRecord {
  seq: number;
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  /** 1-based over number in cricket notation (Over 1 has balls 0.1..0.6) */
  over: number;
  /** 1..6 for legal balls; 0 or current legal ball count for wides/noballs */
  ballInOver: number;
  isLegal: boolean;
  runs: number;
  batterRuns: number;
  extras: number;
  extraType: ExtraType;
  isWicket: boolean;
  wicketType: string | null;
  dismissedBatter: string | null;
  batter: string;
  nonStriker: string;
  bowler: string;
  commentary: string;
  commentarySource: 'llm' | 'template' | 'pending';
  createdAt: string;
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

export interface MatchScoreSnapshot {
  matchId: string;
  cycle: number;
  status: MatchStatus;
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
  /** 1-based next unlocked over number for predictions (null if no over left in innings) */
  nextPredictOver: number | null;
  nextPredictInnings: 1 | 2;
  lastSeq: number;
}

export interface InningsSummaryRecord {
  id: number;
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  summary: string;
  highlights: string[];
  source: 'llm' | 'grounded-engine';
  createdAt: string;
}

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
