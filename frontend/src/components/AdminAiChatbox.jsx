import { useEffect, useRef, useState } from 'react';
import client from '../api/client';
import { getApiErrorMessage } from '../utils/formatters';

const QUICK_SUGGESTIONS = [
  'Aaj ka summary',
  'Pending / Stuck',
  'Duplicate alerts',
  'Open complaints',
];

const INITIAL_MESSAGE = {
  id: 'welcome',
  role: 'assistant',
  text: [
    '**Namaste Admin!** Main aapka Read-Only **AI Business Assistant** hoon.',
    '- Live DB stats: **Recharges**, **Pending / Stuck**, **Duplicate Alerts**, **Complaints**, aur **Profit / Vendor Loss** poochh sakte hain.',
  ].join('\n'),
  ai_mode: 'rule_engine',
  time: '',
};

function renderInlineBold(text, keyPrefix) {
  const parts = String(text || '').split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={`${keyPrefix}-b-${idx}`} className="font-bold text-slate-900">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <span key={`${keyPrefix}-t-${idx}`}>{part}</span>;
  });
}

function FormattedMessageText({ text }) {
  const lines = String(text || '')
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.trim() !== '');

  const blocks = [];
  let currentList = [];

  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (trimmed.startsWith('- ') || trimmed.startsWith('• ')) {
      currentList.push(trimmed.slice(2));
    } else {
      if (currentList.length > 0) {
        blocks.push({ type: 'list', items: currentList, key: `list-${idx}` });
        currentList = [];
      }
      blocks.push({ type: 'para', text: trimmed, key: `p-${idx}` });
    }
  });

  if (currentList.length > 0) {
    blocks.push({ type: 'list', items: currentList, key: 'list-end' });
  }

  return (
    <div className="space-y-1.5 text-xs leading-relaxed">
      {blocks.map((block) =>
        block.type === 'list' ? (
          <ul key={block.key} className="list-disc pl-4 space-y-1">
            {block.items.map((item, itemIdx) => (
              <li key={`${block.key}-${itemIdx}`} className="break-words">
                {renderInlineBold(item, `${block.key}-${itemIdx}`)}
              </li>
            ))}
          </ul>
        ) : (
          <p key={block.key} className="break-words">
            {renderInlineBold(block.text, block.key)}
          </p>
        )
      )}
    </div>
  );
}

export default function AdminAiChatbox({ alertBadgeCount = 0 }) {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState([INITIAL_MESSAGE]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [lastMode, setLastMode] = useState('rule_engine');
  const scrollRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    if (open && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [open, messages, loading]);

  useEffect(() => {
    if (open && inputRef.current) {
      inputRef.current.focus();
    }
  }, [open]);

  async function sendQuestion(questionText) {
    const trimmed = String(questionText || '').trim();
    if (!trimmed || loading) return;

    const nowLabel = new Date().toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });

    const userMsg = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: trimmed,
      time: nowLabel,
    };

    const nextMessages = [...messages, userMsg];
    setMessages(nextMessages);
    setInput('');
    setLoading(true);

    try {
      const historyPayload = nextMessages
        .filter((m) => m.id !== 'welcome')
        .slice(-6)
        .map((m) => ({ role: m.role, text: m.text }));

      const { data } = await client.post('/admin/ai-chat', {
        message: trimmed,
        history: historyPayload,
      });

      const mode = data.ai_mode || 'rule_engine';
      setLastMode(mode);

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: data.reply || 'No response received.',
          ai_mode: mode,
          time: new Date().toLocaleTimeString('en-IN', {
            hour: '2-digit',
            minute: '2-digit',
            hour12: true,
          }),
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: 'assistant',
          text: `**Error:** ${getApiErrorMessage(err, 'Unable to query live AI assistant.')}`,
          ai_mode: 'error',
          time: nowLabel,
        },
      ]);
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(e) {
    e.preventDefault();
    sendQuestion(input);
  }

  const badgeCount = Number(alertBadgeCount || 0);

  if (!open) {
    return (
      <div className="fixed bottom-5 right-5 z-50">
        <button
          type="button"
          onClick={() => setOpen(true)}
          title="AI Assistant (Read-Only Live Business Insights)"
          aria-label="Open AI Assistant"
          className="group relative flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-br from-blue-600 to-indigo-700 text-white shadow-xl ring-2 ring-white hover:from-blue-700 hover:to-indigo-800 hover:scale-105 transition-all"
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="h-6 w-6"
          >
            <path d="M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9L12 3z" />
            <path d="M5 18l.8 2 .8-2 2-.8-2-.8-.8-2-.8 2-2 .8 2 .8z" />
            <path d="M19 16l.7 1.6.7-1.6 1.6-.7-1.6-.7-.7-1.6-.7 1.6-1.6.7 1.6.7z" />
          </svg>
          {badgeCount > 0 && (
            <span className="absolute -top-1 -right-1 inline-flex min-w-[20px] h-5 items-center justify-center rounded-full bg-rose-600 px-1.5 text-[10px] font-extrabold text-white shadow border-2 border-white">
              {badgeCount > 99 ? '99+' : badgeCount}
            </span>
          )}
        </button>
      </div>
    );
  }

  const modeLabel =
    lastMode === 'gemini' ? 'Gemini AI' : lastMode === 'openai' ? 'OpenAI' : 'Live SQL + Rules';

  return (
    <div className="fixed bottom-5 right-5 z-50 w-[360px] max-w-[calc(100vw-2rem)] rounded-2xl border border-slate-200 bg-white shadow-2xl flex flex-col overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 bg-gradient-to-r from-blue-700 to-indigo-700 px-4 py-3 text-white">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/15">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="h-4 w-4"
            >
              <path d="M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9L12 3z" />
            </svg>
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h3 className="text-sm font-bold leading-tight truncate">AI Assistant</h3>
              <span className="rounded-full bg-emerald-400/20 px-1.5 py-0.5 text-[9px] font-bold text-emerald-100 border border-emerald-300/30">
                Read-Only
              </span>
            </div>
            <p className="text-[10px] text-blue-100 truncate">{modeLabel}</p>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setMessages([INITIAL_MESSAGE])}
            title="Clear chat"
            className="rounded-lg p-1.5 text-blue-100 hover:bg-white/15 hover:text-white transition-colors"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              className="h-4 w-4"
            >
              <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
              <path d="M3 3v5h5" />
            </svg>
          </button>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Close AI Assistant"
            title="Close"
            className="rounded-lg p-1.5 text-blue-100 hover:bg-white/15 hover:text-white transition-colors"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              className="h-4 w-4"
            >
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </div>
      </div>

      {/* Messages */}
      <div
        ref={scrollRef}
        className="flex-1 max-h-[340px] min-h-[240px] overflow-y-auto bg-slate-50 px-3.5 py-3 space-y-3"
      >
        {messages.map((msg) => {
          const isUser = msg.role === 'user';
          return (
            <div
              key={msg.id}
              className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
            >
              <div
                className={`max-w-[90%] rounded-2xl px-3.5 py-2.5 shadow-sm ${
                  isUser
                    ? 'bg-blue-600 text-white rounded-br-sm'
                    : 'bg-white text-slate-700 border border-slate-200 rounded-bl-sm'
                }`}
              >
                {isUser ? (
                  <p className="text-xs leading-relaxed break-words">{msg.text}</p>
                ) : (
                  <FormattedMessageText text={msg.text} />
                )}
              </div>
              {msg.time && (
                <span className="mt-0.5 px-1 text-[10px] text-slate-400">{msg.time}</span>
              )}
            </div>
          );
        })}

        {loading && (
          <div className="flex items-start">
            <div className="rounded-2xl rounded-bl-sm bg-white border border-slate-200 px-3.5 py-2.5 shadow-sm">
              <div className="flex items-center gap-1.5 text-xs text-slate-500">
                <span className="h-1.5 w-1.5 rounded-full bg-blue-600 animate-bounce" />
                <span
                  className="h-1.5 w-1.5 rounded-full bg-blue-600 animate-bounce"
                  style={{ animationDelay: '0.15s' }}
                />
                <span
                  className="h-1.5 w-1.5 rounded-full bg-blue-600 animate-bounce"
                  style={{ animationDelay: '0.3s' }}
                />
                <span className="ml-1 text-[11px] font-medium">Checking live DB...</span>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Quick Suggestions */}
      <div className="border-t border-slate-200 bg-white px-3 py-2 flex flex-wrap gap-1.5">
        {QUICK_SUGGESTIONS.map((chip) => (
          <button
            key={chip}
            type="button"
            disabled={loading}
            onClick={() => sendQuestion(chip)}
            className="rounded-full border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-50 transition-colors"
          >
            {chip}
          </button>
        ))}
      </div>

      {/* Input */}
      <form
        onSubmit={handleSubmit}
        className="border-t border-slate-200 bg-white px-3 py-2.5 flex items-center gap-2"
      >
        <input
          ref={inputRef}
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about summary, pending, alerts..."
          disabled={loading}
          className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none disabled:bg-slate-50"
        />
        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="inline-flex items-center justify-center rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50 transition-colors"
        >
          Send
        </button>
      </form>
    </div>
  );
}
