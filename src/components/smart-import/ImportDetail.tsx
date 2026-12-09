'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import type { Trip } from '@/lib/types';
import { tripsStorage } from '@/lib/storage';
import { deleteSource, getImport, revertImport, type ImportItem, type ImportSource, type ImportSummary } from '@/lib/smart-import/api';
import { Button } from '@/components/ui/Button';
import { Card, CardBody } from '@/components/ui/Card';
import { LoadingState } from '@/components/ui/LoadingState';
import { Modal } from '@/components/ui/Modal';
import { ReviewCard } from './ReviewCard';
import { SourceViewer } from './SourceViewer';
import { removeObjects } from '@/lib/smart-import/files/storage';
import { IMPORT_STATUS } from './labels';
import { withTrip } from '@/lib/smart-import/nav';
import { useImportTripId } from './useImportNav';
import { CheckCircle2, ChevronRight, Clock, Trash2, Undo2 } from 'lucide-react';

type Data = { summary: ImportSummary; items: ImportItem[]; sources: ImportSource[] };

export function ImportDetail({ importId }: { importId: string }) {
  const tripId = useImportTripId();
  const [data, setData] = useState<Data | null | undefined>(undefined);
  const [trips, setTrips] = useState<Trip[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [sourceId, setSourceId] = useState<string | null>(null);
  const [undo, setUndo] = useState<{ open: boolean; modified: number; busy: boolean }>({ open: false, modified: 0, busy: false });

  const reload = useCallback(
    () => getImport(importId).then(setData, e => setError(e instanceof Error ? e.message : String(e))),
    [importId],
  );

  useEffect(() => {
    let cancelled = false;
    getImport(importId).then(
      d => { if (!cancelled) setData(d); },
      e => { if (!cancelled) setError(e instanceof Error ? e.message : String(e)); },
    );
    tripsStorage.getAll().then(t => { if (!cancelled) setTrips(t); });
    return () => { cancelled = true; };
  }, [importId]);

  const runUndo = async (force: boolean) => {
    setUndo(u => ({ ...u, busy: true }));
    try {
      const r = await revertImport(importId, force);
      if (r.status === 'confirm_required') { setUndo({ open: true, modified: r.modified.length, busy: false }); return; }
      setUndo({ open: false, modified: 0, busy: false });
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setUndo(u => ({ ...u, busy: false }));
    }
  };

  const removeSource = async (id: string) => {
    try {
      const r = await deleteSource(id);
      if (r.status === 'in_use') setError('המקור עדיין משמש הזמנה, מסמך או ייבוא אחר שלא בוטל — לכן הוא לא נמחק.');
      // The row is gone; remove the stored file too (own folder only).
      if (r.status === 'deleted' && r.storage_path) await removeObjects([r.storage_path]);
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  if (data === undefined && !error) return <LoadingState />;
  if (!data) return <p className="text-sm text-red-600" dir="rtl">{error ?? 'הייבוא לא נמצא.'}</p>;

  const { summary, items, sources } = data;
  const reverted = summary.status === 'reverted';
  const pending = items.filter(i => i.status === 'needs_review' || i.status === 'duplicate');
  const done = items.filter(i => !(i.status === 'needs_review' || i.status === 'duplicate'));
  const canUndo = !reverted && items.some(i => i.status === 'saved' || i.status === 'updated');

  return (
    <div className="space-y-4" dir="rtl">
      <Link href={withTrip('/import/history', tripId)} className="inline-flex items-center gap-1 text-sm text-gray-500 hover:text-gray-800">
        <ChevronRight className="w-4 h-4" />היסטוריית ייבוא
      </Link>

      <Card>
        <CardBody className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-semibold text-gray-900">{IMPORT_STATUS[summary.status] ?? summary.status}</p>
            <p className="text-sm text-gray-500">
              {summary.savedCount} נשמרו · {summary.reviewCount} ממתינים לבדיקה · {summary.duplicateCount} כפילויות · {summary.expenseCount} הוצאות
            </p>
            <p className="text-xs text-gray-400">{new Date(summary.createdAt).toLocaleString('he-IL')}</p>
          </div>
          {canUndo && (
            <Button variant="secondary" size="sm" disabled={undo.busy} onClick={() => setUndo({ open: true, modified: 0, busy: false })}>
              <Undo2 className="w-4 h-4" />בטל ייבוא
            </Button>
          )}
        </CardBody>
      </Card>

      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}

      {!reverted && pending.length > 0 && (
        <section className="space-y-3">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold text-amber-700"><Clock className="w-4 h-4" />דורש את אישורך ({pending.length})</h2>
          {pending.map(item => (
            <ReviewCard key={`${item.id}-${item.status}`} item={item} trips={trips} onChanged={reload}
              onTripCreated={t => setTrips(prev => [t, ...prev])} onShowSource={setSourceId} />
          ))}
        </section>
      )}

      {done.length > 0 && (
        <section className="space-y-3">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold text-green-700"><CheckCircle2 className="w-4 h-4" />טופל ({done.length})</h2>
          {done.map(item => (
            <ReviewCard key={`${item.id}-${item.status}`} item={item} trips={trips} onChanged={reload}
              onTripCreated={() => {}} onShowSource={setSourceId} />
          ))}
        </section>
      )}

      {sources.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold text-gray-700">מקורות</h2>
          {sources.map(s => (
            <Card key={s.id}>
              <CardBody className="flex items-center justify-between gap-2 py-3">
                <button type="button" className="min-w-0 text-right text-sm text-indigo-600 hover:underline truncate" dir="auto" onClick={() => setSourceId(s.id)}>
                  {s.kind === 'pdf' ? '📄 ' : s.kind === 'image' ? '🖼️ ' : ''}{s.description || 'טקסט מודבק'}
                </button>
                {reverted && (
                  <Button variant="ghost" size="sm" onClick={() => removeSource(s.id)}><Trash2 className="w-4 h-4" />מחק מקור</Button>
                )}
              </CardBody>
            </Card>
          ))}
        </section>
      )}

      <SourceViewer sourceId={sourceId} onClose={() => setSourceId(null)} />

      <Modal isOpen={undo.open} onClose={() => setUndo({ open: false, modified: 0, busy: false })} title="ביטול ייבוא" size="sm">
        <div className="space-y-4 text-sm text-gray-700" dir="rtl">
          {undo.modified > 0 ? (
            <p>{undo.modified} מההזמנות שיובאו נערכו מאז הייבוא. ביטול ימחק אותן כולל העריכות שלך. להמשיך?</p>
          ) : (
            <p>יימחקו רק ההזמנות והמסמכים שנוצרו בייבוא הזה, ועדכונים שבוצעו יוחזרו לקדמותם. שום דבר אחר בטיול לא ישתנה.</p>
          )}
          <div className="flex gap-2 justify-end">
            <Button variant="ghost" onClick={() => setUndo({ open: false, modified: 0, busy: false })}>חזרה</Button>
            <Button variant="danger" disabled={undo.busy} onClick={() => runUndo(undo.modified > 0)}>
              <Undo2 className="w-4 h-4" />בטל ייבוא
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
