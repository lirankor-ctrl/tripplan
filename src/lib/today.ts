// Pure aggregation helpers for the "Today in My Trip" dashboard. Mirrors the
// multi-module aggregation pattern from TripCalendar.tsx's buildCalendarEvents,
// scoped to a single day. No storage access here — callers pass in data
// already fetched via the existing storage layer.

import { ActivityType, Event, Flight, Hotel, Restaurant, TransportType, TripDocument, DocumentCategory } from './types';
import { bookingExpense } from './expenses';

export type TimelineCategory = 'flight' | 'hotel-checkin' | 'hotel-checkout' | 'restaurant' | 'activity';

export interface TimelineItem {
  id: string;
  time?: string;
  category: TimelineCategory;
  transportType?: TransportType;
  activityType?: ActivityType;
  title: string;
  subtitle?: string;
}

// Hotels have no time field (only arrivalDate/departureDate) — check-in and
// check-out always come back with time: undefined, so they land in the
// caller's "Any Time Today" bucket rather than a fabricated hour.
// Cancelled bookings stay visible (never hidden or deleted) but are marked.
const mark = (title: string, item: { bookingStatus?: string }) =>
  item.bookingStatus === 'cancelled' ? `(בוטל) ${title}` : title;

export function buildDayTimeline(
  dateStr: string,
  flights: Flight[],
  hotels: Hotel[],
  restaurants: Restaurant[],
  events: Event[],
): TimelineItem[] {
  const items: TimelineItem[] = [];

  flights.forEach(f => {
    // Car rentals: pickup and return, each on its own day, named by company.
    if (f.details?.car) {
      const company = f.airline || 'רכב';
      if (f.departureDate === dateStr) {
        items.push({ id: `${f.id}_pickup`, time: f.departureTime || undefined, category: 'flight', transportType: 'car',
          title: mark(`${company} – איסוף רכב`, f), subtitle: f.departureAirport || undefined });
      }
      if (f.arrivalDate === dateStr) {
        items.push({ id: `${f.id}_return`, time: f.arrivalTime || undefined, category: 'flight', transportType: 'car',
          title: mark(`${company} – החזרת רכב`, f), subtitle: f.arrivalAirport || undefined });
      }
      return;
    }
    if (f.departureDate !== dateStr) return;
    items.push({
      id: `${f.id}_dep`,
      time: f.departureTime || undefined,
      category: 'flight',
      transportType: f.transportType,
      title: mark([f.departureAirport, f.arrivalAirport].filter(Boolean).join(' → ') || 'נסיעה', f),
      subtitle: [f.airline, f.flightNumber, f.arrivalTime && `הגעה ${f.arrivalTime}${f.arrivalDate && f.arrivalDate !== f.departureDate ? ' (+1)' : ''}`].filter(Boolean).join(' · ') || undefined,
    });
  });

  hotels.forEach(h => {
    if (h.arrivalDate === dateStr) {
      items.push({
        id: `${h.id}_checkin`,
        category: 'hotel-checkin',
        title: mark(h.hotelName ? `צ'ק אין: ${h.hotelName}` : "צ'ק אין למלון", h),
        subtitle: h.city || undefined,
      });
    }
    if (h.departureDate === dateStr) {
      items.push({
        id: `${h.id}_checkout`,
        category: 'hotel-checkout',
        title: mark(h.hotelName ? `צ'ק אאוט: ${h.hotelName}` : "צ'ק אאוט ממלון", h),
        subtitle: h.city || undefined,
      });
    }
  });

  restaurants.forEach(r => {
    if (r.date !== dateStr) return;
    items.push({
      id: r.id,
      time: r.time || undefined,
      category: 'restaurant',
      title: mark(r.name, r),
      subtitle: [r.city, r.location].filter(Boolean).join(' · ') || undefined,
    });
  });

  events.forEach(e => {
    if (e.date !== dateStr) return;
    items.push({
      id: e.id,
      time: e.time || undefined,
      category: 'activity',
      activityType: e.activityType,
      title: mark(e.name, e),
      subtitle: [e.city, e.location].filter(Boolean).join(' · ') || undefined,
    });
  });

  return items;
}

// Sum of price fields for flights/hotels touching this date (departure day
// for flights, check-in day for hotels) — same derivation the Expenses page
// already does from these two fields, just scoped to one day.
export function sumTodayCost(dateStr: string, flights: Flight[], hotels: Hotel[]): number {
  // Shown in ₪: only shekel / bare amounts count (other currencies are not
  // converted). Cancelled bookings count only their non-refunded part.
  const shekels = (item: Flight | Hotel) => {
    const e = bookingExpense(item.price, item.details, item.bookingStatus);
    const p = e?.parsed;
    return p?.amount != null && (p.currency == null || p.currency === '₪') ? p.amount : 0;
  };
  let total = 0;
  flights.forEach(f => { if (f.departureDate === dateStr) total += shekels(f); });
  hotels.forEach(h => { if (h.arrivalDate === dateStr) total += shekels(h); });
  return total;
}

export interface PrepItem {
  id: string;
  text: string;
  category: TimelineCategory | 'document';
  transportType?: TransportType;
  activityType?: ActivityType;
}

// Categories relevant to a travel day, inferred purely from what's already
// scheduled that day — never invented. Passport/insurance/visa are treated as
// generally relevant on any day that has a flight or hotel check-in.
function relevantDocumentCategories(dayItems: TimelineItem[]): Set<DocumentCategory> {
  const cats = new Set<DocumentCategory>();
  dayItems.forEach(item => {
    if (item.category === 'flight') cats.add('flight_ticket');
    if (item.category === 'hotel-checkin') cats.add('hotel_booking');
    if (item.category === 'activity') cats.add('event_ticket');
  });
  if (cats.size > 0) {
    cats.add('passport');
    cats.add('visa');
    cats.add('insurance');
  }
  return cats;
}

export function buildTomorrowPrep(
  dateStr: string,
  flights: Flight[],
  hotels: Hotel[],
  restaurants: Restaurant[],
  events: Event[],
  documents: TripDocument[],
): PrepItem[] {
  const dayItems = buildDayTimeline(dateStr, flights, hotels, restaurants, events);
  const items: PrepItem[] = [];

  dayItems.forEach(item => {
    switch (item.category) {
      case 'flight':
        items.push({
          id: item.id,
          category: 'flight',
          transportType: item.transportType,
          text: item.time ? `טיסה מחר ב-${item.time}: ${item.title}` : `טיסה מחר: ${item.title}`,
        });
        break;
      case 'hotel-checkin':
        items.push({ id: item.id, category: 'hotel-checkin', text: `${item.title} מחר` });
        break;
      case 'hotel-checkout':
        items.push({ id: item.id, category: 'hotel-checkout', text: `${item.title} מחר` });
        break;
      case 'restaurant':
        items.push({
          id: item.id,
          category: 'restaurant',
          text: item.time ? `הזמנה במסעדה ${item.title} מחר ב-${item.time}` : `הזמנה במסעדה ${item.title} מחר`,
        });
        break;
      case 'activity':
        items.push({
          id: item.id,
          category: 'activity',
          activityType: item.activityType,
          text: item.time ? `${item.title} מחר ב-${item.time}` : `${item.title} מחר`,
        });
        break;
    }
  });

  const relevantCats = relevantDocumentCategories(dayItems);
  documents
    .filter(d => relevantCats.has(d.category))
    .forEach(d => {
      items.push({ id: `doc_${d.id}`, category: 'document', text: `אל תשכחו: ${d.name}` });
    });

  return items;
}
