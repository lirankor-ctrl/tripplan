'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { tripsStorage } from '@/lib/storage';
import { extractBookings } from '@/lib/smart-import/extract';
import { analyzeCandidates, tripsToLoad } from '@/lib/smart-import/analyze';
import { buildCommitPayload } from '@/lib/smart-import/stored';
import { commitImport, loadExistingBookings, newRequestId, sha256Hex } from '@/lib/smart-import/api';
import { normalizeText } from '@/lib/smart-import/text';
import { cleanEmailText } from '@/lib/smart-import/noise';
import { Button } from '@/components/ui/Button';
import { Card, CardBody } from '@/components/ui/Card';
import { History, Loader2, ShieldCheck, Sparkles } from 'lucide-react';

const MAX_CHARS = 100_000;

export function ImportWizard({ preferredTripId }: { preferredTripId?: string }) {
  const router = useRouter();
  const [text, setText] = useState('');
  // One idempotency key per text: a double tap or a retry after a network
  // error replays the same import instead of creating a second one.
  const [requestId, setRequestId] = useState(newRequestId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState<string[]>([]);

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
      const rawText = text.trim();
      let extraction;
      try {
        extraction = extractBookings(rawText);
      } catch {
        // Never lose the paste silently: nothing was saved, say what to do.
        setError('ניתוח הטקסט נכשל ושום דבר לא נשמר. נסו להדביק רק את גוף המייל, או הוסיפו את ההזמנה ידנית.');
        return;
      }
      if (!extraction.candidates.length) {
        setNotes([...extraction.notes, 'לא נשמר דבר. ודאו שהודבק כל גוף המייל — כולל התאריכים, פרטי ההזמנה והתשלום — או הוסיפו את ההזמנה ידנית.']);
        return;
      }

      const trips = await tripsStorage.getAll();
      const existingByTrip = await loadExistingBookings(tripsToLoad(extraction, trips, preferredTripId));
      const analyzed = analyzeCandidates({ extraction, trips, preferredTripId, existingByTrip });
      const cleaned = cleanEmailText(normalizeText(rawText));
      const firstLine = cleaned.subject ?? cleaned.text.split('\n').find(l => l.trim())?.trim() ?? 'טקסט מודבק';
      const payload = buildCommitPayload({
        requestId, preferredTripId, analyzed,
        source: { sha256: await sha256Hex(rawText), rawText, description: firstLine },
      });
      const result = await commitImport(payload);
      router.push(`/import/history/${result.import_id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4" dir="rtl">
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

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-500">
        <span className="flex items-center gap-1.5">
          <ShieldCheck className="w-4 h-4 text-green-600" />
          הניתוח מתבצע במכשיר שלך. המקור נשמר באופן פרטי בחשבונך בלבד.
        </span>
        <Link href="/import/history" className="flex items-center gap-1 text-indigo-600 hover:underline">
          <History className="w-4 h-4" /> היסטוריית ייבוא
        </Link>
      </div>
    </div>
  );
}
