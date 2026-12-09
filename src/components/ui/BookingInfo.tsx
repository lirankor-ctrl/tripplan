import type { BookingMeta } from '@/lib/types';
import { displayPrice, paymentBreakdown } from '@/lib/expenses';
import { FileText } from 'lucide-react';
import { Badge } from './Badge';

// Booking facts shared by module cards. Renders nothing for rows that have
// none of them (manually entered or pre-migration bookings).
export function BookingInfo({ item, price, onShowSource, showDeposit = true }: { item: BookingMeta; price?: string; onShowSource?: () => void; showDeposit?: boolean }) {
  const cancelled = item.bookingStatus === 'cancelled';
  const included = !price && !!item.details?.priceIncludedWith;
  const breakdown = price && item.details?.payment ? paymentBreakdown(item.details.payment, { securityDeposit: showDeposit }) : [];
  const source = onShowSource && item.importSourceId;
  if (!cancelled && !item.bookingReference && !price && !included && !source) return null;
  return (
    <div className="mt-3 space-y-1 text-right" dir="rtl">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {cancelled && <Badge variant="orange">בוטל</Badge>}
        {item.bookingReference && (
          <span className="text-xs text-gray-500">מס׳ הזמנה: <span dir="ltr" className="font-mono">{item.bookingReference}</span></span>
        )}
        {source && (
          <button type="button" onClick={onShowSource} className="inline-flex items-center gap-1 text-xs text-indigo-600 hover:underline">
            <FileText className="w-3.5 h-3.5" />אישור מקורי
          </button>
        )}
        {price && (
          <span className={cancelled ? 'text-sm font-semibold text-gray-400 line-through mr-auto' : 'text-sm font-semibold text-green-600 mr-auto'} dir="ltr">
            {displayPrice(price)}
          </span>
        )}
        {included && <span className="text-xs text-gray-400 mr-auto">המחיר כלול בהזמנה המשויכת</span>}
      </div>
      {breakdown.length > 0 && (
        <p className="text-[11px] leading-snug text-gray-400 break-words">{breakdown.join(' · ')}</p>
      )}
    </div>
  );
}
