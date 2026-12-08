'use client';
import type { Fields } from '@/lib/smart-import/types';
import { expenseAmount, paymentFromFields } from '@/lib/smart-import/toBooking';
import { formatMoney, paymentBreakdown } from '@/lib/expenses';
import { Receipt, AlertTriangle } from 'lucide-react';

// What this booking will add to the trip's expenses, and why — shown before
// the user confirms. Reads the (editable) review fields, so edits show up live.
export function ExpenseSummary({ fields, includedElsewhere }: { fields: Fields; includedElsewhere?: boolean }) {
  const amount = expenseAmount(fields);
  const notes = (fields.paymentNotes ?? '').split('\n').filter(Boolean);
  if (includedElsewhere && amount == null) return null;
  if (amount == null && !notes.length) return null;
  const pay = paymentFromFields(fields);
  const lines = pay ? paymentBreakdown(pay) : [];
  return (
    <div className="rounded-xl border border-gray-100 bg-gray-50/70 p-3 text-sm space-y-1" dir="rtl">
      <p className="flex items-center gap-1.5 font-medium text-gray-800">
        <Receipt className="w-4 h-4 text-gray-500" />
        {amount != null && fields.currency
          ? <>יירשם כהוצאה: <span dir="ltr" className="font-semibold">{formatMoney(amount, fields.currency)}</span></>
          : 'לא תירשם הוצאה עד שיאושרו מחיר ומטבע'}
      </p>
      {lines.map(l => <p key={l} className="text-xs text-gray-500" dir="auto">{l}</p>)}
      {notes.map(n => (
        <p key={n} className="flex items-start gap-1.5 text-xs text-amber-800">
          <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />{n}
        </p>
      ))}
    </div>
  );
}
