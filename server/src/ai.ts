import { config } from './config.js';
import { runLocalModeration, type ModerationResult } from './moderation.js';
import { buildMatchScoreSnapshot } from './scorecard.js';
import type {
  BallRecord,
  InningsScorecard,
  MatchRecord,
} from './types.js';

/**
 * Call the configured LLM provider with a tight timeout.
 * Returns null if no API key is configured or the provider fails/times out,
 * ensuring the live feed and API endpoints never block or fail hard.
 */
async function callLlm(systemPrompt: string, userPrompt: string, timeoutMs = 4500): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    if (config.geminiApiKey) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.geminiModel)}:generateContent?key=${encodeURIComponent(config.geminiApiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: { temperature: 0.3, maxOutputTokens: 220 },
        }),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      return data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
    }

    const openAiCompat = config.groqApiKey
      ? {
          url: 'https://api.groq.com/openai/v1/chat/completions',
          key: config.groqApiKey,
          model: config.groqModel,
        }
      : config.openRouterApiKey
        ? {
            url: 'https://openrouter.ai/api/v1/chat/completions',
            key: config.openRouterApiKey,
            model: config.openRouterModel,
          }
        : config.openAiApiKey
          ? {
              url: 'https://api.openai.com/v1/chat/completions',
              key: config.openAiApiKey,
              model: config.openAiModel,
            }
          : null;

    if (!openAiCompat) return null;

    const res = await fetch(openAiCompat.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${openAiCompat.key}`,
      },
      signal: controller.signal,
      body: JSON.stringify({
        model: openAiCompat.model,
        temperature: 0.3,
        max_tokens: 220,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return data.choices?.[0]?.message?.content?.trim() || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Deterministic one-line commentary strictly derived from the ball JSON fields only. */
export function buildTemplateCommentary(ball: Omit<BallRecord, 'commentary' | 'commentarySource'>): string {
  const overLabel = `${ball.over - 1}.${ball.ballInOver}`;
  if (ball.isWicket) {
    const wType = ball.wicketType ?? 'out';
    const dismissed = ball.dismissedBatter ?? ball.batter;
    return `${overLabel} OUT! ${ball.bowler} strikes — ${dismissed} dismissed (${wType}).`;
  }
  if (ball.extraType === 'wide') {
    const extraText = ball.runs > 1 ? ` (+${ball.runs} runs total)` : ' (1 run)';
    return `${overLabel} Wide ball from ${ball.bowler} to ${ball.batter}${extraText}.`;
  }
  if (ball.extraType === 'noball') {
    return `${overLabel} No-ball by ${ball.bowler}! ${ball.batter} scores ${ball.batterRuns} off it (${ball.runs} total).`;
  }
  if (ball.extraType === 'bye') {
    return `${overLabel} ${ball.bowler} to ${ball.batter}, beats the bat — ${ball.extras} bye${ball.extras === 1 ? '' : 's'}.`;
  }
  if (ball.extraType === 'legbye') {
    return `${overLabel} ${ball.bowler} to ${ball.batter}, off the pads — ${ball.extras} leg bye${ball.extras === 1 ? '' : 's'}.`;
  }
  if (ball.batterRuns === 6) {
    return `${overLabel} SIX! ${ball.batter} sends ${ball.bowler} soaring over the ropes for 6!`;
  }
  if (ball.batterRuns === 4) {
    return `${overLabel} FOUR! Crisp stroke by ${ball.batter} off ${ball.bowler} to the boundary.`;
  }
  if (ball.batterRuns === 0) {
    return `${overLabel} Dot ball. ${ball.bowler} keeps ${ball.batter} quiet with 0 runs.`;
  }
  if (ball.batterRuns === 1) {
    return `${overLabel} ${ball.batter} pushes ${ball.bowler} for a single (1 run).`;
  }
  return `${overLabel} ${ball.batter} collects ${ball.batterRuns} runs off ${ball.bowler}.`;
}

/**
 * Generate one concise, exciting line of ball commentary strictly from the ball object.
 * Never includes stats or facts outside the provided ball record.
 */
export async function generateBallCommentary(
  ball: Omit<BallRecord, 'commentary' | 'commentarySource'>,
): Promise<{ commentary: string; source: 'llm' | 'template' }> {
  const fallback = buildTemplateCommentary(ball);
  if (config.aiProvider === 'grounded-engine') {
    return { commentary: fallback, source: 'template' };
  }

  const systemPrompt = [
    'You are a crisp live T20 cricket commentator.',
    'Write EXACTLY ONE energetic sentence (max 22 words) describing ONLY the provided delivery JSON.',
    'STRICT RULE: Never mention total score, career stats, pitch, weather, stadium crowd, or anything not in the JSON.',
  ].join(' ');

  const ballFacts = {
    over: `${ball.over - 1}.${ball.ballInOver}`,
    bowler: ball.bowler,
    batter: ball.batter,
    runs: ball.runs,
    batterRuns: ball.batterRuns,
    extras: ball.extras,
    extraType: ball.extraType,
    isLegal: ball.isLegal,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType,
    dismissedBatter: ball.dismissedBatter,
  };

  const llmText = await callLlm(systemPrompt, JSON.stringify(ballFacts), 3500);
  if (!llmText) return { commentary: fallback, source: 'template' };

  const cleaned = llmText.replace(/\s+/g, ' ').replace(/^["']|["']$/g, '').trim();
  if (!cleaned || cleaned.length > 220) {
    return { commentary: fallback, source: 'template' };
  }
  return { commentary: cleaned, source: 'llm' };
}

/**
 * Moderate a fan chat message using fast local rules first, then optional LLM classification.
 * Returns { allowed: false, reason } when abusive/harmful -> caller returns HTTP 422.
 */
export async function moderateChatMessage(text: string): Promise<ModerationResult> {
  const local = runLocalModeration(text);
  if (!local.allowed) return local;

  if (config.aiProvider === 'grounded-engine') {
    return { allowed: true };
  }

  const systemPrompt = [
    'You are a strict chat moderator for a family-friendly live cricket fan chat.',
    'Decide if the message contains abuse, harassment, slurs, profanity, hate speech, threats, sexual content, doxxing, or spam.',
    'Normal cricket banter like "great six!", "oh no wicket!", "come on bowlers!" MUST be allowed.',
    'Respond ONLY with strict JSON: {"allowed": true} or {"allowed": false, "reason": "short reason"}',
  ].join(' ');

  const raw = await callLlm(systemPrompt, text, 3000);
  if (!raw) return { allowed: true };

  try {
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return { allowed: true };
    const parsed = JSON.parse(jsonMatch[0]) as { allowed?: boolean; reason?: string };
    if (parsed.allowed === false) {
      return {
        allowed: false,
        reason: typeof parsed.reason === 'string' && parsed.reason.trim()
          ? parsed.reason.trim()
          : 'Message blocked by AI moderation.',
      };
    }
    return { allowed: true };
  } catch {
    return { allowed: true };
  }
}

export interface AskAnswerResult {
  answer: string;
  grounded: boolean;
  refused: boolean;
  source: 'llm' | 'grounded-engine';
  factsUsed: string[];
}

const OUT_OF_SCOPE_PATTERNS: Array<{ pattern: RegExp; topic: string }> = [
  { pattern: /\b(weather|rain|humidity|temperature|forecast|wind|dew)\b/i, topic: 'weather conditions' },
  { pattern: /\b(pitch|soil|surface|grass|bounce\s+report|toss\s+quote|captain\s+said|interview|press\s+conference)\b/i, topic: 'pitch reports or interviews' },
  { pattern: /\b(salary|net\s+worth|wife|girlfriend|age|height|birthday|biography|career|world\s+cup\s+19|ipl\s+20\d\d|test\s+career|odi\s+average)\b/i, topic: 'player biography or historical career stats' },
  { pattern: /\b(who\s+will\s+win|predict|betting|odds|dream11|fantasy\s+pick|future|next\s+match|schedule|ticket\s+price|umpire\s+name|referee|tv\s+channel|broadcast)\b/i, topic: 'predictions, odds, schedules, or broadcast info' },
  { pattern: /\b(prime\s+minister|president|capital\s+of|recipe|code|python|javascript|stock\s+price|bitcoin|crypto)\b/i, topic: 'non-match general knowledge' },
];

function buildGroundedFactsContext(match: MatchRecord, cycleBalls: BallRecord[]) {
  const { snapshot, innings1, innings2 } = buildMatchScoreSnapshot(match, cycleBalls);
  const allBatters = [
    ...innings1.batters.map((b) => ({ ...b, team: innings1.battingTeam.shortName, innings: 1 })),
    ...innings2.batters.map((b) => ({ ...b, team: innings2.battingTeam.shortName, innings: 2 })),
  ];
  const allBowlers = [
    ...innings1.bowlers.map((b) => ({ ...b, team: innings1.bowlingTeam.shortName, innings: 1 })),
    ...innings2.bowlers.map((b) => ({ ...b, team: innings2.bowlingTeam.shortName, innings: 2 })),
  ];
  const activeInnings: InningsScorecard = snapshot.currentInnings === 1 ? innings1 : innings2;
  const lastSixBalls = cycleBalls.slice(-6).map((b) => ({
    innings: b.innings,
    over: `${b.over - 1}.${b.ballInOver}`,
    batter: b.batter,
    bowler: b.bowler,
    runs: b.runs,
    extraType: b.extraType,
    isWicket: b.isWicket,
    wicketType: b.wicketType,
  }));

  return {
    snapshot,
    innings1,
    innings2,
    activeInnings,
    allBatters,
    allBowlers,
    lastSixBalls,
    totalBallsRecorded: cycleBalls.length,
  };
}

/**
 * Deterministic grounded Q&A engine backed strictly by stored match data.
 * Never invents numbers, and refuses questions that stored ball data cannot answer.
 */
function answerFromStoredData(
  question: string,
  match: MatchRecord,
  cycleBalls: BallRecord[],
): AskAnswerResult {
  const q = question.trim().toLowerCase();
  const refusal = (topic: string): AskAnswerResult => ({
    answer: `I cannot answer questions about ${topic} because only live ball-by-ball data stored for ${match.title} is available. Try asking about the score, top scorer, leading wicket-taker, run rate, boundaries, extras, last over, or fall of wickets.`,
    grounded: true,
    refused: true,
    source: 'grounded-engine',
    factsUsed: [],
  });

  // Explicit guardrails for questions outside the stored ball-by-ball dataset.
  for (const rule of OUT_OF_SCOPE_PATTERNS) {
    if (rule.pattern.test(q)) {
      return refusal(rule.topic);
    }
  }

  if (cycleBalls.length === 0) {
    return {
      answer: `No deliveries have been bowled yet in the current cycle of ${match.title}. Check back once the first ball is recorded.`,
      grounded: true,
      refused: false,
      source: 'grounded-engine',
      factsUsed: ['0 balls recorded'],
    };
  }

  const ctx = buildGroundedFactsContext(match, cycleBalls);
  const { snapshot, innings1, innings2, activeInnings, allBatters, allBowlers } = ctx;

  // Player-specific lookup (checks if any batter/bowler name or last name is mentioned)
  const matchedBatters = allBatters.filter((b) => {
    const lower = b.name.toLowerCase();
    const parts = lower.split(/\s+/);
    return q.includes(lower) || parts.some((p) => p.length >= 4 && q.includes(p));
  });
  const matchedBowlers = allBowlers.filter((b) => {
    const lower = b.name.toLowerCase();
    const parts = lower.split(/\s+/);
    return q.includes(lower) || parts.some((p) => p.length >= 4 && q.includes(p));
  });

  // 1. Top scorer / highest run-scorer / most runs
  if (/(top\s*scor|highest\s*scor|most\s*runs|leading\s*run|best\s*bat|orange\s*cap)/.test(q)) {
    const sorted = [...allBatters].sort((a, b) => b.runs - a.runs || a.balls - b.balls);
    const top = sorted[0];
    if (!top) return refusal('top scorer before batting data is available');
    const tied = sorted.filter((b) => b.runs === top.runs);
    if (tied.length > 1) {
      const names = tied.map((b) => `${b.name} (${b.runs} off ${b.balls}, ${b.team})`).join(' and ');
      return {
        answer: `Top scorers are tied: ${names}.`,
        grounded: true,
        refused: false,
        source: 'grounded-engine',
        factsUsed: tied.map((b) => `${b.name}: ${b.runs} (${b.balls}b)`),
      };
    }
    return {
      answer: `${top.name} (${top.team}) is the top scorer with ${top.runs} runs off ${top.balls} ball${top.balls === 1 ? '' : 's'} (${top.fours} fours, ${top.sixes} sixes, SR ${top.strikeRate}).`,
      grounded: true,
      refused: false,
      source: 'grounded-engine',
      factsUsed: [`${top.name}: ${top.runs} (${top.balls}b), 4s=${top.fours}, 6s=${top.sixes}, SR=${top.strikeRate}`],
    };
  }

  // 2. Top wicket-taker / best bowler / most wickets
  if (/(top\s*wicket|most\s*wicket|highest\s*wicket|best\s*bowl|leading\s*wicket|purple\s*cap)/.test(q)) {
    const sorted = [...allBowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs);
    const top = sorted[0];
    if (!top || top.wickets === 0) {
      return {
        answer: `No wickets have fallen yet in ${match.title}.`,
        grounded: true,
        refused: false,
        source: 'grounded-engine',
        factsUsed: ['0 wickets fallen'],
      };
    }
    return {
      answer: `${top.name} (${top.team}) is the leading wicket-taker with ${top.wickets} wicket${top.wickets === 1 ? '' : 's'} for ${top.runs} runs in ${top.overs} overs (economy ${top.economy}).`,
      grounded: true,
      refused: false,
      source: 'grounded-engine',
      factsUsed: [`${top.name}: ${top.wickets}/${top.runs} (${top.overs} ov, econ ${top.economy})`],
    };
  }

  // 3. Target / chase / required runs / RRR
  if (/(target|chase|need|required|equation|how\s+many\s+runs\s+to\s+win)/.test(q)) {
    if (snapshot.target === null) {
      return {
        answer: `The first innings is still in progress (${innings1.battingTeam.shortName} ${innings1.runs}/${innings1.wickets} in ${innings1.overs} overs), so no target has been set yet.`,
        grounded: true,
        refused: false,
        source: 'grounded-engine',
        factsUsed: [`Innings 1: ${innings1.runs}/${innings1.wickets} (${innings1.overs})`],
      };
    }
    if (snapshot.resultText) {
      return {
        answer: `${snapshot.resultText}. Target was ${snapshot.target}.`,
        grounded: true,
        refused: false,
        source: 'grounded-engine',
        factsUsed: [`Result: ${snapshot.resultText}`, `Target: ${snapshot.target}`],
      };
    }
    return {
      answer: `${innings2.battingTeam.name} need ${snapshot.requiredRuns} more run${snapshot.requiredRuns === 1 ? '' : 's'} from ${snapshot.ballsRemaining} ball${snapshot.ballsRemaining === 1 ? '' : 's'} to chase ${snapshot.target} (RRR ${snapshot.requiredRunRate ?? 0}).`,
      grounded: true,
      refused: false,
      source: 'grounded-engine',
      factsUsed: [`Target: ${snapshot.target}`, `Need: ${snapshot.requiredRuns} off ${snapshot.ballsRemaining}b`],
    };
  }

  // 4. Extras
  if (/(extra|wide|no\s*-?\s*ball|leg\s*bye|\bbye)/.test(q)) {
    const e1 = innings1.extras;
    const e2 = innings2.extras;
    const parts = [`${innings1.battingTeam.shortName} received ${e1.total} extras (${e1.wides}w, ${e1.noBalls}nb, ${e1.byes}b, ${e1.legByes}lb)`];
    if (innings2.legalBalls > 0 || innings2.runs > 0) {
      parts.push(`${innings2.battingTeam.shortName} received ${e2.total} extras (${e2.wides}w, ${e2.noBalls}nb, ${e2.byes}b, ${e2.legByes}lb)`);
    }
    return {
      answer: parts.join('; ') + '.',
      grounded: true,
      refused: false,
      source: 'grounded-engine',
      factsUsed: parts,
    };
  }

  // 5. Boundaries (fours / sixes)
  if (/(four|six|boundar)/.test(q)) {
    const totalFours = allBatters.reduce((s, b) => s + b.fours, 0);
    const totalSixes = allBatters.reduce((s, b) => s + b.sixes, 0);
    const topSixHitter = [...allBatters].sort((a, b) => b.sixes - a.sixes || b.runs - a.runs)[0];
    const sixDetail = topSixHitter && topSixHitter.sixes > 0
      ? ` Most sixes: ${topSixHitter.name} (${topSixHitter.sixes}).`
      : '';
    return {
      answer: `So far in this match there are ${totalFours} fours and ${totalSixes} sixes.${sixDetail}`,
      grounded: true,
      refused: false,
      source: 'grounded-engine',
      factsUsed: [`Fours: ${totalFours}`, `Sixes: ${totalSixes}`],
    };
  }

  // 6. Wickets / fall of wickets / who got out
  if (/(wicket|fall\s+of|who\s+got\s+out|dismiss)/.test(q)) {
    const fow = activeInnings.fallOfWickets;
    if (fow.length === 0) {
      return {
        answer: `No wickets have fallen yet for ${activeInnings.battingTeam.name} (${activeInnings.runs}/${activeInnings.wickets} in ${activeInnings.overs} overs).`,
        grounded: true,
        refused: false,
        source: 'grounded-engine',
        factsUsed: [`${activeInnings.battingTeam.shortName}: ${activeInnings.runs}/${activeInnings.wickets}`],
      };
    }
    const list = fow.map((w) => `${w.wicketNumber}-${w.score} (${w.batter}, ${w.overs} ov, b ${w.bowler})`).join('; ');
    return {
      answer: `${activeInnings.battingTeam.name} have lost ${activeInnings.wickets} wicket${activeInnings.wickets === 1 ? '' : 's'}. Fall of wickets: ${list}.`,
      grounded: true,
      refused: false,
      source: 'grounded-engine',
      factsUsed: [`FOW count: ${fow.length}`],
    };
  }

  // 7. Last over / current over / recent balls
  if (/(last\s+over|recent\s+ball|this\s+over|latest\s+over|previous\s+over|last\s+ball)/.test(q)) {
    const lastOver = activeInnings.overSummaries[activeInnings.overSummaries.length - 1];
    if (!lastOver) {
      return {
        answer: `No deliveries recorded in the current innings yet.`,
        grounded: true,
        refused: false,
        source: 'grounded-engine',
        factsUsed: [],
      };
    }
    const statusLabel = lastOver.complete ? 'completed' : 'in progress';
    return {
      answer: `Over ${lastOver.over} (${statusLabel}) for ${activeInnings.battingTeam.shortName}: ${lastOver.runs} runs, ${lastOver.wickets} wicket${lastOver.wickets === 1 ? '' : 's'} [${lastOver.tokens.join(' ')}].`,
      grounded: true,
      refused: false,
      source: 'grounded-engine',
      factsUsed: [`Over ${lastOver.over}: ${lastOver.runs} runs, tokens=${lastOver.tokens.join(',')}`],
    };
  }

  // 8. Run rate / economy / overs
  if (/(run\s*rate|rrr|crr|economy|how\s+many\s+overs)/.test(q)) {
    const crrText = `${activeInnings.battingTeam.name} run rate is ${activeInnings.runRate} (${activeInnings.runs}/${activeInnings.wickets} in ${activeInnings.overs} overs).`;
    const rrrText = snapshot.requiredRunRate !== null ? ` Required run rate is ${snapshot.requiredRunRate}.` : '';
    return {
      answer: crrText + rrrText,
      grounded: true,
      refused: false,
      source: 'grounded-engine',
      factsUsed: [`CRR: ${activeInnings.runRate}`, `Overs: ${activeInnings.overs}`],
    };
  }

  // 9. Specific player lookup
  if (matchedBatters.length > 0 || matchedBowlers.length > 0) {
    const lines: string[] = [];
    for (const b of matchedBatters) {
      const status = b.isOut ? `out (${b.dismissal})` : 'not out';
      lines.push(`${b.name} (${b.team}) batting: ${b.runs} (${b.balls}b), ${b.fours}x4, ${b.sixes}x6, SR ${b.strikeRate}, ${status}`);
    }
    for (const bw of matchedBowlers) {
      lines.push(`${bw.name} (${bw.team}) bowling: ${bw.wickets}/${bw.runs} in ${bw.overs} ov, econ ${bw.economy}`);
    }
    return {
      answer: lines.join('. ') + '.',
      grounded: true,
      refused: false,
      source: 'grounded-engine',
      factsUsed: lines,
    };
  }

  // 10. Current score / match summary / who is winning
  if (/(score|summary|status|update|match\s+going|innings|who\s+is\s+batting|on\s+strike|bowling|crea?se|partnership)/.test(q)) {
    const inn1Text = `${innings1.battingTeam.shortName} ${innings1.runs}/${innings1.wickets} (${innings1.overs} ov, RR ${innings1.runRate})`;
    const inn2Text = innings1.isComplete
      ? ` | ${innings2.battingTeam.shortName} ${innings2.runs}/${innings2.wickets} (${innings2.overs} ov, RR ${innings2.runRate})`
      : '';
    const creaseText =
      activeInnings.currentStriker && activeInnings.currentBowler
        ? ` On strike: ${activeInnings.currentStriker}. Bowling: ${activeInnings.currentBowler}.`
        : '';
    const resultPart = snapshot.resultText ? ` Result: ${snapshot.resultText}.` : '';
    return {
      answer: `${match.title}: ${inn1Text}${inn2Text}.${creaseText}${resultPart}`,
      grounded: true,
      refused: false,
      source: 'grounded-engine',
      factsUsed: [inn1Text, ...(inn2Text ? [inn2Text.slice(3)] : [])],
    };
  }

  // Unknown question outside match facts -> honestly refuse instead of hallucinating.
  return {
    answer: `I can only answer questions directly supported by the stored ball-by-ball data for ${match.title}. I couldn't find data to answer "${question.trim()}". Try asking about the current score, top scorer, leading wicket-taker, run rate, target, extras, boundaries, last over, fall of wickets, or a specific player's match stats.`,
    grounded: true,
    refused: true,
    source: 'grounded-engine',
    factsUsed: [],
  };
}

/**
 * Answer "Ask the match" strictly grounded in persisted DB ball records.
 * Uses LLM when available with strict JSON grounding & refusal rules,
 * and falls back safely to the deterministic stats engine.
 */
export async function askTheMatch(
  question: string,
  match: MatchRecord,
  cycleBalls: BallRecord[],
): Promise<AskAnswerResult> {
  const deterministic = answerFromStoredData(question, match, cycleBalls);
  // If clearly out-of-scope or no LLM configured, return the grounded deterministic answer immediately.
  if (deterministic.refused || config.aiProvider === 'grounded-engine') {
    return deterministic;
  }

  const ctx = buildGroundedFactsContext(match, cycleBalls);
  const compactData = {
    match: match.title,
    oversPerInnings: match.oversPerInnings,
    score: ctx.snapshot,
    innings1: {
      team: ctx.innings1.battingTeam.name,
      runs: ctx.innings1.runs,
      wickets: ctx.innings1.wickets,
      overs: ctx.innings1.overs,
      runRate: ctx.innings1.runRate,
      extras: ctx.innings1.extras,
      batters: ctx.innings1.batters,
      bowlers: ctx.innings1.bowlers,
      fallOfWickets: ctx.innings1.fallOfWickets,
      oversSummary: ctx.innings1.overSummaries,
    },
    innings2: ctx.innings2.legalBalls > 0 || ctx.innings2.runs > 0
      ? {
          team: ctx.innings2.battingTeam.name,
          runs: ctx.innings2.runs,
          wickets: ctx.innings2.wickets,
          overs: ctx.innings2.overs,
          runRate: ctx.innings2.runRate,
          extras: ctx.innings2.extras,
          batters: ctx.innings2.batters,
          bowlers: ctx.innings2.bowlers,
          fallOfWickets: ctx.innings2.fallOfWickets,
          oversSummary: ctx.innings2.overSummaries,
        }
      : null,
    lastSixBalls: ctx.lastSixBalls,
  };

  const systemPrompt = [
    'You are "Ask the match" for Krikbuzz Live.',
    'Answer strictly using ONLY the JSON match data provided.',
    'NEVER invent, guess, or estimate any number, stat, player detail, weather, pitch condition, or future outcome.',
    'If the JSON data cannot answer the question, reply with strict JSON: {"refused": true, "answer": "brief refusal explaining what data is unavailable"}.',
    'Otherwise reply with strict JSON: {"refused": false, "answer": "concise factual answer in 1-2 sentences using exact numbers from the JSON"}.',
  ].join(' ');

  const raw = await callLlm(
    systemPrompt,
    `DATA:\n${JSON.stringify(compactData)}\n\nQUESTION: ${question.trim()}`,
    5000,
  );
  if (!raw) return deterministic;

  try {
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return deterministic;
    const parsed = JSON.parse(jsonMatch[0]) as { refused?: boolean; answer?: string };
    if (typeof parsed.answer === 'string' && parsed.answer.trim().length > 0) {
      return {
        answer: parsed.answer.trim(),
        grounded: true,
        refused: Boolean(parsed.refused),
        source: 'llm',
        factsUsed: deterministic.factsUsed,
      };
    }
    return deterministic;
  } catch {
    return deterministic;
  }
}

/**
 * G2: Generate an AI innings summary with exactly 3 data-grounded highlights
 * whenever an innings completes.
 */
export async function generateInningsSummary(
  match: MatchRecord,
  innings: 1 | 2,
  scorecard: InningsScorecard,
): Promise<{ summary: string; highlights: string[]; source: 'llm' | 'grounded-engine' }> {
  const topBatter = [...scorecard.batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
  const topBowler = [...scorecard.bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
  const biggestOver = [...scorecard.overSummaries].sort((a, b) => b.runs - a.runs)[0];

  const fallbackHighlights = [
    `Innings total: ${scorecard.battingTeam.name} posted ${scorecard.runs}/${scorecard.wickets} in ${scorecard.overs} overs (RR ${scorecard.runRate}, extras ${scorecard.extras.total}).`,
    topBatter
      ? `Top batter: ${topBatter.name} scored ${topBatter.runs} (${topBatter.balls} balls, ${topBatter.fours}x4, ${topBatter.sixes}x6, SR ${topBatter.strikeRate}).`
      : `Batting highlight: ${scorecard.runs} runs recorded across ${scorecard.overs} overs.`,
    topBowler && topBowler.wickets > 0
      ? `Standout bowler: ${topBowler.name} took ${topBowler.wickets}/${topBowler.runs} in ${topBowler.overs} overs (econ ${topBowler.economy}).`
      : biggestOver
        ? `Biggest over: Over ${biggestOver.over} produced ${biggestOver.runs} runs (${biggestOver.tokens.join(' ')}).`
        : `Bowling effort: ${scorecard.bowlingTeam.name} conceded ${scorecard.runs} runs in ${scorecard.overs} overs.`,
  ];
  const fallbackSummary =
    innings === 1
      ? `${scorecard.battingTeam.name} finished on ${scorecard.runs}/${scorecard.wickets} (${scorecard.overs} ov). Target set: ${scorecard.runs + 1}.`
      : `${scorecard.battingTeam.name} closed their chase at ${scorecard.runs}/${scorecard.wickets} in ${scorecard.overs} overs.`;

  if (config.aiProvider === 'grounded-engine') {
    return {
      summary: fallbackSummary,
      highlights: fallbackHighlights,
      source: 'grounded-engine',
    };
  }

  const systemPrompt = [
    'Summarize the completed cricket innings using ONLY the provided JSON scorecard.',
    'Respond with strict JSON: {"summary": "one crisp sentence", "highlights": ["h1", "h2", "h3"]}.',
    'Include EXACTLY 3 short factual highlights with exact numbers from the JSON.',
  ].join(' ');

  const raw = await callLlm(
    systemPrompt,
    JSON.stringify({
      match: match.title,
      innings,
      battingTeam: scorecard.battingTeam.name,
      bowlingTeam: scorecard.bowlingTeam.name,
      runs: scorecard.runs,
      wickets: scorecard.wickets,
      overs: scorecard.overs,
      runRate: scorecard.runRate,
      extras: scorecard.extras.total,
      topBatters: [...scorecard.batters].sort((a, b) => b.runs - a.runs).slice(0, 3),
      topBowlers: [...scorecard.bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs).slice(0, 3),
      oversSummary: scorecard.overSummaries,
    }),
    5000,
  );
  if (!raw) {
    return { summary: fallbackSummary, highlights: fallbackHighlights, source: 'grounded-engine' };
  }

  try {
    const matchJson = raw.match(/\{[\s\S]*\}/);
    if (!matchJson) {
      return { summary: fallbackSummary, highlights: fallbackHighlights, source: 'grounded-engine' };
    }
    const parsed = JSON.parse(matchJson[0]) as { summary?: string; highlights?: string[] };
    if (
      typeof parsed.summary === 'string' &&
      parsed.summary.trim() &&
      Array.isArray(parsed.highlights) &&
      parsed.highlights.length === 3 &&
      parsed.highlights.every((h) => typeof h === 'string' && h.trim())
    ) {
      return {
        summary: parsed.summary.trim(),
        highlights: parsed.highlights.map((h) => h.trim()),
        source: 'llm',
      };
    }
    return { summary: fallbackSummary, highlights: fallbackHighlights, source: 'grounded-engine' };
  } catch {
    return { summary: fallbackSummary, highlights: fallbackHighlights, source: 'grounded-engine' };
  }
}
