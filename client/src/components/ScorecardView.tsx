import React, { useState } from 'react';
import { ballBadgeClass } from '../api';
import type { InningsScorecard } from '../types';

interface ScorecardViewProps {
  innings1: InningsScorecard;
  innings2: InningsScorecard;
  currentInnings: 1 | 2;
}

export const ScorecardView: React.FC<ScorecardViewProps> = ({
  innings1,
  innings2,
  currentInnings,
}) => {
  const [selected, setSelected] = useState<1 | 2>(currentInnings);
  const hasInn2 = innings2.legalBalls > 0 || innings2.runs > 0;
  const active = selected === 2 && hasInn2 ? innings2 : innings1;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Innings scorecard selector">
        <button
          type="button"
          role="tab"
          aria-selected={active.innings === 1}
          onClick={() => setSelected(1)}
          className={`rounded-xl px-3.5 py-2 text-xs font-bold transition sm:text-sm ${
            active.innings === 1
              ? 'bg-[#009270] text-white shadow-xs'
              : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
          }`}
        >
          {innings1.battingTeam.shortName} · <span className="tabular-nums">{innings1.runs}/{innings1.wickets} ({innings1.overs})</span>
        </button>
        {hasInn2 && (
          <button
            type="button"
            role="tab"
            aria-selected={active.innings === 2}
            onClick={() => setSelected(2)}
            className={`rounded-xl px-3.5 py-2 text-xs font-bold transition sm:text-sm ${
              active.innings === 2
                ? 'bg-[#009270] text-white shadow-xs'
                : 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50'
            }`}
          >
            {innings2.battingTeam.shortName} · <span className="tabular-nums">{innings2.runs}/{innings2.wickets} ({innings2.overs})</span>
          </button>
        )}
      </div>

      {/* Batting table */}
      <div className="overflow-hidden rounded-2xl bg-white shadow-xs ring-1 ring-slate-200">
        <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-4 py-2.5">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
            {active.battingTeam.name} Batting
          </h3>
          <span className="text-xs font-semibold text-slate-500 tabular-nums">
            RR {active.runRate.toFixed(2)}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-[11px] uppercase tracking-wider text-slate-500">
                <th className="px-4 py-2 font-semibold">Batter</th>
                <th className="px-2 py-2 text-right font-semibold">R</th>
                <th className="px-2 py-2 text-right font-semibold">B</th>
                <th className="px-2 py-2 text-right font-semibold">4s</th>
                <th className="px-2 py-2 text-right font-semibold">6s</th>
                <th className="px-4 py-2 text-right font-semibold">SR</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {active.batters.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-slate-500">
                    Waiting for first delivery…
                  </td>
                </tr>
              ) : (
                active.batters.map((b) => (
                  <tr key={b.name} className={b.onStrike ? 'bg-emerald-50/50' : ''}>
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-slate-900">
                        {b.name}
                        {b.onStrike && (
                          <span className="ml-1 text-emerald-700" title="On strike">*</span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {b.isOut ? b.dismissal : 'not out'}
                      </div>
                    </td>
                    <td className="px-2 py-2.5 text-right font-bold text-slate-900 tabular-nums">{b.runs}</td>
                    <td className="px-2 py-2.5 text-right text-slate-600 tabular-nums">{b.balls}</td>
                    <td className="px-2 py-2.5 text-right text-slate-600 tabular-nums">{b.fours}</td>
                    <td className="px-2 py-2.5 text-right text-slate-600 tabular-nums">{b.sixes}</td>
                    <td className="px-4 py-2.5 text-right text-slate-600 tabular-nums">{b.strikeRate.toFixed(1)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/70 px-4 py-2.5 text-xs text-slate-600">
          <span>
            Extras: <strong className="text-slate-900 tabular-nums">{active.extras.total}</strong>{' '}
            (w {active.extras.wides}, nb {active.extras.noBalls}, b {active.extras.byes}, lb {active.extras.legByes})
          </span>
          <span className="font-bold text-slate-900 tabular-nums">
            Total: {active.runs}/{active.wickets} ({active.overs} ov)
          </span>
        </div>
      </div>

      {/* Bowling table */}
      <div className="overflow-hidden rounded-2xl bg-white shadow-xs ring-1 ring-slate-200">
        <div className="border-b border-slate-100 bg-slate-50 px-4 py-2.5">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
            {active.bowlingTeam.name} Bowling
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-[11px] uppercase tracking-wider text-slate-500">
                <th className="px-4 py-2 font-semibold">Bowler</th>
                <th className="px-2 py-2 text-right font-semibold">O</th>
                <th className="px-2 py-2 text-right font-semibold">R</th>
                <th className="px-2 py-2 text-right font-semibold">W</th>
                <th className="px-2 py-2 text-right font-semibold">Wd</th>
                <th className="px-4 py-2 text-right font-semibold">Econ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {active.bowlers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-5 text-center text-slate-500">
                    No overs bowled yet.
                  </td>
                </tr>
              ) : (
                active.bowlers.map((bw) => (
                  <tr key={bw.name}>
                    <td className="px-4 py-2.5 font-semibold text-slate-900">{bw.name}</td>
                    <td className="px-2 py-2.5 text-right text-slate-600 tabular-nums">{bw.overs}</td>
                    <td className="px-2 py-2.5 text-right text-slate-600 tabular-nums">{bw.runs}</td>
                    <td className="px-2 py-2.5 text-right font-bold text-slate-900 tabular-nums">{bw.wickets}</td>
                    <td className="px-2 py-2.5 text-right text-slate-600 tabular-nums">{bw.wides}</td>
                    <td className="px-4 py-2.5 text-right text-slate-600 tabular-nums">{bw.economy.toFixed(2)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Over breakdown & Fall of wickets */}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-2xl bg-white p-4 shadow-xs ring-1 ring-slate-200">
          <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-700">
            Over Summary
          </h3>
          {active.overSummaries.length === 0 ? (
            <p className="text-xs text-slate-500">No overs started yet.</p>
          ) : (
            <div className="space-y-2.5">
              {active.overSummaries.map((ov) => (
                <div key={ov.over} className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2 last:border-0 last:pb-0">
                  <div>
                    <span className="text-xs font-bold text-slate-900">Over {ov.over}</span>
                    <span className="ml-2 text-xs text-slate-500 tabular-nums">
                      {ov.runs} runs · {ov.wickets} wkt
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {ov.tokens.map((tok, i) => (
                      <span
                        key={`${ov.over}-${i}`}
                        className={`inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-[10px] font-bold ring-1 ${ballBadgeClass(tok)}`}
                      >
                        {tok}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl bg-white p-4 shadow-xs ring-1 ring-slate-200">
          <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-700">
            Fall of Wickets
          </h3>
          {active.fallOfWickets.length === 0 ? (
            <p className="text-xs text-slate-500">No wickets fallen in this innings yet.</p>
          ) : (
            <ul className="space-y-1.5 text-xs">
              {active.fallOfWickets.map((fow) => (
                <li key={fow.wicketNumber} className="flex items-center justify-between rounded-lg bg-rose-50/70 px-2.5 py-1.5 text-rose-950">
                  <span className="font-semibold">
                    {fow.wicketNumber}-{fow.score} · {fow.batter}
                  </span>
                  <span className="text-rose-700 tabular-nums">{fow.overs} ov</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
};
