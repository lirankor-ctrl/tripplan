// Exchange rates from Frankfurter (https://frankfurter.dev): free, no key,
// a blend of central-bank reference rates. One request fetches every rate
// against EUR; cross rates are derived locally. The request carries no
// amounts and no booking data — only the base currency.
//
// Rates are cached (localStorage) for 24 hours and shared by every trip.
// When the API fails, the last good rates are kept and marked stale; rates
// are never invented.

export const RATES_URL = 'https://api.frankfurter.dev/v2/rates?base=EUR';
export const RATES_SOURCE = 'Frankfurter';
const CACHE_KEY = 'tripplan.fx.v1';
export const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
export const REFRESH_THROTTLE_MS = 60 * 1000;
const TIMEOUT_MS = 8000;

export interface RateTable {
  base: 'EUR';
  rates: Record<string, number>;   // 1 EUR = rates[code] code; EUR itself = 1
  dates: Record<string, string>;   // effective date per code
  fetchedAt: number;               // ms epoch
  source: string;
}

export interface RatesResult {
  table: RateTable | null;
  stale: boolean;                  // the API failed; table is the last good copy
  error?: string;                  // Hebrew, for display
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
}

interface CacheRecord { table: RateTable | null; lastAttempt: number }

function parseRates(body: unknown, now: number): RateTable {
  if (!Array.isArray(body)) throw new Error('bad response');
  const rates: Record<string, number> = { EUR: 1 };
  const dates: Record<string, string> = {};
  let latest = '';
  for (const row of body as Array<Record<string, unknown>>) {
    const code = row.quote, rate = row.rate, date = row.date;
    if (typeof code !== 'string' || !/^[A-Z0-9]{3,5}$/.test(code)) continue;
    if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) continue;
    rates[code] = rate;
    if (typeof date === 'string') { dates[code] = date; if (date > latest) latest = date; }
  }
  if (Object.keys(rates).length < 10) throw new Error('too few rates');
  dates.EUR = latest;
  return { base: 'EUR', rates, dates, fetchedAt: now, source: RATES_SOURCE };
}

function failureMessage(e: unknown): string {
  const status = (e as { status?: number })?.status;
  if (status === 429) return 'שירות שערי המטבע עמוס כרגע';
  if ((e as Error)?.name === 'AbortError') return 'שירות שערי המטבע לא הגיב בזמן';
  return 'לא ניתן לטעון שערי מטבע כרגע';
}

export function createRateService(opts: RateServiceOptions = {}) {
  const now = opts.now ?? (() => Date.now());
  const storage = opts.storage === undefined
    ? (typeof window !== 'undefined' ? window.localStorage : null)
    : opts.storage;
  let memory: CacheRecord = { table: null, lastAttempt: 0 };
  let inFlight: Promise<RatesResult> | null = null;

  const read = (): CacheRecord => {
    if (memory.table || !storage) return memory;
    try {
      const raw = storage.getItem(CACHE_KEY);
      if (raw) memory = JSON.parse(raw) as CacheRecord;
    } catch { /* corrupt cache: ignore */ }
    return memory;
  };
  const write = (rec: CacheRecord) => {
    memory = rec;
    try { storage?.setItem(CACHE_KEY, JSON.stringify(rec)); } catch { /* storage full/blocked */ }
  };

  async function download(): Promise<RatesResult> {
    const prev = read();
    write({ ...prev, lastAttempt: now() });
    const doFetch = opts.fetchImpl ?? fetch;
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = setTimeout(() => ctrl?.abort(), opts.timeoutMs ?? TIMEOUT_MS);
    try {
      const res = await doFetch(RATES_URL, { signal: ctrl?.signal, headers: { Accept: 'application/json' } });
      if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
      const table = parseRates(await res.json(), now());
      write({ table, lastAttempt: now() });
      return { table, stale: false };
    } catch (e) {
      const table = read().table;
      return { table, stale: !!table, error: failureMessage(e) };
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    // Cached rates when fresh; otherwise one shared download.
    async getRates(): Promise<RatesResult> {
      const cached = read();
      if (cached.table && now() - cached.table.fetchedAt < CACHE_TTL_MS) return { table: cached.table, stale: false };
      // A failed attempt is not retried on every render: wait out the throttle.
      if (cached.lastAttempt && now() - cached.lastAttempt < REFRESH_THROTTLE_MS) {
        return { table: cached.table, stale: !!cached.table, error: cached.table ? undefined : 'לא ניתן לטעון שערי מטבע כרגע' };
      }
      inFlight ??= download().finally(() => { inFlight = null; });
      return inFlight;
    },
    // Manual refresh, at most once a minute.
    async refresh(): Promise<RatesResult> {
      const cached = read();
      if (cached.lastAttempt && now() - cached.lastAttempt < REFRESH_THROTTLE_MS) {
        return { table: cached.table, stale: false };
      }
      inFlight ??= download().finally(() => { inFlight = null; });
      return inFlight;
    },
    canRefresh(): boolean {
      const cached = read();
      return !cached.lastAttempt || now() - cached.lastAttempt >= REFRESH_THROTTLE_MS;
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
