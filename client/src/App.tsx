import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Bell,
  BellOff,
  ClipboardList,
  LogOut,
  MessageSquare,
  RefreshCw,
  Sparkles,
  Trophy,
  User,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';
import {
  apiFetch,
  ballBadgeClass,
  ballToToken,
  buildWsUrl,
  getStoredToken,
  setStoredToken,
} from './api';
import { AdminBar } from './components/AdminBar';
import { AskPanel } from './components/AskPanel';
import { AuthModal } from './components/AuthModal';
import { ChatPanel } from './components/ChatPanel';
import { PredictionsPanel } from './components/PredictionsPanel';
import { ScorecardView } from './components/ScorecardView';
import type {
  BallRecord,
  ChatMessage,
  InningsSummaryRecord,
  LeaderboardEntry,
  MatchDetailResponse,
  MatchSummaryItem,
  UserPublic,
} from './types';

type MainTab = 'live' | 'scorecard' | 'predict' | 'chat' | 'ask';
type SideTab = 'predict' | 'chat' | 'ask';
type WsStatus = 'connecting' | 'connected' | 'reconnecting' | 'offline';

const CACHE_PREFIX = 'krikbuzz_cached_match_';

function saveMatchCache(matchId: string, detail: MatchDetailResponse): void {
  try {
    localStorage.setItem(CACHE_PREFIX + matchId, JSON.stringify({ savedAt: Date.now(), detail }));
  } catch {
    // Ignore quota errors
  }
}

function loadMatchCache(matchId: string): { savedAt: number; detail: MatchDetailResponse } | null {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + matchId);
    if (!raw) return null;
    return JSON.parse(raw) as { savedAt: number; detail: MatchDetailResponse };
  } catch {
    return null;
  }
}

export function App() {
  const [matches, setMatches] = useState<MatchSummaryItem[]>([]);
  const [selectedMatchId, setSelectedMatchId] = useState<string>('demo');
  const [detail, setDetail] = useState<MatchDetailResponse | null>(null);
  const [balls, setBalls] = useState<BallRecord[]>([]);
  const [summaries, setSummaries] = useState<InningsSummaryRecord[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [usingCache, setUsingCache] = useState(false);

  const [user, setUser] = useState<UserPublic | null>(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');

  const [mobileTab, setMobileTab] = useState<MainTab>('live');
  const [sideTab, setSideTab] = useState<SideTab>('predict');
  const [wsStatus, setWsStatus] = useState<WsStatus>('connecting');
  const [wicketAlertsEnabled, setWicketAlertsEnabled] = useState(false);
  const [wicketBanner, setWicketBanner] = useState<string | null>(null);
  const [lastFlash, setLastFlash] = useState<'four' | 'six' | 'wicket' | null>(null);

  const lastSeqRef = useRef<number | null>(null);
  const wicketAlertsRef = useRef(false);
  const detailRef = useRef<MatchDetailResponse | null>(null);
  const detailRequestRef = useRef(0);

  useEffect(() => {
    wicketAlertsRef.current = wicketAlertsEnabled;
  }, [wicketAlertsEnabled]);

  useEffect(() => {
    detailRef.current = detail;
  }, [detail]);

  // Restore user session on mount
  useEffect(() => {
    if (!getStoredToken()) return;
    apiFetch<{ user: UserPublic }>('/api/auth/me')
      .then((res) => setUser(res.user))
      .catch(() => setStoredToken(null));
  }, []);

  const loadMatches = useCallback(async () => {
    try {
      const res = await apiFetch<{ matches: MatchSummaryItem[] }>('/api/matches');
      setMatches(res.matches);
    } catch {
      // Keep existing match list if offline
    }
  }, []);

  const loadMatchDetail = useCallback(async (matchId: string, showSpinner = false) => {
    const requestId = ++detailRequestRef.current;
    if (showSpinner) setLoading(true);
    try {
      const [det, lb, chat] = await Promise.all([
        apiFetch<MatchDetailResponse>(`/api/matches/${matchId}`),
        apiFetch<{ leaderboard: LeaderboardEntry[] }>(`/api/matches/${matchId}/leaderboard`),
        apiFetch<{ messages: ChatMessage[] }>(`/api/matches/${matchId}/chat?limit=50`),
      ]);
      if (requestId !== detailRequestRef.current) return;
      detailRef.current = det;
      setDetail(det);
      setBalls(det.balls);
      setSummaries(det.summaries);
      setLeaderboard(lb.leaderboard);
      setChatMessages(chat.messages);
      setError(null);
      setUsingCache(false);
      lastSeqRef.current = det.score.lastSeq;
      saveMatchCache(matchId, det);
    } catch (err) {
      if (requestId !== detailRequestRef.current) return;
      const cached = loadMatchCache(matchId);
      if (cached) {
        detailRef.current = cached.detail;
        setDetail(cached.detail);
        setBalls(cached.detail.balls);
        setSummaries(cached.detail.summaries);
        setUsingCache(true);
        setError('Offline mode — showing last cached scorecard.');
      } else {
        setError(err instanceof Error ? err.message : 'Unable to load match data.');
      }
    } finally {
      if (showSpinner && requestId === detailRequestRef.current) setLoading(false);
    }
  }, []);

  // Refresh match list and selected match data
  useEffect(() => {
    lastSeqRef.current = null;
    void loadMatches();
    void loadMatchDetail(selectedMatchId, true);
  }, [selectedMatchId, loadMatches, loadMatchDetail]);

  // Subtle background refresh for scorecard tables while staying synced to WS
  const refreshScorecardOnly = useCallback(async (matchId: string) => {
    try {
      const det = await apiFetch<MatchDetailResponse>(`/api/matches/${matchId}`);
      if (det.match.id !== matchId) return;
      const current = detailRef.current;
      if (current?.match.id !== matchId) return;
      if (current.match.cycle > det.match.cycle) return;
      if (current.match.cycle === det.match.cycle && current.score.lastSeq > det.score.lastSeq) return;
      detailRef.current = det;
      setDetail(det);
      setSummaries(det.summaries);
      setUsingCache(false);
      saveMatchCache(matchId, det);
      if (det.score.lastSeq > (lastSeqRef.current ?? -1)) {
        lastSeqRef.current = det.score.lastSeq;
      }
    } catch {
      // Ignore transient refresh failure; WS keeps flowing
    }
  }, []);

  const triggerWicketAlert = useCallback((ball: BallRecord) => {
    const label = `WICKET! ${ball.dismissedBatter ?? ball.batter} out (${ball.wicketType ?? 'out'}) b ${ball.bowler}`;
    setWicketBanner(label);
    setTimeout(() => setWicketBanner((prev) => (prev === label ? null : prev)), 4500);

    if (
      wicketAlertsRef.current &&
      typeof Notification !== 'undefined' &&
      Notification.permission === 'granted'
    ) {
      try {
        new Notification('Krikbuzz Live · WICKET!', {
          body: label,
          icon: '/icon.svg',
          tag: `wicket-${ball.seq}`,
        });
      } catch {
        // Ignore browsers blocking notifications in background frames
      }
    }
  }, []);

  // WebSocket hub with automatic reconnect & race-free `since=<lastSeq>` catch-up
  useEffect(() => {
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let attempt = 0;
    let disposed = false;

    const connect = () => {
      if (disposed) return;
      setWsStatus(attempt === 0 ? 'connecting' : 'reconnecting');
      const since = lastSeqRef.current;
      const url = buildWsUrl(selectedMatchId, since);
      ws = new WebSocket(url);

      ws.onopen = () => {
        attempt = 0;
        setWsStatus('connected');
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data as string) as Record<string, unknown>;
          const type = String(msg.type ?? '');

          if (type === 'ball') {
            const incoming = msg as unknown as BallRecord;
            if (typeof incoming.seq === 'number' && incoming.seq > (lastSeqRef.current ?? -1)) {
              lastSeqRef.current = incoming.seq;
            }
            setBalls((prev) => {
              if (prev.some((b) => b.seq === incoming.seq)) return prev;
              return [...prev, incoming].slice(-60);
            });

            if (incoming.score) {
              setDetail((prev) => {
                if (!prev || prev.match.id !== incoming.matchId) return prev;
                if (prev.match.cycle > incoming.cycle) return prev;
                if (prev.match.cycle === incoming.cycle && prev.score.lastSeq > incoming.score!.lastSeq) return prev;
                const next = { ...prev, score: incoming.score! };
                detailRef.current = next;
                saveMatchCache(selectedMatchId, next);
                return next;
              });
              setMatches((prev) =>
                prev.map((m) =>
                  m.id === selectedMatchId ? { ...m, status: incoming.score!.status, score: incoming.score! } : m,
                ),
              );
            }

            // Flash highlight + wicket notification
            if (incoming.isWicket) {
              setLastFlash('wicket');
              triggerWicketAlert(incoming);
            } else if (incoming.batterRuns === 6) {
              setLastFlash('six');
            } else if (incoming.batterRuns === 4) {
              setLastFlash('four');
            } else {
              setLastFlash(null);
            }
            setTimeout(() => setLastFlash(null), 1600);

            // Refresh detailed batting/bowling tables cleanly for live accuracy
            void refreshScorecardOnly(selectedMatchId);
          } else if (type === 'commentary') {
            const seq = Number(msg.seq);
            const commentary = String(msg.commentary ?? '');
            const source = (msg.source as BallRecord['commentarySource']) ?? 'llm';
            setBalls((prev) =>
              prev.map((b) => (b.seq === seq ? { ...b, commentary, commentarySource: source } : b)),
            );
          } else if (type === 'chat') {
            const chatMsg = msg.message as ChatMessage | undefined;
            if (chatMsg) {
              setChatMessages((prev) =>
                prev.some((m) => m.id === chatMsg.id) ? prev : [...prev, chatMsg].slice(-100),
              );
            }
          } else if (type === 'leaderboard') {
            const lb = msg.leaderboard as LeaderboardEntry[] | undefined;
            if (Array.isArray(lb)) setLeaderboard(lb);
          } else if (type === 'innings_summary') {
            const sum: InningsSummaryRecord = {
              innings: Number(msg.innings) as 1 | 2,
              cycle: Number(msg.cycle ?? detailRef.current?.match.cycle ?? 1),
              summary: String(msg.summary ?? ''),
              highlights: Array.isArray(msg.highlights) ? msg.highlights.map(String) : [],
              source: (msg.source as 'llm' | 'grounded-engine') ?? 'grounded-engine',
              createdAt: String(msg.createdAt ?? new Date().toISOString()),
            };
            setSummaries((prev) => {
              const filtered = prev.filter((s) => s.innings !== sum.innings || s.cycle !== sum.cycle);
              return [...filtered, sum].sort((a, b) => a.innings - b.innings);
            });
          } else if (type === 'match_reset') {
            setBalls([]);
            setSummaries([]);
            void loadMatchDetail(selectedMatchId, false);
          }
        } catch {
          // Ignore malformed frame
        }
      };

      ws.onclose = () => {
        if (disposed) return;
        setWsStatus(navigator.onLine ? 'reconnecting' : 'offline');
        attempt += 1;
        const delay = Math.min(5000, 800 * Math.pow(1.6, attempt - 1));
        reconnectTimer = window.setTimeout(connect, delay);
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    const onOnline = () => {
      if (!disposed && (!ws || ws.readyState === WebSocket.CLOSED)) {
        attempt = 0;
        connect();
      }
      void loadMatchDetail(selectedMatchId, false);
    };
    const onOffline = () => setWsStatus('offline');

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    connect();

    return () => {
      disposed = true;
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      if (reconnectTimer !== null) clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [selectedMatchId, loadMatchDetail, refreshScorecardOnly, triggerWicketAlert]);

  const toggleWicketAlerts = async () => {
    if (wicketAlertsEnabled) {
      setWicketAlertsEnabled(false);
      return;
    }
    if (typeof Notification === 'undefined') {
      setWicketBanner('Browser notifications are unavailable here; in-app wicket alerts are active.');
      setWicketAlertsEnabled(true);
      setTimeout(() => setWicketBanner(null), 3000);
      return;
    }
    const perm = Notification.permission === 'granted'
      ? 'granted'
      : await Notification.requestPermission();
    setWicketAlertsEnabled(perm === 'granted');
  };

  const handleLogout = () => {
    setStoredToken(null);
    setUser(null);
  };

  const activeInnings = detail
    ? detail.score.currentInnings === 1
      ? detail.innings1
      : detail.innings2
    : null;
  const activeBatters = activeInnings
    ? activeInnings.batters.filter((b) => !b.isOut).slice(-2)
    : [];
  const activeBowler = activeInnings?.bowlers.find((bw) => bw.name === activeInnings.currentBowler) ?? null;

  const sortedBallsDesc = [...balls].sort((a, b) => b.seq - a.seq);
  const currentCycleBalls = detail
    ? sortedBallsDesc.filter((b) => b.cycle === detail.match.cycle)
    : sortedBallsDesc;

  const openAuth = (mode: 'login' | 'signup' = 'login') => {
    setAuthMode(mode);
    setAuthOpen(true);
  };

  return (
    <div className="min-h-screen bg-slate-100 pb-20 lg:pb-8">
      {/* Top Cricbuzz-style header */}
      <header className="sticky top-0 z-30 bg-[#009270] text-white shadow-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/15 font-black text-lg tracking-tighter ring-1 ring-white/25">
              K
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-extrabold tracking-tight sm:text-lg">Krikbuzz Live</h1>
                <span className="hidden rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider sm:inline">
                  AI Match Centre
                </span>
              </div>
              <div className="flex items-center gap-1.5 text-[11px] text-emerald-100">
                {wsStatus === 'connected' ? (
                  <>
                    <Wifi className="h-3 w-3" aria-hidden="true" />
                    <span>Live WebSocket</span>
                  </>
                ) : wsStatus === 'offline' ? (
                  <>
                    <WifiOff className="h-3 w-3 text-amber-200" aria-hidden="true" />
                    <span className="text-amber-100">Offline · Cached</span>
                  </>
                ) : (
                  <>
                    <RefreshCw className="h-3 w-3 animate-spin" aria-hidden="true" />
                    <span>{wsStatus === 'reconnecting' ? 'Catching up missed balls…' : 'Connecting…'}</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void toggleWicketAlerts()}
              aria-label={wicketAlertsEnabled ? 'Disable wicket alerts' : 'Enable wicket alerts'}
              title={wicketAlertsEnabled ? 'Wicket alerts ON' : 'Enable wicket notifications'}
              className={`inline-flex items-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-semibold transition ${
                wicketAlertsEnabled
                  ? 'bg-amber-400 text-amber-950'
                  : 'bg-white/15 text-white hover:bg-white/25'
              }`}
            >
              {wicketAlertsEnabled ? <Bell className="h-4 w-4" /> : <BellOff className="h-4 w-4" />}
              <span className="hidden sm:inline">{wicketAlertsEnabled ? 'Alerts ON' : 'Wickets'}</span>
            </button>

            {user ? (
              <div className="flex items-center gap-2">
                <div className="hidden items-center gap-1.5 rounded-xl bg-white/15 px-3 py-1.5 text-xs font-semibold sm:flex">
                  <User className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{user.name}</span>
                  {user.role === 'admin' && (
                    <span className="rounded bg-amber-300 px-1.5 py-0.5 text-[9px] font-black uppercase text-amber-950">
                      Admin
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={handleLogout}
                  aria-label="Log out"
                  className="inline-flex items-center gap-1 rounded-xl bg-white/15 px-2.5 py-2 text-xs font-semibold hover:bg-white/25"
                >
                  <LogOut className="h-4 w-4" />
                  <span className="hidden sm:inline">Logout</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => openAuth('login')}
                className="rounded-xl bg-white px-3.5 py-2 text-xs font-bold text-[#00755a] shadow-xs transition hover:bg-emerald-50"
              >
                Sign In
              </button>
            )}
          </div>
        </div>

        {/* Match selector ticker */}
        {matches.length > 0 && (
          <div className="border-t border-white/15 bg-[#00755a]/80">
            <div className="mx-auto flex max-w-7xl gap-2 overflow-x-auto px-4 py-2 slim-scroll">
              {matches.map((m) => {
                const active = m.id === selectedMatchId;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setSelectedMatchId(m.id)}
                    className={`flex shrink-0 items-center gap-2 rounded-lg px-3 py-1.5 text-left text-xs transition ${
                      active
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'bg-white/10 text-white hover:bg-white/20'
                    }`}
                  >
                    <span
                      className={`inline-block h-2 w-2 rounded-full ${
                        m.status === 'live' ? 'bg-rose-500 animate-live-dot' : 'bg-slate-400'
                      }`}
                      aria-hidden="true"
                    />
                    <span className="font-bold">
                      {m.teamA.shortName} v {m.teamB.shortName}
                    </span>
                    <span className={`tabular-nums ${active ? 'text-[#00755a] font-semibold' : 'text-emerald-100'}`}>
                      {m.score.legalBalls > 0 || m.score.runs > 0
                        ? `${m.score.battingShort} ${m.score.runs}/${m.score.wickets} (${m.score.overs})`
                        : m.format}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </header>

      {/* Wicket floating toast */}
      {wicketBanner && (
        <div
          role="alert"
          aria-live="assertive"
          className="fixed left-1/2 top-28 z-40 w-[92%] max-w-md -translate-x-1/2 rounded-2xl bg-rose-600 px-4 py-3 text-center text-sm font-extrabold text-white shadow-2xl ring-2 ring-white/40"
        >
          {wicketBanner}
        </div>
      )}

      <main className="mx-auto max-w-7xl px-3 py-4 sm:px-4">
        {error && (
          <div
            role="status"
            className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-900"
          >
            <span>{error}</span>
            <button
              type="button"
              onClick={() => void loadMatchDetail(selectedMatchId, false)}
              className="rounded-lg bg-amber-200 px-2.5 py-1 font-bold text-amber-950 hover:bg-amber-300"
            >
              Retry
            </button>
          </div>
        )}

        {user?.role === 'admin' && detail && (
          <div className="mb-4">
            <AdminBar
              matchId={selectedMatchId}
              isPaused={detail.match.simulatorPaused}
              onActionComplete={() => void loadMatchDetail(selectedMatchId, false)}
            />
          </div>
        )}

        {loading && !detail ? (
          <div className="grid gap-4 lg:grid-cols-3" aria-busy="true" aria-label="Loading match centre">
            <div className="space-y-4 lg:col-span-2">
              <div className="h-52 animate-pulse rounded-2xl bg-white shadow-xs ring-1 ring-slate-200" />
              <div className="h-72 animate-pulse rounded-2xl bg-white shadow-xs ring-1 ring-slate-200" />
            </div>
            <div className="h-[460px] animate-pulse rounded-2xl bg-white shadow-xs ring-1 ring-slate-200" />
          </div>
        ) : !detail ? (
          <div className="rounded-2xl bg-white p-10 text-center shadow-xs ring-1 ring-slate-200">
            <p className="text-sm font-bold text-slate-900">No match data available</p>
            <p className="mt-1 text-xs text-slate-500">Check your connection and retry.</p>
            <button
              type="button"
              onClick={() => void loadMatchDetail(selectedMatchId, true)}
              className="mt-4 rounded-xl bg-[#009270] px-4 py-2 text-xs font-bold text-white"
            >
              Reload Match
            </button>
          </div>
        ) : (
          <div className="grid gap-4 lg:grid-cols-12">
            {/* LEFT COLUMN: Live Scoreboard + Live Feed / Full Scorecard */}
            <div className="space-y-4 lg:col-span-7 xl:col-span-8">
              {/* Hero Scoreboard Card */}
              <section
                aria-label="Live scoreboard"
                aria-live="polite"
                className={`overflow-hidden rounded-2xl bg-white shadow-sm ring-1 transition-all duration-300 ${
                  lastFlash === 'wicket'
                    ? 'ring-2 ring-rose-500 bg-rose-50/40'
                    : lastFlash === 'six'
                      ? 'ring-2 ring-emerald-500 bg-emerald-50/40'
                      : lastFlash === 'four'
                        ? 'ring-2 ring-sky-500 bg-sky-50/40'
                        : 'ring-slate-200'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/80 px-4 py-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      {detail.score.status === 'live' ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-white">
                          <span className="h-1.5 w-1.5 rounded-full bg-white animate-live-dot" />
                          Live
                        </span>
                      ) : (
                        <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-bold uppercase text-slate-700">
                          {detail.score.status.replace('_', ' ')}
                        </span>
                      )}
                      <h2 className="truncate text-sm font-bold text-slate-900">{detail.match.title}</h2>
                    </div>
                    <p className="mt-0.5 truncate text-[11px] text-slate-500">
                      {detail.match.venue} · {detail.match.format}
                      {usingCache ? ' · Offline Cache' : ''}
                    </p>
                  </div>
                  <span className="rounded-lg bg-slate-200/70 px-2 py-1 text-[10px] font-bold text-slate-600 tabular-nums">
                    Seq #{detail.score.lastSeq}
                  </span>
                </div>

                <div className="p-4 sm:p-5">
                  <div className="flex flex-wrap items-end justify-between gap-4">
                    <div>
                      <div className="text-xs font-bold uppercase tracking-wider text-[#00755a]">
                        {detail.score.battingTeam} (Innings {detail.score.currentInnings})
                      </div>
                      <div className="mt-0.5 flex items-baseline gap-2.5">
                        <span className="text-4xl font-black tracking-tight text-slate-950 tabular-nums sm:text-5xl">
                          {detail.score.runs}/{detail.score.wickets}
                        </span>
                        <span className="text-lg font-bold text-slate-500 tabular-nums">
                          ({detail.score.overs} ov)
                        </span>
                      </div>
                    </div>

                    <div className="flex gap-4 text-right">
                      <div>
                        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">CRR</div>
                        <div className="text-lg font-extrabold text-slate-900 tabular-nums">
                          {detail.score.runRate.toFixed(2)}
                        </div>
                      </div>
                      {detail.score.requiredRunRate !== null && (
                        <div>
                          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">REQ</div>
                          <div className="text-lg font-extrabold text-rose-600 tabular-nums">
                            {detail.score.requiredRunRate.toFixed(2)}
                          </div>
                        </div>
                      )}
                      {detail.score.target !== null && (
                        <div>
                          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Target</div>
                          <div className="text-lg font-extrabold text-[#00755a] tabular-nums">
                            {detail.score.target}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Chase equation or result banner */}
                  {detail.score.resultText ? (
                    <div className="mt-3 rounded-xl bg-emerald-50 px-3.5 py-2 text-xs font-bold text-emerald-900 ring-1 ring-emerald-200 sm:text-sm">
                      {detail.score.resultText}
                    </div>
                  ) : detail.score.target !== null ? (
                    <div className="mt-3 rounded-xl bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-950 ring-1 ring-amber-200 sm:text-sm">
                      {detail.score.battingTeam} need <strong className="tabular-nums">{detail.score.requiredRuns}</strong> runs in{' '}
                      <strong className="tabular-nums">{detail.score.ballsRemaining}</strong> balls to win
                    </div>
                  ) : detail.innings1.isComplete ? (
                    <div className="mt-3 rounded-xl bg-slate-100 px-3.5 py-2 text-xs font-semibold text-slate-800">
                      {detail.innings1.battingTeam.shortName}: {detail.innings1.runs}/{detail.innings1.wickets} ({detail.innings1.overs} ov)
                    </div>
                  ) : null}

                  {/* Active batters & bowler strip */}
                  {(activeBatters.length > 0 || activeBowler) && (
                    <div className="mt-4 grid gap-2 border-t border-slate-100 pt-3 sm:grid-cols-2">
                      <div className="space-y-1 text-xs">
                        {activeBatters.map((b) => (
                          <div key={b.name} className="flex items-center justify-between rounded-lg bg-slate-50 px-2.5 py-1.5">
                            <span className="font-semibold text-slate-900">
                              {b.name}
                              {b.onStrike && <span className="ml-1 font-black text-[#009270]">*</span>}
                            </span>
                            <span className="font-bold text-slate-900 tabular-nums">
                              {b.runs} <span className="font-normal text-slate-500">({b.balls})</span>
                            </span>
                          </div>
                        ))}
                      </div>
                      {activeBowler && (
                        <div className="flex items-center justify-between rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs sm:self-start">
                          <div>
                            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Bowling</div>
                            <div className="font-semibold text-slate-900">{activeBowler.name}</div>
                          </div>
                          <div className="text-right tabular-nums">
                            <div className="font-bold text-slate-900">
                              {activeBowler.wickets}-{activeBowler.runs}
                            </div>
                            <div className="text-[10px] text-slate-500">{activeBowler.overs} ov</div>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Recent balls strip */}
                  <div className="mt-4 flex items-center gap-2 border-t border-slate-100 pt-3">
                    <span className="shrink-0 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Recent
                    </span>
                    <div className="flex gap-1.5 overflow-x-auto pb-0.5 slim-scroll">
                      {activeInnings && activeInnings.recentBalls.length > 0 ? (
                        activeInnings.recentBalls.map((tok, i) => (
                          <span
                            key={`rec-${i}`}
                            className={`inline-flex h-7 min-w-7 shrink-0 items-center justify-center rounded-full px-1.5 text-xs font-extrabold ring-1 tabular-nums ${ballBadgeClass(tok)}`}
                          >
                            {tok}
                          </span>
                        ))
                      ) : (
                        <span className="text-xs text-slate-400">Match starting…</span>
                      )}
                    </div>
                  </div>
                </div>
              </section>

              {/* Desktop switch between Live Feed & Full Scorecard */}
              <div className="hidden gap-2 lg:flex" role="tablist" aria-label="Main match view">
                <button
                  type="button"
                  role="tab"
                  aria-selected={mobileTab !== 'scorecard'}
                  onClick={() => setMobileTab('live')}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition ${
                    mobileTab !== 'scorecard'
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                  Live Commentary
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mobileTab === 'scorecard'}
                  onClick={() => setMobileTab('scorecard')}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold transition ${
                    mobileTab === 'scorecard'
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <ClipboardList className="h-3.5 w-3.5" aria-hidden="true" />
                  Full Scorecard
                </button>
              </div>

              {/* G2: AI Innings Summary Cards */}
              {summaries.length > 0 && (mobileTab === 'live' || mobileTab === 'scorecard') && (
                <div className="space-y-3">
                  {summaries.map((sum) => (
                    <div
                      key={`${sum.cycle}-${sum.innings}`}
                      className="rounded-2xl border border-emerald-200 bg-gradient-to-br from-emerald-50 to-teal-50/60 p-4 shadow-xs"
                    >
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-[#00755a]">
                          <Sparkles className="h-4 w-4" aria-hidden="true" />
                          Innings {sum.innings} AI Summary
                        </div>
                        <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-emerald-800 ring-1 ring-emerald-200">
                          3 Highlights
                        </span>
                      </div>
                      <p className="text-xs font-semibold text-slate-900 sm:text-sm">{sum.summary}</p>
                      <ul className="mt-2 space-y-1 text-xs text-slate-700">
                        {sum.highlights.map((h, i) => (
                          <li key={i} className="flex items-start gap-2">
                            <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#009270] text-[10px] font-bold text-white">
                              {i + 1}
                            </span>
                            <span>{h}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              )}

              {/* Live Commentary Feed */}
              <div className={mobileTab === 'live' ? 'block' : 'hidden'}>
                <div className="overflow-hidden rounded-2xl bg-white shadow-xs ring-1 ring-slate-200">
                  <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-4 py-2.5">
                    <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-700">
                      <Zap className="h-3.5 w-3.5 text-[#009270]" aria-hidden="true" />
                      Ball-by-Ball Commentary
                    </h3>
                    <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
                      {currentCycleBalls.length} deliveries
                    </span>
                  </div>

                  {currentCycleBalls.length === 0 ? (
                    <div className="px-4 py-12 text-center text-xs text-slate-500">
                      Waiting for the first ball to be bowled…
                    </div>
                  ) : (
                    <ul className="divide-y divide-slate-100 max-h-[540px] overflow-y-auto slim-scroll">
                      {currentCycleBalls.map((ball) => {
                        const tok = ballToToken(ball);
                        return (
                          <li key={ball.seq} className="flex items-start gap-3 px-4 py-3 hover:bg-slate-50/70">
                            <div className="flex shrink-0 flex-col items-center gap-1 pt-0.5">
                              <span
                                className={`inline-flex h-8 min-w-8 items-center justify-center rounded-full px-1.5 text-xs font-extrabold ring-1 tabular-nums ${ballBadgeClass(tok)}`}
                              >
                                {tok}
                              </span>
                              <span className="text-[10px] font-bold text-slate-400 tabular-nums">
                                {ball.over - 1}.{ball.ballInOver}
                              </span>
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
                                <span className="font-bold text-slate-800">
                                  {ball.bowler} to {ball.batter}
                                </span>
                                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[9px] font-bold uppercase text-slate-500">
                                  Inn {ball.innings}
                                </span>
                                {ball.commentarySource === 'llm' && (
                                  <span className="inline-flex items-center gap-0.5 rounded bg-emerald-50 px-1.5 py-0.5 text-[9px] font-bold text-emerald-700">
                                    <Sparkles className="h-2.5 w-2.5" aria-hidden="true" />
                                    AI
                                  </span>
                                )}
                              </div>
                              <p className="mt-1 text-xs leading-relaxed text-slate-800 sm:text-sm">
                                {ball.commentary}
                              </p>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </div>

              {/* Full Scorecard */}
              <div className={mobileTab === 'scorecard' ? 'block' : 'hidden'}>
                <ScorecardView
                  innings1={detail.innings1}
                  innings2={detail.innings2}
                  currentInnings={detail.score.currentInnings}
                />
              </div>

              {/* Mobile-only interactive panels */}
              <div className={mobileTab === 'predict' ? 'block lg:hidden' : 'hidden'}>
                <PredictionsPanel
                  matchId={selectedMatchId}
                  oversPerInnings={detail.match.oversPerInnings}
                  score={detail.score}
                  user={user}
                  leaderboard={leaderboard}
                  onRequireAuth={() => openAuth('login')}
                />
              </div>
              <div className={mobileTab === 'chat' ? 'block lg:hidden' : 'hidden'}>
                <ChatPanel
                  matchId={selectedMatchId}
                  messages={chatMessages}
                  user={user}
                  onRequireAuth={() => openAuth('login')}
                  onMessagePosted={(m) =>
                    setChatMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]))
                  }
                />
              </div>
              <div className={mobileTab === 'ask' ? 'block lg:hidden' : 'hidden'}>
                <AskPanel matchId={selectedMatchId} />
              </div>
            </div>

            {/* RIGHT COLUMN (Desktop): Predictions / Fan Chat / Ask AI */}
            <aside className="hidden lg:col-span-5 lg:block xl:col-span-4" aria-label="Interactive match panel">
              <div className="sticky top-32 space-y-3">
                <div className="grid grid-cols-3 rounded-2xl bg-white p-1 shadow-xs ring-1 ring-slate-200" role="tablist" aria-label="Engagement panels">
                  {([
                    { id: 'predict', label: 'Predict', icon: Trophy },
                    { id: 'chat', label: 'Chat', icon: MessageSquare },
                    { id: 'ask', label: 'Ask AI', icon: Sparkles },
                  ] as const).map((t) => {
                    const Icon = t.icon;
                    const active = sideTab === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setSideTab(t.id)}
                        className={`flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-bold transition ${
                          active
                            ? 'bg-[#009270] text-white shadow-xs'
                            : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                        {t.label}
                      </button>
                    );
                  })}
                </div>

                {sideTab === 'predict' && (
                  <PredictionsPanel
                    matchId={selectedMatchId}
                    oversPerInnings={detail.match.oversPerInnings}
                    score={detail.score}
                    user={user}
                    leaderboard={leaderboard}
                    onRequireAuth={() => openAuth('login')}
                  />
                )}
                {sideTab === 'chat' && (
                  <ChatPanel
                    matchId={selectedMatchId}
                    messages={chatMessages}
                    user={user}
                    onRequireAuth={() => openAuth('login')}
                    onMessagePosted={(m) =>
                      setChatMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]))
                    }
                  />
                )}
                {sideTab === 'ask' && <AskPanel matchId={selectedMatchId} />}
              </div>
            </aside>
          </div>
        )}
      </main>

      {/* Mobile-first sticky bottom navigation */}
      <nav
        className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur-sm lg:hidden"
        aria-label="Mobile navigation"
      >
        <div className="grid grid-cols-5">
          {([
            { id: 'live', label: 'Live', icon: Activity },
            { id: 'scorecard', label: 'Card', icon: ClipboardList },
            { id: 'predict', label: 'Predict', icon: Trophy },
            { id: 'chat', label: 'Chat', icon: MessageSquare },
            { id: 'ask', label: 'Ask AI', icon: Sparkles },
          ] as const).map((item) => {
            const Icon = item.icon;
            const active = mobileTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setMobileTab(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`flex flex-col items-center justify-center gap-0.5 py-2.5 text-[10px] font-bold transition ${
                  active ? 'text-[#009270]' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <Icon className="h-4.5 w-4.5" aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      <AuthModal
        open={authOpen}
        initialMode={authMode}
        onClose={() => setAuthOpen(false)}
        onAuthenticated={(u) => setUser(u)}
      />
    </div>
  );
}
export default App;
