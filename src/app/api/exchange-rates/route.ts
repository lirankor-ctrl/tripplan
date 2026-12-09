// Exchange rates for the Expenses page, fetched server-side from Frankfurter
// and cached in memory, so the browser only talks to our own origin (no
// CORS, CSP or privacy-extension surprises). Behind the app's login (proxy).
//   GET /api/exchange-rates            cached rates (refreshed every 6h)
//   GET /api/exchange-rates?refresh=1  re-fetch (at most once a minute)

import { FRANKFURTER_URL, fetchJson, parseFrankfurter, RatesError, type RateTable } from '@/lib/currency/frankfurter';

export const dynamic = 'force-dynamic';

const SERVER_TTL_MS = 6 * 60 * 60 * 1000;
const FORCE_MIN_INTERVAL_MS = 60 * 1000;

let cache: RateTable | null = null;
let inFlight: Promise<RateTable> | null = null;

function load(): Promise<RateTable> {
  inFlight ??= fetchJson(FRANKFURTER_URL, { timeoutMs: 8000, retries: 2, init: { cache: 'no-store' } })
    .then(body => (cache = parseFrankfurter(body, Date.now())))
    .finally(() => { inFlight = null; });
  return inFlight;
}

export async function GET(request: Request) {
  const force = new URL(request.url).searchParams.get('refresh') === '1';
  const age = cache ? Date.now() - cache.fetchedAt : Infinity;
  const wanted = force ? age > FORCE_MIN_INTERVAL_MS : age > SERVER_TTL_MS;
  const headers = { 'Cache-Control': 'private, max-age=300' };

  if (!wanted && cache) return Response.json({ table: cache, stale: false }, { headers });
  try {
    return Response.json({ table: await load(), stale: false }, { headers });
  } catch (e) {
    const reason = e instanceof RatesError ? e.message : 'error';
    console.error('[exchange-rates] Frankfurter failed:', reason);
    if (cache) return Response.json({ table: cache, stale: true, error: reason }, { headers });
    return Response.json({ table: null, error: reason }, { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }
}
