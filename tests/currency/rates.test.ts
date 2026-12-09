// Exchange-rate service (client) and the /api/exchange-rates route, with a
// mocked network. Covers the browser bug where React's double-run effect got
// "no rates" while the first request was still in flight.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { API_ROUTE, CACHE_TTL_MS, FRANKFURTER_URL, createRateService, type RateServiceOptions } from '@/lib/currency/rates';
import { convertTotal } from '@/lib/currency/convert';
import { parsePrice } from '@/lib/expenses';
import { totalState } from '@/components/expenses/ExpensesSummaryCard';

const MOCK_ROWS = Object.entries({
  USD: 1.08, ILS: 3.6, CHF: 0.94, GBP: 0.85, JPY: 160, THB: 38, VND: 27000, CAD: 1.5, AUD: 1.65, TRY: 37, CZK: 25,
}).map(([quote, rate]) => ({ date: '2026-12-09', base: 'EUR', quote, rate }));

const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as Response;
const routeBody = (fetchedAt: number) => ({
  table: { base: 'EUR', source: 'Frankfurter', fetchedAt, rates: { EUR: 1, ...Object.fromEntries(MOCK_ROWS.map(r => [r.quote, r.rate])) }, dates: { EUR: '2026-12-09' } },
  stale: false,
});

function memoryStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
}

type Handler = (url: string) => Promise<Response>;
function setup(handler: Handler, extra: Partial<RateServiceOptions> = {}) {
  let t = Date.UTC(2026, 11, 9, 8);
  const fetchImpl = vi.fn((url: string, init?: RequestInit) => {
    void init;
    return handler(url);
  });
  const storage = memoryStorage();
  const sleep = vi.fn(async () => {});
  const service = createRateService({
    fetchImpl: fetchImpl as unknown as typeof fetch, storage, now: () => t, sleep, timeoutMs: 50, sources: ['route', 'direct'], ...extra,
  });
  return { service, fetchImpl, storage, sleep, advance: (ms: number) => { t += ms; }, now: () => t };
}

describe('rate service', () => {
  it('REGRESSION: a second request while the first is in flight gets the same rates (React StrictMode)', async () => {
    const { service, fetchImpl, now } = setup(async () => { await new Promise(r => setTimeout(r, 10)); return json(routeBody(now())); });
    const first = service.getRates();      // effect #1 (discarded by React)
    const second = await service.getRates();   // effect #2 (kept)
    expect(second.table?.rates.CHF).toBe(0.94);
    expect(second.error).toBeUndefined();
    expect((await first).table).toBe(second.table);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('uses our own route first (same origin) and caches for 24 hours', async () => {
    const { service, fetchImpl, advance, now } = setup(async () => json(routeBody(now())));
    await service.getRates();
    expect(fetchImpl.mock.calls[0][0]).toBe(API_ROUTE);
    advance(CACHE_TTL_MS - 1000);
    await service.getRates();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    advance(2000);
    await service.getRates();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('only the base currency is ever sent — no amounts or booking data', async () => {
    const { service, fetchImpl } = setup(async url => (url === API_ROUTE ? json({}, 502) : json(MOCK_ROWS)));
    await service.getRates();
    const urls = fetchImpl.mock.calls.map(c => c[0]);
    expect(new Set(urls)).toEqual(new Set([API_ROUTE, FRANKFURTER_URL]));
    expect(FRANKFURTER_URL).toBe('https://api.frankfurter.dev/v2/rates?base=EUR');
  });

  it('falls back to Frankfurter directly when the route is unavailable', async () => {
    const { service } = setup(async url => (url === API_ROUTE ? json({ table: null }, 502) : json(MOCK_ROWS)));
    const r = await service.getRates();
    expect(r).toMatchObject({ stale: false });
    expect(r.table?.rates.USD).toBe(1.08);
  });

  it('retries temporary failures (5xx, 429, network) a limited number of times', async () => {
    let calls = 0;
    const { service, sleep } = setup(async url => {
      if (url === API_ROUTE) return json({}, 503);
      calls++;
      if (calls === 1) throw new TypeError('Failed to fetch');
      if (calls === 2) return json({}, 429);
      return json(MOCK_ROWS);
    });
    expect((await service.getRates()).table?.rates.ILS).toBe(3.6);
    expect(calls).toBe(3);
    expect(sleep).toHaveBeenCalled();
  });

  it('does not retry permanent errors forever, and reports an actionable message', async () => {
    const { service, fetchImpl } = setup(async () => { throw new TypeError('Failed to fetch'); });
    const r = await service.getRates();
    expect(r.table).toBeNull();
    expect(r.error).toMatch(/בדקו את החיבור/);
    expect(fetchImpl.mock.calls.length).toBeLessThanOrEqual(5);   // route 1+1, direct 1+2
  });

  it('API failure keeps the last good rates and marks them stale; the cache survives a reload', async () => {
    let up = true;
    const env = setup(async () => (up ? json(routeBody(env.now())) : json({}, 500)));
    await env.service.getRates();
    up = false;
    env.advance(CACHE_TTL_MS + 1);
    const r = await env.service.getRates();
    expect(r).toMatchObject({ stale: true });
    expect(r.table?.rates.USD).toBe(1.08);

    const reloaded = createRateService({ storage: env.storage, fetchImpl: (async () => json({}, 500)) as unknown as typeof fetch, now: env.now, sleep: async () => {}, sources: ['route'] });
    expect((await reloaded.getRates()).table?.rates.CHF).toBe(0.94);
  });

  it('never invents rates from malformed responses', async () => {
    const bad = setup(async url => (url === API_ROUTE ? json({ table: { rates: { USD: -1 } } }) : json({ message: 'oops' })));
    expect((await bad.service.getRates()).table).toBeNull();
  });

  it('manual refresh works, then is throttled; after a failure it is available again quickly', async () => {
    let up = true;
    const env = setup(async () => (up ? json(routeBody(env.now())) : json({}, 500)));
    await env.service.getRates();
    expect(env.service.canRefresh()).toBe(false);
    expect(env.service.refreshAvailableIn()).toBe(60_000);
    env.advance(60_000);
    expect(env.service.canRefresh()).toBe(true);
    await env.service.refresh();
    expect(env.fetchImpl.mock.calls.at(-1)?.[0]).toBe(`${API_ROUTE}?refresh=1`);

    up = false;
    env.advance(60_000);
    const failed = await env.service.refresh();
    expect(failed.stale).toBe(true);
    expect(env.service.canRefresh()).toBe(false);
    env.advance(5_000);
    expect(env.service.canRefresh()).toBe(true);
  });
});

describe('summary states — never a misleading ₪0', () => {
  const items = [parsePrice('CHF 1360.87'), parsePrice('€11208'), parsePrice('$1252.60')];
  it('loading → spinner, unavailable → message, rates → total', () => {
    const none = convertTotal(items, 'ILS', null);
    expect(none.total).toBe(0);
    expect(totalState(none, null, true)).toBe('loading');
    expect(totalState(none, null, false)).toBe('unavailable');
    const table = { base: 'EUR' as const, source: 'x', fetchedAt: 0, dates: {}, rates: { EUR: 1, ILS: 3.6, CHF: 0.94, USD: 1.08 } };
    const ok = convertTotal(items, 'ILS', table);
    expect(totalState(ok, table, false)).toBe('total');
    expect(ok.total).toBeCloseTo(1360.87 / 0.94 * 3.6 + 11208 * 3.6 + 1252.6 / 1.08 * 3.6, 1);
    const partial = convertTotal([...items, parsePrice('LKR 5000')], 'ILS', table);
    expect(totalState(partial, table, false)).toBe('partial');
  });

  it('all-₪ trips show their total even without rates', () => {
    const ils = convertTotal([parsePrice('₪100'), parsePrice('250')], 'ILS', null);
    expect(totalState(ils, null, true)).toBe('total');
    expect(ils.total).toBe(350);
  });
});

describe('/api/exchange-rates route', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

  it('fetches Frankfurter once, serves from memory, re-fetches on ?refresh=1 at most once a minute, and keeps the last rates on failure', async () => {
    let up = true;
    const upstream = vi.fn(async () => (up ? json(MOCK_ROWS) : json({}, 503)));
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('@/app/api/exchange-rates/route');
    const get = async (q = '') => { const r = await GET(new Request(`http://localhost/api/exchange-rates${q}`)); return { status: r.status, body: await r.json() }; };

    const a = await get();
    expect(a.status).toBe(200);
    expect(a.body.table.rates.CHF).toBe(0.94);
    await get();
    expect(upstream).toHaveBeenCalledTimes(1);
    expect((upstream.mock.calls[0] as unknown[])[0]).toBe(FRANKFURTER_URL);
    await get('?refresh=1');   // too soon: served from memory
    expect(upstream).toHaveBeenCalledTimes(1);

    vi.useFakeTimers({ now: Date.now() + 61_000, toFake: ['Date'] });
    up = false;
    const stale = await get('?refresh=1');
    vi.useRealTimers();
    expect(stale.status).toBe(200);
    expect(stale.body).toMatchObject({ stale: true });
    expect(stale.body.table.rates.USD).toBe(1.08);
  });

  it('returns 502 with no rates when Frankfurter is down and nothing is cached', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({}, 503)));
    const { GET } = await import('@/app/api/exchange-rates/route');
    const r = await GET(new Request('http://localhost/api/exchange-rates'));
    expect(r.status).toBe(502);
    expect((await r.json()).table).toBeNull();
  }, 20_000);
});
