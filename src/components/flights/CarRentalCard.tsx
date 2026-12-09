'use client';
import type { Flight } from '@/lib/types';
import { formatMoney } from '@/lib/expenses';
import { formatDate } from '@/lib/utils';
import { Card, CardBody } from '@/components/ui/Card';
import { BookingInfo } from '@/components/ui/BookingInfo';
import { Badge } from '@/components/ui/Badge';
import { Car, Pencil, Trash2, ShieldCheck } from 'lucide-react';

// "Zurich Airport (Kloten) - Car Rental Center, level 1" →
// heading "Zurich Airport (Kloten)", detail "Car Rental Center, level 1".
export function splitLocation(loc?: string): { title: string; detail?: string } {
  if (!loc) return { title: '—' };
  const dash = loc.indexOf(' - ');
  if (dash > 0) return { title: loc.slice(0, dash).trim(), detail: loc.slice(dash + 3).trim() };
  const comma = loc.indexOf(',');
  if (comma > 0 && loc.length > 40) return { title: loc.slice(0, comma).trim(), detail: loc.slice(comma + 1).trim() };
  return { title: loc };
}

function Leg({ label, location, date, time }: { label: string; location?: string; date?: string; time?: string }) {
  const { title, detail } = splitLocation(location);
  return (
    <div className="min-w-0 rounded-xl bg-gray-50 px-3 py-2">
      <p className="text-[11px] font-medium text-gray-400">{label}</p>
      <p className="text-sm font-semibold text-gray-900 break-words" dir="auto">{title}</p>
      {detail && <p className="text-[11px] leading-snug text-gray-500 break-words" dir="auto">{detail}</p>}
      {(date || time) && (
        <p className="mt-1 text-xs text-indigo-600 font-medium">
          {date && formatDate(date)}{date && time && ' · '}{time && <span dir="ltr">{time}</span>}
        </p>
      )}
    </div>
  );
}

const MILEAGE: Record<string, string> = { unlimited: 'ק"מ ללא הגבלה' };
const TRANSMISSION: Record<string, string> = { automatic: 'אוטומטי', manual: 'ידני' };

export function CarRentalCard({ flight, onEdit, onDelete, onShowSource }: {
  flight: Flight; onEdit: () => void; onDelete: () => void; onShowSource?: () => void;
}) {
  const d = flight.details ?? {};
  const car = d.car ?? {};
  const pay = d.payment;
  const chips = [
    car.transmission && (TRANSMISSION[car.transmission.toLowerCase()] ?? car.transmission),
    car.passengerCapacity && `${car.passengerCapacity} מקומות`,
    car.luggageCapacity && `${car.luggageCapacity} מזוודות`,
    car.mileage && (MILEAGE[car.mileage.toLowerCase()] ?? car.mileage),
  ].filter(Boolean) as string[];
  const hasMore = !!(car.models || car.inclusions?.length || car.offers?.length || car.fuelPolicy || car.priceNote);

  return (
    <Card className="overflow-hidden">
      <CardBody className="p-4 sm:p-5 space-y-3" dir="rtl">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0 bg-emerald-50 text-emerald-600">
              <Car className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant="green">השכרת רכב</Badge>
                {car.rentalDays ? <span className="text-xs text-gray-500">{car.rentalDays} ימים</span> : null}
              </div>
              <p className="text-sm font-semibold text-gray-800 mt-1 break-words" dir="auto">
                {flight.airline || 'השכרת רכב'}{car.vehicle && <span className="font-normal text-gray-600"> · {car.vehicle}</span>}
              </p>
            </div>
          </div>
          <div className="flex gap-1 flex-shrink-0">
            <button onClick={onEdit} aria-label="ערוך" className="p-2.5 rounded-lg hover:bg-gray-100 text-gray-400 hover:text-gray-600 min-w-[40px] min-h-[40px] flex items-center justify-center">
              <Pencil className="w-4 h-4" />
            </button>
            <button onClick={onDelete} aria-label="מחק" className="p-2.5 rounded-lg hover:bg-red-50 text-gray-400 hover:text-red-500 min-w-[40px] min-h-[40px] flex items-center justify-center">
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <Leg label="איסוף" location={flight.departureAirport} date={flight.departureDate} time={flight.departureTime} />
          <Leg label="החזרה" location={flight.arrivalAirport} date={flight.arrivalDate} time={flight.arrivalTime} />
        </div>

        {(car.insurance || car.deductible) && (
          <p className="flex items-start gap-1.5 text-xs text-gray-600">
            <ShieldCheck className="w-3.5 h-3.5 mt-0.5 text-emerald-500 flex-shrink-0" />
            <span dir="auto">{[car.insurance, car.deductible].filter(Boolean).join(' · ')}</span>
          </p>
        )}
        {chips.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {chips.map(c => <span key={c} className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] text-gray-600">{c}</span>)}
          </div>
        )}
        {(pay?.securityDeposit != null || d.freeCancellationUntil) && (
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-gray-500">
            {pay?.securityDeposit != null && (
              <span className="rounded-lg bg-amber-50 px-2 py-0.5 text-amber-800">
                פיקדון מוחזר <span dir="ltr">{formatMoney(pay.securityDeposit, pay.securityDepositCurrency ?? pay.currency ?? '')}</span> — לא הוצאה
              </span>
            )}
            {d.freeCancellationUntil && <span>ביטול חינם עד {formatDate(d.freeCancellationUntil)}</span>}
          </div>
        )}

        {hasMore && (
          <details className="group text-xs text-gray-600">
            <summary className="cursor-pointer select-none text-indigo-600 hover:underline">פרטים נוספים</summary>
            <div className="mt-2 space-y-1.5">
              {car.models && <p dir="auto">דגמים: {car.models}</p>}
              {car.inclusions?.length ? <p dir="auto">כלול: {car.inclusions.join(' · ')}</p> : null}
              {car.offers?.length ? <p dir="auto" className="text-gray-400">הוצעו בתוספת תשלום (לא נרכשו): {car.offers.join(' · ')}</p> : null}
              {car.fuelPolicy && <p dir="auto">דלק: {car.fuelPolicy}</p>}
              {car.priceNote && <p className="text-amber-700">{car.priceNote}</p>}
            </div>
          </details>
        )}

        <BookingInfo item={flight} price={flight.price} onShowSource={onShowSource} showDeposit={false} />
      </CardBody>
    </Card>
  );
}
