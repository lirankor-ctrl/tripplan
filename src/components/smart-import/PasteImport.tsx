'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Sparkles } from 'lucide-react';
import { newRequestId } from '@/lib/smart-import/api';
import { runSmartImport } from '@/lib/smart-import/importFlow';
import { Button } from '@/components/ui/Button';
import { Card, CardBody } from '@/components/ui/Card';
import { withTrip } from '@/lib/smart-import/nav';
import { useImportTripId, useLeaveGuard } from './useImportNav';

const MAX_CHARS = 100_000;

export function PasteImport({ preferredTripId }: { preferredTripId?: string }) {
  const router = useRouter();
  const [text, setText] = useState('');
  // One idempotency key per text: a double tap or a retry after a network
  // error replays the same import instead of creating a second one.
  const [requestId, setRequestId] = useState(newRequestId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const tripId = useImportTripId();
  // Pasted text not imported yet, or an import running.
  useLeaveGuard(busy || !!text.trim());

  const onChange = (value: string) => {
    setText(value);
    setRequestId(newRequestId());
    setError(null);
    setNotes([]);
  };

  const run = async () => {
    setBusy(true);
    setError(null);
    setNotes([]);
    try {
      let r;
      try {
        r = await runSmartImport({ text, requestId, preferredTripId });
      } catch (e) {
        // Never lose the paste silently: nothing was saved, say what to do.
        setError(e instanceof Error && e.message ? e.message : 'ניתוח הטקסט נכשל ושום דבר לא נשמר. נסו להדביק רק את גוף המייל, או הוסיפו את ההזמנה ידנית.');
        return;
      }
      if (r.status === 'no_booking') {
        setNotes([...r.notes, 'לא נשמר דבר. ודאו שהודבק כל גוף המייל — כולל התאריכים, פרטי ההזמנה והתשלום — או הוסיפו את ההזמנה ידנית.']);
        return;
      }
      router.push(withTrip(`/import/history/${r.result.import_id}`, tripId));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardBody className="space-y-3">
        <label htmlFor="si-text" className="block text-sm font-medium text-gray-700">
          הדביקו כאן מייל אישור הזמנה (אפשר כמה מיילים יחד)
        </label>
        <textarea
          id="si-text"
          dir="auto"
          value={text}
          onChange={e => onChange(e.target.value.slice(0, MAX_CHARS))}
          rows={12}
          placeholder="טיסה, מלון, רכב, מסעדה, כרטיסים, ביטוח…"
          className="w-full rounded-xl border border-gray-200 bg-gray-50 px-4 py-3 text-sm focus:border-indigo-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-100"
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs text-gray-400">{text.length.toLocaleString('he-IL')} / {MAX_CHARS.toLocaleString('he-IL')} תווים</span>
          <Button onClick={run} disabled={busy || !text.trim()}>
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
            {busy ? 'מנתח…' : 'ייבוא חכם'}
          </Button>
        </div>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        {notes.map(n => <p key={n} className="text-sm text-amber-700 bg-amber-50 rounded-xl px-3 py-2">{n}</p>)}
      </CardBody>
    </Card>
  );
}
