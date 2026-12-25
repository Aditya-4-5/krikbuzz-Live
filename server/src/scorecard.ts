import type {
  BallRecord,
  BatterStats,
  BowlerStats,
  FallOfWicket,
  InningsScorecard,
  MatchRecord,
  MatchScoreSnapshot,
  MatchTeam,
  OverSummary,
  PredictionBucket,
} from './types.js';

/** Convert legal balls count into standard cricket overs notation (e.g., 14 -> "2.2"). */
export function formatOvers(legalBalls: number): string {
  const completedOvers = Math.floor(legalBalls / 6);
  const ballsInCurrentOver = legalBalls % 6;
  return `${completedOvers}.${ballsInCurrentOver}`;
}

/** Calculate run rate rounded to 2 decimal places (returns 0 when 0 legal balls bowled). */
export function calculateRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Number(((runs * 6) / legalBalls).toFixed(2));
}

/** Map total runs scored in an over to the required prediction bucket. */
export function runsToBucket(runs: number): PredictionBucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

const BUCKET_ORDER: PredictionBucket[] = ['0-5', '6-10', '11+'];

/** Score a fan prediction: 10 for exact bucket, 3 for adjacent bucket, 0 otherwise. */
export function scorePredictionBucket(predicted: PredictionBucket, actualRuns: number): {
  actualBucket: PredictionBucket;
  points: number;
} {
  const actualBucket = runsToBucket(actualRuns);
  const diff = Math.abs(BUCKET_ORDER.indexOf(predicted) - BUCKET_ORDER.indexOf(actualBucket));
  const points = diff === 0 ? 10 : diff === 1 ? 3 : 0;
  return { actualBucket, points };
}

/** Short display token for recent balls strip (e.g., "0", "4", "6", "W", "1wd", "2nb"). */
export function ballToToken(ball: BallRecord): string {
  if (ball.isWicket) return 'W';
  if (ball.extraType === 'wide') return ball.runs > 1 ? `${ball.runs}wd` : 'Wd';
  if (ball.extraType === 'noball') return ball.runs > 1 ? `${ball.runs}nb` : 'Nb';
  if (ball.extraType === 'bye') return `${ball.runs}b`;
  if (ball.extraType === 'legbye') return `${ball.runs}lb`;
  return String(ball.runs);
}

/** Compute full, exact innings scorecard strictly from persisted ball records. */
export function computeInningsScorecard(
  match: MatchRecord,
  innings: 1 | 2,
  allCycleBalls: BallRecord[],
): InningsScorecard {
  const battingTeam: MatchTeam = innings === 1 ? match.teamA : match.teamB;
  const bowlingTeam: MatchTeam = innings === 1 ? match.teamB : match.teamA;
  const balls = allCycleBalls
    .filter((b) => b.innings === innings)
    .sort((a, b) => a.seq - b.seq);

  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  const extras = { total: 0, wides: 0, noBalls: 0, byes: 0, legByes: 0 };

  const batterMap = new Map<string, BatterStats>();
  const bowlerMap = new Map<string, BowlerStats>();
  const fallOfWickets: FallOfWicket[] = [];
  const overMap = new Map<number, OverSummary>();

  const ensureBatter = (name: string): BatterStats => {
    let entry = batterMap.get(name);
    if (!entry) {
      entry = {
        name,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        isOut: false,
        dismissal: null,
        onStrike: false,
      };
      batterMap.set(name, entry);
    }
    return entry;
  };

  const ensureBowler = (name: string): BowlerStats => {
    let entry = bowlerMap.get(name);
    if (!entry) {
      entry = {
        name,
        legalBalls: 0,
        overs: '0.0',
        runs: 0,
        wickets: 0,
        wides: 0,
        noBalls: 0,
        economy: 0,
      };
      bowlerMap.set(name, entry);
    }
    return entry;
  };

  let lastStriker: string | null = battingTeam.players[0] ?? null;
  let lastNonStriker: string | null = battingTeam.players[1] ?? null;
  let lastBowler: string | null = bowlingTeam.bowlers[0] ?? null;

  for (const ball of balls) {
    runs += ball.runs;
    extras.total += ball.extras;
    if (ball.extraType === 'wide') extras.wides += ball.extras;
    else if (ball.extraType === 'noball') extras.noBalls += ball.extras;
    else if (ball.extraType === 'bye') extras.byes += ball.extras;
    else if (ball.extraType === 'legbye') extras.legByes += ball.extras;

    if (ball.isLegal) {
      legalBalls += 1;
    }

    const batter = ensureBatter(ball.batter);
    ensureBatter(ball.nonStriker);
    // Wides do not count as balls faced by the batter; no-balls do in T20 ball-by-ball tracking.
    if (ball.extraType !== 'wide') {
      batter.balls += 1;
    }
    batter.runs += ball.batterRuns;
    if (ball.batterRuns === 4) batter.fours += 1;
    if (ball.batterRuns === 6) batter.sixes += 1;

    const bowler = ensureBowler(ball.bowler);
    if (ball.isLegal) bowler.legalBalls += 1;
    if (ball.extraType === 'wide') bowler.wides += 1;
    if (ball.extraType === 'noball') bowler.noBalls += 1;
    // Byes and leg byes are not charged against the bowler.
    if (ball.extraType !== 'bye' && ball.extraType !== 'legbye') {
      bowler.runs += ball.runs;
    }

    let overSummary = overMap.get(ball.over);
    if (!overSummary) {
      overSummary = {
        over: ball.over,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        complete: false,
        tokens: [],
      };
      overMap.set(ball.over, overSummary);
    }
    overSummary.runs += ball.runs;
    if (ball.isLegal) overSummary.legalBalls += 1;
    if (overSummary.legalBalls >= 6) overSummary.complete = true;
    overSummary.tokens.push(ballToToken(ball));

    if (ball.isWicket) {
      wickets += 1;
      overSummary.wickets += 1;
      const dismissedName = ball.dismissedBatter ?? ball.batter;
      const dismissedEntry = ensureBatter(dismissedName);
      dismissedEntry.isOut = true;
      const wType = ball.wicketType ?? 'out';
      dismissedEntry.dismissal =
        wType === 'run out' ? `run out (${ball.bowler})` : `${wType} b ${ball.bowler}`;
      if (wType !== 'run out') {
        bowler.wickets += 1;
      }
      fallOfWickets.push({
        wicketNumber: wickets,
        batter: dismissedName,
        score: runs,
        overs: formatOvers(legalBalls),
        bowler: ball.bowler,
        type: wType,
      });
    }

    lastStriker = ball.batter;
    lastNonStriker = ball.nonStriker;
    lastBowler = ball.bowler;
  }

  for (const b of batterMap.values()) {
    b.strikeRate = b.balls > 0 ? Number(((b.runs * 100) / b.balls).toFixed(1)) : 0;
    b.onStrike = !b.isOut && b.name === lastStriker;
  }
  for (const bw of bowlerMap.values()) {
    bw.overs = formatOvers(bw.legalBalls);
    bw.economy = calculateRunRate(bw.runs, bw.legalBalls);
  }

  const maxLegalBalls = match.oversPerInnings * 6;
  const target = innings === 2
    ? allCycleBalls.filter((b) => b.innings === 1).reduce((s, b) => s + b.runs, 0) + 1
    : null;
  const chasedDown = target !== null && runs >= target;
  const isComplete = legalBalls >= maxLegalBalls || wickets >= Math.max(1, battingTeam.players.length - 1) || chasedDown;

  // Determine the next batters waiting if wickets just fell (computed dynamically by simulator too).
  return {
    innings,
    battingTeam,
    bowlingTeam,
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: calculateRunRate(runs, legalBalls),
    extras,
    batters: Array.from(batterMap.values()),
    bowlers: Array.from(bowlerMap.values()),
    fallOfWickets,
    overSummaries: Array.from(overMap.values()).sort((a, b) => a.over - b.over),
    recentBalls: balls.slice(-12).map(ballToToken),
    currentStriker: lastStriker,
    currentNonStriker: lastNonStriker,
    currentBowler: lastBowler,
    isComplete,
  };
}

/**
 * Determine which (innings, over) pairs have already started so predictions lock cleanly.
 * An over is locked as soon as any delivery exists in (cycle, innings, over) or the match passed it.
 */
export function getNextUnlockedOver(
  match: MatchRecord,
  inn1: InningsScorecard,
  inn2: InningsScorecard,
): { innings: 1 | 2; over: number | null } {
  if (!inn1.isComplete) {
    const startedMaxOver = inn1.overSummaries.reduce((max, o) => Math.max(max, o.over), 0);
    const nextOver = startedMaxOver + 1;
    if (nextOver <= match.oversPerInnings) {
      return { innings: 1, over: nextOver };
    }
    return { innings: 2, over: 1 };
  }
  if (!inn2.isComplete) {
    const startedMaxOver = inn2.overSummaries.reduce((max, o) => Math.max(max, o.over), 0);
    const nextOver = startedMaxOver + 1;
    if (nextOver <= match.oversPerInnings) {
      return { innings: 2, over: nextOver };
    }
  }
  return { innings: 2, over: null };
}

export function buildMatchScoreSnapshot(
  match: MatchRecord,
  cycleBalls: BallRecord[],
): {
  snapshot: MatchScoreSnapshot;
  innings1: InningsScorecard;
  innings2: InningsScorecard;
} {
  const innings1 = computeInningsScorecard(match, 1, cycleBalls);
  const innings2 = computeInningsScorecard(match, 2, cycleBalls);
  const currentInnings: 1 | 2 = innings1.isComplete ? 2 : 1;
  const active = currentInnings === 1 ? innings1 : innings2;
  const target = innings1.isComplete ? innings1.runs + 1 : null;
  const maxLegalBalls = match.oversPerInnings * 6;
  const ballsRemaining = target !== null ? Math.max(0, maxLegalBalls - innings2.legalBalls) : null;
  const requiredRuns = target !== null ? Math.max(0, target - innings2.runs) : null;
  const requiredRunRate =
    requiredRuns !== null && ballsRemaining !== null && ballsRemaining > 0
      ? Number(((requiredRuns * 6) / ballsRemaining).toFixed(2))
      : null;

  let resultText: string | null = null;
  let status = match.status;
  if (innings1.isComplete && innings2.isComplete) {
    status = 'completed';
    if (innings2.runs >= innings1.runs + 1) {
      const wicketsLeft = Math.max(0, match.teamB.players.length - 1 - innings2.wickets);
      resultText = `${match.teamB.name} won by ${wicketsLeft} wicket${wicketsLeft === 1 ? '' : 's'}`;
    } else if (innings1.runs > innings2.runs) {
      const margin = innings1.runs - innings2.runs;
      resultText = `${match.teamA.name} won by ${margin} run${margin === 1 ? '' : 's'}`;
    } else {
      resultText = 'Match tied';
    }
  } else if (innings1.isComplete && innings2.legalBalls === 0 && innings2.runs === 0) {
    status = 'innings_break';
  }

  const nextPredict = getNextUnlockedOver(match, innings1, innings2);
  const lastSeq = cycleBalls.length > 0
    ? cycleBalls.reduce((m, b) => Math.max(m, b.seq), 0)
    : match.nextSeq - 1;

  const snapshot: MatchScoreSnapshot = {
    matchId: match.id,
    cycle: match.cycle,
    status,
    currentInnings,
    runs: active.runs,
    wickets: active.wickets,
    legalBalls: active.legalBalls,
    overs: active.overs,
    runRate: active.runRate,
    battingTeam: active.battingTeam.name,
    battingShort: active.battingTeam.shortName,
    bowlingTeam: active.bowlingTeam.name,
    bowlingShort: active.bowlingTeam.shortName,
    target,
    requiredRuns,
    requiredRunRate,
    ballsRemaining,
    resultText,
    nextPredictOver: nextPredict.over,
    nextPredictInnings: nextPredict.innings,
    lastSeq,
  };

  return { snapshot, innings1, innings2 };
}
