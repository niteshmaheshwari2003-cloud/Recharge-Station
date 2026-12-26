export default function LivePollToggle({
  enabled,
  activelyPolling,
  intervalSeconds = 6,
  onToggle,
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={enabled}
      title={
        enabled
          ? `Silent table auto-polling is ON (every ${intervalSeconds}s when live/pending). Click to pause.`
          : 'Silent table auto-polling is OFF. Click to resume.'
      }
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap ${
        enabled
          ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
          : 'border-slate-300 bg-slate-100 text-slate-600 hover:bg-slate-200'
      }`}
    >
      <span
        className={`h-2 w-2 rounded-full shrink-0 ${
          enabled
            ? activelyPolling
              ? 'bg-emerald-500 animate-pulse'
              : 'bg-emerald-500'
            : 'bg-rose-500'
        }`}
      />
      <span>{enabled ? 'Auto-Refresh: ON' : 'Auto-Refresh: OFF'}</span>
      {enabled && activelyPolling && (
        <span className="rounded-full bg-emerald-200/80 px-1.5 py-0.2 text-[10px] font-mono font-bold text-emerald-900">
          {intervalSeconds}s
        </span>
      )}
    </button>
  );
}
