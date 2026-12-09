import { describe, expect, it } from 'vitest';
import { buildCalendarEvents } from '@/lib/calendar';
import { buildDayTimeline } from '@/lib/today';
import type { Flight } from '@/lib/types';

const RENTAL: Flight = {
  id: 'car1', tripId: 't', type: 'international', transportType: 'car', airline: 'SIXT',
  departureAirport: 'Zurich Airport (Kloten) - Car Rental Center, level 1',
  arrivalAirport: 'Zurich Airport (Kloten) - Parking 3, 2st Floor, Zürich, Switzerland 8060',
  departureDate: '2027-01-19', departureTime: '12:00', arrivalDate: '2027-01-26', arrivalTime: '10:00',
  price: 'CHF 1360.87', details: { car: { vehicle: 'Premium Elite SUV' } },
};

describe('car rental on the calendar', () => {
  it('pickup and return on their own dates, named by company, full address as details', () => {
    const events = buildCalendarEvents([RENTAL], [], [], []);
    expect(events.map(e => [e.date, e.title, e.time])).toEqual([
      ['2027-01-19', 'SIXT – איסוף רכב', '12:00'],
      ['2027-01-26', 'SIXT – החזרת רכב', '10:00'],
    ]);
    expect(events[0].details).toContain('Car Rental Center');
    expect(events.every(e => e.sourceId === 'car1' && e.transportType === 'car')).toBe(true);
  });

  it('one booking, no duplicates: a repeated row still renders once per date', () => {
    expect(buildCalendarEvents([RENTAL, RENTAL], [], [], [])).toHaveLength(2);
  });

  it('flights and manual car trips are unchanged', () => {
    const flight: Flight = { ...RENTAL, id: 'f1', transportType: 'flight', airline: 'EL AL', departureAirport: 'TLV', arrivalAirport: 'ZRH', details: undefined };
    const [e] = buildCalendarEvents([flight], [], [], []);
    expect(e).toMatchObject({ title: 'TLV → ZRH', date: '2027-01-19' });
    const drive: Flight = { ...flight, id: 'd1', transportType: 'car', departureAirport: 'Zurich', arrivalAirport: 'Ischgl' };
    expect(buildCalendarEvents([drive], [], [], [])).toHaveLength(1);
  });

  it('"today" shows pickup on pickup day and return on return day', () => {
    expect(buildDayTimeline('2027-01-19', [RENTAL], [], [], []).map(i => i.title)).toEqual(['SIXT – איסוף רכב']);
    expect(buildDayTimeline('2027-01-26', [RENTAL], [], [], []).map(i => i.title)).toEqual(['SIXT – החזרת רכב']);
    expect(buildDayTimeline('2027-01-22', [RENTAL], [], [], [])).toEqual([]);
  });
});

describe('calendar range', () => {
  it('includes a car return after the last departure (and other later entries)', async () => {
    const { calendarRange } = await import('@/lib/calendar');
    const flight: Flight = { ...RENTAL, id: 'f9', transportType: 'flight', airline: 'X', departureAirport: 'ZRH', arrivalAirport: 'TLV', departureDate: '2027-01-25', details: undefined };
    const items = buildCalendarEvents([flight, RENTAL], [], [], []);
    const r = calendarRange(items)!;
    const { format } = await import('date-fns');
    expect(format(r.start, 'yyyy-MM-dd')).toBe('2027-01-19');
    // The return (26th) is after the last departure (25th) and still shown.
    expect(format(r.end, 'yyyy-MM-dd')).toBe('2027-01-26');
    expect(items.some(i => i.id.endsWith('_return') && i.date === '2027-01-26')).toBe(true);
  });
});
