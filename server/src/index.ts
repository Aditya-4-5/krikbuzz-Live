import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';
import { config } from './config.js';
import { KrikbuzzDb } from './db.js';
import { RealtimeHub } from './realtime.js';
import { buildMatchScoreSnapshot } from './scorecard.js';
import { MatchSimulator } from './simulator.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Support both compiled `dist/index.js` (../dist-client) and dev `server/src/index.ts` (../../dist-client).
const clientDistPath = [
  path.resolve(__dirname, '../dist-client'),
  path.resolve(__dirname, '../../dist-client'),
  path.resolve(process.cwd(), 'dist-client'),
].find((p) => fs.existsSync(path.join(p, 'index.html'))) ?? path.resolve(process.cwd(), 'dist-client');

async function main() {
  const db = new KrikbuzzDb(config.dbPath);
  db.seed({
    adminEmail: config.adminEmail,
    adminPassword: config.adminPassword,
    adminName: config.adminName,
  });

  const server = http.createServer();

  const hub = new RealtimeHub(server, {
    matchExists: (matchId) => db.matchExists(matchId),
    getBallsSince: (matchId, sinceSeq) => db.getBallsSince(matchId, sinceSeq),
    getInitialSnapshot: (matchId) => {
      const match = db.getMatch(matchId);
      if (!match) return null;
      const cycleBalls = db.getCycleBalls(matchId, match.cycle);
      const { snapshot } = buildMatchScoreSnapshot(match, cycleBalls);
      return {
        score: snapshot,
        recentBalls: cycleBalls.slice(-12),
      };
    },
    redisUrl: config.redisUrl,
  });

  await hub.initRedis();

  const simulator = new MatchSimulator(db, hub, config.simulatorIntervalMs);
  const app = createApp({ db, hub, simulator, clientDistPath });
  server.on('request', app);

  server.listen(config.port, '0.0.0.0', () => {
    console.log(`[krikbuzz] Listening on http://0.0.0.0:${config.port}`);
    console.log(`[krikbuzz] AI provider: ${config.aiProvider}`);
    console.log(`[krikbuzz] Static SPA: ${clientDistPath} (${fs.existsSync(path.join(clientDistPath, 'index.html')) ? 'found' : 'MISSING'})`);
    console.log(`[krikbuzz] WebSocket endpoint: ws://localhost:${config.port}/ws?matchId=demo`);
    if (config.enableDemoSimulator) {
      simulator.startDemoLoop();
    }
  });

  const shutdown = async (signal: string) => {
    console.log(`[krikbuzz] Received ${signal}, shutting down...`);
    simulator.stop();
    await hub.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('[krikbuzz] Fatal startup error:', err);
  process.exit(1);
});
