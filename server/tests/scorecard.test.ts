import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateRunRate,
  computeInningsScorecard,
  formatOvers,
  runsToBucket,
  scorePredictionBucket,
} from '../src/scorecard.js';
import { SlidingWindowRateLimiter } from '../src/rateLimiter.js';
import { runLocalModeration } from '../src/moderation.js';
import type { BallRecord, MatchRecord } from '../src/types.js';

const MOCK_MATCH: MatchRecord = {
  id: 'demo',
  title: 'Test Match',
  venue: 'Test Ground',
  format: 'T20 (5 ov)',
  oversPerInnings: 5,
  status: 'live',
  cycle: 1,
  nextSeq: 1,
  teamA: { name: 'India', shortName: 'IND', color: '#000', players: ['A', 'B', 'C', 'D'], bowlers: ['X', 'Y'] },
  teamB: { name: 'Australia', shortName: 'AUS', color: '#fff', players: ['E', 'F', 'G', 'H'], bowlers: ['Z', 'W'] },
  isDemo: true,
  simulatorPaused: false,
  createdAt: new Date().toISOString(),
};

function makeBall(overrides: Partial<BallRecord> & { seq: number }): BallRecord {
  return {
    matchId: 'demo',
    cycle: 1,
    innings: 1,
    over: 1,
    ballInOver: 1,
    isLegal: true,
    runs: 0,
    batterRuns: 0,
    extras: 0,
    extraType: null,
    isWicket: false,
    wicketType: null,
    dismissedBatter: null,
    batter: 'A',
    nonStriker: 'B',
    bowler: 'Z',
    commentary: 'test',
    commentarySource: 'template',
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

describe('Scorecard math (M2)', () => {
  it('formats overs from legal balls only', () => {
    assert.equal(formatOvers(0), '0.0');
    assert.equal(formatOvers(5), '0.5');
    assert.equal(formatOvers(6), '1.0');
    assert.equal(formatOvers(14), '2.2');
  });

  it('calculates run rate accurately', () => {
    assert.equal(calculateRunRate(0, 0), 0);
    assert.equal(calculateRunRate(12, 6), 12);
    assert.equal(calculateRunRate(10, 4), 15);
    assert.equal(calculateRunRate(15, 7), 12.86);
  });

  it('excludes wides and noballs from legal ball count & overs', () => {
    const balls: BallRecord[] = [
      makeBall({ seq: 1, isLegal: true, runs: 4, batterRuns: 4, ballInOver: 1 }),
      makeBall({ seq: 2, isLegal: false, runs: 1, extras: 1, extraType: 'wide', ballInOver: 1 }),
      makeBall({ seq: 3, isLegal: false, runs: 2, batterRuns: 1, extras: 1, extraType: 'noball', ballInOver: 1 }),
      makeBall({ seq: 4, isLegal: true, runs: 6, batterRuns: 6, ballInOver: 2 }),
      makeBall({ seq: 5, isLegal: true, runs: 0, isWicket: true, wicketType: 'bowled', dismissedBatter: 'A', ballInOver: 3 }),
    ];

    const card = computeInningsScorecard(MOCK_MATCH, 1, balls);
    assert.equal(card.runs, 13);
    assert.equal(card.wickets, 1);
    assert.equal(card.legalBalls, 3);
    assert.equal(card.overs, '0.3');
    assert.equal(card.runRate, 26);
    assert.equal(card.extras.wides, 1);
    assert.equal(card.extras.noBalls, 1);

    const batterA = card.batters.find((b) => b.name === 'A')!;
    assert.equal(batterA.runs, 11);
    assert.equal(batterA.balls, 4); // wide does NOT count as ball faced; noball + 3 legal = 4
    assert.equal(batterA.fours, 1);
    assert.equal(batterA.sixes, 1);
    assert.equal(batterA.isOut, true);
  });
});

describe('Prediction bucket scoring (M4)', () => {
  it('maps runs to buckets correctly', () => {
    assert.equal(runsToBucket(0), '0-5');
    assert.equal(runsToBucket(5), '0-5');
    assert.equal(runsToBucket(6), '6-10');
    assert.equal(runsToBucket(10), '6-10');
    assert.equal(runsToBucket(11), '11+');
    assert.equal(runsToBucket(24), '11+');
  });

  it('awards 10 for exact, 3 for adjacent, 0 for opposite bucket', () => {
    assert.deepEqual(scorePredictionBucket('0-5', 4), { actualBucket: '0-5', points: 10 });
    assert.deepEqual(scorePredictionBucket('0-5', 8), { actualBucket: '6-10', points: 3 });
    assert.deepEqual(scorePredictionBucket('0-5', 14), { actualBucket: '11+', points: 0 });
    assert.deepEqual(scorePredictionBucket('6-10', 2), { actualBucket: '0-5', points: 3 });
    assert.deepEqual(scorePredictionBucket('6-10', 12), { actualBucket: '11+', points: 3 });
    assert.deepEqual(scorePredictionBucket('11+', 11), { actualBucket: '11+', points: 10 });
  });
});

describe('Rate limiter & local moderation (M5)', () => {
  it('enforces 5 messages per 10 seconds', () => {
    const limiter = new SlidingWindowRateLimiter(5, 10_000);
    const t0 = 1_000_000;
    for (let i = 0; i < 5; i += 1) {
      assert.equal(limiter.check('u1', t0 + i * 500).allowed, true);
    }
    const blocked = limiter.check('u1', t0 + 3000);
    assert.equal(blocked.allowed, false);
    assert.ok(blocked.retryAfterSeconds >= 1);

    // After 10s window elapses, user can chat again
    assert.equal(limiter.check('u1', t0 + 10_500).allowed, true);
  });

  it('allows normal cricket banter and blocks abusive text', () => {
    assert.equal(runLocalModeration('What a massive six by Rohit!').allowed, true);
    assert.equal(runLocalModeration('Come on bowlers, need a wicket here').allowed, true);
    assert.equal(runLocalModeration('you are a fucking idiot').allowed, false);
    assert.equal(runLocalModeration('go kill yourself').allowed, false);
  });
});
