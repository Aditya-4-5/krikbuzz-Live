import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import Database from 'better-sqlite3';
import { hashPassword } from './auth.js';
import { scorePredictionBucket } from './scorecard.js';
import type {
  BallRecord,
  ChatMessage,
  ExtraType,
  InningsSummaryRecord,
  LeaderboardEntry,
  MatchRecord,
  MatchStatus,
  MatchTeam,
  PredictionBucket,
  PredictionRecord,
  UserPublic,
  UserRole,
} from './types.js';

export interface SeedOptions {
  adminEmail: string;
  adminPassword: string;
  adminName: string;
}

const DEMO_TEAM_A: MatchTeam = {
  name: 'India',
  shortName: 'IND',
  color: '#1d4ed8',
  players: [
    'Rohit Sharma',
    'Yashasvi Jaiswal',
    'Virat Kohli',
    'Suryakumar Yadav',
    'Hardik Pandya',
    'Rishabh Pant',
    'Ravindra Jadeja',
    'Jasprit Bumrah',
  ],
  bowlers: ['Jasprit Bumrah', 'Arshdeep Singh', 'Hardik Pandya', 'Kuldeep Yadav', 'Ravindra Jadeja'],
};

const DEMO_TEAM_B: MatchTeam = {
  name: 'Australia',
  shortName: 'AUS',
  color: '#ca8a04',
  players: [
    'Travis Head',
    'David Warner',
    'Mitchell Marsh',
    'Glenn Maxwell',
    'Marcus Stoinis',
    'Josh Inglis',
    'Pat Cummins',
    'Mitchell Starc',
  ],
  bowlers: ['Mitchell Starc', 'Pat Cummins', 'Josh Hazlewood', 'Adam Zampa', 'Glenn Maxwell'],
};

const IPL_TEAM_A: MatchTeam = {
  name: 'Royal Challengers',
  shortName: 'RCB',
  color: '#dc2626',
  players: ['Virat Kohli', 'Faf du Plessis', 'Rajat Patidar', 'Glenn Maxwell', 'Dinesh Karthik', 'Cameron Green', 'Mohammed Siraj', 'Yash Dayal'],
  bowlers: ['Mohammed Siraj', 'Yash Dayal', 'Lockie Ferguson', 'Glenn Maxwell', 'Karn Sharma'],
};

const IPL_TEAM_B: MatchTeam = {
  name: 'Mumbai Indians',
  shortName: 'MI',
  color: '#0284c7',
  players: ['Rohit Sharma', 'Ishan Kishan', 'Suryakumar Yadav', 'Tilak Varma', 'Hardik Pandya', 'Tim David', 'Jasprit Bumrah', 'Trent Boult'],
  bowlers: ['Jasprit Bumrah', 'Trent Boult', 'Hardik Pandya', 'Piyush Chawla', 'Gerald Coetzee'],
};

export class KrikbuzzDb {
  public readonly db: Database.Database;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.db.pragma('busy_timeout = 5000');
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        name TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('fan', 'admin')) DEFAULT 'fan',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS matches (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        venue TEXT NOT NULL,
        format TEXT NOT NULL,
        overs_per_innings INTEGER NOT NULL DEFAULT 5,
        status TEXT NOT NULL DEFAULT 'live',
        cycle INTEGER NOT NULL DEFAULT 1,
        next_seq INTEGER NOT NULL DEFAULT 1,
        team_a_json TEXT NOT NULL,
        team_b_json TEXT NOT NULL,
        is_demo INTEGER NOT NULL DEFAULT 0,
        simulator_paused INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS balls (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        match_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        cycle INTEGER NOT NULL,
        innings INTEGER NOT NULL CHECK (innings IN (1, 2)),
        over_num INTEGER NOT NULL,
        ball_in_over INTEGER NOT NULL,
        is_legal INTEGER NOT NULL,
        runs INTEGER NOT NULL,
        batter_runs INTEGER NOT NULL,
        extras INTEGER NOT NULL,
        extra_type TEXT,
        is_wicket INTEGER NOT NULL,
        wicket_type TEXT,
        dismissed_batter TEXT,
        batter TEXT NOT NULL,
        non_striker TEXT NOT NULL,
        bowler TEXT NOT NULL,
        commentary TEXT NOT NULL,
        commentary_source TEXT NOT NULL DEFAULT 'pending',
        created_at TEXT NOT NULL,
        UNIQUE(match_id, seq),
        FOREIGN KEY(match_id) REFERENCES matches(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_balls_match_seq ON balls(match_id, seq);
      CREATE INDEX IF NOT EXISTS idx_balls_match_cycle ON balls(match_id, cycle, innings, over_num);

      CREATE TABLE IF NOT EXISTS predictions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        match_id TEXT NOT NULL,
        cycle INTEGER NOT NULL,
        user_id TEXT NOT NULL,
        innings INTEGER NOT NULL CHECK (innings IN (1, 2)),
        over_num INTEGER NOT NULL,
        bucket TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
        actual_runs INTEGER,
        actual_bucket TEXT,
        points INTEGER,
        status TEXT NOT NULL CHECK (status IN ('pending', 'scored')) DEFAULT 'pending',
        created_at TEXT NOT NULL,
        UNIQUE(match_id, cycle, user_id, innings, over_num),
        FOREIGN KEY(match_id) REFERENCES matches(id) ON DELETE CASCADE,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_predictions_match_cycle ON predictions(match_id, cycle, innings, over_num);

      CREATE TABLE IF NOT EXISTS chat_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        match_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        user_name TEXT NOT NULL,
        text TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY(match_id) REFERENCES matches(id) ON DELETE CASCADE,
        FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_chat_match_id ON chat_messages(match_id, id DESC);

      CREATE TABLE IF NOT EXISTS innings_summaries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        match_id TEXT NOT NULL,
        cycle INTEGER NOT NULL,
        innings INTEGER NOT NULL CHECK (innings IN (1, 2)),
        summary TEXT NOT NULL,
        highlights_json TEXT NOT NULL,
        source TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(match_id, cycle, innings),
        FOREIGN KEY(match_id) REFERENCES matches(id) ON DELETE CASCADE
      );
    `);
  }

  seed(opts: SeedOptions): void {
    const now = new Date().toISOString();

    // Seed admin user idempotently
    const existingAdmin = this.db
      .prepare('SELECT id FROM users WHERE email = ?')
      .get(opts.adminEmail.toLowerCase()) as { id: string } | undefined;
    if (!existingAdmin) {
      this.db
        .prepare(
          'INSERT INTO users (id, email, password_hash, name, role, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .run(
          crypto.randomUUID(),
          opts.adminEmail.toLowerCase(),
          hashPassword(opts.adminPassword),
          opts.adminName,
          'admin',
          now,
        );
    }

    // Always ensure the required `demo` match exists
    const insertMatch = this.db.prepare(`
      INSERT OR IGNORE INTO matches
      (id, title, venue, format, overs_per_innings, status, cycle, next_seq, team_a_json, team_b_json, is_demo, simulator_paused, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?, ?, ?, ?, ?)
    `);

    insertMatch.run(
      'demo',
      'India vs Australia · T20 Showcase',
      'Wankhede Stadium, Mumbai',
      'T20 (5 ov)',
      5,
      'live',
      JSON.stringify(DEMO_TEAM_A),
      JSON.stringify(DEMO_TEAM_B),
      1,
      0,
      now,
    );

    insertMatch.run(
      'ipl-rcb-mi',
      'RCB vs MI · Super Over Clash',
      'M. Chinnaswamy Stadium, Bengaluru',
      'T20 (5 ov)',
      5,
      'upcoming',
      JSON.stringify(IPL_TEAM_A),
      JSON.stringify(IPL_TEAM_B),
      0,
      1,
      now,
    );
  }

  // -------------------- Users --------------------

  createUser(input: { email: string; passwordHash: string; name: string; role?: UserRole }): UserPublic {
    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    const email = input.email.trim().toLowerCase();
    const role: UserRole = input.role ?? 'fan';
    this.db
      .prepare('INSERT INTO users (id, email, password_hash, name, role, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, email, input.passwordHash, input.name.trim(), role, createdAt);
    return { id, email, name: input.name.trim(), role, createdAt };
  }

  findUserByEmail(email: string): (UserPublic & { passwordHash: string }) | null {
    const row = this.db
      .prepare('SELECT id, email, password_hash, name, role, created_at FROM users WHERE email = ?')
      .get(email.trim().toLowerCase()) as
      | { id: string; email: string; password_hash: string; name: string; role: UserRole; created_at: string }
      | undefined;
    if (!row) return null;
    return {
      id: row.id,
      email: row.email,
      passwordHash: row.password_hash,
      name: row.name,
      role: row.role,
      createdAt: row.created_at,
    };
  }

  findUserById(id: string): UserPublic | null {
    const row = this.db
      .prepare('SELECT id, email, name, role, created_at FROM users WHERE id = ?')
      .get(id) as
      | { id: string; email: string; name: string; role: UserRole; created_at: string }
      | undefined;
    if (!row) return null;
    return { id: row.id, email: row.email, name: row.name, role: row.role, createdAt: row.created_at };
  }

  // -------------------- Matches --------------------

  private mapMatch(row: Record<string, unknown>): MatchRecord {
    return {
      id: String(row.id),
      title: String(row.title),
      venue: String(row.venue),
      format: String(row.format),
      oversPerInnings: Number(row.overs_per_innings),
      status: String(row.status) as MatchStatus,
      cycle: Number(row.cycle),
      nextSeq: Number(row.next_seq),
      teamA: JSON.parse(String(row.team_a_json)) as MatchTeam,
      teamB: JSON.parse(String(row.team_b_json)) as MatchTeam,
      isDemo: Number(row.is_demo) === 1,
      simulatorPaused: Number(row.simulator_paused) === 1,
      createdAt: String(row.created_at),
    };
  }

  listMatches(): MatchRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM matches ORDER BY is_demo DESC, created_at ASC')
      .all() as Record<string, unknown>[];
    return rows.map((r) => this.mapMatch(r));
  }

  getMatch(id: string): MatchRecord | null {
    const row = this.db.prepare('SELECT * FROM matches WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapMatch(row) : null;
  }

  matchExists(id: string): boolean {
    return Boolean(this.db.prepare('SELECT 1 FROM matches WHERE id = ?').get(id));
  }

  setMatchStatus(id: string, status: MatchStatus): void {
    this.db.prepare('UPDATE matches SET status = ? WHERE id = ?').run(status, id);
  }

  setSimulatorPaused(id: string, paused: boolean): void {
    this.db.prepare('UPDATE matches SET simulator_paused = ? WHERE id = ?').run(paused ? 1 : 0, id);
  }

  /**
   * Advance match to a brand-new cycle while KEEPING `next_seq` monotonically increasing.
   * This guarantees reconnecting WebSocket clients NEVER lose ordering or miss balls across loops.
   */
  startNewCycle(id: string): MatchRecord {
    const tx = this.db.transaction(() => {
      this.db
        .prepare("UPDATE matches SET cycle = cycle + 1, status = 'live' WHERE id = ?")
        .run(id);
      const updated = this.getMatch(id)!;
      // Keep recent history for replay while bounding SQLite size on forever-running demo match.
      this.db
        .prepare('DELETE FROM balls WHERE match_id = ? AND cycle < ?')
        .run(id, Math.max(1, updated.cycle - 2));
      this.db
        .prepare('DELETE FROM innings_summaries WHERE match_id = ? AND cycle < ?')
        .run(id, Math.max(1, updated.cycle - 2));
      return updated;
    });
    return tx();
  }

  // -------------------- Balls --------------------

  private mapBall(row: Record<string, unknown>): BallRecord {
    return {
      seq: Number(row.seq),
      matchId: String(row.match_id),
      cycle: Number(row.cycle),
      innings: Number(row.innings) as 1 | 2,
      over: Number(row.over_num),
      ballInOver: Number(row.ball_in_over),
      isLegal: Number(row.is_legal) === 1,
      runs: Number(row.runs),
      batterRuns: Number(row.batter_runs),
      extras: Number(row.extras),
      extraType: (row.extra_type as ExtraType) ?? null,
      isWicket: Number(row.is_wicket) === 1,
      wicketType: row.wicket_type ? String(row.wicket_type) : null,
      dismissedBatter: row.dismissed_batter ? String(row.dismissed_batter) : null,
      batter: String(row.batter),
      nonStriker: String(row.non_striker),
      bowler: String(row.bowler),
      commentary: String(row.commentary),
      commentarySource: String(row.commentary_source) as BallRecord['commentarySource'],
      createdAt: String(row.created_at),
    };
  }

  /** Atomically assign the next monotonic `seq` and persist the ball delivery. */
  insertBall(
    matchId: string,
    payload: Omit<BallRecord, 'seq' | 'matchId' | 'createdAt'>,
  ): BallRecord {
    const tx = this.db.transaction(() => {
      const match = this.db
        .prepare('SELECT next_seq FROM matches WHERE id = ?')
        .get(matchId) as { next_seq: number } | undefined;
      if (!match) throw new Error(`Match ${matchId} not found`);

      const seq = match.next_seq;
      const createdAt = new Date().toISOString();

      this.db
        .prepare('UPDATE matches SET next_seq = ? WHERE id = ?')
        .run(seq + 1, matchId);

      this.db
        .prepare(`
          INSERT INTO balls (
            match_id, seq, cycle, innings, over_num, ball_in_over, is_legal,
            runs, batter_runs, extras, extra_type, is_wicket, wicket_type,
            dismissed_batter, batter, non_striker, bowler, commentary,
            commentary_source, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          matchId,
          seq,
          payload.cycle,
          payload.innings,
          payload.over,
          payload.ballInOver,
          payload.isLegal ? 1 : 0,
          payload.runs,
          payload.batterRuns,
          payload.extras,
          payload.extraType,
          payload.isWicket ? 1 : 0,
          payload.wicketType,
          payload.dismissedBatter,
          payload.batter,
          payload.nonStriker,
          payload.bowler,
          payload.commentary,
          payload.commentarySource,
          createdAt,
        );

      return {
        ...payload,
        seq,
        matchId,
        createdAt,
      };
    });
    return tx();
  }

  updateBallCommentary(
    matchId: string,
    seq: number,
    commentary: string,
    source: 'llm' | 'template',
  ): void {
    this.db
      .prepare('UPDATE balls SET commentary = ?, commentary_source = ? WHERE match_id = ? AND seq = ?')
      .run(commentary, source, matchId, seq);
  }

  getBallsSince(matchId: string, sinceSeq: number, limit = 500): BallRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?')
      .all(matchId, sinceSeq, limit) as Record<string, unknown>[];
    return rows.map((r) => this.mapBall(r));
  }

  getCycleBalls(matchId: string, cycle: number): BallRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM balls WHERE match_id = ? AND cycle = ? ORDER BY seq ASC')
      .all(matchId, cycle) as Record<string, unknown>[];
    return rows.map((r) => this.mapBall(r));
  }

  hasOverStarted(matchId: string, cycle: number, innings: 1 | 2, over: number): boolean {
    const row = this.db
      .prepare(
        'SELECT 1 FROM balls WHERE match_id = ? AND cycle = ? AND innings = ? AND over_num = ? LIMIT 1',
      )
      .get(matchId, cycle, innings, over);
    return Boolean(row);
  }

  getOverTotalRuns(matchId: string, cycle: number, innings: 1 | 2, over: number): number {
    const row = this.db
      .prepare(
        'SELECT COALESCE(SUM(runs), 0) AS total FROM balls WHERE match_id = ? AND cycle = ? AND innings = ? AND over_num = ?',
      )
      .get(matchId, cycle, innings, over) as { total: number };
    return Number(row.total);
  }

  // -------------------- Predictions & Leaderboard --------------------

  createPrediction(input: {
    matchId: string;
    cycle: number;
    userId: string;
    innings: 1 | 2;
    over: number;
    bucket: PredictionBucket;
  }): PredictionRecord {
    const createdAt = new Date().toISOString();
    const info = this.db
      .prepare(`
        INSERT INTO predictions (match_id, cycle, user_id, innings, over_num, bucket, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)
      `)
      .run(input.matchId, input.cycle, input.userId, input.innings, input.over, input.bucket, createdAt);

    const user = this.findUserById(input.userId);
    return {
      id: Number(info.lastInsertRowid),
      matchId: input.matchId,
      cycle: input.cycle,
      userId: input.userId,
      userName: user?.name ?? 'Fan',
      innings: input.innings,
      over: input.over,
      bucket: input.bucket,
      actualRuns: null,
      actualBucket: null,
      points: null,
      status: 'pending',
      createdAt,
    };
  }

  /** Score all pending predictions for a completed over atomically. Returns number scored. */
  scoreCompletedOver(matchId: string, cycle: number, innings: 1 | 2, over: number): number {
    const tx = this.db.transaction(() => {
      const pending = this.db
        .prepare(`
          SELECT id, bucket FROM predictions
          WHERE match_id = ? AND cycle = ? AND innings = ? AND over_num = ? AND status = 'pending'
        `)
        .all(matchId, cycle, innings, over) as Array<{ id: number; bucket: PredictionBucket }>;

      if (pending.length === 0) return 0;

      const actualRuns = this.getOverTotalRuns(matchId, cycle, innings, over);
      const updateStmt = this.db.prepare(`
        UPDATE predictions
        SET actual_runs = ?, actual_bucket = ?, points = ?, status = 'scored'
        WHERE id = ?
      `);

      for (const pred of pending) {
        const { actualBucket, points } = scorePredictionBucket(pred.bucket, actualRuns);
        updateStmt.run(actualRuns, actualBucket, points, pred.id);
      }
      return pending.length;
    });
    return tx();
  }

  getUserPredictions(matchId: string, userId: string): PredictionRecord[] {
    const rows = this.db
      .prepare(`
        SELECT p.*, u.name AS user_name
        FROM predictions p
        JOIN users u ON u.id = p.user_id
        WHERE p.match_id = ? AND p.user_id = ?
        ORDER BY p.id DESC
        LIMIT 50
      `)
      .all(matchId, userId) as Record<string, unknown>[];

    return rows.map((r) => ({
      id: Number(r.id),
      matchId: String(r.match_id),
      cycle: Number(r.cycle),
      userId: String(r.user_id),
      userName: String(r.user_name),
      innings: Number(r.innings) as 1 | 2,
      over: Number(r.over_num),
      bucket: String(r.bucket) as PredictionBucket,
      actualRuns: r.actual_runs === null ? null : Number(r.actual_runs),
      actualBucket: r.actual_bucket === null ? null : (String(r.actual_bucket) as PredictionBucket),
      points: r.points === null ? null : Number(r.points),
      status: String(r.status) as 'pending' | 'scored',
      createdAt: String(r.created_at),
    }));
  }

  getLeaderboard(matchId: string, limit = 25): LeaderboardEntry[] {
    const rows = this.db
      .prepare(`
        SELECT
          u.id AS user_id,
          u.name AS name,
          COALESCE(SUM(p.points), 0) AS points,
          COALESCE(SUM(CASE WHEN p.points = 10 THEN 1 ELSE 0 END), 0) AS exact_hits,
          COALESCE(SUM(CASE WHEN p.points = 3 THEN 1 ELSE 0 END), 0) AS adjacent_hits,
          COUNT(CASE WHEN p.status = 'scored' THEN 1 END) AS total_scored
        FROM predictions p
        JOIN users u ON u.id = p.user_id
        WHERE p.match_id = ?
        GROUP BY u.id, u.name
        ORDER BY points DESC, exact_hits DESC, total_scored DESC, u.name ASC
        LIMIT ?
      `)
      .all(matchId, limit) as Array<{
        user_id: string;
        name: string;
        points: number;
        exact_hits: number;
        adjacent_hits: number;
        total_scored: number;
      }>;

    return rows.map((r, idx) => ({
      rank: idx + 1,
      userId: r.user_id,
      name: r.name,
      points: Number(r.points),
      exactHits: Number(r.exact_hits),
      adjacentHits: Number(r.adjacent_hits),
      totalScored: Number(r.total_scored),
    }));
  }

  // -------------------- Fan Chat --------------------

  insertChatMessage(matchId: string, userId: string, userName: string, text: string): ChatMessage {
    const createdAt = new Date().toISOString();
    const info = this.db
      .prepare('INSERT INTO chat_messages (match_id, user_id, user_name, text, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(matchId, userId, userName, text.trim(), createdAt);

    return {
      id: Number(info.lastInsertRowid),
      matchId,
      userId,
      userName,
      text: text.trim(),
      createdAt,
    };
  }

  getRecentChatMessages(matchId: string, limit = 50): ChatMessage[] {
    const rows = this.db
      .prepare('SELECT id, match_id, user_id, user_name, text, created_at FROM chat_messages WHERE match_id = ? ORDER BY id DESC LIMIT ?')
      .all(matchId, limit) as Array<{
        id: number;
        match_id: string;
        user_id: string;
        user_name: string;
        text: string;
        created_at: string;
      }>;
    return rows.reverse().map((r) => ({
      id: Number(r.id),
      matchId: r.match_id,
      userId: r.user_id,
      userName: r.user_name,
      text: r.text,
      createdAt: r.created_at,
    }));
  }

  // -------------------- Innings Summaries (G2) --------------------

  saveInningsSummary(input: {
    matchId: string;
    cycle: number;
    innings: 1 | 2;
    summary: string;
    highlights: string[];
    source: 'llm' | 'grounded-engine';
  }): InningsSummaryRecord {
    const createdAt = new Date().toISOString();
    this.db
      .prepare(`
        INSERT OR REPLACE INTO innings_summaries
        (match_id, cycle, innings, summary, highlights_json, source, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        input.matchId,
        input.cycle,
        input.innings,
        input.summary,
        JSON.stringify(input.highlights),
        input.source,
        createdAt,
      );

    const row = this.db
      .prepare('SELECT * FROM innings_summaries WHERE match_id = ? AND cycle = ? AND innings = ?')
      .get(input.matchId, input.cycle, input.innings) as Record<string, unknown>;

    return {
      id: Number(row.id),
      matchId: String(row.match_id),
      cycle: Number(row.cycle),
      innings: Number(row.innings) as 1 | 2,
      summary: String(row.summary),
      highlights: JSON.parse(String(row.highlights_json)) as string[],
      source: String(row.source) as 'llm' | 'grounded-engine',
      createdAt: String(row.created_at),
    };
  }

  getInningsSummaries(matchId: string, cycle: number): InningsSummaryRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM innings_summaries WHERE match_id = ? AND cycle = ? ORDER BY innings ASC')
      .all(matchId, cycle) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: Number(r.id),
      matchId: String(r.match_id),
      cycle: Number(r.cycle),
      innings: Number(r.innings) as 1 | 2,
      summary: String(r.summary),
      highlights: JSON.parse(String(r.highlights_json)) as string[],
      source: String(r.source) as 'llm' | 'grounded-engine',
      createdAt: String(r.created_at),
    }));
  }

  close(): void {
    this.db.close();
  }
}
