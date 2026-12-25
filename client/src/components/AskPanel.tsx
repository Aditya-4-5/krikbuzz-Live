import React, { useRef, useState } from 'react';
import { Sparkles, Mic, MicOff, Volume2, Send, Loader2, ShieldCheck, Ban } from 'lucide-react';
import { apiFetch, ApiError } from '../api';
import type { AskResponse } from '../types';

interface AskPanelProps {
  matchId: string;
}

interface QaItem extends AskResponse {
  id: number;
  question: string;
}

const SUGGESTIONS = [
  'Who is the top scorer?',
  'Who has taken the most wickets?',
  'What happened in the last over?',
  'How many fours and sixes?',
  'What is the run rate?',
  'What is the weather?',
];

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
}

function getSpeechRecognitionCtor(): (new () => SpeechRecognitionInstance) | null {
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionInstance;
    webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export const AskPanel: React.FC<AskPanelProps> = ({ matchId }) => {
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<QaItem[]>([]);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);

  const supportsVoice = typeof window !== 'undefined' && getSpeechRecognitionCtor() !== null;
  const supportsTts = typeof window !== 'undefined' && 'speechSynthesis' in window;

  const submitQuestion = async (rawQ: string) => {
    const trimmed = rawQ.trim();
    if (!trimmed || loading) return;
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<AskResponse>(`/api/matches/${matchId}/ask`, {
        method: 'POST',
        body: JSON.stringify({ question: trimmed }),
      });
      setHistory((prev) => [{ ...res, id: Date.now(), question: trimmed }, ...prev]);
      setQuestion('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to ask the match right now.');
    } finally {
      setLoading(false);
    }
  };

  const toggleVoice = () => {
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = 'en-IN';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript?.trim();
      if (transcript) {
        setQuestion(transcript);
        void submitQuestion(transcript);
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  };

  const speakAnswer = (text: string) => {
    if (!supportsTts) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 1.05;
    window.speechSynthesis.speak(utter);
  };

  return (
    <div className="flex h-[460px] flex-col overflow-hidden rounded-2xl bg-white shadow-xs ring-1 ring-slate-200">
      <div className="flex items-center justify-between border-b border-slate-100 bg-gradient-to-r from-[#009270] to-teal-700 px-4 py-2.5 text-white">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4" aria-hidden="true" />
          <h3 className="text-sm font-bold">Ask the Match AI</h3>
        </div>
        <span className="rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-semibold">
          Strictly Data-Grounded
        </span>
      </div>

      <div className="border-b border-slate-100 bg-slate-50 px-3 py-2">
        <div className="flex gap-1.5 overflow-x-auto pb-1 slim-scroll">
          {SUGGESTIONS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => void submitQuestion(s)}
              className="shrink-0 rounded-full bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 ring-1 ring-slate-200 transition hover:border-[#009270] hover:text-[#00755a]"
            >
              {s}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto px-3.5 py-3 slim-scroll">
        {history.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center px-4 text-center text-xs text-slate-500">
            <Sparkles className="mb-2 h-7 w-7 text-emerald-300" aria-hidden="true" />
            <p className="font-semibold text-slate-700">Ask anything about the live match</p>
            <p className="mt-1 leading-relaxed">
              Every answer is computed from persisted ball-by-ball records. Questions outside match data (like weather or future predictions) are honestly refused.
            </p>
          </div>
        ) : (
          history.map((item) => (
            <div key={item.id} className="space-y-1.5 rounded-xl bg-slate-50 p-3 ring-1 ring-slate-200/80">
              <div className="text-xs font-bold text-slate-900">“{item.question}”</div>
              <p className="text-xs leading-relaxed text-slate-700 sm:text-sm">{item.answer}</p>
              <div className="flex items-center justify-between pt-1">
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    item.refused
                      ? 'bg-amber-100 text-amber-900'
                      : 'bg-emerald-100 text-emerald-800'
                  }`}
                >
                  {item.refused ? (
                    <Ban className="h-3 w-3" aria-hidden="true" />
                  ) : (
                    <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                  )}
                  {item.refused ? 'Refused (out of scope)' : `Grounded · ${item.source === 'llm' ? 'AI' : 'Match DB'}`}
                </span>
                {supportsTts && (
                  <button
                    type="button"
                    onClick={() => speakAnswer(item.answer)}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[10px] font-semibold text-slate-600 hover:bg-slate-200/70"
                    aria-label="Read answer aloud"
                  >
                    <Volume2 className="h-3 w-3" aria-hidden="true" />
                    Listen
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      <div className="border-t border-slate-100 bg-slate-50/70 p-3">
        {error && (
          <div role="alert" className="mb-2 rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700 ring-1 ring-rose-200">
            {error}
          </div>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submitQuestion(question);
          }}
          className="flex gap-2"
        >
          <label htmlFor="ask-input" className="sr-only">
            Ask a question about the match
          </label>
          <input
            id="ask-input"
            type="text"
            maxLength={400}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder={listening ? 'Listening… speak your question' : 'Who is the top scorer?'}
            className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs outline-none focus:border-[#009270] focus:ring-2 focus:ring-emerald-200 sm:text-sm"
          />
          {supportsVoice && (
            <button
              type="button"
              onClick={toggleVoice}
              aria-label={listening ? 'Stop voice input' : 'Ask with voice'}
              className={`inline-flex items-center justify-center rounded-xl px-3 py-2 transition ${
                listening
                  ? 'bg-rose-600 text-white animate-pulse'
                  : 'bg-white text-slate-700 ring-1 ring-slate-300 hover:bg-slate-100'
              }`}
            >
              {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
            </button>
          )}
          <button
            type="submit"
            disabled={loading || !question.trim()}
            aria-label="Submit question"
            className="inline-flex items-center justify-center rounded-xl bg-[#009270] px-3.5 py-2 text-white transition hover:bg-[#00755a] disabled:opacity-50"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          </button>
        </form>
      </div>
    </div>
  );
};
