// LIVE integration test against the real Frankfurter API. Skipped by default
// (keeps the suite deterministic and offline); run with:
//   LIVE_FX=1 npx vitest run tests/currency/frankfurter.live.test.ts

import { describe, expect, it } from 'vitest';
import { createRateService, convertAmount } from '@/lib/currency/rates';

describe.skipIf(!process.env.LIVE_FX)('Frankfurter v2 (live)', () => {
  it('returns current rates for common travel currencies, with dates', async () => {
    const service = createRateService({ storage: null });
    const r = await service.getRates();
    expect(r.error).toBeUndefined();
    const t = r.table!;
    for (const code of ['ILS', 'USD', 'EUR', 'CHF', 'GBP', 'JPY', 'THB', 'VND', 'CAD', 'AUD', 'TRY', 'CZK', 'HUF', 'PLN', 'AED', 'EGP', 'GEL']) {
      expect(t.rates[code], code).toBeGreaterThan(0);
    }
    const latest = t.dates.EUR;
    expect(Date.now() - Date.parse(latest)).toBeLessThan(10 * 24 * 3600 * 1000);
    const usdIls = convertAmount(1, 'USD', 'ILS', t)!;
    console.log('LIVE', { rates: Object.keys(t.rates).length, latest, usdIls, eurIls: convertAmount(1, 'EUR', 'ILS', t), chfIls: convertAmount(1, 'CHF', 'ILS', t) });
    expect(usdIls).toBeGreaterThan(2);
    expect(usdIls).toBeLessThan(6);
  }, 20_000);
});
