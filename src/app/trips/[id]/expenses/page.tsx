'use client';
import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'next/navigation';
import type { Event, Flight, Hotel, Restaurant } from '@/lib/types';
import { eventsStorage, flightsStorage, hotelsStorage, restaurantsStorage } from '@/lib/storage';
import { formatDate } from '@/lib/utils';
import { Card, CardBody } from '@/components/ui/Card';
import { LoadingState } from '@/components/ui/LoadingState';
import { EmptyState } from '@/components/ui/EmptyState';
import { transportIcon, transportLabel, transportTypeOf } from '@/lib/transport';
import { bookingExpense, sumByCurrency, formatMoney, type ExpenseAmount, type ParsedPrice } from '@/lib/expenses';
import type { BookingMeta } from '@/lib/types';
import {
  Hotel as HotelIcon, UtensilsCrossed, Music, Receipt, MoreHorizontal,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

// One row of the expenses list, built from every booking that has a `price`
// (the booking's total). Bookings without a price are not expenses; a
// multi-segment booking keeps its price on one segment only.
interface ExpenseEntry {
  id: string;
  category: 'transport' | 'hotels' | 'restaurants' | 'events' | 'other';
  itemType: string;        // human label, e.g. "טיסה", "מלון"
  name: string;
  date?: string;
  parsed: ParsedPrice;
  expense: ExpenseAmount;
  notes?: string;
  icon: LucideIcon;
}

function expenseOf(item: { price?: string } & BookingMeta): ExpenseAmount | null {
  return bookingExpense(item.price, item.details, item.bookingStatus);
}

const CATEGORY_LABELS: Record<ExpenseEntry['category'], string> = {
  transport: 'טיסות / העברות',
  hotels: 'מלונות',
  restaurants: 'מסעדות',
  events: 'פעילות',
  other: 'אחר',
};

const CATEGORY_ORDER: ExpenseEntry['category'][] = ['transport', 'hotels', 'restaurants', 'events', 'other'];

const CATEGORY_ICONS: Record<ExpenseEntry['category'], LucideIcon> = {
  transport: Receipt,
  hotels: HotelIcon,
  restaurants: UtensilsCrossed,
  events: Music,
  other: MoreHorizontal,
};

const CATEGORY_COLORS: Record<ExpenseEntry['category'], { chip: string; total: string }> = {
  transport: { chip: 'bg-blue-50 text-blue-600', total: 'text-blue-700' },
  hotels: { chip: 'bg-purple-50 text-purple-600', total: 'text-purple-700' },
  restaurants: { chip: 'bg-green-50 text-green-600', total: 'text-green-700' },
  events: { chip: 'bg-orange-50 text-orange-600', total: 'text-orange-700' },
  other: { chip: 'bg-gray-50 text-gray-600', total: 'text-gray-700' },
};

function buildEntries(
  flights: Flight[],
  hotels: Hotel[],
  restaurants: Restaurant[],
  events: Event[],
): ExpenseEntry[] {
  const entries: ExpenseEntry[] = [];
  const push = (e: Omit<ExpenseEntry, 'parsed' | 'expense'>, expense: ExpenseAmount | null) => {
    if (expense) entries.push({ ...e, expense, parsed: expense.parsed });
  };

  for (const f of flights) {
    const tt = transportTypeOf(f.transportType);
    const route = [f.departureAirport, f.arrivalAirport].filter(Boolean).join(' → ');
    push({
      id: `flight_${f.id}`, category: 'transport', itemType: transportLabel(tt),
      name: route || f.airline || transportLabel(tt), date: f.departureDate || undefined, icon: transportIcon(tt),
    }, expenseOf(f));
  }
  for (const h of hotels) {
    push({
      id: `hotel_${h.id}`, category: 'hotels', itemType: 'מלון',
      name: h.hotelName || h.city || 'מלון', date: h.arrivalDate || undefined, notes: h.notes, icon: HotelIcon,
    }, expenseOf(h));
  }
  for (const r of restaurants) {
    push({
      id: `restaurant_${r.id}`, category: 'restaurants', itemType: 'מסעדה',
      name: r.name || 'מסעדה', date: r.date || undefined, icon: UtensilsCrossed,
    }, expenseOf(r));
  }
  for (const e of events) {
    push({
      id: `event_${e.id}`, category: 'events', itemType: 'פעילות',
      name: e.name || 'פעילות', date: e.date || undefined, icon: Music,
    }, expenseOf(e));
  }
  return entries;
}

function paymentNote(e: ExpenseAmount, currency: string): string | null {
  if (e.note) return e.note;
  if (e.breakdown?.length) return e.breakdown.join(' · ');
  const parts: string[] = [];
  if (e.paid != null) parts.push(`שולם ${formatMoney(e.paid, currency)}`);
  if (e.balance != null && e.balance > 0) parts.push(`יתרה ${formatMoney(e.balance, currency)}`);
  return parts.length ? parts.join(' · ') : null;
}

export default function ExpensesPage() {
  const { id } = useParams<{ id: string }>();
  const [flights, setFlights] = useState<Flight[]>([]);
  const [hotels, setHotels] = useState<Hotel[]>([]);
  const [restaurants, setRestaurants] = useState<Restaurant[]>([]);
  const [events, setEvents] = useState<Event[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    (async () => {
      try {
        const [f, h, r, e] = await Promise.all([
          flightsStorage.getByTrip(id),
          hotelsStorage.getByTrip(id),
          restaurantsStorage.getByTrip(id),
          eventsStorage.getByTrip(id),
        ]);
        if (cancelled) return;
        setFlights(f); setHotels(h); setRestaurants(r); setEvents(e);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [id]);

  const entries = useMemo(
    () => buildEntries(flights, hotels, restaurants, events),
    [flights, hotels, restaurants, events],
  );

  const grouped = useMemo(() => {
    const map: Record<ExpenseEntry['category'], ExpenseEntry[]> = {
      transport: [], hotels: [], restaurants: [], events: [], other: [],
    };
    for (const e of entries) map[e.category].push(e);
    // Sort each bucket: dated by date asc, undated last.
    for (const k of CATEGORY_ORDER) {
      map[k].sort((a, b) => {
        if (!a.date && !b.date) return a.name.localeCompare(b.name);
        if (!a.date) return 1;
        if (!b.date) return -1;
        return a.date.localeCompare(b.date);
      });
    }
    return map;
  }, [entries]);

  const grandTotals = useMemo(() => sumByCurrency(entries.map(e => e.parsed)), [entries]);
  // Loyalty points are not money: summed per program, shown apart.
  const pointsTotals = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of entries) {
      if (!e.expense.points || e.expense.excluded) continue;
      const k = e.expense.points.program ?? '';
      m.set(k, (m.get(k) ?? 0) + e.expense.points.amount);
    }
    return [...m];
  }, [entries]);
  const categoryTotals = useMemo(() => {
    const out: Record<ExpenseEntry['category'], Array<{ currency: string; total: number }>> = {
      transport: [], hotels: [], restaurants: [], events: [], other: [],
    };
    for (const k of CATEGORY_ORDER) {
      out[k] = sumByCurrency(grouped[k].map(e => e.parsed));
    }
    return out;
  }, [grouped]);

  // Items where price text exists but couldn't be summed — surface so users
  // can see the page didn't drop their data, just couldn't math it.
  const unparseable = useMemo(
    () => entries.filter(e => e.parsed.raw && e.parsed.amount == null && !e.expense.excluded),
    [entries],
  );

  if (loading) return <LoadingState />;

  return (
    <div className="p-4 md:p-6" dir="rtl">
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-xl md:text-2xl font-bold text-gray-900">הוצאות</h1>
      </div>

      {entries.length === 0 ? (
        <EmptyState
          icon={Receipt}
          title="עדיין אין הוצאות"
          description="הוסף מחירים להזמנות (או ייבא אותן בייבוא חכם) והם יופיעו כאן באופן אוטומטי"
        />
      ) : (
        <>
          {/* Grand-total banner */}
          <Card className="mb-6">
            <CardBody className="p-5">
              <p className="text-sm text-gray-500 mb-2">סך כל ההוצאות</p>
              {grandTotals.length === 0 ? (
                <p className="text-gray-400 text-sm">לא ניתן לסכם — אין מחירים מספריים</p>
              ) : (
                <div className="flex flex-wrap gap-3">
                  {grandTotals.map(t => (
                    <div key={t.currency} className="rounded-xl bg-indigo-50 px-4 py-2">
                      <span className="text-2xl font-bold text-indigo-700">{formatMoney(t.total, t.currency)}</span>
                    </div>
                  ))}
                </div>
              )}
              {pointsTotals.length > 0 && (
                <p className="text-xs text-gray-500 mt-3">
                  בנוסף שולמו בנקודות: {pointsTotals.map(([prog, n]) => `${n.toLocaleString('en-US')}${prog ? ` ${prog}` : ''}`).join(' · ')} (לא נכלל בסכום)
                </p>
              )}
              {unparseable.length > 0 && (
                <p className="text-xs text-amber-600 mt-3">
                  {unparseable.length} פריט(ים) עם מחיר שלא ניתן לסכימה — מופיעים בטבלה אך לא בסך הכל.
                </p>
              )}
            </CardBody>
          </Card>

          {/* Per-category breakdown */}
          <div className="space-y-5">
            {CATEGORY_ORDER.map(cat => {
              const items = grouped[cat];
              const totals = categoryTotals[cat];
              const colors = CATEGORY_COLORS[cat];
              const Icon = CATEGORY_ICONS[cat];
              return (
                <Card key={cat}>
                  <CardBody className="p-4 md:p-5">
                    <div className="flex items-center justify-between gap-3 mb-3 pb-3 border-b border-gray-100">
                      <div className="flex items-center gap-2.5">
                        <div className={`w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0 ${colors.chip}`}>
                          <Icon className="w-4 h-4" />
                        </div>
                        <h2 className="font-semibold text-gray-900">{CATEGORY_LABELS[cat]}</h2>
                      </div>
                      <div className={`text-right font-semibold ${colors.total}`}>
                        {totals.length === 0 ? (
                          <span className="text-gray-400 text-sm">—</span>
                        ) : (
                          totals.map(t => (
                            <div key={t.currency} className="text-sm">{formatMoney(t.total, t.currency)}</div>
                          ))
                        )}
                      </div>
                    </div>

                    {items.length === 0 ? (
                      <p className="text-sm text-gray-400 text-center py-3">אין הוצאות בקטגוריה זו</p>
                    ) : (
                      // Mobile: stacked cards. Desktop: simple table-like rows.
                      <div className="space-y-2">
                        {items.map(item => {
                          const ItemIcon = item.icon;
                          return (
                            <div
                              key={item.id}
                              className="flex items-center gap-3 rounded-xl bg-gray-50 px-3 py-2 text-sm"
                            >
                              <ItemIcon className="w-4 h-4 text-gray-400 flex-shrink-0" />
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-baseline gap-x-2">
                                  <span className="font-medium text-gray-900 truncate">{item.name}</span>
                                  <span className="text-xs text-gray-400">{item.itemType}</span>
                                </div>
                                {item.date && <p className="text-xs text-gray-500 mt-0.5">{formatDate(item.date)}</p>}
                                {paymentNote(item.expense, item.parsed.currency ?? '₪') && (
                                  <p className="text-xs text-gray-400 mt-0.5">{paymentNote(item.expense, item.parsed.currency ?? '₪')}</p>
                                )}
                              </div>
                              <div className="text-right font-semibold text-gray-700 flex-shrink-0">
                                {item.parsed.amount == null
                                  ? <span className={item.expense.excluded ? 'text-gray-400 text-xs line-through' : 'text-amber-600 text-xs'}>{item.parsed.raw}</span>
                                  : formatMoney(item.parsed.amount, item.parsed.currency ?? '₪')}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </CardBody>
                </Card>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
