import type { BookingMeta } from '@/lib/types';
import { displayPrice } from '@/lib/expenses';
import { Badge } from './Badge';

// Booking facts shared by module cards. Renders nothing for rows that have
// none of them (manually entered or pre-migration bookings).
export function BookingInfo({ item, price }: { item: BookingMeta; price?: string }) {
  const cancelled = item.bookingStatus === 'cancelled';
  const included = !price && !!item.details?.priceIncludedWith;
  if (!cancelled && !item.bookingReference && !price && !included) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 mt-3 text-right" dir="rtl">
      {cancelled && <Badge variant="orange">בוטל</Badge>}
      {item.bookingReference && (
        <span className="text-xs text-gray-500">מס׳ הזמנה: <span dir="ltr" className="font-mono">{item.bookingReference}</span></span>
      )}
      {price && (
        <span className={cancelled ? 'text-sm font-semibold text-gray-400 line-through mr-auto' : 'text-sm font-semibold text-green-600 mr-auto'}>
          {displayPrice(price)}
        </span>
      )}
      {included && <span className="text-xs text-gray-400 mr-auto">המחיר כלול בהזמנה המשויכת</span>}
    </div>
  );
}
