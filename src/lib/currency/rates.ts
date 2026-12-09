// Client-side exchange rates. Source order:
//   1. our own route /api/exchange-rates (same origin; server caches Frankfurter)
//   2. Frankfurter directly (fallback, e.g. when running without the server)
// Rates are cached in localStorage for 24 hours and shared by every trip.
// Temporary failures are retried a few times; when everything fails the last
// good rates are kept (marked stale). Rates are never invented.

import {
  FRANKFURTER_URL, RATES_SOURCE, fetchJson, parseFrankfurter, validateTable, RatesError, type RateTable,
} from './frankfurter';

export { RATES_SOURCE, FRANKFURTER_URL, type RateTable };
export const API_ROUTE = '/api/exchange-rates';
const CACHE_KEY = 'tripplan.fx.v2';
export const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
export const REFRESH_THROTTLE_MS = 60 * 1000;      // after a successful fetch
export const FAILURE_COOLDOWN_MS = 15 * 1000;      // after a failed one

export interface RatesResult {
  table: RateTable | null;
  stale: boolean;                  // the latest attempt failed; table is the last good copy
  error?: string;                  // Hebrew, actionable
}

interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface RateServiceOptions {
  fetchImpl?: typeof fetch;
  storage?: KeyValueStore | null;
  now?: () => number;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  sources?: Array<'route' | 'direct'>;
}

interface State { table: RateTable | null; lastSuccess: number; lastFailure: number; error?: string }

function message(e: unknown): string {
  const status = e instanceof RatesError ? e.status : undefined;
  if (status === 429) return 'שירות שערי המטבע עמוס כרגע. נסו לרענן בעוד דקה.';
  if (e instanceof RatesError && e.message === 'timeout') return 'שירות שערי המטבע לא הגיב בזמן. בדקו את החיבור ונסו לרענן.';
  if (e instanceof RatesError && e.message === 'network error') return 'אין חיבור לשירות שערי המטבע. בדקו את החיבור לאינטרנט ונסו לרענן.';
  return 'לא ניתן לטעון שערי מטבע כרגע. נסו לרענן בעוד מספר דקות.';
}

export function createRateService(opts: RateServiceOptions = {}) {
  const now = opts.now ?? (() => Date.now());
  const storage = opts.storage === undefined
    ? (typeof window !== 'undefined' ? window.localStorage : null)
    : opts.storage;
  const sources = opts.sources ?? (typeof window !== 'undefined' ? ['route', 'direct'] : ['direct']);
  let state: State | null = null;
  let inFlight: Promise<RatesResult> | null = null;

  const read = (): State => {
    if (state) return state;
    state = { table: null, lastSuccess: 0, lastFailure: 0 };
    try {
      const raw = storage?.getItem(CACHE_KEY);
      const table = raw ? validateTable(JSON.parse(raw)) : null;
      if (table) state = { table, lastSuccess: table.fetchedAt, lastFailure: 0 };
    } catch { /* corrupt cache: ignore */ }
    return state;
  };
  const save = (table: RateTable) => {
    state = { table, lastSuccess: now(), lastFailure: 0 };
    try { storage?.setItem(CACHE_KEY, JSON.stringify(table)); } catch { /* storage full/blocked */ }
  };

  async function fromSource(source: 'route' | 'direct', force: boolean): Promise<RateTable> {
    const common = { fetchImpl: opts.fetchImpl, timeoutMs: opts.timeoutMs ?? 10000, sleep: opts.sleep };
    if (source === 'route') {
      const body = await fetchJson(`${API_ROUTE}${force ? '?refresh=1' : ''}`, { ...common, retries: 1, init: { cache: 'no-store', credentials: 'same-origin' } }) as { table?: unknown };
      const table = validateTable(body?.table);
      if (!table) throw new RatesError('route returned no rates', undefined, false);
      return table;
    }
    return parseFrankfurter(await fetchJson(FRANKFURTER_URL, { ...common, retries: 2 }), now());
  }

  function download(force: boolean): Promise<RatesResult> {
    inFlight ??= (async (): Promise<RatesResult> => {
      let lastError: unknown;
      for (const source of sources) {
        try {
          const table = await fromSource(source, force);
          save({ ...table, fetchedAt: table.fetchedAt || now() });
          return { table: read().table, stale: false };
        } catch (e) {
          lastError = e;
        }
      }
      const s = read();
      state = { ...s, lastFailure: now(), error: message(lastError) };
      return { table: s.table, stale: !!s.table, error: state.error };
    })().finally(() => { inFlight = null; });
    return inFlight;
  }

  return {
    // Fresh cached rates, the download already running, or a new one.
    getRates(): Promise<RatesResult> {
      if (inFlight) return inFlight;
      const s = read();
      if (s.table && now() - s.table.fetchedAt < CACHE_TTL_MS) return Promise.resolve({ table: s.table, stale: false });
      // Right after a failure, don't hammer the API on every render.
      if (s.lastFailure && now() - s.lastFailure < FAILURE_COOLDOWN_MS) {
        return Promise.resolve({ table: s.table, stale: !!s.table, error: s.error });
      }
      return download(false);
    },
    // Manual refresh: once a minute after success, sooner after a failure.
    refresh(): Promise<RatesResult> {
      if (inFlight) return inFlight;
      if (!this.canRefresh()) {
        const s = read();
        return Promise.resolve({ table: s.table, stale: false });
      }
      return download(true);
    },
    canRefresh(): boolean {
      if (inFlight) return false;
      const s = read();
      if (s.lastFailure > s.lastSuccess) return now() - s.lastFailure >= FAILURE_COOLDOWN_MS / 3;
      return !s.lastSuccess || now() - s.lastSuccess >= REFRESH_THROTTLE_MS;
    },
    // When the refresh button becomes available again (ms from now; 0 = now).
    refreshAvailableIn(): number {
      if (this.canRefresh()) return 0;
      const s = read();
      const until = s.lastFailure > s.lastSuccess ? s.lastFailure + FAILURE_COOLDOWN_MS / 3 : s.lastSuccess + REFRESH_THROTTLE_MS;
      return Math.max(0, until - now());
    },
    cached(): RateTable | null {
      return read().table;
    },
  };
}

export type RateService = ReturnType<typeof createRateService>;

let shared: RateService | null = null;
export function rateService(): RateService {
  shared ??= createRateService();
  return shared;
}

// amount in `from` → `to`; null when either currency has no rate.
export function convertAmount(amount: number, from: string, to: string, table: RateTable | null): number | null {
  if (from === to) return amount;
  const a = table?.rates[from], b = table?.rates[to];
  if (!a || !b) return null;
  return (amount / a) * b;
}
