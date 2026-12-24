import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from './AuthContext';

const ENABLED_STORAGE_KEY = 'autoRefreshEnabled';
const INTERVAL_STORAGE_KEY = 'autoRefreshInterval';
const ALLOWED_INTERVALS = [10, 15, 30, 60];

const AutoRefreshContext = createContext(null);

function readInitialEnabled() {
  try {
    const raw = localStorage.getItem(ENABLED_STORAGE_KEY);
    if (raw === 'false') return false;
    if (raw === 'true') return true;
  } catch {
    // Ignore storage read errors
  }
  return true;
}

function readInitialInterval() {
  try {
    const parsed = Number(localStorage.getItem(INTERVAL_STORAGE_KEY));
    if (ALLOWED_INTERVALS.includes(parsed)) return parsed;
  } catch {
    // Ignore storage read errors
  }
  return 30;
}

export function AutoRefreshProvider({ children }) {
  const { user } = useAuth();
  const [autoRefreshEnabled, setAutoRefreshEnabled] = useState(readInitialEnabled);
  const [autoRefreshInterval, setAutoRefreshIntervalState] = useState(readInitialInterval);
  const [secondsLeft, setSecondsLeft] = useState(() => readInitialInterval());
  const [refreshEvent, setRefreshEvent] = useState({ tick: 0, manual: false });
  const secondsLeftRef = useRef(secondsLeft);

  useEffect(() => {
    try {
      localStorage.setItem(ENABLED_STORAGE_KEY, String(autoRefreshEnabled));
    } catch {
      // Ignore storage write errors
    }
  }, [autoRefreshEnabled]);

  useEffect(() => {
    try {
      localStorage.setItem(INTERVAL_STORAGE_KEY, String(autoRefreshInterval));
    } catch {
      // Ignore storage write errors
    }
  }, [autoRefreshInterval]);

  useEffect(() => {
    secondsLeftRef.current = autoRefreshInterval;
    setSecondsLeft(autoRefreshInterval);

    if (!autoRefreshEnabled || !user) {
      return undefined;
    }

    const timerId = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      if (secondsLeftRef.current <= 1) {
        secondsLeftRef.current = autoRefreshInterval;
        setSecondsLeft(autoRefreshInterval);
        setRefreshEvent((prev) => ({ tick: prev.tick + 1, manual: false }));
      } else {
        secondsLeftRef.current -= 1;
        setSecondsLeft(secondsLeftRef.current);
      }
    }, 1000);

    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        secondsLeftRef.current = autoRefreshInterval;
        setSecondsLeft(autoRefreshInterval);
        setRefreshEvent((prev) => ({ tick: prev.tick + 1, manual: false }));
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    return () => {
      clearInterval(timerId);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    };
  }, [autoRefreshEnabled, autoRefreshInterval, user]);

  const setAutoRefreshInterval = useCallback((nextValue) => {
    const parsed = Number(nextValue);
    if (ALLOWED_INTERVALS.includes(parsed)) {
      setAutoRefreshIntervalState(parsed);
    }
  }, []);

  const toggleAutoRefresh = useCallback(() => {
    setAutoRefreshEnabled((prev) => !prev);
  }, []);

  const triggerManualRefresh = useCallback(() => {
    secondsLeftRef.current = autoRefreshInterval;
    setSecondsLeft(autoRefreshInterval);
    setRefreshEvent((prev) => ({ tick: prev.tick + 1, manual: true }));
  }, [autoRefreshInterval]);

  const value = useMemo(
    () => ({
      autoRefreshEnabled,
      setAutoRefreshEnabled,
      toggleAutoRefresh,
      autoRefreshInterval,
      setAutoRefreshInterval,
      allowedIntervals: ALLOWED_INTERVALS,
      secondsLeft,
      refreshTick: refreshEvent.tick,
      refreshEvent,
      triggerManualRefresh,
    }),
    [
      autoRefreshEnabled,
      toggleAutoRefresh,
      autoRefreshInterval,
      setAutoRefreshInterval,
      secondsLeft,
      refreshEvent,
      triggerManualRefresh,
    ]
  );

  return <AutoRefreshContext.Provider value={value}>{children}</AutoRefreshContext.Provider>;
}

export function useAutoRefresh() {
  const ctx = useContext(AutoRefreshContext);
  if (!ctx) {
    throw new Error('useAutoRefresh must be used within AutoRefreshProvider');
  }
  return ctx;
}
