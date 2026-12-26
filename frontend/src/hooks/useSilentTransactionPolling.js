import { useEffect, useState } from 'react';

/**
 * Silently polls a fetch callback on a fixed interval without triggering
 * full-table loading spinners or resetting filters/pagination.
 */
export function useSilentTransactionPolling({
  fetchSilent,
  hasPendingRows = false,
  alwaysPoll = false,
  intervalMs = 6000,
}) {
  const [livePollingEnabled, setLivePollingEnabled] = useState(true);
  const [lastSyncedAt, setLastSyncedAt] = useState(null);

  const shouldPoll = Boolean(livePollingEnabled && (alwaysPoll || hasPendingRows));

  useEffect(() => {
    if (!shouldPoll) return undefined;

    let cancelled = false;

    const runPoll = async () => {
      if (cancelled) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      try {
        await fetchSilent();
        if (!cancelled) {
          setLastSyncedAt(new Date());
        }
      } catch {
        // Ignore silent background poll failures
      }
    };

    const timerId = window.setInterval(runPoll, intervalMs);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        runPoll();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      cancelled = true;
      window.clearInterval(timerId);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [shouldPoll, fetchSilent, intervalMs]);

  return {
    livePollingEnabled,
    setLivePollingEnabled,
    isActivelyPolling: shouldPoll,
    lastSyncedAt,
  };
}
