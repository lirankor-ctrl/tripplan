// Patches for an APPROVED change to an existing booking. Only the fields the
// user saw in the diff are sent; `details` is merged with the existing value
// because the database replaces that column as a whole.

import type { BookingDetails } from '../types';
import type { DuplicateMatch } from './types';

// Diff field (camelCase, see duplicates.ts) → DB column.
const COLUMN: Record<string, string> = {
  flightNumber: 'flight_number', departureAirport: 'departure_airport', arrivalAirport: 'arrival_airport',
  departureDate: 'departure_date', departureTime: 'departure_time', arrivalDate: 'arrival_date',
  arrivalTime: 'arrival_time', price: 'price', bookingReference: 'booking_reference',
  hotelName: 'hotel_name', name: 'name', date: 'date', time: 'time',
};

export function buildUpdatePatch(
  diffs: DuplicateMatch['diffs'],
  incoming: Record<string, unknown>,
  existingDetails?: BookingDetails,
): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  for (const d of diffs) {
    const col = COLUMN[d.field];
    if (!col) continue;
    // Hotels store check-in/out in arrival_date/departure_date too, so one map fits all tables.
    if (incoming[col] !== undefined) patch[col] = incoming[col];
  }
  // The newer confirmation's details (payment, cancellation tiers, room,
  // contacts…) replace the same keys; anything else already stored is kept.
  const incomingDetails = incoming.details as BookingDetails | undefined;
  if (diffs.length && incomingDetails) {
    const defined = Object.fromEntries(Object.entries(incomingDetails).filter(([, v]) => v !== undefined && v !== null));
    if (Object.keys(defined).length) patch.details = { ...(existingDetails ?? {}), ...defined };
  }
  return patch;
}

export function buildCancelPatch(refund: number | undefined, currency: string | undefined, existingDetails?: BookingDetails): Record<string, unknown> {
  const patch: Record<string, unknown> = { booking_status: 'cancelled' };
  if (refund != null) {
    const prev = existingDetails?.payment ?? {};
    patch.details = {
      ...(existingDetails ?? {}),
      payment: { ...prev, refund, currency: prev.currency ?? currency, status: 'refunded' },
    };
  }
  return patch;
}
