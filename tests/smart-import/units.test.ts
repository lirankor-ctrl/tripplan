import { describe, expect, it } from 'vitest';
import { detectNumericOrder, findDates, findTimes } from '@/lib/smart-import/dates';
import { findAmounts, parseAmountNumber, summarizePayment } from '@/lib/smart-import/money';
import { bookingExpense, displayPrice, parsePrice, sumByCurrency } from '@/lib/expenses';
import { hideExactDuplicates } from '@/lib/dedupe';

describe('dates', () => {
  it('parses English, Hebrew, ISO and airline formats', () => {
    const iso = (t: string) => findDates(t, 'DMY')[0]?.iso;
    expect(iso('Wed, 10 Mar 2027')).toBe('2027-03-10');
    expect(iso('March 12, 2027')).toBe('2027-03-12');
    expect(iso('12 במרץ 2027')).toBe('2027-03-12');
    expect(iso('2027-08-03')).toBe('2027-08-03');
    expect(iso('10MAR27')).toBe('2027-03-10');
    expect(iso('14.03.2027')).toBe('2027-03-14');
  });

  it('learns day/month order from an unambiguous date in the same text', () => {
    expect(detectNumericOrder('04/25/2027 and 03/04/2027', false)).toBe('MDY');
    expect(detectNumericOrder('25/04/2027 and 03/04/2027', false)).toBe('DMY');
    expect(detectNumericOrder('03/04/2027', false)).toBeNull();
    expect(detectNumericOrder('03/04/2027', true)).toBe('DMY');
    expect(findDates('03/04/2027', null)[0].ambiguous).toBe(true);
  });

  it('rejects impossible dates', () => {
    expect(findDates('31/02/2027', 'DMY')).toHaveLength(0);
  });
});

describe('times', () => {
  it('handles 24h, am/pm, +1 and ignores durations', () => {
    expect(findTimes('8:30 PM')[0].hhmm).toBe('20:30');
    expect(findTimes('12:15 am')[0].hhmm).toBe('00:15');
    expect(findTimes('Arrives 05:20 (+1)')[0]).toMatchObject({ hhmm: '05:20', nextDay: 1 });
    expect(findTimes('Duration 3h40m')).toHaveLength(0);
    expect(findTimes('בשעה 20.30')[0].hhmm).toBe('20:30');
    expect(findTimes('Total €12.50')).toHaveLength(0);
  });
});

describe('money', () => {
  it('parses international number formats', () => {
    expect(parseAmountNumber('1,234.56')).toBe(1234.56);
    expect(parseAmountNumber('1.234,56')).toBe(1234.56);
    expect(parseAmountNumber('79,80')).toBe(79.8);
    expect(parseAmountNumber('1.234')).toBe(1234);
    expect(parseAmountNumber('1 234')).toBe(1234);
  });

  it('ignores approximate conversions', () => {
    const hits = findAmounts('Total: €450.00 (approx. ₪1,800)');
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ amount: 450, currency: '€', kind: 'total' });
  });

  it('does not assume a confirmed booking is paid', () => {
    expect(summarizePayment('Booking confirmed\nTotal: €300').status).toBeUndefined();
  });

  it('flags several different totals', () => {
    expect(summarizePayment('Total: €300\nTotal: €450').uncertain).toBe('price_unclear');
  });
});

describe('expenses (existing module)', () => {
  it('understands ISO codes and Hebrew currency words', () => {
    expect(parsePrice('120 EUR').currency).toBe('€');
    expect(parsePrice('CHF 99').currency).toBe('CHF');
    expect(parsePrice('400 ש"ח').currency).toBe('₪');
    expect(parsePrice('400').currency).toBeNull();
    expect(sumByCurrency([parsePrice('€10'), parsePrice('10 EUR')])).toEqual([{ currency: '€', total: 20 }]);
  });

  it('keeps the historic ₪ prefix for bare numbers only', () => {
    expect(displayPrice('400')).toBe('₪400');
    expect(displayPrice('€400')).toBe('€400');
  });

  it('cancelled bookings count only what was not refunded', () => {
    expect(bookingExpense('€500', { payment: { refund: 400 } }, 'cancelled')?.parsed.amount).toBe(100);
    expect(bookingExpense('€500', undefined, 'cancelled')?.excluded).toBe(true);
    expect(bookingExpense('€500', undefined, 'confirmed')?.parsed.amount).toBe(500);
  });
});

describe('non-destructive duplicate hiding', () => {
  it('hides only exact copies and never mutates the input', () => {
    const rows = [
      { id: '1', name: 'Room A', date: '2027-03-10', notes: 'x' },
      { id: '2', name: 'Room A', date: '2027-03-10', notes: 'x' },     // exact copy (double tap)
      { id: '3', name: 'Room A', date: '2027-03-10', notes: 'second room' }, // legit
    ];
    const copy = JSON.parse(JSON.stringify(rows));
    expect(hideExactDuplicates(rows).map(r => r.id)).toEqual(['1', '3']);
    expect(rows).toEqual(copy);
  });
});

describe('today dashboard', () => {
  const base = { tripId: 't', type: 'international' as const, airline: '', departureAirport: 'TLV', arrivalAirport: 'LHR', departureDate: '2027-03-10', departureTime: '08:00' };
  it('counts ₪ and bare prices, skips other currencies and cancelled bookings', async () => {
    const { sumTodayCost } = await import('@/lib/today');
    const flights = [
      { ...base, id: '1', price: '400' },
      { ...base, id: '2', price: '₪100' },
      { ...base, id: '3', price: '$50' },
      { ...base, id: '4', price: '₪999', bookingStatus: 'cancelled' as const },
    ];
    expect(sumTodayCost('2027-03-10', flights, [])).toBe(500);
  });

  it('marks cancelled items instead of hiding them', async () => {
    const { buildDayTimeline } = await import('@/lib/today');
    const items = buildDayTimeline('2027-03-10', [{ ...base, id: '1', bookingStatus: 'cancelled', flightNumber: 'LY315', arrivalTime: '11:55' }], [], [], []);
    expect(items[0].title).toBe('(בוטל) TLV → LHR');
    expect(items[0].subtitle).toContain('LY315');
  });
});
