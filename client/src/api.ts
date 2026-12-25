const TOKEN_KEY = 'krikbuzz_token';

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly data?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export function getStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // Ignore storage errors in private browsing
  }
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(path, { ...options, headers });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new ApiError(
      typeof data.error === 'string' ? data.error : `Request failed (${res.status})`,
      res.status,
      data,
    );
  }
  return data as T;
}

export function buildWsUrl(matchId: string, sinceSeq?: number | null): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const params = new URLSearchParams({ matchId });
  if (sinceSeq !== null && sinceSeq !== undefined && sinceSeq >= 0) {
    params.set('since', String(sinceSeq));
  }
  return `${protocol}//${window.location.host}/ws?${params.toString()}`;
}

export function ballBadgeClass(token: string): string {
  const t = token.toUpperCase();
  if (t === 'W') return 'bg-rose-600 text-white ring-rose-700/20';
  if (t === '6') return 'bg-emerald-600 text-white ring-emerald-700/20';
  if (t === '4') return 'bg-sky-600 text-white ring-sky-700/20';
  if (t.includes('WD') || t.includes('NB') || t.includes('LB') || t.includes('B')) {
    return 'bg-amber-100 text-amber-900 ring-amber-300';
  }
  if (t === '0') return 'bg-slate-200 text-slate-600 ring-slate-300';
  return 'bg-white text-slate-800 ring-slate-300';
}

export function ballToToken(ball: {
  isWicket: boolean;
  extraType: string | null;
  runs: number;
}): string {
  if (ball.isWicket) return 'W';
  if (ball.extraType === 'wide') return ball.runs > 1 ? `${ball.runs}wd` : 'Wd';
  if (ball.extraType === 'noball') return ball.runs > 1 ? `${ball.runs}nb` : 'Nb';
  if (ball.extraType === 'bye') return `${ball.runs}b`;
  if (ball.extraType === 'legbye') return `${ball.runs}lb`;
  return String(ball.runs);
}
