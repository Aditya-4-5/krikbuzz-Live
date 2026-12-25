# Krikbuzz Live

A real-time, mobile-first cricket match centre with AI commentary, grounded match Q&A, over predictions, live leaderboard, moderated fan chat, offline PWA scorecard, wicket notifications, and voice search.

## Architecture

```text
React 19 + Vite + Tailwind (PWA / Mobile-First)
        │  REST (Bearer JWT) + WebSocket (/ws?matchId=<id>&since=<seq>)
        ▼
Express 5 + ws Hub (single HTTP port serves API, WS, and built SPA)
   ├── KrikbuzzDb (SQLite WAL — ACID transactions, UNIQUE constraints)
   ├── MatchSimulator (drives always-live match id "demo" every 2.5s forever)
   ├── RealtimeHub (race-free replay buffer + optional Redis pub/sub for 2+ instances)
   ├── AI Layer (Gemini / Groq / OpenRouter / OpenAI + deterministic grounded fallback)
   └── SlidingWindowRateLimiter (5 messages / 10 seconds per user per match)
```

### Key Engineering Invariants (Walkthrough Highlights)
1. **Race-Free WebSocket Replay (`server/src/realtime.ts`)** — When a client connects to `/ws?matchId=demo&since=42`, the socket is registered in its match room in `replaying = true` mode **before** querying SQLite. Any live ball broadcast during the DB query is buffered, deduplicated by `seq`, and flushed strictly in ascending order after DB replay completes.
2. **Monotonic Sequence Across Infinite Demo Loops (`server/src/db.ts`)** — The always-live `demo` match is a 5-over T20 showcase. When a match finishes, `startNewCycle()` increments `cycle` while **never resetting `next_seq`**. Scorecards compute from the active `cycle`, while reconnecting clients always catch up cleanly with `seq > lastSeq`.
3. **Never-Blocking AI Commentary (`server/src/simulator.ts`, `server/src/ai.ts`)** — Every delivery is persisted and broadcast over WebSockets immediately with deterministic template commentary derived strictly from the ball fields. When an LLM API key is configured, an async fire-and-forget call upgrades the line and pushes `{ type: "commentary", seq, commentary }` without delaying the live feed.
4. **Atomic Predictions & Locking (`server/src/db.ts`, `server/src/app.ts`)** — Overs lock as soon as the first delivery is persisted for `(cycle, innings, over)`. A SQLite `UNIQUE(match_id, cycle, user_id, innings, over_num)` constraint prevents race-condition double predictions. Scoring (`10` exact, `3` adjacent, `0` otherwise) runs transactionally on the 6th legal ball and broadcasts the updated leaderboard.
5. **Grounded Q&A & Guardrails (`server/src/ai.ts`)** — "Ask the match" computes exact stats from stored DB balls and rejects out-of-scope questions (weather, pitch reports, biographies, future predictions, general trivia) instead of hallucinating numbers.
6. **Horizontal Scaling with Redis Pub/Sub (G1)** — Set `REDIS_URL=redis://...` to publish every realtime event via Redis channel `krikbuzz:match:<id>`. See `docker-compose.yml` for a ready 2-instance setup.

## Implemented Requirements

| Area | Status |
| --- | --- |
| **M1** Auth & roles (`fan`, `admin` server-enforced, scrypt + HS256 JWT) | Done |
| **M2** Sequenced live feed & exact scorecard (legal balls only in overs) | Done |
| **M3** Realtime WS fan-out (< 1s for 50+ clients) + `since=<seq>` replay | Done |
| **M4** Over predictions (`0-5`, `6-10`, `11+`), lock on start, 10/3/0 scoring, live leaderboard | Done |
| **M5** Realtime fan chat, 5 msgs / 10s rate limit (`429`), AI moderation (`422`) | Done |
| **M6** Non-blocking ball commentary + grounded "Ask the match" with refusals | Done |
| **M7** Mobile-first responsive UI, loading/empty/error states, ARIA/keyboard basics | Done |
| **G1** Optional Redis pub/sub scaling across 2 instances (`docker-compose.yml`) | Done |
| **G2** AI innings summary with 3 highlights on innings completion | Done |
| **Bonus** PWA offline scorecard (`sw.js` + cache), wicket browser notifications, voice "Ask the match" (Web Speech API + Read Aloud) | Done |

## Required API & WebSocket Contract

| Endpoint | Notes |
| --- | --- |
| `GET /api/health` | Returns `{ "status": "ok", ... }` |
| `POST /api/auth/signup` | `{ email, password, name }` → `{ token, user }` (always `role: "fan"`) |
| `POST /api/auth/login` | `{ email, password }` → `{ token, user }` |
| `GET /api/matches` | Lists matches including always-live `demo` |
| `GET /api/matches/:id` | Full match state, innings 1 & 2 scorecards, summaries, recent balls |
| `GET /api/matches/:id/balls?since=<seq>` | Returns `{ balls: [...] }` strictly after `seq` in ascending order |
| `WS /ws?matchId=<id>&since=<seq>` | Replays missed balls in order, then streams live `{ type: "ball", seq, ... }` |
| `POST /api/matches/:id/predictions` | Auth required. `{ innings, over, bucket }` (`0-5`, `6-10`, `11+`) |
| `GET /api/matches/:id/leaderboard` | Ranked fan prediction leaderboard |
| `POST /api/matches/:id/chat` | Auth required. `{ text }`. `429` over 5/10s, `422` if moderated |
| `POST /api/matches/:id/ask` | `{ question }` → `{ answer, grounded, refused, source }` |
| `POST /api/matches/:id/simulate` | Admin Bearer token required (`401`/`403` otherwise) |

## Quick Start (Local)

```bash
npm install
cp .env.example .env
npm run build
npm start
```

Open **http://localhost:4000**.

For development with hot reload:
```bash
npm run dev:server   # API + WS on http://localhost:4000
npm run dev:client   # Vite dev server on http://localhost:5173 (proxies /api and /ws)
```

Default seeded admin credentials (override via env vars in production!):
- Email: `admin@krikbuzz.local`
- Password: `Admin@12345`

## Optional AI Providers

Set any **one** of these env vars (otherwise the built-in deterministic grounded engine runs automatically):
- `GEMINI_API_KEY` (default model `gemini-2.5-flash`)
- `GROQ_API_KEY` (default model `llama-3.1-8b-instant`)
- `OPENROUTER_API_KEY`
- `OPENAI_API_KEY`

## Tests

```bash
npm test                  # Unit + full API contract + WS replay + 50-client fan-out tests
LIVE_URL=http://localhost:4000 npm run test:load   # Verify 50 clients < 1s on any live URL
```

## Multi-Instance Scaling with Redis (G1)

```bash
docker compose up --build
```
Starts `redis`, `app-1` (`localhost:4001`, runs simulator), and `app-2` (`localhost:4002`, fans out balls via Redis pub/sub).
