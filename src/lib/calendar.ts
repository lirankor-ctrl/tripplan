// Trip calendar entries built from the trip's bookings (pure, testable).

import { format, parseISO, eachDayOfInterval, isValid } from 'date-fns';
import type { CalendarEvent, Event, Flight, Hotel, Restaurant, TransportType } from './types';
import { transportTypeOf } from './transport';

// A car rental (imported rentals carry details.car) shows as two short
// entries — pickup and return — named after the company, with the full
// address kept for the details view.
function carRentalEvents(f: Flight): CalendarEvent[] {
  const company = f.airline || f.details?.car?.vehicle || 'רכב';
  const out: CalendarEvent[] = [];
  if (f.departureDate) {
    out.push({
      id: `${f.id}_pickup`, date: f.departureDate, title: `${company} – איסוף רכב`, type: 'flight', transportType: 'car',
      time: f.departureTime || undefined, details: f.departureAirport || undefined, sourceId: f.id,
    });
  }
  if (f.arrivalDate) {
    out.push({
      id: `${f.id}_return`, date: f.arrivalDate, title: `${company} – החזרת רכב`, type: 'flight', transportType: 'car',
      time: f.arrivalTime || undefined, details: f.arrivalAirport || undefined, sourceId: f.id,
    });
  }
  return out;
}

export function buildCalendarEvents(
  flights: Flight[],
  hotels: Hotel[],
  restaurants: Restaurant[],
  events: Event[],
): CalendarEvent[] {
  const items: CalendarEvent[] = [];

  flights.forEach(f => {
    if (f.details?.car) {
      items.push(...carRentalEvents(f));
      return;
    }
    if (f.departureDate) {
      const tt: TransportType = transportTypeOf(f.transportType);
      items.push({
        id: `${f.id}_dep`,
        date: f.departureDate,
        title: [f.departureAirport, f.arrivalAirport].filter(Boolean).join(' → ') || 'נסיעה',
        type: 'flight',
        transportType: tt,
        time: f.departureTime || undefined,
        details: f.airline || undefined,
        sourceId: f.id,
      });
    }
  });

  hotels.forEach(h => {
    if (!h.arrivalDate) return;
    const stayStart = parseISO(h.arrivalDate);
    const stayEnd = h.departureDate ? parseISO(h.departureDate) : stayStart;
    if (!isValid(stayStart) || !isValid(stayEnd) || stayEnd < stayStart) return;

    eachDayOfInterval({ start: stayStart, end: stayEnd }).forEach((day, i) => {
      items.push({
        id: `${h.id}_stay_${i}`,
        date: format(day, 'yyyy-MM-dd'),
        title: h.hotelName ? `מלון: ${h.hotelName}` : 'מלון',
        type: 'hotel',
        details: h.city || undefined,
        sourceId: h.id,
      });
    });
  });

  restaurants.forEach(r => {
    if (r.date) {
      items.push({
        id: r.id,
        date: r.date,
        title: r.name,
        type: 'restaurant',
        time: r.time || undefined,
        details: [r.city, r.location].filter(Boolean).join(' · ') || undefined,
        sourceId: r.id,
      });
    }
  });

  events.forEach(e => {
    if (e.date) {
      items.push({
        id: e.id,
        date: e.date,
        title: e.name,
        type: 'event',
        activityType: e.activityType,
        time: e.time || undefined,
        details: [e.city, e.location].filter(Boolean).join(' · ') || undefined,
        sourceId: e.id,
      });
    }
  });

  // Final-defense dedup: even if storage returned duplicates, never render
  // two chips for the same id, or for items with identical content.
  const seenIds = new Set<string>();
  const seenContent = new Set<string>();
  const deduped: CalendarEvent[] = [];
  for (const item of items) {
    if (seenIds.has(item.id)) continue;
    seenIds.add(item.id);
    const contentKey = [item.type, item.date, item.time || '', item.title, item.details || ''].join('|');
    if (seenContent.has(contentKey)) continue;
    seenContent.add(contentKey);
    deduped.push(item);
  }

  return deduped.sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    return (a.time || '').localeCompare(b.time || '');
  });
}

// Days the calendar shows: from the first to the last dated entry of any
// kind — a car return, hotel check-out or dinner after the last departure
// must not fall outside the grid.
export function calendarRange(items: CalendarEvent[]): { start: Date; end: Date } | null {
  const times = items.map(e => parseISO(e.date)).filter(isValid).map(d => d.getTime());
  if (!times.length) return null;
  return { start: new Date(Math.min(...times)), end: new Date(Math.max(...times)) };
}
