'use client';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { DEFAULT_DISPLAY_CURRENCY } from '@/lib/currency/codes';
import { rateService, type RatesResult } from '@/lib/currency/rates';

const PREF_KEY = 'tripplan.displayCurrency';
const listeners = new Set<() => void>();

function readPref(): string {
  try {
    const v = window.localStorage.getItem(PREF_KEY);
    return v && /^[A-Z]{3}$/.test(v) ? v : DEFAULT_DISPLAY_CURRENCY;
  } catch {
    return DEFAULT_DISPLAY_CURRENCY;
  }
}

// The display currency, remembered on this device (default ₪).
export function useDisplayCurrency(): [string, (code: string) => void] {
  const value = useSyncExternalStore(
    cb => { listeners.add(cb); return () => listeners.delete(cb); },
    readPref,
    () => DEFAULT_DISPLAY_CURRENCY,
  );
  const set = useCallback((code: string) => {
    try { window.localStorage.setItem(PREF_KEY, code); } catch { /* private mode */ }
    listeners.forEach(l => l());
  }, []);
  return [value, set];
}

// Exchange rates: cached for 24h, one shared request, manual refresh.
// Every caller (including React's double-run effects in development) shares
// the service's single in-flight request, so whichever effect survives gets
// the result.
export function useExchangeRates() {
  const [state, setState] = useState<RatesResult & { loading: boolean }>({ table: null, stale: false, loading: true });
  const [canRefresh, setCanRefresh] = useState(false);

  // Re-enable the refresh button when its throttle window ends.
  const settle = useCallback((r: RatesResult) => {
    setState({ ...r, loading: false });
    const wait = rateService().refreshAvailableIn();
    setCanRefresh(wait === 0);
    if (wait > 0) setTimeout(() => setCanRefresh(rateService().canRefresh()), wait + 50);
  }, []);

  useEffect(() => {
    let alive = true;
    rateService().getRates().then(r => { if (alive) settle(r); });
    return () => { alive = false; };
  }, [settle]);

  const refresh = useCallback(async () => {
    setCanRefresh(false);
    setState(s => ({ ...s, loading: true }));
    settle(await rateService().refresh());
  }, [settle]);

  return { ...state, refresh, canRefresh };
}
