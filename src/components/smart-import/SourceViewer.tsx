'use client';
import { useEffect, useState } from 'react';
import { Modal } from '@/components/ui/Modal';
import { LoadingState } from '@/components/ui/LoadingState';
import { getSourceText } from '@/lib/smart-import/api';

// Shows the preserved original text. Rendered as plain text only — never as
// HTML — because it is untrusted e-mail content.
export function SourceViewer({ sourceId, onClose }: { sourceId: string | null; onClose: () => void }) {
  // Keyed by source id, so a stale result never shows for another source.
  const [loaded, setLoaded] = useState<{ id: string; text?: string; error?: string } | null>(null);

  useEffect(() => {
    if (!sourceId) return;
    let cancelled = false;
    getSourceText(sourceId)
      .then(t => { if (!cancelled) setLoaded({ id: sourceId, text: t ?? '' }); })
      .catch(e => { if (!cancelled) setLoaded({ id: sourceId, error: e instanceof Error ? e.message : String(e) }); });
    return () => { cancelled = true; };
  }, [sourceId]);

  const current = loaded?.id === sourceId ? loaded : null;
  const text = current?.text ?? null;
  const error = current?.error ?? null;

  return (
    <Modal isOpen={!!sourceId} onClose={onClose} title="המקור המקורי" size="lg">
      {error ? <p className="text-sm text-red-600">{error}</p>
        : text === null ? <LoadingState label="טוען מקור..." />
        : <pre dir="auto" className="whitespace-pre-wrap break-words text-xs text-gray-700 bg-gray-50 rounded-xl p-4 max-h-[60vh] overflow-y-auto">{text}</pre>}
    </Modal>
  );
}
