'use client';
import { useMemo, useState } from 'react';
import Link from 'next/link';
import type { Trip } from '@/lib/types';
import type { ImportItem } from '@/lib/smart-import/api';
import { CATEGORY_LABELS, fieldLabel } from '@/lib/smart-import/fields';
import { missingRequired } from '@/lib/smart-import/stored';
import { issueMessage } from '@/lib/smart-import/validate';
import type { IssueCode } from '@/lib/smart-import/types';
import { formatDate } from '@/lib/utils';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, CardBody } from '@/components/ui/Card';
import { FieldEditor } from './FieldEditor';
import { ExpenseSummary } from './ExpenseSummary';
import { ITEM_STATUS, modulePath } from './labels';
import { useReviewActions } from './useReviewActions';
import { AlertTriangle, ArrowLeftRight, Ban, Check, ExternalLink, FileText, Loader2, Plus, SkipForward } from 'lucide-react';
import { useLeaveGuard } from './useImportNav';

interface Props {
  item: ImportItem;
  trips: Trip[];
  onChanged: () => void;
  onTripCreated: (t: Trip) => void;
  onShowSource: (sourceId: string) => void;
}

const isOpen = (s: string) => s === 'needs_review' || s === 'duplicate';

function summaryLine(item: ImportItem): string {
  const f = item.extracted.fields;
  const name = f.name || f.flightNumber || f.company || [f.from, f.to].filter(Boolean).join(' → ') || f.provider || '';
  const date = f.departureDate || f.checkIn || f.date || f.pickupDate || f.startDate;
  return [name, date && formatDate(date)].filter(Boolean).join(' · ');
}

export function ReviewCard({ item, trips, onChanged, onTripCreated, onShowSource }: Props) {
  const x = item.extracted;
  const [fields, setFields] = useState(x.fields);
  const [tripId, setTripId] = useState(item.tripId ?? '');
  const a = useReviewActions(item, onChanged);
  const open = isOpen(item.status);
  const status = ITEM_STATUS[item.status] ?? { label: item.status, tone: 'gray' as const };
  // Edited but not confirmed yet (or being saved): warn before leaving.
  useLeaveGuard(open && (a.busy || fields !== x.fields || tripId !== (item.tripId ?? '')));

  // Field highlights: extraction doubts + whatever is still missing now.
  const flagged = useMemo(() => {
    const out: Record<string, string> = {};
    for (const [k, code] of Object.entries(x.uncertain)) out[k] = issueMessage(code as IssueCode, fieldLabel(x.category, k));
    for (const k of missingRequired(x.category, fields)) out[k] = issueMessage('missing', fieldLabel(x.category, k));
    return out;
  }, [x, fields]);
  const generalIssues = item.issues.filter(i => !i.field && i.code !== 'trip_unclear' && i.code !== 'payment_unclear');
  const missing = missingRequired(x.category, fields);
  const dup = x.duplicate;
  const candidateTrips = x.candidateTripIds.length ? trips.filter(t => x.candidateTripIds.includes(t.id)) : [];
  const otherTrips = trips.filter(t => !x.candidateTripIds.includes(t.id));

  return (
    <Card>
      <CardBody className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Badge variant="indigo">{CATEGORY_LABELS[x.category]}</Badge>
              <Badge variant={status.tone}>{status.label}</Badge>
              {x.isCancellation && <Badge variant="orange">ביטול</Badge>}
            </div>
            <p className="mt-1.5 text-sm font-medium text-gray-900 truncate" dir="auto">{summaryLine(item)}</p>
          </div>
          <div className="flex items-center gap-1">
            {item.sourceId && (
              <Button variant="ghost" size="sm" onClick={() => onShowSource(item.sourceId!)}><FileText className="w-4 h-4" />מקור</Button>
            )}
            {item.tripId && item.targetTable && (item.status === 'saved' || item.status === 'updated') && (
              <Link href={modulePath(item.tripId, item.targetTable)} className="inline-flex items-center gap-1 text-sm text-indigo-600 px-2 py-2 hover:underline">
                <ExternalLink className="w-4 h-4" />פתח
              </Link>
            )}
          </div>
        </div>

        {open && generalIssues.map((i, idx) => (
          <p key={`${i.code}-${idx}`} className="flex items-start gap-2 text-sm text-amber-800 bg-amber-50 rounded-xl px-3 py-2">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />{i.message ?? issueMessage(i.code as IssueCode)}
          </p>
        ))}
        {open && x.priceIncludedWith && !fields.totalPrice && (
          <p className="text-xs text-gray-500">המחיר נכלל בהזמנה אחרת מאותו אישור ולכן לא ייספר פעמיים.</p>
        )}

        {open && dup && dup.diffs.length > 0 && (
          <div className="rounded-xl border border-blue-100 bg-blue-50/50 p-3 text-sm space-y-1">
            <p className="font-medium text-blue-900 flex items-center gap-1.5"><ArrowLeftRight className="w-4 h-4" />הבדלים מול ההזמנה הקיימת</p>
            {dup.diffs.map(d => (
              <p key={d.field} className="text-gray-700" dir="auto">
                {d.label}: <span className="line-through text-gray-400">{d.existing || '—'}</span> ← <span className="font-medium">{d.incoming}</span>
              </p>
            ))}
          </div>
        )}

        {open && (
          <>
            <FieldEditor category={x.category} fields={fields} flagged={flagged} evidence={x.evidence} disabled={a.busy}
              onChange={(k, v) => setFields(prev => ({ ...prev, [k]: v }))} />

            <ExpenseSummary fields={fields} includedElsewhere={!!x.priceIncludedWith} />

            <div className="space-y-2">
              <label htmlFor={`trip-${item.id}`} className="block text-xs font-medium text-gray-600">טיול <span className="text-red-500">*</span></label>
              <select id={`trip-${item.id}`} value={tripId} onChange={e => setTripId(e.target.value)} disabled={a.busy}
                className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm">
                <option value="">בחרו טיול…</option>
                {candidateTrips.length > 0 && (
                  <optgroup label="מתאימים לתאריכים">
                    {candidateTrips.map(t => <option key={t.id} value={t.id}>{t.name} ({formatDate(t.startDate)}–{formatDate(t.endDate)})</option>)}
                  </optgroup>
                )}
                <optgroup label="כל הטיולים">
                  {otherTrips.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                </optgroup>
              </select>
              {x.suggestedTrip && !tripId && (
                <Button variant="outline" size="sm" disabled={a.busy}
                  onClick={() => a.createTrip(t => { onTripCreated(t); setTripId(t.id); })}>
                  <Plus className="w-4 h-4" />
                  טיול חדש{x.suggestedTrip.destination ? `: ${x.suggestedTrip.destination}` : ''} ({formatDate(x.suggestedTrip.startDate)}–{formatDate(x.suggestedTrip.endDate)})
                </Button>
              )}
            </div>

            {a.error && <p role="alert" className="text-sm text-red-600">{a.error}</p>}
            {a.needsForce && <p className="text-sm text-amber-800">בטיול כבר קיימת הזמנה עם אותו מספר הזמנה. לשמור בכל זאת כהזמנה נפרדת?</p>}

            <div className="flex flex-wrap gap-2">
              {x.isCancellation && dup ? (
                <Button variant="danger" disabled={a.busy} onClick={() => a.cancelExisting(fields)}>
                  <Ban className="w-4 h-4" />סמן את ההזמנה הקיימת כמבוטלת
                </Button>
              ) : dup && dup.kind !== 'identical' && dup.diffs.length > 0 ? (
                <Button disabled={a.busy} onClick={() => a.update(fields)}>
                  <ArrowLeftRight className="w-4 h-4" />עדכן את ההזמנה הקיימת
                </Button>
              ) : null}
              {!x.isCancellation && (
                <Button variant={dup ? 'secondary' : 'primary'} disabled={a.busy || !tripId || missing.length > 0}
                  onClick={() => a.save(tripId, fields, a.needsForce || item.status === 'duplicate' || !!dup)}>
                  {a.busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                  {dup || a.needsForce ? 'שמור כהזמנה נפרדת' : 'שמור'}
                </Button>
              )}
              <Button variant="ghost" disabled={a.busy} onClick={a.skip}><SkipForward className="w-4 h-4" />דלג</Button>
            </div>
            {x.isCancellation && !dup && <p className="text-xs text-gray-500">לא נמצאה בטיול הזמנה תואמת לביטול. אפשר לדלג.</p>}
          </>
        )}
      </CardBody>
    </Card>
  );
}
