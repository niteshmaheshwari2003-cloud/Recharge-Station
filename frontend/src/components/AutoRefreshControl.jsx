import { useState } from 'react';
import { useAutoRefresh } from '../context/AutoRefreshContext';

export default function AutoRefreshControl({
  variant = 'light',
  compact = false,
  onManualRefresh,
  refreshing = false,
  showManualButton = true,
}) {
  const {
    autoRefreshEnabled,
    toggleAutoRefresh,
    autoRefreshInterval,
    setAutoRefreshInterval,
    allowedIntervals,
    secondsLeft,
    triggerManualRefresh,
  } = useAutoRefresh();

  const [localSpin, setLocalSpin] = useState(false);
  const isDark = variant === 'dark';

  function handleManualClick() {
    setLocalSpin(true);
    setTimeout(() => setLocalSpin(false), 450);
    triggerManualRefresh();
    if (onManualRefresh) {
      onManualRefresh();
    }
  }

  const toggleClass = autoRefreshEnabled
    ? isDark
      ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
      : 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
    : isDark
    ? 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
    : 'border-slate-300 bg-slate-100 text-slate-600 hover:bg-slate-200';

  const selectClass = isDark
    ? 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700 focus:border-indigo-400'
    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 focus:border-indigo-500';

  const refreshBtnClass = isDark
    ? 'border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50';

  return (
    <div className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <button
        type="button"
        onClick={toggleAutoRefresh}
        aria-pressed={autoRefreshEnabled}
        title={
          autoRefreshEnabled
            ? `Auto-Refresh is ON (${autoRefreshInterval}s). Click to stop.`
            : 'Auto-Refresh is OFF. Click to start.'
        }
        className={`inline-flex items-center gap-1.5 rounded-full border ${
          compact ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1 text-xs'
        } font-semibold transition-colors whitespace-nowrap ${toggleClass}`}
      >
        <span
          className={`h-2 w-2 rounded-full shrink-0 ${
            autoRefreshEnabled
              ? isDark
                ? 'bg-emerald-400 animate-pulse'
                : 'bg-emerald-500 animate-pulse'
              : 'bg-rose-500'
          }`}
        />
        <span>{autoRefreshEnabled ? 'Auto-Refresh: ON' : 'Auto-Refresh: OFF'}</span>
        {autoRefreshEnabled && (
          <span
            className={`rounded-full px-1.5 py-0.2 text-[10px] font-mono font-bold ${
              isDark
                ? 'bg-emerald-500/25 text-emerald-100'
                : 'bg-emerald-200/80 text-emerald-900'
            }`}
          >
            {secondsLeft}s
          </span>
        )}
      </button>

      <select
        aria-label="Auto refresh interval"
        value={autoRefreshInterval}
        onChange={(e) => setAutoRefreshInterval(Number(e.target.value))}
        className={`rounded-lg border ${
          compact ? 'px-1.5 py-1 text-[11px]' : 'px-2 py-1 text-xs'
        } font-semibold focus:outline-none cursor-pointer ${selectClass}`}
      >
        {allowedIntervals.map((sec) => (
          <option key={sec} value={sec}>
            {sec}s
          </option>
        ))}
      </select>

      {showManualButton && (
        <button
          type="button"
          onClick={handleManualClick}
          disabled={refreshing}
          aria-label="Manual refresh"
          title="Refresh data now"
          className={`inline-flex items-center justify-center rounded-lg border p-1.5 transition-colors disabled:opacity-50 ${refreshBtnClass}`}
        >
          <svg
            className={`h-3.5 w-3.5 ${refreshing || localSpin ? 'animate-spin' : ''}`}
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
            />
          </svg>
        </button>
      )}
    </div>
  );
}
