import http from 'node:http';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createApp } from '../src/app.js';
import { KrikbuzzDb } from '../src/db.js';
import { RealtimeHub } from '../src/realtime.js';
import { MatchSimulator } from '../src/simulator.js';

const ADMIN_EMAIL = 'admin@test.local';
const ADMIN_PASS = 'AdminTest123!';

describe('Krikbuzz Live full contract & realtime test suite', () => {
  let server: http.Server;
  let db: KrikbuzzDb;
  let hub: RealtimeHub;
  let simulator: MatchSimulator;
  let baseUrl: string;
  let wsUrl: string;
  let fanToken: string;
  let adminToken: string;

  before(async () => {
    db = new KrikbuzzDb(':memory:');
    db.seed({ adminEmail: ADMIN_EMAIL, adminPassword: ADMIN_PASS, adminName: 'Test Admin' });
    server = http.createServer();
    hub = new RealtimeHub(server, {
      matchExists: (id) => db.matchExists(id),
      getBallsSince: (id, since) => db.getBallsSince(id, since),
      redisUrl: null,
    });
    simulator = new MatchSimulator(db, hub, 2500);
    const app = createApp({
      db,
      hub,
      simulator,
      clientDistPath: path.resolve(process.cwd(), 'dist-client'),
    });
    server.on('request', app);

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    baseUrl = `http://127.0.0.1:${addr.port}`;
    wsUrl = `ws://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    simulator.stop();
    await hub.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  });

  async function reqJson<T = Record<string, unknown>>(
    path: string,
    opts: RequestInit & { token?: string } = {},
  ): Promise<{ status: number; body: T }> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
    const res = await fetch(`${baseUrl}${path}`, { ...opts, headers });
    const body = (await res.json()) as T;
    return { status: res.status, body };
  }

  it('GET / serves the built frontend SPA HTML', async () => {
    const res = await fetch(`${baseUrl}/`);
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes('Krikbuzz Live'));
    assert.ok(html.includes('<div id="root"></div>'));
  });

  it('GET /api/health returns { status: "ok" }', async () => {
    const { status, body } = await reqJson<{ status: string }>('/api/health');
    assert.equal(status, 200);
    assert.equal(body.status, 'ok');
  });

  it('M1: signup always assigns fan role, login issues Bearer token, simulate is admin-only', async () => {
    const signup = await reqJson<{ token: string; user: { role: string; email: string } }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({
        email: 'fan1@example.com',
        password: 'Password123',
        name: 'Fan One',
        role: 'admin', // Attempt privilege escalation — must be ignored!
      }),
    });
    assert.equal(signup.status, 201);
    assert.equal(signup.body.user.role, 'fan');
    fanToken = signup.body.token;

    const badLogin = await reqJson('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'fan1@example.com', password: 'wrong' }),
    });
    assert.equal(badLogin.status, 401);

    const adminLogin = await reqJson<{ token: string; user: { role: string } }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASS }),
    });
    assert.equal(adminLogin.status, 200);
    assert.equal(adminLogin.body.user.role, 'admin');
    adminToken = adminLogin.body.token;

    // Unauthenticated simulate -> 401
    const unauth = await reqJson('/api/matches/demo/simulate', { method: 'POST', body: '{}' });
    assert.equal(unauth.status, 401);

    // Fan simulate -> 403
    const forbidden = await reqJson('/api/matches/demo/simulate', {
      method: 'POST',
      token: fanToken,
      body: '{}',
    });
    assert.equal(forbidden.status, 403);
  });

  it('M4: prediction locks on start, blocks duplicates, scores 10/3/0 and updates leaderboard', async () => {
    // Predict Over 1 of Innings 1 BEFORE any ball is bowled
    const pred1 = await reqJson('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: JSON.stringify({ innings: 1, over: 1, bucket: '6-10' }),
    });
    assert.equal(pred1.status, 201);

    // Duplicate prediction for same over -> 409 Conflict
    const dup = await reqJson('/api/matches/demo/predictions', {
      method: 'POST',
      token: fanToken,
      body: JSON.stringify({ innings: 1, over: 1, bucket: '11+' }),
    });
    assert.equal(dup.status, 409);

    // Simulate 1st ball (4 runs) -> Over 1 has now started!
    const b1 = await reqJson<{ ball: { seq: number } }>('/api/matches/demo/simulate', {
      method: 'POST',
      token: adminToken,
      body: JSON.stringify({ action: 'step', outcome: '4' }),
    });
    assert.equal(b1.status, 200);
    assert.equal(b1.body.ball.seq, 1);

    // Another fan tries to predict Over 1 after it started -> 409 locked!
    const fan2 = await reqJson<{ token: string }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ email: 'fan2@example.com', password: 'Password123', name: 'Fan Two' }),
    });
    const late = await reqJson('/api/matches/demo/predictions', {
      method: 'POST',
      token: fan2.body.token,
      body: JSON.stringify({ innings: 1, over: 1, bucket: '0-5' }),
    });
    assert.equal(late.status, 409);

    // Fan 2 predicts Over 2 (11+) — exact prediction test
    const fan2Pred2 = await reqJson('/api/matches/demo/predictions', {
      method: 'POST',
      token: fan2.body.token,
      body: JSON.stringify({ innings: 1, over: 2, bucket: '11+' }),
    });
    assert.equal(fan2Pred2.status, 201);

    // Complete Over 1 with 5 dots (total Over 1 = 4 runs -> bucket 0-5; fan1 predicted 6-10 -> adjacent +3 pts!)
    for (let i = 0; i < 5; i += 1) {
      await reqJson('/api/matches/demo/simulate', {
        method: 'POST',
        token: adminToken,
        body: JSON.stringify({ action: 'step', outcome: '0' }),
      });
    }

    const lb1 = await reqJson<{ leaderboard: Array<{ name: string; points: number }> }>('/api/matches/demo/leaderboard');
    assert.equal(lb1.status, 200);
    assert.equal(lb1.body.leaderboard[0]?.name, 'Fan One');
    assert.equal(lb1.body.leaderboard[0]?.points, 3);

    // Complete Over 2 with six 2s = 12 runs (bucket 11+; fan2 gets exact +10 pts!)
    for (let i = 0; i < 6; i += 1) {
      await reqJson('/api/matches/demo/simulate', {
        method: 'POST',
        token: adminToken,
        body: JSON.stringify({ action: 'step', outcome: '2' }),
      });
    }

    const lb2 = await reqJson<{ leaderboard: Array<{ name: string; points: number }> }>('/api/matches/demo/leaderboard');
    assert.equal(lb2.body.leaderboard[0]?.name, 'Fan Two');
    assert.equal(lb2.body.leaderboard[0]?.points, 10);
  });

  it('M2 & M3: balls?since= returns ordered replay; WS replays missed balls before live & reaches 50 clients in <1s', async () => {
    const restReplay = await reqJson<{ balls: Array<{ seq: number }> }>('/api/matches/demo/balls?since=5');
    assert.equal(restReplay.status, 200);
    assert.equal(restReplay.body.balls.length, 7); // balls 6..12
    assert.deepEqual(
      restReplay.body.balls.map((b) => b.seq),
      [6, 7, 8, 9, 10, 11, 12],
    );

    // Connect 50 concurrent WebSocket clients: client #0 requests replay since seq 8!
    const sockets: WebSocket[] = [];
    const replaySeqs: number[] = [];
    const liveReceiveTimes: number[] = [];
    let liveStart = 0;

    await Promise.all(
      Array.from({ length: 50 }, (_, idx) =>
        new Promise<void>((resolve, reject) => {
          const qs = idx === 0 ? 'matchId=demo&since=8' : 'matchId=demo&since=12';
          const ws = new WebSocket(`${wsUrl}/ws?${qs}`);
          sockets.push(ws);
          ws.on('message', (raw) => {
            const msg = JSON.parse(raw.toString()) as { type: string; seq?: number };
            if (idx === 0 && msg.type === 'ball' && typeof msg.seq === 'number') {
              replaySeqs.push(msg.seq);
            }
            if (msg.type === 'replay_complete') {
              resolve();
            }
            if (msg.type === 'ball' && msg.seq === 13) {
              liveReceiveTimes.push(Date.now() - liveStart);
            }
          });
          ws.on('error', reject);
        }),
      ),
    );

    liveStart = Date.now();
    await reqJson('/api/matches/demo/simulate', {
      method: 'POST',
      token: adminToken,
      body: JSON.stringify({ action: 'step', outcome: '6' }),
    });

    // Wait until all 50 clients receive seq 13 (fail if > 1000ms)
    const deadline = Date.now() + 1000;
    while (liveReceiveTimes.length < 50 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 10));
    }

    for (const ws of sockets) ws.close();

    assert.equal(liveReceiveTimes.length, 50, `Only ${liveReceiveTimes.length}/50 clients received seq 13 within 1s`);
    assert.ok(Math.max(...liveReceiveTimes) < 1000, 'Max latency must be < 1000ms');
    assert.deepEqual(replaySeqs, [9, 10, 11, 12, 13], 'Missed balls must replay strictly in order before live ones');
  });

  it('M5: chat blocks abuse with 422 and rate-limits at 5 messages / 10s with 429', async () => {
    const abusive = await reqJson('/api/matches/demo/chat', {
      method: 'POST',
      token: fanToken,
      body: JSON.stringify({ text: 'you are a fucking idiot' }),
    });
    assert.equal(abusive.status, 422);

    // 4 more valid messages (note: 422 above already consumed 1 slot of the 5/10s limiter)
    for (let i = 1; i <= 4; i += 1) {
      const ok = await reqJson('/api/matches/demo/chat', {
        method: 'POST',
        token: fanToken,
        body: JSON.stringify({ text: `Nice shot ${i}!` }),
      });
      assert.equal(ok.status, 201);
    }

    // 6th attempt in 10s -> 429 Too Many Requests
    const limited = await reqJson('/api/matches/demo/chat', {
      method: 'POST',
      token: fanToken,
      body: JSON.stringify({ text: 'One too fast!' }),
    });
    assert.equal(limited.status, 429);
  });

  it('M6: Ask the match returns grounded DB stats and refuses out-of-scope questions', async () => {
    const top = await reqJson<{ answer: string; grounded: boolean; refused: boolean }>('/api/matches/demo/ask', {
      method: 'POST',
      body: JSON.stringify({ question: 'Who is the top scorer?' }),
    });
    assert.equal(top.status, 200);
    assert.equal(top.body.grounded, true);
    assert.equal(top.body.refused, false);
    assert.ok(top.body.answer.length > 10);

    const weather = await reqJson<{ answer: string; refused: boolean }>('/api/matches/demo/ask', {
      method: 'POST',
      body: JSON.stringify({ question: 'What is the weather tomorrow at the stadium?' }),
    });
    assert.equal(weather.status, 200);
    assert.equal(weather.body.refused, true);
  });

  it('G2: Generates an AI innings summary with 3 highlights when innings 1 finishes', async () => {
    // Finish remaining 3 overs of innings 1 (currently at 2.1 overs -> 17 legal balls left)
    for (let i = 0; i < 17; i += 1) {
      await reqJson('/api/matches/demo/simulate', {
        method: 'POST',
        token: adminToken,
        body: JSON.stringify({ action: 'step', outcome: '1' }),
      });
    }

    // Wait briefly for async summary generation
    await new Promise((r) => setTimeout(r, 150));

    const match = await reqJson<{
      innings1: { isComplete: boolean };
      summaries: Array<{ innings: number; highlights: string[] }>;
    }>('/api/matches/demo');

    assert.equal(match.status, 200);
    assert.equal(match.body.innings1.isComplete, true);
    assert.equal(match.body.summaries.length, 1);
    assert.equal(match.body.summaries[0]?.innings, 1);
    assert.equal(match.body.summaries[0]?.highlights.length, 3);
  });
});
