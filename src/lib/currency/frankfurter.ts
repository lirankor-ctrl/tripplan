// Frankfurter v2 (https://frankfurter.dev): free, no key, a blend of
// central-bank reference rates. Shared by the server route and the client
// fallback. One request returns every rate against EUR; the request carries
// only the base currency — never amounts or booking data.

export const FRANKFURTER_URL = 'https://api.frankfurter.dev/v2/rates?base=EUR';
export const RATES_SOURCE = 'Frankfurter';

export interface RateTable {
  base: 'EUR';
  rates: Record<string, number>;   // 1 EUR = rates[code] code; EUR itself = 1
  dates: Record<string, string>;   // effective date per code
  fetchedAt: number;               // ms epoch
  source: string;
}

export class RatesError extends Error {
  constructor(message: string, readonly status?: number, readonly temporary = true) {
    super(message);
  }
}

const MIN_RATES = 10;

// Frankfurter's array: [{ date, base, quote, rate }, …]
export function parseFrankfurter(body: unknown, now: number): RateTable {
  if (!Array.isArray(body)) throw new RatesError('unexpected response format', undefined, false);
  const rates: Record<string, number> = { EUR: 1 };
  const dates: Record<string, string> = {};
  let latest = '';
  for (const row of body as Array<Record<string, unknown>>) {
    const code = row?.quote, rate = row?.rate, date = row?.date;
    if (typeof code !== 'string' || !/^[A-Z0-9]{3,5}$/.test(code)) continue;
    if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) continue;
    rates[code] = rate;
    if (typeof date === 'string') { dates[code] = date; if (date > latest) latest = date; }
  }
  if (Object.keys(rates).length < MIN_RATES) throw new RatesError('too few rates in response', undefined, false);
  dates.EUR = latest;
  return { base: 'EUR', rates, dates, fetchedAt: now, source: RATES_SOURCE };
}

// A RateTable as served by our own route (or read back from the cache).
export function validateTable(v: unknown): RateTable | null {
  const t = v as RateTable | null;
  if (!t || typeof t !== 'object' || !t.rates || typeof t.rates !== 'object' || typeof t.fetchedAt !== 'number') return null;
  const entries = Object.entries(t.rates);
  if (entries.length < MIN_RATES || t.rates.EUR !== 1) return null;
  if (!entries.every(([, r]) => typeof r === 'number' && Number.isFinite(r) && r > 0)) return null;
  return { base: 'EUR', rates: t.rates, dates: t.dates ?? {}, fetchedAt: t.fetchedAt, source: t.source || RATES_SOURCE };
}

export interface FetchJsonOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  retries?: number;                       // extra attempts after the first
  sleep?: (ms: number) => Promise<void>;
  init?: RequestInit;
}

const defaultSleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

// GET JSON with a timeout and limited retries for temporary failures
// (network errors, timeouts, 429 and 5xx). Other errors fail at once.
export async function fetchJson(url: string, o: FetchJsonOptions = {}): Promise<unknown> {
  const doFetch = o.fetchImpl ?? fetch;
  const retries = o.retries ?? 2;
  const sleep = o.sleep ?? defaultSleep;
  let last: RatesError = new RatesError('unknown');
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt) await sleep(400 * 3 ** (attempt - 1));   // 400ms, 1.2s
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), o.timeoutMs ?? 8000);
    try {
      const res = await doFetch(url, { ...o.init, signal: ctrl.signal, headers: { Accept: 'application/json', ...(o.init?.headers ?? {}) } });
      if (!res.ok) {
        const temporary = res.status === 429 || res.status >= 500;
        last = new RatesError(`HTTP ${res.status}`, res.status, temporary);
        if (!temporary) throw last;
        continue;
      }
      return await res.json();
    } catch (e) {
      if (e instanceof RatesError && !e.temporary) throw e;
      if (e instanceof RatesError) { last = e; continue; }
      last = new RatesError((e as Error)?.name === 'AbortError' ? 'timeout' : 'network error');
    } finally {
      clearTimeout(timer);
    }
  }
  throw last;
}
