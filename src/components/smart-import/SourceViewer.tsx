'use client';
import { useEffect, useState } from 'react';
import { Download, ExternalLink } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { LoadingState } from '@/components/ui/LoadingState';
import { getSource, signedUrl, type SourceRecord } from '@/lib/smart-import/files/storage';
import { safeFileName } from '@/lib/smart-import/files/signature';

interface Loaded { id: string; source?: SourceRecord | null; url?: string; error?: string }

// The preserved original: an uploaded PDF / image (through a short-lived
// signed URL to the owner's private file) and the text Smart Import read.
// Text is rendered as plain text only — never as HTML — because it is
// untrusted content.
export function SourceViewer({ sourceId, onClose }: { sourceId: string | null; onClose: () => void }) {
  // Keyed by source id, so a stale result never shows for another source.
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    if (!sourceId) return;
    let cancelled = false;
    (async () => {
      const source = await getSource(sourceId);
      const hasFile = source?.storagePath && source.uploadStatus === 'uploaded';
      const url = hasFile ? await signedUrl(source.storagePath!).catch(() => undefined) : undefined;
      if (!cancelled) setLoaded({ id: sourceId, source, url });
    })().catch(e => { if (!cancelled) setLoaded({ id: sourceId, error: e instanceof Error ? e.message : String(e) }); });
    return () => { cancelled = true; };
  }, [sourceId]);

  const current = loaded?.id === sourceId ? loaded : null;
  const src = current?.source;

  const download = async () => {
    if (!src?.storagePath) return;
    const ext = src.storagePath.split('.').pop() ?? '';
    const base = safeFileName(src.description ?? 'original', 'original');
    const name = base.toLowerCase().endsWith(`.${ext}`) ? base : `${base}.${ext}`;
    window.location.assign(await signedUrl(src.storagePath, name));
  };

  return (
    <Modal isOpen={!!sourceId} onClose={onClose} title="המקור המקורי" size="lg">
      {current?.error ? <p className="text-sm text-red-600">{current.error}</p>
        : !current ? <LoadingState label="טוען מקור..." />
        : !src ? <p className="text-sm text-gray-500">המקור לא נמצא (ייתכן שנמחק).</p>
        : (
          <div className="space-y-3" dir="rtl">
            {src.kind !== 'text' && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-medium text-gray-700 truncate" dir="auto">{src.description}</span>
                  {current.url && (
                    <>
                      <a href={current.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-indigo-600 hover:underline">
                        <ExternalLink className="w-4 h-4" />פתיחה
                      </a>
                      <button type="button" onClick={() => void download()} className="inline-flex items-center gap-1 text-indigo-600 hover:underline">
                        <Download className="w-4 h-4" />הורדה
                      </button>
                    </>
                  )}
                </div>
                {!current.url && <p className="text-xs text-amber-700">הקובץ המקורי אינו זמין — מוצג הטקסט שזוהה ממנו.</p>}
                {/* eslint-disable-next-line @next/next/no-img-element -- private signed URL, not an optimisable asset */}
                {src.kind === 'image' && current.url && <img src={current.url} alt={src.description ?? 'תמונת המקור'} className="max-h-[50vh] w-auto mx-auto rounded-xl border border-gray-100" />}
                {src.extraction?.method && (
                  <p className="text-[11px] text-gray-400">
                    {src.extraction.method === 'pdf_text' ? 'הטקסט נקרא מה-PDF' : 'הטקסט זוהה בזיהוי תווים (OCR)'}
                    {src.extraction.ocrConfidence != null ? ` · ודאות ${src.extraction.ocrConfidence}%` : ''}
                  </p>
                )}
              </div>
            )}
            {src.rawText && (
              <pre dir="auto" className="whitespace-pre-wrap break-words text-xs text-gray-700 bg-gray-50 rounded-xl p-4 max-h-[50vh] overflow-y-auto">{src.rawText}</pre>
            )}
          </div>
        )}
    </Modal>
  );
}
