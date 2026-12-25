import { buildTemplateCommentary, generateBallCommentary, generateInningsSummary } from './ai.js';
import type { KrikbuzzDb } from './db.js';
import type { RealtimeHub } from './realtime.js';
import { buildMatchScoreSnapshot, computeInningsScorecard } from './scorecard.js';
import type { BallRecord, ExtraType, InningsScorecard, MatchRecord, MatchScoreSnapshot } from './types.js';

export type ForcedOutcome = '0' | '1' | '2' | '3' | '4' | '6' | 'W' | 'WD' | 'NB';

interface DeliverySpec {
  isLegal: boolean;
  runs: number;
  batterRuns: number;
  extras: number;
  extraType: ExtraType;
  isWicket: boolean;
  wicketType: string | null;
}

const WICKET_TYPES = ['caught', 'bowled', 'lbw', 'caught behind', 'stumped'];

function pickDelivery(forced?: ForcedOutcome): DeliverySpec {
  if (forced) {
    switch (forced) {
      case '0': return { isLegal: true, runs: 0, batterRuns: 0, extras: 0, extraType: null, isWicket: false, wicketType: null };
      case '1': return { isLegal: true, runs: 1, batterRuns: 1, extras: 0, extraType: null, isWicket: false, wicketType: null };
      case '2': return { isLegal: true, runs: 2, batterRuns: 2, extras: 0, extraType: null, isWicket: false, wicketType: null };
      case '3': return { isLegal: true, runs: 3, batterRuns: 3, extras: 0, extraType: null, isWicket: false, wicketType: null };
      case '4': return { isLegal: true, runs: 4, batterRuns: 4, extras: 0, extraType: null, isWicket: false, wicketType: null };
      case '6': return { isLegal: true, runs: 6, batterRuns: 6, extras: 0, extraType: null, isWicket: false, wicketType: null };
      case 'W': return {
        isLegal: true,
        runs: 0,
        batterRuns: 0,
        extras: 0,
        extraType: null,
        isWicket: true,
        wicketType: WICKET_TYPES[Math.floor(Math.random() * WICKET_TYPES.length)]!,
      };
      case 'WD': return { isLegal: false, runs: 1, batterRuns: 0, extras: 1, extraType: 'wide', isWicket: false, wicketType: null };
      case 'NB': return { isLegal: false, runs: 2, batterRuns: 1, extras: 1, extraType: 'noball', isWicket: false, wicketType: null };
    }
  }

  // Realistic T20 probability distribution (exciting scoring + regular wickets & extras)
  const r = Math.random();
  if (r < 0.23) return pickDelivery('0');
  if (r < 0.50) return pickDelivery('1');
  if (r < 0.62) return pickDelivery('2');
  if (r < 0.64) return pickDelivery('3');
  if (r < 0.78) return pickDelivery('4');
  if (r < 0.86) return pickDelivery('6');
  if (r < 0.925) return pickDelivery('W');
  if (r < 0.96) return pickDelivery('WD');
  if (r < 0.985) return pickDelivery('NB');
  return { isLegal: true, runs: 1, batterRuns: 0, extras: 1, extraType: 'legbye', isWicket: false, wicketType: null };
}

/** Reconstruct the active crease pair (striker, non-striker) from the innings ball log. */
function deriveCreaseState(inningsCard: InningsScorecard): {
  striker: string;
  nonStriker: string;
  bowler: string;
  nextOver: number;
  ballInOverAfterLegal: number;
} {
  const players = inningsCard.battingTeam.players;
  const bowlers = inningsCard.bowlingTeam.bowlers;
  const completedOvers = Math.floor(inningsCard.legalBalls / 6);
  const nextOver = completedOvers + 1;
  const ballInOverAfterLegal = inningsCard.legalBalls % 6;
  const bowler = bowlers[(nextOver - 1) % bowlers.length]!;

  // Start of innings
  if (inningsCard.batters.length === 0) {
    return { striker: players[0]!, nonStriker: players[1]!, bowler, nextOver, ballInOverAfterLegal };
  }

  const outSet = new Set(inningsCard.batters.filter((b) => b.isOut).map((b) => b.name));
  const seen = new Set(inningsCard.batters.map((b) => b.name));
  const active = inningsCard.batters.filter((b) => !b.isOut).map((b) => b.name);

  let striker = inningsCard.currentStriker && !outSet.has(inningsCard.currentStriker)
    ? inningsCard.currentStriker
    : active[0] ?? players[0]!;
  let nonStriker = inningsCard.currentNonStriker && !outSet.has(inningsCard.currentNonStriker) && inningsCard.currentNonStriker !== striker
    ? inningsCard.currentNonStriker
    : active.find((n) => n !== striker) ?? players.find((p) => !outSet.has(p) && p !== striker) ?? players[1]!;

  // If a batter was just dismissed, bring in the next unused player into their slot.
  const nextUnused = players.find((p) => !seen.has(p) && !outSet.has(p));
  if (active.length < 2 && nextUnused) {
    if (outSet.has(inningsCard.currentStriker ?? '')) {
      striker = nextUnused;
    } else if (outSet.has(inningsCard.currentNonStriker ?? '')) {
      nonStriker = nextUnused;
    }
  }

  return { striker, nonStriker, bowler, nextOver, ballInOverAfterLegal };
}

/**
 * Determine who should face the next ball after applying odd-run & end-of-over strike rotation.
 */
function rotateForNextBall(
  prevBall: BallRecord,
  inningsCard: InningsScorecard,
): { striker: string; nonStriker: string } {
  const players = inningsCard.battingTeam.players;
  const outSet = new Set(inningsCard.batters.filter((b) => b.isOut).map((b) => b.name));
  const seen = new Set(inningsCard.batters.map((b) => b.name));
  const nextUnused = players.find((p) => !seen.has(p) && !outSet.has(p)) ?? null;

  let striker = prevBall.batter;
  let nonStriker = prevBall.nonStriker;

  if (prevBall.isWicket) {
    const dismissed = prevBall.dismissedBatter ?? prevBall.batter;
    if (nextUnused) {
      if (dismissed === striker) striker = nextUnused;
      else nonStriker = nextUnused;
    }
  }

  // Rotate on odd runs off the bat or bye/legbye
  const runningRuns = prevBall.extraType === 'wide' ? 0 : prevBall.batterRuns + (prevBall.extraType === 'bye' || prevBall.extraType === 'legbye' ? prevBall.extras : 0);
  if (runningRuns % 2 === 1) {
    [striker, nonStriker] = [nonStriker, striker];
  }

  // End-of-over strike swap when the 6th legal ball completes the over
  if (prevBall.isLegal && prevBall.ballInOver === 6) {
    [striker, nonStriker] = [nonStriker, striker];
  }

  return { striker, nonStriker };
}

export class MatchSimulator {
  private timer: NodeJS.Timeout | null = null;
  private isTicking = false;
  private readonly cooldownTicks = new Map<string, number>();

  constructor(
    private readonly db: KrikbuzzDb,
    private readonly hub: RealtimeHub,
    private readonly intervalMs: number,
  ) {}

  startDemoLoop(): void {
    if (this.timer) return;
    // Seed 3 initial deliveries on a brand-new DB so visitors immediately see a live match score.
    const demo = this.db.getMatch('demo');
    if (demo && this.db.getCycleBalls('demo', demo.cycle).length === 0) {
      this.simulateOneBall('demo');
      this.simulateOneBall('demo');
      this.simulateOneBall('demo');
    }

    this.timer = setInterval(() => {
      if (this.isTicking) return;
      this.isTicking = true;
      try {
        const match = this.db.getMatch('demo');
        if (!match || match.simulatorPaused) return;
        this.simulateOneBall('demo');
      } catch (err) {
        console.error('[simulator] tick error:', err);
      } finally {
        this.isTicking = false;
      }
    }, this.intervalMs);
    this.timer.unref();
    console.log(`[simulator] Always-live demo match running (1 ball every ${this.intervalMs}ms)`);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /**
   * Simulate a single delivery for any match (called by demo loop or admin POST /simulate).
   * Persists atomically, broadcasts immediately (< 5ms), scores completed overs,
   * and fires async AI commentary + innings summary without ever blocking the live feed!
   */
  simulateOneBall(
    matchId: string,
    forced?: ForcedOutcome,
  ): { ball: BallRecord | null; score: MatchScoreSnapshot; reset?: boolean } {
    let match = this.db.getMatch(matchId);
    if (!match) throw new Error(`Match "${matchId}" not found.`);

    let cycleBalls = this.db.getCycleBalls(matchId, match.cycle);
    let { snapshot, innings1, innings2 } = buildMatchScoreSnapshot(match, cycleBalls);

    // If match finished, pause 2 brief ticks (for demo result celebration) then start a new cycle
    // with monotonically increasing `seq` so WS replay continues seamlessly forever.
    if (innings1.isComplete && innings2.isComplete) {
      const remainingWait = this.cooldownTicks.get(matchId) ?? 0;
      if (!forced && match.isDemo && remainingWait < 2) {
        this.cooldownTicks.set(matchId, remainingWait + 1);
        return { ball: null, score: snapshot };
      }
      this.cooldownTicks.delete(matchId);
      match = this.db.startNewCycle(matchId);
      cycleBalls = [];
      this.hub.publish({
        type: 'match_reset',
        matchId,
        cycle: match.cycle,
        seq: match.nextSeq,
      });
      ({ snapshot, innings1, innings2 } = buildMatchScoreSnapshot(match, cycleBalls));
    }

    const activeInningsNum: 1 | 2 = innings1.isComplete ? 2 : 1;
    const activeCard = activeInningsNum === 1 ? innings1 : innings2;
    const innBalls = cycleBalls.filter((b) => b.innings === activeInningsNum);
    const baseState = deriveCreaseState(activeCard);

    let striker = baseState.striker;
    let nonStriker = baseState.nonStriker;
    if (innBalls.length > 0) {
      const prev = innBalls[innBalls.length - 1]!;
      const rotated = rotateForNextBall(prev, activeCard);
      striker = rotated.striker;
      nonStriker = rotated.nonStriker;
    }

    const spec = pickDelivery(forced);
    const ballInOver = spec.isLegal ? baseState.ballInOverAfterLegal + 1 : baseState.ballInOverAfterLegal;

    const draft: Omit<BallRecord, 'seq' | 'matchId' | 'createdAt' | 'commentary' | 'commentarySource'> = {
      cycle: match.cycle,
      innings: activeInningsNum,
      over: baseState.nextOver,
      ballInOver,
      isLegal: spec.isLegal,
      runs: spec.runs,
      batterRuns: spec.batterRuns,
      extras: spec.extras,
      extraType: spec.extraType,
      isWicket: spec.isWicket,
      wicketType: spec.wicketType,
      dismissedBatter: spec.isWicket ? striker : null,
      batter: striker,
      nonStriker,
      bowler: baseState.bowler,
    };

    // Immediate template commentary so the ball broadcast is instant and never blocks on LLM latency.
    const instantCommentary = buildTemplateCommentary({
      ...draft,
      seq: match.nextSeq,
      matchId,
      createdAt: new Date().toISOString(),
    });

    const ball = this.db.insertBall(matchId, {
      ...draft,
      commentary: instantCommentary,
      commentarySource: 'template',
    });

    if (match.status !== 'live') {
      this.db.setMatchStatus(matchId, 'live');
    }

    // Recompute authoritative scorecard with the newly committed ball
    const updatedBalls = [...cycleBalls, ball];
    const updated = buildMatchScoreSnapshot(match, updatedBalls);
    this.db.setMatchStatus(matchId, updated.snapshot.status);

    // 1. Broadcast ball immediately over WS (and Redis pub/sub if enabled)
    this.hub.publish({
      type: 'ball',
      ...ball,
      score: updated.snapshot,
    });

    // 2. If this legal ball completed the over, atomically score predictions & broadcast leaderboard
    if (ball.isLegal && ball.ballInOver === 6) {
      const scoredCount = this.db.scoreCompletedOver(matchId, match.cycle, ball.innings, ball.over);
      if (scoredCount > 0) {
        const leaderboard = this.db.getLeaderboard(matchId);
        this.hub.publish({
          type: 'leaderboard',
          matchId,
          innings: ball.innings,
          over: ball.over,
          leaderboard,
        });
      }
    }

    // 3. Fire-and-forget AI commentary enrichment (never blocks the live ball feed!)
    void generateBallCommentary(ball).then(({ commentary, source }) => {
      if (source === 'llm' && commentary !== ball.commentary) {
        this.db.updateBallCommentary(matchId, ball.seq, commentary, 'llm');
        this.hub.publish({
          type: 'commentary',
          matchId,
          seq: ball.seq,
          commentary,
          source: 'llm',
        });
      }
    }).catch(() => undefined);

    // 4. G2: When an innings completes, generate and publish a 3-highlight AI innings summary
    const updatedInningsCard = activeInningsNum === 1 ? updated.innings1 : updated.innings2;
    const prevWasComplete = activeCard.isComplete;
    if (!prevWasComplete && updatedInningsCard.isComplete) {
      this.triggerInningsSummary(match, activeInningsNum, updatedInningsCard);
    }

    return { ball, score: updated.snapshot };
  }

  private triggerInningsSummary(
    match: MatchRecord,
    innings: 1 | 2,
    scorecard: InningsScorecard,
  ): void {
    void generateInningsSummary(match, innings, scorecard)
      .then((res) => {
        const saved = this.db.saveInningsSummary({
          matchId: match.id,
          cycle: match.cycle,
          innings,
          summary: res.summary,
          highlights: res.highlights,
          source: res.source,
        });
        this.hub.publish({
          type: 'innings_summary',
          matchId: match.id,
          cycle: match.cycle,
          innings,
          summary: saved.summary,
          highlights: saved.highlights,
          source: saved.source,
          createdAt: saved.createdAt,
        });
      })
      .catch(() => undefined);
  }

  resetMatch(matchId: string): MatchRecord {
    this.cooldownTicks.delete(matchId);
    const updated = this.db.startNewCycle(matchId);
    this.hub.publish({
      type: 'match_reset',
      matchId,
      cycle: updated.cycle,
      seq: updated.nextSeq,
    });
    return updated;
  }
}
