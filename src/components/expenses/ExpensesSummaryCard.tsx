'use client';
import { Card, CardBody } from '@/components/ui/Card';
import { formatDate, cn } from '@/lib/utils';
import { formatCurrency, CURRENCY_NAMES_HE } from '@/lib/currency/codes';
import { RATES_SOURCE, type RateTable } from '@/lib/currency/rates';
import type { ConvertedTotal } from '@/lib/currency/convert';
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react';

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

// What the big number area shows. A converted total is shown only when
// rates are actually available — never a misleading "₪0".
export function totalState(summary: ConvertedTotal, table: RateTable | null, loading: boolean): 'total' | 'partial' | 'loading' | 'unavailable' {
  if (summary.complete) return 'total';
  if (!table) return loading ? 'loading' : 'unavailable';
  return 'partial';   // rates loaded, but some currency has no rate
}

function rateDateText(dates: string[]): string | null {
  if (!dates.length) return null;
  const first = formatDate(dates[0]), last = formatDate(dates[dates.length - 1]);
  return first === last ? first : `${first}–${last}`;
}

export function ExpensesSummaryCard(p: Props) {
  const { summary, display } = p;
  const foreign = summary.originals.some(o => o.code !== display);
  const state = totalState(summary, p.table, p.ratesLoading);
  const rateDate = rateDateText(summary.rateDates);

  const refreshButton = (label: string) => (
    <button
      type="button"
      onClick={p.onRefresh}
      disabled={p.ratesLoading || !p.canRefresh}
      className="flex items-center gap-1 rounded-md px-2 py-1 text-indigo-600 hover:bg-indigo-50 disabled:text-gray-300 disabled:hover:bg-transparent"
      title={p.canRefresh ? 'רענון שערי מטבע' : 'אפשר לרענן שוב בעוד רגע'}
    >
      <RefreshCw className={cn('w-3.5 h-3.5', p.ratesLoading && 'animate-spin')} />
      {label}
    </button>
  );

  return (
    <Card className="mb-6">
      <CardBody className="p-5 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm text-gray-500">
              סך כל ההוצאות{state === 'total' && foreign ? ' (משוער)' : state === 'partial' ? ' (חלקי)' : ''}
            </p>
            {(state === 'total' || state === 'partial') && (
              <p className="text-3xl font-bold text-indigo-700 mt-1 whitespace-nowrap" dir="ltr" style={{ textAlign: 'right' }} data-testid="fx-total">
                {foreign ? '≈ ' : ''}{formatCurrency(summary.total, display)}
              </p>
            )}
            {state === 'loading' && (
              <p className="mt-2 flex items-center gap-2 text-sm text-gray-500" data-testid="fx-loading">
                <Loader2 className="w-4 h-4 animate-spin" /> טוען שערי מטבע…
              </p>
            )}
            {state === 'unavailable' && (
              <p className="mt-2 text-sm font-medium text-amber-700" data-testid="fx-unavailable">
                לא ניתן להמיר ל-{display} כרגע
              </p>
            )}
          </div>
          <select
            value={display}
            onChange={e => p.onDisplayChange(e.target.value)}
            className="flex-shrink-0 rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-indigo-100"
            aria-label="מטבע תצוגה"
            data-testid="fx-currency"
          >
            {p.options.map(c => <option key={c} value={c}>{c}{CURRENCY_NAMES_HE[c] ? ` · ${CURRENCY_NAMES_HE[c]}` : ''}</option>)}
          </select>
        </div>

        {state === 'unavailable' && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
            <span className="flex items-start gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
              {p.ratesError ?? 'לא ניתן לטעון שערי מטבע כרגע.'} הסכומים מוצגים במטבע המקורי.
            </span>
            {refreshButton('נסו שוב')}
          </div>
        )}

        {state === 'partial' && (
          <p className="flex items-start gap-1.5 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
            <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
            <span>
              הסכום חלקי: אין שער המרה עבור {summary.missing.join(', ')}. סכומים אלה מוצגים במטבע המקורי ואינם כלולים בסך הכל.
            </span>
          </p>
        )}

        {summary.originals.length > 0 && (foreign || summary.originals.length > 1) && (
          <div className="flex flex-wrap gap-1.5">
            {summary.originals.map(o => (
              <span key={o.code} className={cn('rounded-full px-2.5 py-0.5 text-gray-700 bg-gray-100', state === 'unavailable' ? 'text-sm font-semibold' : 'text-xs')} dir="ltr">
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

        {foreign && p.table && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 pt-2 text-[11px] text-gray-400">
            <span data-testid="fx-source">
              הערכה לפי שערי ייחוס של בנקים מרכזיים ({RATES_SOURCE}{rateDate ? `, ${rateDate}` : ''}) — לא החיוב בפועל בכרטיס האשראי.
              {p.ratesStale && <span className="text-amber-600"> {p.ratesError ?? 'העדכון נכשל.'} מוצגים השערים האחרונים שנשמרו.</span>}
            </span>
            {refreshButton('רענון')}
          </div>
        )}
      </CardBody>
    </Card>
  );
}
