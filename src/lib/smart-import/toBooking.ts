// Candidate (review fields) → row payload for an existing TripPlan table.
// The payload uses the DB column names accepted by the smart_import_* RPCs.

import type { ActivityType, BookingDetails, DocumentCategory, PaymentDetails, TransportType } from '../types';
import { formatMoney } from '../expenses';
import { ACTIVITY_TYPES } from '../activityTypes';
import { AIRPORTS } from './reference';
import type { BookingCategory, Fields, TargetTable } from './types';
import { CATEGORY_LABELS, targetTableFor } from './fields';

export interface BookingPayload {
  table: TargetTable;
  booking: Record<string, unknown>;
  hasExpense: boolean;
  docCategory: DocumentCategory;
  docName: string;
}

const TRANSPORT_OF: Partial<Record<BookingCategory, TransportType>> = {
  flight: 'flight', train: 'train', bus: 'bus', ferry: 'ferry', transfer: 'car', car_rental: 'car',
};

const DOC_CATEGORY: Record<BookingCategory, DocumentCategory> = {
  flight: 'flight_ticket', hotel: 'hotel_booking', car_rental: 'car_rental', transfer: 'other',
  train: 'other', bus: 'other', ferry: 'other', restaurant: 'other', activity: 'event_ticket',
  insurance: 'insurance', other_document: 'other',
};

const num = (v?: string) => (v && Number.isFinite(Number(v)) ? Number(v) : undefined);

// The amount that counts as the trip expense: the booking total plus
// mandatory charges paid locally (visitor's tax). Deposit holds, penalties,
// points and ancillary documents are never part of it.
export function expenseAmount(f: Fields): number | undefined {
  const total = num(f.totalPrice);
  if (total == null) return undefined;
  return Math.round((total + (num(f.extraCharges) ?? 0)) * 100) / 100;
}

export function priceText(f: Fields): string | undefined {
  const amount = expenseAmount(f);
  if (amount == null || !f.currency) return undefined;
  return formatMoney(amount, f.currency);
}

export function paymentFromFields(f: Fields): PaymentDetails | undefined {
  const p: PaymentDetails = {
    currency: f.currency || undefined,
    total: num(f.totalPrice), deposit: num(f.deposit), paid: num(f.paidAmount),
    balance: num(f.balanceDue), refund: num(f.refundAmount),
    status: (['paid', 'partial', 'unpaid', 'refunded'].includes(f.paymentStatus) ? f.paymentStatus : undefined) as PaymentDetails['status'],
    extras: num(f.extraCharges) != null ? [{ label: f.extraChargesLabel || 'חיובים נוספים', amount: num(f.extraCharges)! }] : undefined,
    securityDeposit: num(f.securityDeposit),
    securityDepositCurrency: f.securityDeposit ? f.securityDepositCurrency || f.currency || undefined : undefined,
    points: num(f.points), pointsProgram: f.points ? f.pointsProgram || undefined : undefined,
    fareValue: num(f.fareValue),
    ancillaries: num(f.ancillaryAmount) != null
      ? [{ label: f.ancillaryDescription || 'שירות נלווה', amount: num(f.ancillaryAmount)!, currency: f.ancillaryCurrency || f.currency || undefined }]
      : undefined,
  };
  return Object.values(p).some(v => v !== undefined) ? (compact(p) as PaymentDetails) : undefined;
}

function compact<T extends object>(o: T): T | undefined {
  const entries = Object.entries(o).filter(([, v]) => v !== undefined && v !== '' && !(typeof v === 'object' && v && !Object.keys(v).length));
  return entries.length ? (Object.fromEntries(entries) as T) : undefined;
}

function notesFrom(lines: Array<[string, string | undefined]>): string | undefined {
  const text = lines.filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join('\n');
  return text || undefined;
}

function sameCountry(a?: string, b?: string): boolean {
  const ca = a ? AIRPORTS[a.toUpperCase()]?.country : undefined;
  const cb = b ? AIRPORTS[b.toUpperCase()]?.country : undefined;
  return !!ca && ca === cb;
}

type Extra = Record<string, unknown> | undefined;

export function toBooking(category: BookingCategory, f: Fields, opts: { priceIncludedWith?: string; cancelled?: boolean; details?: Extra } = {}): BookingPayload {
  const x = opts.details ?? {};
  const list = (k: string) => (Array.isArray(x[k]) ? (x[k] as unknown[]) : undefined);
  const table = targetTableFor(category);
  const price = opts.priceIncludedWith ? undefined : priceText(f);
  const pay = opts.priceIncludedWith ? undefined : paymentFromFields(f);
  const common = {
    booking_reference: f.bookingReference || undefined,
    provider: f.provider || undefined,
    booking_status: opts.cancelled ? 'cancelled' : 'confirmed',
  };
  const docName = `${CATEGORY_LABELS[category]}${f.bookingReference ? ` · ${f.bookingReference}` : ''}${f.name ? ` · ${f.name}` : ''}`.slice(0, 200);
  const base = { docCategory: DOC_CATEGORY[category], docName };

  if (table === 'flights') {
    const isCar = category === 'car_rental';
    const details: BookingDetails | undefined = compact({
      payment: pay,
      priceIncludedWith: opts.priceIncludedWith,
      terminal: f.terminal, arrivalTerminal: f.arrivalTerminal, baggage: f.baggage,
      passengers: f.passengers, seats: f.seats,
      cabinClass: f.cabinClass, segmentStatus: f.segmentStatus, duration: f.duration,
      operatedBy: f.operatedBy && f.operatedBy !== f.carrier ? f.operatedBy : undefined,
      freeCancellationUntil: f.freeCancellationUntil,
      cancellationPolicy: f.cancellationPolicy,
      car: isCar ? compact({
        vehicle: f.vehicle, models: f.models, transmission: f.transmission,
        passengerCapacity: num(f.passengerCapacity), luggageCapacity: num(f.luggageCapacity),
        rentalDays: num(f.rentalDays), insurance: f.insurance, deductible: f.deductible,
        mileage: f.mileage, fuelPolicy: f.fuelPolicy,
        inclusions: list('inclusions') as string[] | undefined, offers: list('offers') as string[] | undefined,
        priceNote: typeof x.priceNote === 'string' ? x.priceNote : undefined,
      }) : undefined,
      extra: compact({ fromName: f.fromName, toName: f.toName }) as Record<string, string> | undefined,
    });
    return {
      ...base, table, hasExpense: !!price,
      booking: {
        transport_type: TRANSPORT_OF[category] ?? 'other',
        type: category === 'flight' && sameCountry(f.from, f.to) ? 'internal' : 'international',
        airline: (isCar ? f.company : f.carrier) || f.provider || undefined,
        // Trains / buses keep their service number ("IC 999") in the same column.
        flight_number: (category === 'flight' ? f.flightNumber : isCar ? undefined : f.serviceNumber) || undefined,
        departure_airport: (isCar ? f.pickupLocation : f.from) || undefined,
        arrival_airport: (isCar ? f.returnLocation : f.to) || undefined,
        departure_date: (isCar ? f.pickupDate : f.departureDate) || undefined,
        departure_time: (isCar ? f.pickupTime : f.departureTime) || undefined,
        arrival_date: (isCar ? f.returnDate : f.arrivalDate) || undefined,
        arrival_time: (isCar ? f.returnTime : f.arrivalTime) || undefined,
        price, details, ...common,
      },
    };
  }

  if (table === 'hotels') {
    return {
      ...base, table, hasExpense: !!price,
      booking: {
        hotel_name: f.name || undefined, city: f.city || undefined,
        arrival_date: f.checkIn || undefined, departure_date: f.checkOut || undefined,
        notes: notesFrom([['כתובת', f.address], ['חדר', [f.roomName, f.roomType].filter(Boolean).join(' · ') || undefined], ['אורחים', f.guests], ['ביטול', f.cancellationPolicy]]),
        price,
        details: compact({
          payment: pay, address: f.address, roomType: f.roomType, roomName: f.roomName,
          guests: f.guests, guestsDetail: f.guestsDetail, rooms: num(f.rooms), nights: num(f.nights),
          checkInTime: f.checkInTime, checkOutTime: f.checkOutTime, mealPlan: f.mealPlan, amenities: f.amenities,
          cancellationPolicy: f.cancellationPolicy, freeCancellationUntil: f.freeCancellationUntil,
          cancellationTiers: list('cancellationTiers') as BookingDetails['cancellationTiers'],
          cancellationNotes: list('cancellationNotes') as string[] | undefined,
          inclusions: list('inclusions') as string[] | undefined,
          phone: f.phone, website: f.website, email: f.hotelEmail,
        }),
        ...common,
      },
    };
  }

  if (table === 'restaurants' || table === 'events') {
    const isEvent = table === 'events';
    const activity = ACTIVITY_TYPES.includes(f.activityType as ActivityType) ? f.activityType : 'other';
    return {
      ...base, table, hasExpense: !!price,
      booking: {
        name: f.name || undefined, city: f.city || undefined,
        date: f.date || undefined, time: f.time || undefined,
        location: [f.venue, f.address].filter(Boolean).join(', ') || undefined,
        notes: notesFrom([
          [isEvent ? 'משתתפים / כרטיסים' : 'סועדים', isEvent ? f.tickets : f.guests],
          ['עד השעה', f.endTime], ['ביטול', f.cancellationPolicy], ['לא כלול', f.notIncluded],
        ]),
        price,
        ...(isEvent ? { activity_type: activity } : {}),
        details: compact({
          payment: pay, address: f.address, guests: f.guests, endTime: f.endTime, cancellationPolicy: f.cancellationPolicy,
          exclusions: (list('exclusions') as string[] | undefined) ?? (f.notIncluded ? f.notIncluded.split('; ') : undefined),
          extra: compact({ venue: f.venue, tickets: f.tickets }) as Record<string, string> | undefined,
        }),
        ...common,
      },
    };
  }

  // Insurance / other documents → Documents module row (no expense table).
  const insuranceName = [f.provider, f.policyNumber && `פוליסה ${f.policyNumber}`].filter(Boolean).join(' · ');
  return {
    ...base, table, hasExpense: false,
    docName: (insuranceName || docName).slice(0, 200),
    booking: {
      name: (insuranceName || f.name || docName).slice(0, 200),
      category: DOC_CATEGORY[category],
      notes: notesFrom([
        ['ספק', f.provider], ['פוליסה / אסמכתא', f.policyNumber || f.bookingReference],
        ['תקופה', [f.startDate, f.endDate].filter(Boolean).join(' – ')], ['מבוטחים', f.insured],
        ['מחיר', priceText(f)],
      ]),
    },
  };
}
