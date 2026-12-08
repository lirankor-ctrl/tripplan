'use client';
import type { BookingCategory, Fields } from '@/lib/smart-import/types';
import { FIELD_SPECS, PAYMENT_STATUS_LABELS, type FieldSpec } from '@/lib/smart-import/fields';
import { ACTIVITY_TYPES, ACTIVITY_TYPE_LABELS } from '@/lib/activityTypes';
import { cn } from '@/lib/utils';

const CURRENCIES = ['₪', '$', '€', '£', '¥', 'CHF'];

const inputCls = 'w-full rounded-lg border bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-100';

interface Props {
  category: BookingCategory;
  fields: Fields;
  flagged: Record<string, string>;   // field → issue message
  evidence: Record<string, string>;
  onChange: (key: string, value: string) => void;
  disabled?: boolean;
}

function Control({ spec, value, onChange, disabled }: { spec: FieldSpec; value: string; onChange: (v: string) => void; disabled?: boolean }) {
  const common = { id: `f-${spec.key}`, disabled, className: cn(inputCls, 'border-gray-200') };
  switch (spec.type) {
    case 'date': return <input type="date" {...common} value={value} onChange={e => onChange(e.target.value)} />;
    case 'time': return <input type="time" {...common} value={value} onChange={e => onChange(e.target.value)} />;
    case 'amount':
    case 'number':
      return <input inputMode="decimal" dir="ltr" {...common} value={value} onChange={e => onChange(e.target.value.replace(/[^\d.]/g, ''))} />;
    case 'currency': {
      const options = value && !CURRENCIES.includes(value) ? [value, ...CURRENCIES] : CURRENCIES;
      return (
        <select {...common} value={value} onChange={e => onChange(e.target.value)}>
          <option value="">—</option>
          {options.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
      );
    }
    case 'payment':
      return (
        <select {...common} value={value} onChange={e => onChange(e.target.value)}>
          <option value="">לא ידוע</option>
          {Object.entries(PAYMENT_STATUS_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      );
    case 'activity':
      return (
        <select {...common} value={value} onChange={e => onChange(e.target.value)}>
          {ACTIVITY_TYPES.map(t => <option key={t} value={t}>{ACTIVITY_TYPE_LABELS[t]}</option>)}
        </select>
      );
    default:
      return <input type="text" dir="auto" {...common} value={value} onChange={e => onChange(e.target.value)} />;
  }
}

export function FieldEditor({ category, fields, flagged, evidence, onChange, disabled }: Props) {
  const specs = FIELD_SPECS[category];
  // Main fields, plus any secondary field that needs attention; the rest of
  // the secondary details stay folded so the review stays short.
  const main = specs.filter(s => !s.secondary || flagged[s.key]);
  const more = specs.filter(s => s.secondary && !flagged[s.key]);
  const moreFilled = more.filter(s => fields[s.key]).length;

  const renderField = (spec: FieldSpec) => {
    const issue = flagged[spec.key];
    return (
      <div key={spec.key} className={cn('space-y-1 rounded-lg min-w-0', issue && 'bg-amber-50 p-2 -m-0.5 ring-1 ring-amber-200')}>
        <label htmlFor={`f-${spec.key}`} className="block text-xs font-medium text-gray-600">
          {spec.label}{spec.required && <span className="text-red-500"> *</span>}
        </label>
        <Control spec={spec} value={fields[spec.key] ?? ''} onChange={v => onChange(spec.key, v)} disabled={disabled} />
        {issue && <p className="text-xs text-amber-700">{issue}</p>}
        {evidence[spec.key] && (
          <p className={cn('text-[11px] break-words', issue ? 'text-amber-900/70' : 'text-gray-400 truncate')} dir="auto" title={evidence[spec.key]}>
            מקור: {evidence[spec.key]}
          </p>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">{main.map(renderField)}</div>
      {more.length > 0 && (
        <details className="rounded-xl border border-gray-100 p-3">
          <summary className="cursor-pointer select-none text-sm text-indigo-600">
            פרטים נוספים{moreFilled ? ` (${moreFilled} זוהו)` : ''}
          </summary>
          <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
            {[...more.filter(s => fields[s.key]), ...more.filter(s => !fields[s.key])].map(renderField)}
          </div>
        </details>
      )}
    </div>
  );
}
