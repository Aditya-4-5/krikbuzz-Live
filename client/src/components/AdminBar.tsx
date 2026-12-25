import React, { useState } from 'react';
import { Shield, Play, Pause, RotateCcw, Zap } from 'lucide-react';
import { apiFetch, ApiError } from '../api';

interface AdminBarProps {
  matchId: string;
  isPaused: boolean;
  onActionComplete: () => void;
}

const OUTCOMES = ['0', '1', '4', '6', 'W', 'WD', 'NB'] as const;

export const AdminBar: React.FC<AdminBarProps> = ({
  matchId,
  isPaused,
  onActionComplete,
}) => {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const run = async (payload: Record<string, unknown>, label: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await apiFetch(`/api/matches/${matchId}/simulate`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setMsg(label);
      onActionComplete();
    } catch (err) {
      setMsg(err instanceof ApiError ? err.message : 'Admin action failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-2xl border border-amber-200 bg-amber-50/90 p-3 shadow-xs">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-bold text-amber-950">
          <Shield className="h-4 w-4 text-amber-700" aria-hidden="true" />
          Admin Simulation Controls ({matchId})
        </div>
        {msg && <span className="text-[11px] font-medium text-amber-900">{msg}</span>}
      </div>
      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          disabled={busy}
          onClick={() => void run({ action: 'step' }, 'Bowled 1 delivery')}
          className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
        >
          <Zap className="h-3.5 w-3.5" aria-hidden="true" /> Next Ball
        </button>
        {OUTCOMES.map((o) => (
          <button
            key={o}
            type="button"
            disabled={busy}
            onClick={() => void run({ action: 'step', outcome: o }, `Forced ${o}`)}
            className={`rounded-lg px-2.5 py-1.5 text-xs font-bold ring-1 transition disabled:opacity-50 ${
              o === 'W'
                ? 'bg-rose-600 text-white ring-rose-700 hover:bg-rose-700'
                : o === '6'
                  ? 'bg-emerald-600 text-white ring-emerald-700 hover:bg-emerald-700'
                  : o === '4'
                    ? 'bg-sky-600 text-white ring-sky-700 hover:bg-sky-700'
                    : 'bg-white text-slate-800 ring-amber-300 hover:bg-amber-100'
            }`}
          >
            {o}
          </button>
        ))}
        <button
          type="button"
          disabled={busy}
          onClick={() => void run({ action: isPaused ? 'resume' : 'pause' }, isPaused ? 'Resumed' : 'Paused')}
          className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 ring-1 ring-amber-300 hover:bg-amber-100 disabled:opacity-50"
        >
          {isPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
          {isPaused ? 'Resume' : 'Pause'}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void run({ action: 'reset' }, 'Started new cycle')}
          className="inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1.5 text-xs font-semibold text-rose-700 ring-1 ring-rose-200 hover:bg-rose-50 disabled:opacity-50"
        >
          <RotateCcw className="h-3.5 w-3.5" /> Reset Cycle
        </button>
      </div>
    </div>
  );
};
