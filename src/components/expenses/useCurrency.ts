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
export function useExchangeRates() {
  const [state, setState] = useState<RatesResult & { loading: boolean }>({ table: null, stale: false, loading: true });

  useEffect(() => {
    let alive = true;
    rateService().getRates().then(r => { if (alive) setState({ ...r, loading: false }); });
    return () => { alive = false; };
  }, []);

  const refresh = useCallback(async () => {
    setState(s => ({ ...s, loading: true }));
    const r = await rateService().refresh();
    setState({ ...r, loading: false });
  }, []);

  return { ...state, refresh, canRefresh: () => rateService().canRefresh() };
}
