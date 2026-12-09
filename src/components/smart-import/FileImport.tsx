'use client';
import { useRef, useState } from 'react';
import { Camera, Loader2, Sparkles, Upload } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card, CardBody } from '@/components/ui/Card';
import { FILE_LIMITS } from '@/lib/smart-import/files/limits';
import { FileJobRow } from './FileJobRow';
import type { useFileQueue } from './useFileQueue';

type Queue = ReturnType<typeof useFileQueue>;

const ACCEPT = {
  pdf: 'application/pdf,.pdf',
  image: 'image/jpeg,image/png,image/webp,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.heic,.heif',
};

const GROUPS: Array<{ title: string; statuses: string[] }> = [
  { title: 'בתהליך', statuses: ['queued', 'extracting', 'ready', 'importing'] },
  { title: 'נשמרו', statuses: ['saved', 'duplicate'] },
  { title: 'דורשים בדיקה', statuses: ['review', 'no_booking'] },
  { title: 'נכשלו', statuses: ['failed', 'cancelled', 'skipped'] },
];

export function FileImport({ kind, queue }: { kind: 'pdf' | 'image'; queue: Queue }) {
  const pick = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const { jobs } = queue;
  const ready = jobs.filter(j => j.status === 'ready').length;
  const busyImport = jobs.some(j => j.status === 'importing');
  const busyExtract = jobs.some(j => j.status === 'extracting' || j.status === 'queued');

  const onFiles = (list: FileList | null) => {
    if (list?.length) void queue.addFiles(list);
  };

  return (
    <Card>
      <CardBody className="space-y-4">
        <div
          onDragOver={e => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={e => { e.preventDefault(); setDrag(false); onFiles(e.dataTransfer.files); }}
          className={`rounded-2xl border-2 border-dashed p-6 text-center transition-colors ${drag ? 'border-indigo-400 bg-indigo-50' : 'border-gray-200 bg-gray-50'}`}
        >
          <Upload className="w-8 h-8 mx-auto text-gray-400" aria-hidden />
          <p className="mt-2 text-sm text-gray-700">
            {kind === 'pdf' ? 'גררו לכאן קובצי PDF של אישורי הזמנה' : 'גררו לכאן צילומי מסך או תמונות של אישורי הזמנה'}
          </p>
          <p className="text-xs text-gray-400 mt-1">
            {kind === 'pdf' ? `עד ${FILE_LIMITS.maxFiles} קבצים, ${FILE_LIMITS.maxFileBytes / 1024 / 1024}MB לקובץ, ${FILE_LIMITS.maxPdfPages} עמודים`
              : `JPG, PNG, WEBP, HEIC · עד ${FILE_LIMITS.maxFiles} קבצים, ${FILE_LIMITS.maxFileBytes / 1024 / 1024}MB לקובץ`}
          </p>
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            <Button variant="secondary" onClick={() => pick.current?.click()}>
              <Upload className="w-4 h-4" />{kind === 'pdf' ? 'בחירת קבצים' : 'בחירת תמונות'}
            </Button>
            {kind === 'image' && (
              <Button variant="secondary" onClick={() => camera.current?.click()}><Camera className="w-4 h-4" />צילום</Button>
            )}
          </div>
          <input ref={pick} type="file" className="hidden" multiple accept={ACCEPT[kind]} data-testid={`si-file-${kind}`}
            onChange={e => { onFiles(e.target.files); e.target.value = ''; }} />
          <input ref={camera} type="file" className="hidden" accept="image/*" capture="environment"
            onChange={e => { onFiles(e.target.files); e.target.value = ''; }} />
        </div>

        {GROUPS.map(g => {
          const list = jobs.filter(j => g.statuses.includes(j.status));
          if (!list.length) return null;
          return (
            <section key={g.title} className="space-y-2" aria-label={g.title}>
              <h3 className="text-xs font-semibold text-gray-500">{g.title} ({list.length})</h3>
              <ul className="space-y-2">
                {list.map(j => (
                  <FileJobRow key={j.id} job={j} onCancel={() => queue.cancel(j.id)} onRetry={() => queue.retry(j.id)}
                    onRemove={() => queue.remove(j.id)} onText={t => queue.setText(j.id, t)} />
                ))}
              </ul>
            </section>
          );
        })}

        {jobs.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button type="button" className="text-xs text-gray-500 hover:underline" onClick={queue.clearFinished}>ניקוי שהסתיימו</button>
            <Button onClick={() => void queue.importReady()} disabled={!ready || busyImport}>
              {busyImport ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
              {busyImport ? 'מייבא…' : ready ? `ייבוא ${ready === 1 ? 'קובץ אחד' : `${ready} קבצים`}` : busyExtract ? 'מעבד קבצים…' : 'ייבוא'}
            </Button>
          </div>
        )}
      </CardBody>
    </Card>
  );
}
