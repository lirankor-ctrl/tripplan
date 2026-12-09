'use client';
import { useState } from 'react';
import Link from 'next/link';
import { ClipboardPaste, FileText, History, Image as ImageIcon, ShieldCheck } from 'lucide-react';
import { cn } from '@/lib/utils';
import { PasteImport } from './PasteImport';
import { FileImport } from './FileImport';
import { useFileQueue } from './useFileQueue';
import { withTrip } from '@/lib/smart-import/nav';
import { useImportTripId } from './useImportNav';

type Tab = 'text' | 'pdf' | 'image';

const TABS: Array<{ id: Tab; label: string; Icon: typeof FileText }> = [
  { id: 'text', label: 'הדבקת טקסט', Icon: ClipboardPaste },
  { id: 'pdf', label: 'העלאת PDF', Icon: FileText },
  { id: 'image', label: 'העלאת תמונה', Icon: ImageIcon },
];

export function ImportWizard({ preferredTripId: fromRoute }: { preferredTripId?: string }) {
  const [tab, setTab] = useState<Tab>('text');
  // The trip Smart Import was opened from (route or ?trip=) stays the preferred destination.
  const tripId = useImportTripId();
  const preferredTripId = fromRoute ?? tripId;
  // One queue for both file tabs: switching tabs keeps the files in progress.
  const queue = useFileQueue(preferredTripId);

  return (
    <div className="space-y-4" dir="rtl">
      <div role="tablist" aria-label="אופן הייבוא" className="grid grid-cols-3 gap-1 rounded-2xl bg-gray-100 p-1">
        {TABS.map(({ id, label, Icon }) => (
          <button
            key={id} type="button" role="tab" aria-selected={tab === id} aria-controls={`si-panel-${id}`} id={`si-tab-${id}`}
            onClick={() => setTab(id)}
            className={cn('flex items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-xs sm:text-sm font-medium transition-colors',
              tab === id ? 'bg-white text-indigo-700 shadow-sm' : 'text-gray-600 hover:text-gray-800')}
          >
            <Icon className="w-4 h-4 shrink-0" aria-hidden /><span className="truncate">{label}</span>
          </button>
        ))}
      </div>

      <div role="tabpanel" id={`si-panel-${tab}`} aria-labelledby={`si-tab-${tab}`}>
        {tab === 'text' ? <PasteImport preferredTripId={preferredTripId} /> : <FileImport kind={tab} queue={queue} />}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-500">
        <span className="flex items-center gap-1.5">
          <ShieldCheck className="w-4 h-4 text-green-600 shrink-0" />
          {tab === 'text' ? 'הניתוח מתבצע במכשיר שלך. המקור נשמר באופן פרטי בחשבונך בלבד.'
            : 'קריאת הקובץ וזיהוי הטקסט מתבצעים במכשיר שלך. הקובץ המקורי נשמר באופן פרטי בחשבונך בלבד.'}
        </span>
        <Link href={withTrip('/import/history', tripId)} className="flex items-center gap-1 text-indigo-600 hover:underline">
          <History className="w-4 h-4" /> היסטוריית ייבוא
        </Link>
      </div>
    </div>
  );
}
