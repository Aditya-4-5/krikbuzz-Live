import 'dotenv/config';
import path from 'path';

declare const process: {
  env: Record<string, string | undefined>;
};
export interface AppConfig {
  port: number;
  nodeEnv: string;
  jwtSecret: string;
  dbPath: string;
  adminEmail: string;
  adminPassword: string;
  adminName: string;
  simulatorIntervalMs: number;
  enableDemoSimulator: boolean;
  redisUrl: string | null;
  geminiApiKey: string | null;
  geminiModel: string;
  groqApiKey: string | null;
  groqModel: string;
  openRouterApiKey: string | null;
  openRouterModel: string;
  openAiApiKey: string | null;
  openAiModel: string;
  aiProvider: 'gemini' | 'groq' | 'openrouter' | 'openai' | 'grounded-engine';
}

function detectAiProvider(): AppConfig['aiProvider'] {
  if (process.env.GEMINI_API_KEY) return 'gemini';
  if (process.env.GROQ_API_KEY) return 'groq';
  if (process.env.OPENROUTER_API_KEY) return 'openrouter';
  if (process.env.OPENAI_API_KEY) return 'openai';
  return 'grounded-engine';
}

export const config: AppConfig = {
  port: Number(process.env.PORT ?? 4000),
  nodeEnv: process.env.NODE_ENV ?? 'development',
  jwtSecret: process.env.JWT_SECRET ?? 'krikbuzz-dev-secret-change-in-production-9f4e2a1b',
  dbPath: path.resolve(process.env.DB_PATH ?? './data/krikbuzz.db'),
  adminEmail: (process.env.ADMIN_EMAIL ?? 'admin@krikbuzz.local').toLowerCase(),
  adminPassword: process.env.ADMIN_PASSWORD ?? 'Admin@12345',
  adminName: process.env.ADMIN_NAME ?? 'Match Admin',
  // Enforce <= 3000ms default so demo match always emits at least 1 ball every 3 seconds.
  simulatorIntervalMs: Math.max(500, Number(process.env.SIMULATOR_INTERVAL_MS ?? 2500)),
  enableDemoSimulator: (process.env.ENABLE_DEMO_SIMULATOR ?? 'true').toLowerCase() !== 'false',
  redisUrl: process.env.REDIS_URL?.trim() || null,
  geminiApiKey: process.env.GEMINI_API_KEY?.trim() || null,
  geminiModel: process.env.GEMINI_MODEL?.trim() || 'gemini-2.5-flash',
  groqApiKey: process.env.GROQ_API_KEY?.trim() || null,
  groqModel: process.env.GROQ_MODEL?.trim() || 'llama-3.1-8b-instant',
  openRouterApiKey: process.env.OPENROUTER_API_KEY?.trim() || null,
  openRouterModel: process.env.OPENROUTER_MODEL?.trim() || 'google/gemini-2.0-flash-001',
  openAiApiKey: process.env.OPENAI_API_KEY?.trim() || null,
  openAiModel: process.env.OPENAI_MODEL?.trim() || 'gpt-4o-mini',
  aiProvider: detectAiProvider(),
};
