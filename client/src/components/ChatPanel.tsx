import React, { useEffect, useRef, useState } from 'react';
import { Send, ShieldAlert, Loader2, MessageSquare } from 'lucide-react';
import { apiFetch, ApiError } from '../api';
import type { ChatMessage, UserPublic } from '../types';

interface ChatPanelProps {
  matchId: string;
  messages: ChatMessage[];
  user: UserPublic | null;
  onRequireAuth: () => void;
  onMessagePosted?: (msg: ChatMessage) => void;
}

export const ChatPanel: React.FC<ChatPanelProps> = ({
  matchId,
  messages,
  user,
  onRequireAuth,
  onMessagePosted,
}) => {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<{ kind: 'moderation' | 'ratelimit' | 'general'; text: string } | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    const trimmed = text.trim();
    if (!trimmed) return;
    setError(null);
    setSending(true);
    try {
      const res = await apiFetch<{ message: ChatMessage }>(`/api/matches/${matchId}/chat`, {
        method: 'POST',
        body: JSON.stringify({ text: trimmed }),
      });
      setText('');
      onMessagePosted?.(res.message);
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 422) {
          setError({ kind: 'moderation', text: `Blocked by moderation: ${err.message}` });
        } else if (err.status === 429) {
          setError({ kind: 'ratelimit', text: err.message });
        } else {
          setError({ kind: 'general', text: err.message });
        }
      } else {
        setError({ kind: 'general', text: 'Could not send message. Please retry.' });
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex h-[460px] flex-col overflow-hidden rounded-2xl bg-white shadow-xs ring-1 ring-slate-200">
      <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-[#009270]" aria-hidden="true" />
          <h3 className="text-sm font-bold text-slate-900">Fan Chat</h3>
        </div>
        <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-500 ring-1 ring-slate-200">
          AI Moderated · 5/10s
        </span>
      </div>

      <div
        className="flex-1 space-y-2.5 overflow-y-auto px-3.5 py-3 slim-scroll"
        aria-live="polite"
        aria-label="Live fan chat messages"
      >
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center text-xs text-slate-500">
            <MessageSquare className="mb-2 h-7 w-7 text-slate-300" aria-hidden="true" />
            <p className="font-medium text-slate-600">No chat messages yet</p>
            <p className="mt-0.5">Cheer for your team to kick off the conversation!</p>
          </div>
        ) : (
          messages.map((m) => {
            const isMine = user?.id === m.userId;
            return (
              <div
                key={m.id}
                className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
              >
                <div className="mb-0.5 flex items-center gap-1.5 px-1 text-[10px] text-slate-500">
                  <span className="font-semibold text-slate-700">{isMine ? 'You' : m.userName}</span>
                  <span>
                    {new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
                <div
                  className={`max-w-[85%] rounded-2xl px-3 py-2 text-xs leading-relaxed sm:text-sm ${
                    isMine
                      ? 'rounded-tr-sm bg-[#009270] text-white'
                      : 'rounded-tl-sm bg-slate-100 text-slate-900'
                  }`}
                >
                  {m.text}
                </div>
              </div>
            );
          })
        )}
        <div ref={endRef} />
      </div>

      <div className="border-t border-slate-100 bg-slate-50/70 p-3">
        {error && (
          <div
            role="alert"
            className={`mb-2 flex items-start gap-2 rounded-xl px-3 py-2 text-xs ${
              error.kind === 'moderation'
                ? 'bg-rose-50 text-rose-800 ring-1 ring-rose-200'
                : 'bg-amber-50 text-amber-900 ring-1 ring-amber-200'
            }`}
          >
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{error.text}</span>
          </div>
        )}

        {user ? (
          <form onSubmit={handleSend} className="flex gap-2">
            <label htmlFor="chat-input" className="sr-only">
              Chat message
            </label>
            <input
              id="chat-input"
              type="text"
              maxLength={300}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="React to the match… (respectful banter)"
              className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs outline-none focus:border-[#009270] focus:ring-2 focus:ring-emerald-200 sm:text-sm"
            />
            <button
              type="submit"
              disabled={sending || !text.trim()}
              aria-label="Send chat message"
              className="inline-flex items-center justify-center rounded-xl bg-[#009270] px-3.5 py-2 text-white transition hover:bg-[#00755a] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#009270] disabled:opacity-50"
            >
              {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            </button>
          </form>
        ) : (
          <button
            type="button"
            onClick={onRequireAuth}
            className="w-full rounded-xl bg-slate-900 py-2.5 text-xs font-semibold text-white hover:bg-slate-800"
          >
            Sign in to join live fan chat
          </button>
        )}
      </div>
    </div>
  );
};
