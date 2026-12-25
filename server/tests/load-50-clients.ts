import WebSocket from 'ws';

/**
 * Verifies the evaluation requirement:
 * 50 concurrent WebSocket clients connected to /ws?matchId=demo receive every ball within 1 second.
 *
 * Usage:
 *   LIVE_URL=http://localhost:4000 npm run test:load
 *   LIVE_URL=https://your-app.onrender.com npm run test:load
 */
const liveUrl = (process.env.LIVE_URL ?? 'http://localhost:4000').replace(/\/$/, '');
const wsBase = liveUrl.replace(/^http/, 'ws');
const CLIENT_COUNT = Number(process.env.CLIENTS ?? 50);

async function main() {
  console.log(`Connecting ${CLIENT_COUNT} clients to ${wsBase}/ws?matchId=demo ...`);
  const health = await fetch(`${liveUrl}/api/health`).then((r) => r.json());
  console.log('Health:', health);

  const firstSeqSeen = new Map<number, number[]>();
  const sockets: WebSocket[] = [];

  await Promise.all(
    Array.from({ length: CLIENT_COUNT }, () =>
      new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(`${wsBase}/ws?matchId=demo`);
        sockets.push(ws);
        ws.once('open', () => resolve());
        ws.once('error', reject);
        ws.on('message', (raw) => {
          const msg = JSON.parse(raw.toString()) as { type?: string; seq?: number };
          if (msg.type === 'ball' && typeof msg.seq === 'number') {
            const arr = firstSeqSeen.get(msg.seq) ?? [];
            arr.push(Date.now());
            firstSeqSeen.set(msg.seq, arr);
          }
        });
      }),
    ),
  );

  console.log(`All ${CLIENT_COUNT} clients connected. Waiting for next live ball...`);

  const deadline = Date.now() + 10_000;
  let targetSeq: number | null = null;
  while (Date.now() < deadline) {
    for (const [seq, times] of firstSeqSeen.entries()) {
      if (times.length === CLIENT_COUNT) {
        targetSeq = seq;
        break;
      }
    }
    if (targetSeq !== null) break;
    await new Promise((r) => setTimeout(r, 50));
  }

  for (const ws of sockets) ws.close();

  if (targetSeq === null) {
    console.error('FAILED: Not all clients received a complete ball within 10s.');
    process.exit(1);
  }

  const times = firstSeqSeen.get(targetSeq)!;
  const spreadMs = Math.max(...times) - Math.min(...times);
  console.log(`PASS: seq #${targetSeq} delivered to all ${CLIENT_COUNT} clients.`);
  console.log(`Fan-out spread (last - first client): ${spreadMs} ms (requirement: < 1000 ms)`);
  if (spreadMs >= 1000) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
