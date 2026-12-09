'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { listImports, type ImportSummary } from '@/lib/smart-import/api';
import { Badge } from '@/components/ui/Badge';
import { Card, CardBody } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { LoadingState } from '@/components/ui/LoadingState';
import { IMPORT_STATUS } from './labels';
import { withTrip } from '@/lib/smart-import/nav';
import { useImportTripId } from './useImportNav';
import { ChevronLeft, History } from 'lucide-react';

export function ImportHistoryList() {
  const tripId = useImportTripId();
  const [items, setItems] = useState<ImportSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listImports().then(setItems).catch(e => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  if (error) return <p role="alert" className="text-sm text-red-600" dir="rtl">{error}</p>;
  if (!items) return <LoadingState />;
  if (!items.length) return <EmptyState icon={History} title="עדיין אין ייבואים" description="ייבואים שתבצעו יופיעו כאן, עם אפשרות לבדוק ולבטל." />;

  return (
    <div className="space-y-2" dir="rtl">
      {items.map(i => (
        <Link key={i.id} href={withTrip(`/import/history/${i.id}`, tripId)}>
          <Card hover>
            <CardBody className="flex items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <Badge variant={i.status === 'reverted' ? 'gray' : i.reviewCount ? 'orange' : 'green'}>{IMPORT_STATUS[i.status] ?? i.status}</Badge>
                  <span className="text-xs text-gray-400">{new Date(i.createdAt).toLocaleString('he-IL')}</span>
                </div>
                <p className="mt-1 text-sm text-gray-600">{i.itemCount} הזמנות · {i.savedCount} נשמרו{i.reviewCount ? ` · ${i.reviewCount} לבדיקה` : ''}</p>
              </div>
              <ChevronLeft className="w-4 h-4 text-gray-400 shrink-0" />
            </CardBody>
          </Card>
        </Link>
      ))}
    </div>
  );
}
