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
