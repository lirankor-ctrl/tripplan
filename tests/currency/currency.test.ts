// Multi-currency expenses: rate service (mocked API), conversion, rounding,
// and the expense rules carried through conversion.

import { describe, expect, it } from 'vitest';
import { convertAmount, type RateTable } from '@/lib/currency/rates';
import { convertParsed, convertTotal } from '@/lib/currency/convert';
import { DEFAULT_DISPLAY_CURRENCY, formatCurrency, roundMoney, toIsoCode } from '@/lib/currency/codes';
import { bookingExpense, parsePrice, type ParsedPrice } from '@/lib/expenses';
import { extractBookings } from '@/lib/smart-import/extract';
import { toBooking } from '@/lib/smart-import/toBooking';
import type { BookingDetails } from '@/lib/types';
import * as G from '../fixtures/gmail';

// Deterministic API response: 1 EUR = …
const MOCK_ROWS = Object.entries({
  USD: 1.08, ILS: 3.6, CHF: 0.94, GBP: 0.85, JPY: 160, THB: 38, VND: 27000, CAD: 1.5, AUD: 1.65, TRY: 37, CZK: 25,
}).map(([quote, rate]) => ({ date: '2026-12-09', base: 'EUR', quote, rate }));

const TABLE: RateTable = {
  base: 'EUR', source: 'Frankfurter', fetchedAt: 0,
  rates: { EUR: 1, ...Object.fromEntries(MOCK_ROWS.map(r => [r.quote, r.rate])) },
  dates: { EUR: '2026-12-09', ...Object.fromEntries(MOCK_ROWS.map(r => [r.quote, r.date])) },
};

describe('codes and formatting', () => {
  it('ILS is the default display currency; symbols map to ISO codes', () => {
    expect(DEFAULT_DISPLAY_CURRENCY).toBe('ILS');
    expect(['₪', '$', '€', '£', '¥', 'CHF', 'thb', null].map(toIsoCode)).toEqual(['ILS', 'USD', 'EUR', 'GBP', 'JPY', 'CHF', 'THB', 'ILS']);
  });

  it('rounds to the currency minor unit and formats consistently', () => {
    expect(roundMoney(1.005, 'USD')).toBe(1.01);
    expect(roundMoney(1234.5, 'JPY')).toBe(1235);
    expect(formatCurrency(41234.5, 'ILS')).toBe('₪41,234.50');
    expect(formatCurrency(1360.87, 'CHF')).toBe('CHF 1,360.87');
    expect(formatCurrency(11208, 'EUR')).toBe('€11,208');
    expect(formatCurrency(120000.4, 'JPY')).toBe('¥120,000');
  });

  it('prices in any ISO currency are recognised', () => {
    expect(parsePrice('LKR 5000')).toMatchObject({ amount: 5000, currency: 'LKR' });
    expect(parsePrice('2500000 VND')).toMatchObject({ amount: 2500000, currency: 'VND' });
    expect(parsePrice('ALL INCLUSIVE').currency).toBeNull();
  });
});

describe('conversion', () => {
  const p = (raw: string): ParsedPrice => parsePrice(raw);

  it('cross rates via EUR', () => {
    expect(convertAmount(100, 'EUR', 'ILS', TABLE)).toBeCloseTo(360, 10);
    expect(convertAmount(108, 'USD', 'EUR', TABLE)).toBeCloseTo(100, 10);
    expect(convertAmount(94, 'CHF', 'ILS', TABLE)).toBeCloseTo(360, 10);
    expect(convertAmount(5, 'ILS', 'ILS', null)).toBe(5);
    expect(convertAmount(5, 'XYZ', 'ILS', TABLE)).toBeNull();
  });

  it('several currencies into ₪, and into a selected currency', () => {
    const items = [p('€100'), p('$108'), p('CHF 94'), p('₪50'), p('150')];
    const ils = convertTotal(items, 'ILS', TABLE);
    expect(ils).toMatchObject({ total: 360 + 360 + 360 + 50 + 150, complete: true, missing: [] });
    expect(ils.rateDates).toEqual(['2026-12-09']);
    const usd = convertTotal(items, 'USD', TABLE);
    expect(usd.total).toBeCloseTo(108 * 3 + 200 / 3.6 * 1.08, 2);
  });

  it('unconvertible currencies are named and the total is marked incomplete — never dropped silently', () => {
    const r = convertTotal([p('€100'), p('LKR 5000')], 'ILS', TABLE);
    expect(r).toMatchObject({ total: 360, complete: false, missing: ['LKR'] });
    expect(r.originals).toEqual(expect.arrayContaining([{ code: 'LKR', total: 5000 }, { code: 'EUR', total: 100 }]));
    const offline = convertTotal([p('€100'), p('₪20')], 'ILS', null);
    expect(offline).toMatchObject({ total: 20, complete: false, missing: ['EUR'] });
  });

  it('line values are rounded to agorot and add up exactly to the total', () => {
    const items = [p('$10.01'), p('$10.01'), p('$10.01')];
    const lines = items.map(i => convertParsed(i, 'ILS', TABLE)!.converted!);
    expect(lines.every(v => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6)).toBe(true);
    expect(lines[0]).toBe(roundMoney(10.01 / 1.08 * 3.6, 'ILS'));
    expect(convertTotal(items, 'ILS', TABLE).total).toBe(roundMoney(lines.reduce((a, b) => a + b, 0), 'ILS'));
  });

  it('original amounts are preserved and never changed by conversion', () => {
    const item = p('CHF 1360.87');
    const before = JSON.stringify(item);
    const c = convertParsed(item, 'ILS', TABLE)!;
    expect(c).toMatchObject({ code: 'CHF', amount: 1360.87 });
    expect(c.converted).toBe(roundMoney(1360.87 / 0.94 * 3.6, 'ILS'));
    expect(JSON.stringify(item)).toBe(before);
  });

  it('category subtotals add up to the grand total', () => {
    const transport = [p('CHF 1360.87'), p('$1252.60')];
    const hotels = [p('€11208')];
    const sub = [convertTotal(transport, 'ILS', TABLE), convertTotal(hotels, 'ILS', TABLE)];
    const grand = convertTotal([...transport, ...hotels], 'ILS', TABLE);
    expect(roundMoney(sub[0].total + sub[1].total, 'ILS')).toBe(grand.total);
  });
});

describe('financial rules survive conversion (anonymized real e-mails)', () => {
  const expenseOf = (text: string) => extractBookings(text).candidates.map(c => {
    const b = toBooking(c.category, c.fields, { priceIncludedWith: c.priceIncludedWith, details: c.details }).booking;
    return bookingExpense(b.price as string | undefined, b.details as BookingDetails, 'confirmed');
  }).filter(Boolean).map(e => e!.parsed);

  it('hotel: mandatory visitor\'s tax included (€11,208), penalties excluded', () => {
    const [hotel] = expenseOf(G.GMAIL_SEEKDA_HOTEL);
    expect(hotel).toMatchObject({ amount: 11208, currency: '€' });
    expect(convertTotal([hotel], 'EUR', TABLE).total).toBe(11208);
    expect(convertTotal([hotel], 'ILS', TABLE).total).toBe(roundMoney(11208 * 3.6, 'ILS'));
  });

  it('car rental: the refundable CHF 500 deposit is not converted into the total', () => {
    const items = expenseOf(G.GMAIL_SIXT);
    expect(items).toHaveLength(1);
    expect(convertTotal(items, 'CHF', TABLE).total).toBe(1360.87);
  });

  it('round-trip flight counted once; points and the EMD are not money', () => {
    const items = expenseOf(G.GMAIL_ELAL);
    expect(items).toHaveLength(1);
    expect(convertTotal(items, 'USD', TABLE)).toMatchObject({ total: 1252.6, complete: true });
  });

  it('the whole ski trip in ₪', () => {
    const all = [...expenseOf(G.GMAIL_SIXT), ...expenseOf(G.GMAIL_SEEKDA_HOTEL), ...expenseOf(G.GMAIL_ELAL)];
    const r = convertTotal(all, 'ILS', TABLE);
    const expected = roundMoney(1360.87 / 0.94 * 3.6, 'ILS') + roundMoney(11208 * 3.6, 'ILS') + roundMoney(1252.6 / 1.08 * 3.6, 'ILS');
    expect(r.total).toBe(roundMoney(expected, 'ILS'));
    expect(r.originals.map(o => o.code).sort()).toEqual(['CHF', 'EUR', 'USD']);
  });
});
