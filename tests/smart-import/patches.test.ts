import { describe, expect, it } from 'vitest';
import { buildCancelPatch, buildUpdatePatch } from '@/lib/smart-import/patches';

describe('update / cancel patches', () => {
  it('sends only the changed columns', () => {
    const patch = buildUpdatePatch(
      [{ field: 'departureTime', label: 'שעת המראה', existing: '07:00', incoming: '08:15' }],
      { departure_time: '08:15', flight_number: 'LY315', notes: 'imported notes', price: '$10' },
    );
    expect(patch).toEqual({ departure_time: '08:15' });
  });

  it('merges details so user data in other keys survives a price change', () => {
    const patch = buildUpdatePatch(
      [{ field: 'price', label: 'מחיר', existing: '€100', incoming: '€120' }],
      { price: '€120', details: { payment: { total: 120, currency: '€' } } },
      { seats: '12A', payment: { total: 100 } },
    );
    expect(patch).toEqual({ price: '€120', details: { seats: '12A', payment: { total: 120, currency: '€' } } });
  });

  it('cancellation keeps existing details and records the refund', () => {
    expect(buildCancelPatch(undefined, '€')).toEqual({ booking_status: 'cancelled' });
    expect(buildCancelPatch(400, '€', { roomType: 'Double', payment: { total: 500, currency: '€' } })).toEqual({
      booking_status: 'cancelled',
      details: { roomType: 'Double', payment: { total: 500, currency: '€', refund: 400, status: 'refunded' } },
    });
  });
});

describe('hotel imported before the visitor\'s-tax fix', () => {
  it('re-importing the confirmation offers an update to the full expected cost, keeping user data', async () => {
    const { analyzeCandidates } = await import('@/lib/smart-import/analyze');
    const { extractBookings } = await import('@/lib/smart-import/extract');
    const { bookingFor } = await import('@/lib/smart-import/stored');
    const G = await import('../fixtures/gmail');
    const trip = { id: 't', name: 'סקי', destination: '', startDate: '2027-01-18', endDate: '2027-01-28', createdAt: '', updatedAt: '' };
    const stale = {
      id: 'old', tripId: 't', hotelName: 'alpenglow hotel', city: '', arrivalDate: '2027-01-19', departureDate: '2027-01-25',
      price: '€11160', bookingReference: 'TST4K2Q9Z7HB', details: { roomType: 'my note', payment: { total: 11160, currency: '€' } },
    };
    const [a] = analyzeCandidates({
      extraction: extractBookings(G.GMAIL_SEEKDA_HOTEL), trips: [trip], preferredTripId: 't',
      existingByTrip: { t: { flights: [], hotels: [stale], restaurants: [], events: [] } },
    });
    expect(a.duplicate?.kind).toBe('changed');
    expect(a.autoSave).toBe(false);
    const p = bookingFor(a.category, a.fields, { details: a.details });
    const patch = buildUpdatePatch(a.duplicate!.diffs, p.booking, stale.details);
    expect(patch.price).toBe('€11208');
    expect(patch.details).toMatchObject({ payment: { total: 11160, extras: [{ label: "Visitor's Tax", amount: 48 }] }, nights: 6 });
    expect((patch.details as { cancellationTiers: unknown[] }).cancellationTiers).toHaveLength(3);
  });
});
