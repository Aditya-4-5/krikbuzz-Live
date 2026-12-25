import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import { z } from 'zod';
import { askTheMatch, moderateChatMessage } from './ai.js';
import {
  hashPassword,
  optionalAuth,
  requireAuth,
  requireRole,
  signToken,
  verifyPassword,
  type AuthenticatedRequest,
} from './auth.js';
import { config } from './config.js';
import type { KrikbuzzDb } from './db.js';
import { SlidingWindowRateLimiter } from './rateLimiter.js';
import type { RealtimeHub } from './realtime.js';
import { buildMatchScoreSnapshot } from './scorecard.js';
import type { ForcedOutcome, MatchSimulator } from './simulator.js';

const signupSchema = z.object({
  email: z.string().trim().email('Valid email is required'),
  password: z.string().min(6, 'Password must be at least 6 characters').max(128),
  name: z.string().trim().min(1, 'Name is required').max(60),
});

const loginSchema = z.object({
  email: z.string().trim().email('Valid email is required'),
  password: z.string().min(1, 'Password is required'),
});

const predictionSchema = z.object({
  innings: z.union([z.literal(1), z.literal(2)]).optional().default(1),
  over: z.number().int().min(1),
  bucket: z.enum(['0-5', '6-10', '11+']),
});

const chatSchema = z.object({
  text: z.string().trim().min(1, 'Message text is required').max(300, 'Message must be 300 characters or less'),
});

const askSchema = z.object({
  question: z.string().trim().min(2, 'Question is required').max(400),
});

const simulateSchema = z.object({
  action: z.enum(['step', 'pause', 'resume', 'reset', 'burst']).optional().default('step'),
  count: z.number().int().min(1).max(30).optional().default(1),
  outcome: z.enum(['0', '1', '2', '3', '4', '6', 'W', 'WD', 'NB']).optional(),
});

export interface AppDependencies {
  db: KrikbuzzDb;
  hub: RealtimeHub;
  simulator: MatchSimulator;
  clientDistPath?: string;
}

export function createApp({ db, hub, simulator, clientDistPath }: AppDependencies): express.Express {
  const app = express();
  const chatRateLimiter = new SlidingWindowRateLimiter(5, 10_000); // M5: 5 messages / 10 seconds
  const paramId = (req: Request): string => {
    const raw = req.params.id;
    return Array.isArray(raw) ? raw[0] ?? '' : String(raw ?? '');
  };

  app.use(cors());
  app.use(express.json({ limit: '256kb' }));

  // Minimal security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // -------------------- Health --------------------
  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      aiProvider: config.aiProvider,
      redis: hub.isRedisEnabled(),
      connectedClients: hub.getConnectedClientCount(),
      timestamp: new Date().toISOString(),
    });
  });

  // -------------------- Auth (M1) --------------------
  app.post('/api/auth/signup', (req, res) => {
    const parsed = signupSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid signup input.' });
      return;
    }

    const { email, password, name } = parsed.data;
    if (db.findUserByEmail(email)) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    // Security invariant: public signup ALWAYS creates a 'fan' account (never trusts client role).
    const user = db.createUser({
      email,
      passwordHash: hashPassword(password),
      name,
      role: 'fan',
    });
    const token = signToken(user);
    res.status(201).json({ token, user });
  });

  app.post('/api/auth/login', (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid login input.' });
      return;
    }

    const found = db.findUserByEmail(parsed.data.email);
    if (!found || !verifyPassword(parsed.data.password, found.passwordHash)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const user = {
      id: found.id,
      email: found.email,
      name: found.name,
      role: found.role,
      createdAt: found.createdAt,
    };
    const token = signToken(user);
    res.json({ token, user });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = db.findUserById(req.user!.sub);
    if (!user) {
      res.status(401).json({ error: 'Account no longer exists.' });
      return;
    }
    res.json({ user });
  });

  // -------------------- Matches & Live Feed (M2) --------------------
  app.get('/api/matches', (_req, res) => {
    const matches = db.listMatches().map((match) => {
      const cycleBalls = db.getCycleBalls(match.id, match.cycle);
      const { snapshot } = buildMatchScoreSnapshot(match, cycleBalls);
      return {
        id: match.id,
        title: match.title,
        venue: match.venue,
        format: match.format,
        oversPerInnings: match.oversPerInnings,
        status: snapshot.status,
        isDemo: match.isDemo,
        simulatorPaused: match.simulatorPaused,
        teamA: { name: match.teamA.name, shortName: match.teamA.shortName, color: match.teamA.color },
        teamB: { name: match.teamB.name, shortName: match.teamB.shortName, color: match.teamB.color },
        score: snapshot,
      };
    });
    res.json({ matches });
  });

  app.get('/api/matches/:id', (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }
    const cycleBalls = db.getCycleBalls(match.id, match.cycle);
    const { snapshot, innings1, innings2 } = buildMatchScoreSnapshot(match, cycleBalls);
    const summaries = db.getInningsSummaries(match.id, match.cycle);
    res.json({
      match: {
        id: match.id,
        title: match.title,
        venue: match.venue,
        format: match.format,
        oversPerInnings: match.oversPerInnings,
        status: snapshot.status,
        cycle: match.cycle,
        isDemo: match.isDemo,
        simulatorPaused: match.simulatorPaused,
        teamA: match.teamA,
        teamB: match.teamB,
      },
      score: snapshot,
      innings1,
      innings2,
      summaries,
      balls: cycleBalls.slice(-30),
    });
  });

  app.get('/api/matches/:id/balls', (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }
    const sinceRaw = req.query.since;
    const since = sinceRaw !== undefined && String(sinceRaw).trim() !== ''
      ? Number(sinceRaw)
      : 0;
    if (!Number.isFinite(since) || since < 0) {
      res.status(400).json({ error: 'Query parameter "since" must be a non-negative integer.' });
      return;
    }
    const balls = db.getBallsSince(match.id, Math.floor(since));
    res.json({
      balls,
      lastSeq: balls.length > 0 ? balls[balls.length - 1]!.seq : Math.max(0, match.nextSeq - 1),
    });
  });

  // -------------------- Predictions & Leaderboard (M4) --------------------
  app.post('/api/matches/:id/predictions', requireAuth, (req: AuthenticatedRequest, res) => {
    const match = db.getMatch(paramId(req));
    if (!match) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }

    const parsed = predictionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid prediction payload.' });
      return;
    }

    const { innings, over, bucket } = parsed.data;
    if (over > match.oversPerInnings) {
      res.status(400).json({
        error: `Over must be between 1 and ${match.oversPerInnings} for ${match.format}.`,
      });
      return;
    }

    const cycleBalls = db.getCycleBalls(match.id, match.cycle);
    const { snapshot, innings1, innings2 } = buildMatchScoreSnapshot(match, cycleBalls);

    // Reject if the requested innings is already finished or over has already started.
    if (innings === 1 && innings1.isComplete) {
      res.status(409).json({ error: 'Innings 1 has already ended; predictions are locked.' });
      return;
    }
    if (innings === 2 && innings2.isComplete) {
      res.status(409).json({ error: 'Match has ended; wait for the next match to predict.' });
      return;
    }
    if (snapshot.currentInnings > innings || db.hasOverStarted(match.id, match.cycle, innings, over)) {
      res.status(409).json({
        error: `Predictions for innings ${innings}, over ${over} are locked because the over has already started.`,
      });
      return;
    }

    try {
      const prediction = db.createPrediction({
        matchId: match.id,
        cycle: match.cycle,
        userId: req.user!.sub,
        innings,
        over,
        bucket,
      });
      res.status(201).json({ prediction });
    } catch (err) {
      const message = (err as Error).message ?? '';
      if (message.includes('UNIQUE constraint failed')) {
        res.status(409).json({
          error: `You already submitted a prediction for innings ${innings}, over ${over}.`,
        });
        return;
      }
      throw err;
    }
  });

  app.get('/api/matches/:id/predictions/me', requireAuth, (req: AuthenticatedRequest, res) => {
    const match = db.getMatch(paramId(req));
    if (!match) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }
    const predictions = db.getUserPredictions(match.id, req.user!.sub);
    res.json({ predictions });
  });

  app.get('/api/matches/:id/leaderboard', (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }
    const leaderboard = db.getLeaderboard(match.id);
    res.json({ leaderboard });
  });

  // -------------------- Fan Chat (M5) --------------------
  app.get('/api/matches/:id/chat', (req, res) => {
    const match = db.getMatch(req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found.' });
      return;
    }
    const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 50) || 50));
    const messages = db.getRecentChatMessages(match.id, limit);
    res.json({ messages });
  });

  app.post('/api/matches/:id/chat', requireAuth, async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    try {
      const match = db.getMatch(paramId(req));
      if (!match) {
        res.status(404).json({ error: 'Match not found.' });
        return;
      }

      const parsed = chatSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid chat message.' });
        return;
      }

      // 1. Enforce rate limit (5 messages per 10 seconds per user) before calling moderation.
      const limitCheck = chatRateLimiter.check(`${req.user!.sub}:${match.id}`);
      if (!limitCheck.allowed) {
        res.setHeader('Retry-After', String(limitCheck.retryAfterSeconds));
        res.status(429).json({
          error: `Rate limit exceeded: max 5 messages per 10 seconds. Try again in ${limitCheck.retryAfterSeconds}s.`,
          retryAfterSeconds: limitCheck.retryAfterSeconds,
        });
        return;
      }

      // 2. AI + rule-based moderation -> HTTP 422 on abusive/harmful messages.
      const moderation = await moderateChatMessage(parsed.data.text);
      if (!moderation.allowed) {
        res.status(422).json({
          error: moderation.reason ?? 'Message blocked by moderation.',
          moderated: true,
        });
        return;
      }

      const message = db.insertChatMessage(match.id, req.user!.sub, req.user!.name, parsed.data.text);
      hub.publish({
        type: 'chat',
        matchId: match.id,
        message,
      });

      res.status(201).json({ message });
    } catch (err) {
      next(err);
    }
  });

  // -------------------- Ask the Match AI (M6b) --------------------
  app.post('/api/matches/:id/ask', optionalAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const match = db.getMatch(paramId(req));
      if (!match) {
        res.status(404).json({ error: 'Match not found.' });
        return;
      }

      const parsed = askSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Question is required.' });
        return;
      }

      const cycleBalls = db.getCycleBalls(match.id, match.cycle);
      const result = await askTheMatch(parsed.data.question, match, cycleBalls);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // -------------------- Admin Simulation Control (M1) --------------------
  app.post(
    '/api/matches/:id/simulate',
    requireAuth,
    requireRole('admin'),
    (req: AuthenticatedRequest, res) => {
      const match = db.getMatch(paramId(req));
      if (!match) {
        res.status(404).json({ error: 'Match not found.' });
        return;
      }

      const parsed = simulateSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid simulate request.' });
        return;
      }

      const { action, count, outcome } = parsed.data;
      if (action === 'pause') {
        db.setSimulatorPaused(match.id, true);
        res.json({ status: 'paused', matchId: match.id });
        return;
      }
      if (action === 'resume') {
        db.setSimulatorPaused(match.id, false);
        res.json({ status: 'running', matchId: match.id });
        return;
      }
      if (action === 'reset') {
        const resetMatch = simulator.resetMatch(match.id);
        const { snapshot } = buildMatchScoreSnapshot(resetMatch, []);
        res.json({ status: 'reset', cycle: resetMatch.cycle, score: snapshot });
        return;
      }

      if (action === 'burst') {
        const balls = [];
        let lastScore = null;
        for (let i = 0; i < count; i += 1) {
          const step = simulator.simulateOneBall(match.id, outcome as ForcedOutcome | undefined);
          if (step.ball) balls.push(step.ball);
          lastScore = step.score;
        }
        res.json({ balls, score: lastScore });
        return;
      }

      const step = simulator.simulateOneBall(match.id, outcome as ForcedOutcome | undefined);
      res.json(step);
    },
  );

  // -------------------- Serve Built Frontend SPA --------------------
  if (clientDistPath && fs.existsSync(clientDistPath)) {
    app.use(express.static(clientDistPath, {
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('sw.js') || filePath.endsWith('index.html')) {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    }));
    app.get(/^(?!\/api\/|\/ws).*/, (_req, res) => {
      res.sendFile(path.join(clientDistPath, 'index.html'));
    });
  }

  // -------------------- Error Handler --------------------
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[server:error]', err.message);
    res.status(500).json({ error: 'Internal server error.' });
  });

  return app;
}
