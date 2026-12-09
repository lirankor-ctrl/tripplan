'use client';
import { Card, CardBody } from '@/components/ui/Card';
import { formatDate } from '@/lib/utils';
import { formatCurrency, CURRENCY_NAMES_HE } from '@/lib/currency/codes';
import { RATES_SOURCE, type RateTable } from '@/lib/currency/rates';
import type { ConvertedTotal } from '@/lib/currency/convert';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { cn } from '@/lib/utils';

interface Props {
  summary: ConvertedTotal;
  display: string;
  options: string[];
  onDisplayChange: (code: string) => void;
  table: RateTable | null;
  ratesLoading: boolean;
  ratesStale: boolean;
  ratesError?: string;
  onRefresh: () => void;
  canRefresh: boolean;
  points: Array<[string, number]>;
  unparseableCount: number;
}

// One converted grand total, the original amounts per currency, and where
// the rates came from. Converted values are estimates, never card charges.
export function ExpensesSummaryCard(p: Props) {
  const { summary, display } = p;
  const converted = summary.originals.some(o => o.code !== display);
  const dates = summary.rateDates;
  const rateDate = dates.length ? (dates[0] === dates[dates.length - 1] ? formatDate(dates[0]) : `${formatDate(dates[0])}–${formatDate(dates[dates.length - 1])}`) : null;

  return (
    <Card className="mb-6">
      <CardBody className="p-5 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm text-gray-500">סך כל ההוצאות{converted ? ' (משוער)' : ''}</p>
            <p className="text-3xl font-bold text-indigo-700 mt-1" dir="ltr" style={{ textAlign: 'right' }}>
              {converted ? '≈ ' : ''}{formatCurrency(summary.total, display)}
            </p>
          </div>
          <label className="flex-shrink-0 text-xs text-gray-500">
            <span className="sr-only">מטבע תצוגה</span>
            <select
              value={display}
              onChange={e => p.onDisplayChange(e.target.value)}
              className="rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-indigo-100"
              aria-label="מטבע תצוגה"
            >
              {p.options.map(c => <option key={c} value={c}>{c}{CURRENCY_NAMES_HE[c] ? ` · ${CURRENCY_NAMES_HE[c]}` : ''}</option>)}
            </select>
          </label>
        </div>

        {!summary.complete && (
          <p className="flex items-start gap-1.5 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
            <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
            <span>
              הסכום חלקי: לא ניתן להמיר {summary.missing.join(', ')}
              {p.ratesLoading ? ' (טוען שערים…)' : p.ratesError ? ` — ${p.ratesError}` : ' — אין שער זמין למטבע זה'}.
              {' '}סכומים אלה מוצגים במטבע המקורי ואינם כלולים בסך הכל.
            </span>
          </p>
        )}

        {summary.originals.length > 0 && (converted || summary.originals.length > 1) && (
          <div className="flex flex-wrap gap-1.5">
            {summary.originals.map(o => (
              <span key={o.code} className="rounded-full bg-gray-100 px-2.5 py-0.5 text-xs text-gray-600" dir="ltr">
                {formatCurrency(o.total, o.code)}
              </span>
            ))}
          </div>
        )}

        {p.points.length > 0 && (
          <p className="text-xs text-gray-500">
            בנוסף שולמו בנקודות: {p.points.map(([prog, n]) => `${n.toLocaleString('en-US')}${prog ? ` ${prog}` : ''}`).join(' · ')} (לא נכלל בסכום)
          </p>
        )}
        {p.unparseableCount > 0 && (
          <p className="text-xs text-amber-600">
            {p.unparseableCount} פריט(ים) עם מחיר שלא ניתן לסכימה — מופיעים ברשימה אך לא בסך הכל.
          </p>
        )}

        {converted && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 pt-2 text-[11px] text-gray-400">
            <span>
              הערכה לפי שערי ייחוס של בנקים מרכזיים ({RATES_SOURCE}{rateDate ? `, ${rateDate}` : ''}) — לא החיוב בפועל בכרטיס האשראי.
              {p.ratesStale && <span className="text-amber-600"> {p.ratesError ?? 'לא ניתן לעדכן'} — מוצגים השערים האחרונים שנשמרו.</span>}
            </span>
            <button
              type="button"
              onClick={p.onRefresh}
              disabled={p.ratesLoading || !p.canRefresh}
              className="flex items-center gap-1 rounded-md px-1.5 py-1 text-indigo-600 hover:bg-indigo-50 disabled:text-gray-300 disabled:hover:bg-transparent"
              title={p.canRefresh ? 'רענון שערים' : 'אפשר לרענן פעם בדקה'}
            >
              <RefreshCw className={cn('w-3.5 h-3.5', p.ratesLoading && 'animate-spin')} />
              רענון
            </button>
          </div>
        )}
      </CardBody>
    </Card>
  );
}
