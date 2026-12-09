'use client';
import { useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, Copy, FileText, Image as ImageIcon, Loader2, RotateCcw, X } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import type { FileJob, JobStatus } from './useFileQueue';
import { withTrip } from '@/lib/smart-import/nav';
import { useImportTripId } from './useImportNav';

const STATUS: Record<JobStatus, { label: string; variant: 'gray' | 'blue' | 'green' | 'orange' | 'indigo' | 'purple' }> = {
  queued: { label: 'ממתין', variant: 'gray' },
  extracting: { label: 'מעבד', variant: 'blue' },
  ready: { label: 'מוכן לייבוא', variant: 'indigo' },
  importing: { label: 'מייבא', variant: 'blue' },
  saved: { label: 'נשמר', variant: 'green' },
  review: { label: 'דורש בדיקה', variant: 'orange' },
  duplicate: { label: 'כבר קיים', variant: 'gray' },
  no_booking: { label: 'לא זוהתה הזמנה', variant: 'orange' },
  failed: { label: 'נכשל', variant: 'orange' },
  cancelled: { label: 'בוטל', variant: 'gray' },
  skipped: { label: 'דולג', variant: 'gray' },
};

const kb = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))}KB` : `${(n / 1024 / 1024).toFixed(1)}MB`);

const METHOD: Record<string, string> = { pdf_text: 'טקסט מה-PDF', ocr: 'זיהוי טקסט (OCR)', mixed: 'PDF + זיהוי עמודים סרוקים' };

interface Props {
  job: FileJob;
  onCancel: () => void;
  onRetry: () => void;
  onRemove: () => void;
  onText: (t: string) => void;
}

export function FileJobRow({ job, onCancel, onRetry, onRemove, onText }: Props) {
  const tripId = useImportTripId();
  const ocr = job.extraction?.ocr;
  const lowOcr = !!ocr && ocr.confidence < 85;
  const [open, setOpen] = useState(false);
  const showText = open || (job.status === 'ready' && lowOcr);
  const busy = job.status === 'extracting' || job.status === 'importing';
  const s = STATUS[job.status];
  const Icon = job.type?.kind === 'image' ? ImageIcon : FileText;

  return (
    <li className="rounded-xl border border-gray-100 bg-white p-3 space-y-2" dir="rtl">
      <div className="flex items-start gap-2">
        <Icon className="w-5 h-5 text-gray-400 shrink-0 mt-0.5" aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-gray-800 truncate max-w-full" dir="auto" title={job.name}>{job.name}</span>
            <Badge variant={s.variant}>{s.label}</Badge>
            <span className="text-[11px] text-gray-400">{job.type?.label ?? ''} · {kb(job.file.size)}</span>
          </div>
          {job.extraction && job.status !== 'extracting' && (
            <p className="text-[11px] text-gray-500 mt-0.5">
              {METHOD[job.extraction.method]}{job.extraction.pages ? ` · ${job.extraction.pages} עמודים` : ''}
              {ocr ? ` · ודאות זיהוי ${ocr.confidence}%` : ''}
            </p>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {(job.status === 'extracting' || job.status === 'queued') && (
            <Button variant="ghost" size="sm" onClick={onCancel} aria-label="ביטול עיבוד"><X className="w-4 h-4" />ביטול</Button>
          )}
          {(job.status === 'failed' || job.status === 'cancelled') && job.type && (
            <Button variant="ghost" size="sm" onClick={onRetry}><RotateCcw className="w-4 h-4" />שוב</Button>
          )}
          {!busy && (
            <button type="button" onClick={onRemove} className="p-1.5 text-gray-400 hover:text-gray-600" aria-label="הסרה מהרשימה"><X className="w-4 h-4" /></button>
          )}
        </div>
      </div>

      {busy && (
        <div className="space-y-1">
          <div className="h-1.5 rounded-full bg-gray-100 overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={100}
            aria-valuenow={Math.round(job.progress * 100)} aria-label={`התקדמות ${job.name}`}>
            <div className="h-full bg-indigo-500 transition-all" style={{ width: `${Math.max(4, job.progress * 100)}%` }} />
          </div>
          <p className="text-[11px] text-gray-500 flex items-center gap-1">
            <Loader2 className="w-3 h-3 animate-spin" />{job.status === 'importing' ? 'מנתח ושומר…' : `${job.stage ?? 'מעבד'}…`}
          </p>
        </div>
      )}

      {job.error && <p role="alert" className="text-xs text-red-600 flex items-start gap-1"><AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />{job.error}</p>}
      {job.extraction?.warnings.map(w => <p key={w} className="text-xs text-amber-700">{w}</p>)}
      {job.notes?.map(n => <p key={n} className="text-xs text-amber-700">{n}</p>)}
      {job.status === 'no_booking' && <p className="text-xs text-gray-600">לא נשמר דבר. אפשר לתקן את הטקסט למטה ולנסות שוב, או להוסיף את ההזמנה ידנית.</p>}

      {job.counts && (
        <p className="text-xs text-gray-600 flex flex-wrap items-center gap-x-3 gap-y-1">
          {job.counts.saved > 0 && <span className="text-green-700 flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" />{job.counts.saved} נשמרו</span>}
          {job.counts.review > 0 && <span className="text-amber-700">{job.counts.review} לבדיקה</span>}
          {job.counts.duplicate > 0 && <span className="text-gray-500 flex items-center gap-1"><Copy className="w-3.5 h-3.5" />{job.counts.duplicate} כבר קיימות</span>}
          {job.originalStored === false && <span className="text-amber-700">הקובץ המקורי לא נשמר (הטקסט נשמר)</span>}
          {job.importId && <Link href={withTrip(`/import/history/${job.importId}`, tripId)} className="text-indigo-600 hover:underline">לפרטים ולבדיקה ←</Link>}
        </p>
      )}

      {(job.status === 'ready' || job.status === 'no_booking') && job.text !== undefined && (
        <div>
          <button type="button" onClick={() => setOpen(o => !o)} className="text-xs text-indigo-600 flex items-center gap-1">
            {showText ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            {showText ? 'הסתרת הטקסט שזוהה' : 'הצגה ותיקון של הטקסט שזוהה'}
          </button>
          {showText && (
            <>
              {lowOcr && <p className="text-xs text-amber-700 mt-1">הטקסט זוהה מתמונה — בדקו במיוחד תאריכים, שעות, מספרי הזמנה וסכומים. ההזמנה לא תישמר אוטומטית אם יש ספק.</p>}
              <textarea
                dir="auto" value={job.text} onChange={e => onText(e.target.value)} rows={8} aria-label={`הטקסט שזוהה ב-${job.name}`}
                className="mt-1 w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 text-xs focus:border-indigo-400 focus:bg-white focus:outline-none"
              />
              {job.status === 'no_booking' && <Button size="sm" variant="secondary" onClick={onRetry}>ניסיון ייבוא עם הטקסט המתוקן</Button>}
            </>
          )}
        </div>
      )}
    </li>
  );
}
