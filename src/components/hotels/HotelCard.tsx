'use client';
import type { Hotel } from '@/lib/types';
import { formatMoney } from '@/lib/expenses';
import { formatDate } from '@/lib/utils';
import { Card, CardBody } from '@/components/ui/Card';
import { BookingInfo } from '@/components/ui/BookingInfo';
import { Hotel as HotelIcon, Pencil, Trash2, MapPin, Calendar, BedDouble } from 'lucide-react';

const MEAL: Record<string, string> = {
  breakfast: 'ארוחת בוקר כלולה', 'half board': 'חצי פנסיון', 'full board': 'פנסיון מלא',
  'all inclusive': 'הכול כלול', 'room only': 'לינה בלבד',
};
const AMENITY: Record<string, string> = {
  'Mountain view': 'נוף להרים', 'Sea view': 'נוף לים', 'Lake view': 'נוף לאגם', Balcony: 'מרפסת',
  Parking: 'חניה', Pool: 'בריכה', Spa: 'ספא', Kitchen: 'מטבח', 'Air conditioning': 'מיזוג',
  WiFi: 'WiFi', 'Ski-in/ski-out': 'סקי עד הדלת',
};

function heDate(iso?: string) {
  return iso ? formatDate(iso) : '';
}

export function HotelCard({ hotel, onEdit, onDelete, onShowSource }: {
  hotel: Hotel; onEdit: () => void; onDelete: () => void; onShowSource?: () => void;
}) {
  const d = hotel.details ?? {};
  const imported = !!(d.roomName || d.checkInTime || d.cancellationTiers?.length || d.mealPlan);
  const stay = [
    d.nights && `${d.nights} לילות`,
    d.rooms && `${d.rooms} ${d.rooms === 1 ? 'חדר' : 'חדרים'}`,
    d.guests && `${d.guests} אורחים`,
  ].filter(Boolean).join(' · ');
  const room = [d.roomName, d.roomType].filter(Boolean).join(' · ');
  const meal = d.mealPlan ? MEAL[d.mealPlan.toLowerCase()] ?? d.mealPlan : undefined;
  const amenities = (d.amenities ?? '').split(',').map(a => a.trim()).filter(Boolean).slice(0, 5);
  const tiers = d.cancellationTiers ?? [];
  const hasMore = tiers.length > 0 || !!d.cancellationNotes?.length || !!d.phone || !!d.website || !!d.email
    || (imported && !!hotel.notes) || (!tiers.length && !!d.cancellationPolicy);

  return (
    <Card>
      <CardBody className="p-4 sm:p-5 space-y-2.5" dir="rtl">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 bg-purple-50 rounded-xl flex items-center justify-center flex-shrink-0">
              <HotelIcon className="w-5 h-5 text-purple-500" />
            </div>
            <div className="min-w-0">
              <h3 className="font-semibold text-gray-900 break-words" dir="auto">{hotel.hotelName || 'מלון ללא שם'}</h3>
              {hotel.city && (
                <div className="flex items-center gap-1 text-gray-500 text-sm">
                  <MapPin className="w-3 h-3 flex-shrink-0" />{hotel.city}
                </div>
              )}
              {d.address && <p className="text-[11px] leading-snug text-gray-400 break-words" dir="auto">{d.address}</p>}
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

        {(hotel.arrivalDate || hotel.departureDate) && (
          <div className="flex items-start gap-2 text-sm text-gray-600">
            <Calendar className="w-4 h-4 mt-0.5 text-purple-400 flex-shrink-0" />
            <div>
              <span>
                {heDate(hotel.arrivalDate)}{d.checkInTime && <span dir="ltr"> {d.checkInTime}</span>}
                {hotel.arrivalDate && hotel.departureDate && ' — '}
                {heDate(hotel.departureDate)}{d.checkOutTime && <span dir="ltr"> {d.checkOutTime}</span>}
              </span>
              {stay && <p className="text-xs text-gray-500">{stay}</p>}
            </div>
          </div>
        )}

        {(room || meal) && (
          <div className="flex items-start gap-2 text-sm text-gray-600">
            <BedDouble className="w-4 h-4 mt-0.5 text-purple-400 flex-shrink-0" />
            <div className="min-w-0">
              {room && <p className="break-words" dir="auto">{room}</p>}
              {meal && <p className="text-xs text-gray-500">{meal}</p>}
            </div>
          </div>
        )}

        {amenities.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {amenities.map(a => <span key={a} className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] text-gray-600">{AMENITY[a] ?? a}</span>)}
          </div>
        )}

        {!imported && hotel.notes && <p className="text-sm text-gray-500 bg-gray-50 rounded-lg px-3 py-2">{hotel.notes}</p>}
        {d.freeCancellationUntil && <p className="text-xs text-gray-500">ביטול חינם עד {formatDate(d.freeCancellationUntil)}</p>}

        {hasMore && (
          <details className="text-xs text-gray-600">
            <summary className="cursor-pointer select-none text-indigo-600 hover:underline">
              {tiers.length ? 'מדיניות ביטול ופרטים נוספים' : 'פרטים נוספים'}
            </summary>
            <div className="mt-2 space-y-2">
              {tiers.length > 0 && (
                <ul className="space-y-0.5">
                  {tiers.map((t, i) => (
                    <li key={i}>
                      {t.from ? `מ-${formatDate(t.from)}: ` : ''}{t.percent != null ? `${t.percent}% ` : ''}
                      {t.amount != null && <span dir="ltr">({formatMoney(t.amount, t.currency ?? d.payment?.currency ?? '')})</span>}
                    </li>
                  ))}
                </ul>
              )}
              {!tiers.length && d.cancellationPolicy && <p dir="auto">ביטול: {d.cancellationPolicy}</p>}
              {d.cancellationNotes?.map((n, i) => <p key={i} className="text-gray-400 break-words" dir="auto">{n}</p>)}
              {(d.phone || d.website || d.email) && (
                <p className="flex flex-wrap gap-x-3 gap-y-1">
                  {d.phone && <a href={`tel:${d.phone.replace(/[^\d+]/g, '')}`} className="text-indigo-600" dir="ltr">{d.phone}</a>}
                  {d.email && <a href={`mailto:${d.email}`} className="text-indigo-600" dir="ltr">{d.email}</a>}
                  {d.website && (
                    <a href={/^https?:\/\//i.test(d.website) ? d.website : `https://${d.website}`} target="_blank" rel="noopener noreferrer nofollow" className="text-indigo-600 break-all" dir="ltr">
                      {d.website.replace(/^https?:\/\//i, '').replace(/\/$/, '')}
                    </a>
                  )}
                </p>
              )}
              {imported && hotel.notes && <p className="text-gray-500 whitespace-pre-line">{hotel.notes}</p>}
            </div>
          </details>
        )}

        <BookingInfo item={hotel} price={hotel.price} onShowSource={onShowSource} />
      </CardBody>
    </Card>
  );
}
