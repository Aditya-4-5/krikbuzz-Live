import React, { useEffect, useState } from 'react';
import { Trophy, Lock, CheckCircle2, Clock, Loader2 } from 'lucide-react';
import { apiFetch, ApiError } from '../api';
import type { LeaderboardEntry, MatchScoreSnapshot, PredictionBucket, PredictionRecord, UserPublic } from '../types';

interface PredictionsPanelProps {
  matchId: string;
  oversPerInnings: number;
  score: MatchScoreSnapshot;
  user: UserPublic | null;
  leaderboard: LeaderboardEntry[];
  onRequireAuth: () => void;
}

const BUCKETS: Array<{ value: PredictionBucket; label: string; hint: string }> = [
  { value: '0-5', label: '0–5 Runs', hint: 'Tight over / wicket' },
  { value: '6-10', label: '6–10 Runs', hint: 'Steady scoring' },
  { value: '11+', label: '11+ Runs', hint: 'Big over / boundaries' },
];

export const PredictionsPanel: React.FC<PredictionsPanelProps> = ({
  matchId,
  oversPerInnings,
  score,
  user,
  leaderboard,
  onRequireAuth,
}) => {
  const [selectedBucket, setSelectedBucket] = useState<PredictionBucket | null>(null);
  const [myPredictions, setMyPredictions] = useState<PredictionRecord[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const targetInnings = score.nextPredictInnings;
  const targetOver = score.nextPredictOver;

  useEffect(() => {
    if (!user) {
      setMyPredictions([]);
      return;
    }
    let active = true;
    apiFetch<{ predictions: PredictionRecord[] }>(`/api/matches/${matchId}/predictions/me`)
      .then((res) => {
        if (active) setMyPredictions(res.predictions);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [matchId, user, leaderboard, score.cycle, score.nextPredictOver]);

  const existingForNext = targetOver !== null
    ? myPredictions.find(
        (p) =>
          p.cycle === score.cycle &&
          p.innings === targetInnings &&
          p.over === targetOver,
      )
    : undefined;

  const submitPrediction = async (bucket: PredictionBucket) => {
    if (!user) {
      onRequireAuth();
      return;
    }
    if (targetOver === null) return;
    setSelectedBucket(bucket);
    setFeedback(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<{ prediction: PredictionRecord }>(
        `/api/matches/${matchId}/predictions`,
        {
          method: 'POST',
          body: JSON.stringify({
            innings: targetInnings,
            over: targetOver,
            bucket,
          }),
        },
      );
      setMyPredictions((prev) => [res.prediction, ...prev]);
      setFeedback({
        type: 'ok',
        text: `Locked in ${bucket} runs for Innings ${targetInnings}, Over ${targetOver}!`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Could not submit prediction.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-white p-4 shadow-xs ring-1 ring-slate-200">
        <div className="mb-3 flex items-start justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900">Over Runs Prediction</h3>
            <p className="text-xs text-slate-500">
              Exact bucket: <strong className="text-emerald-700">+10 pts</strong> · Adjacent: <strong className="text-sky-700">+3 pts</strong>
            </p>
          </div>
          {targetOver !== null && targetOver <= oversPerInnings ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-800 ring-1 ring-emerald-200">
              <Clock className="h-3 w-3" aria-hidden="true" />
              Inn {targetInnings} · Over {targetOver}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-600">
              <Lock className="h-3 w-3" aria-hidden="true" />
              Locked
            </span>
          )}
        </div>

        {targetOver === null ? (
          <div className="rounded-xl bg-slate-50 px-4 py-4 text-center text-xs text-slate-600">
            All overs in this match are locked or complete. Predictions reopen automatically when the next match begins!
          </div>
        ) : existingForNext ? (
          <div className="flex items-center gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-sm text-emerald-900">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" aria-hidden="true" />
            <div>
              <div className="font-bold">Predicted: {existingForNext.bucket} runs</div>
              <div className="text-xs text-emerald-800">
                Innings {existingForNext.innings}, Over {existingForNext.over} · Scoring right after the 6th legal ball.
              </div>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-2">
            {BUCKETS.map((b) => (
              <button
                key={b.value}
                type="button"
                disabled={submitting}
                onClick={() => void submitPrediction(b.value)}
                className={`flex flex-col items-center justify-center rounded-xl border px-2 py-3 text-center transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#009270] disabled:opacity-60 ${
                  selectedBucket === b.value && submitting
                    ? 'border-[#009270] bg-emerald-50 text-[#00755a]'
                    : 'border-slate-200 bg-slate-50 text-slate-900 hover:border-[#009270] hover:bg-emerald-50/70'
                }`}
              >
                {submitting && selectedBucket === b.value ? (
                  <Loader2 className="mb-1 h-4 w-4 animate-spin text-[#009270]" aria-hidden="true" />
                ) : (
                  <span className="text-sm font-extrabold tabular-nums">{b.label}</span>
                )}
                <span className="mt-0.5 text-[10px] text-slate-500">{b.hint}</span>
              </button>
            ))}
          </div>
        )}

        {!user && targetOver !== null && (
          <button
            type="button"
            onClick={onRequireAuth}
            className="mt-3 w-full rounded-xl bg-slate-900 py-2 text-xs font-semibold text-white hover:bg-slate-800"
          >
            Sign in to save predictions & join leaderboard
          </button>
        )}

        {feedback && (
          <div
            role="status"
            className={`mt-3 rounded-xl px-3 py-2 text-xs font-medium ${
              feedback.type === 'ok'
                ? 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200'
                : 'bg-rose-50 text-rose-700 ring-1 ring-rose-200'
            }`}
          >
            {feedback.text}
          </div>
        )}
      </div>

      {/* My recent predictions */}
      {user && myPredictions.length > 0 && (
        <div className="rounded-2xl bg-white p-4 shadow-xs ring-1 ring-slate-200">
          <h4 className="mb-2.5 text-xs font-bold uppercase tracking-wider text-slate-600">
            Your Predictions
          </h4>
          <ul className="max-h-44 space-y-1.5 overflow-y-auto slim-scroll">
            {myPredictions.slice(0, 8).map((p) => (
              <li
                key={p.id}
                className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-xs"
              >
                <span className="font-semibold text-slate-800">
                  Inn {p.innings} · Ov {p.over}{' '}
                  <span className="ml-1 rounded bg-white px-1.5 py-0.5 font-bold text-slate-700 ring-1 ring-slate-200">
                    {p.bucket}
                  </span>
                </span>
                {p.status === 'pending' ? (
                  <span className="text-amber-700 font-medium">Pending</span>
                ) : (
                  <span
                    className={`font-bold tabular-nums ${
                      p.points === 10
                        ? 'text-emerald-700'
                        : p.points === 3
                          ? 'text-sky-700'
                          : 'text-slate-500'
                    }`}
                  >
                    Actual {p.actualRuns} ({p.actualBucket}) · +{p.points}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Live Leaderboard */}
      <div className="rounded-2xl bg-white p-4 shadow-xs ring-1 ring-slate-200">
        <div className="mb-3 flex items-center gap-2">
          <Trophy className="h-4 w-4 text-amber-500" aria-hidden="true" />
          <h3 className="text-sm font-bold text-slate-900">Live Leaderboard</h3>
        </div>
        {leaderboard.length === 0 ? (
          <p className="rounded-xl bg-slate-50 px-3 py-5 text-center text-xs text-slate-500">
            No predictions scored yet. Predict the next over to claim #1!
          </p>
        ) : (
          <ol className="space-y-1.5">
            {leaderboard.slice(0, 10).map((entry) => {
              const isMe = user?.id === entry.userId;
              return (
                <li
                  key={entry.userId}
                  className={`flex items-center justify-between rounded-xl px-3 py-2 text-xs ${
                    isMe ? 'bg-emerald-50 ring-1 ring-emerald-200' : 'bg-slate-50'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-extrabold tabular-nums ${
                        entry.rank === 1
                          ? 'bg-amber-400 text-amber-950'
                          : entry.rank === 2
                            ? 'bg-slate-300 text-slate-900'
                            : entry.rank === 3
                              ? 'bg-orange-200 text-orange-950'
                              : 'bg-white text-slate-600 ring-1 ring-slate-200'
                      }`}
                    >
                      {entry.rank}
                    </span>
                    <div className="truncate">
                      <div className="truncate font-bold text-slate-900">
                        {entry.name} {isMe && <span className="text-[#00755a]">(you)</span>}
                      </div>
                      <div className="text-[10px] text-slate-500 tabular-nums">
                        {entry.exactHits} exact · {entry.adjacentHits} close · {entry.totalScored} overs
                      </div>
                    </div>
                  </div>
                  <span className="ml-2 shrink-0 text-sm font-extrabold text-[#00755a] tabular-nums">
                    {entry.points} <span className="text-[10px] font-semibold text-slate-500">pts</span>
                  </span>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </div>
  );
};
