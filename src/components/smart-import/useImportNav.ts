'use client';
import { useEffect, useId } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { isTripId, setLeaveGuard, TRIP_PARAM } from '@/lib/smart-import/nav';

// The trip Smart Import was opened from: the /trips/[id]/import route, or
// ?trip=<id> on the /import pages. Undefined when opened from the main page.
export function useImportTripId(): string | undefined {
  const params = useParams<{ id?: string }>();
  const search = useSearchParams();
  if (isTripId(params?.id)) return params.id;
  const q = search?.get(TRIP_PARAM);
  return isTripId(q) ? q : undefined;
}

// Marks this component as holding running / unsaved import work.
export function useLeaveGuard(active: boolean): void {
  const key = useId();
  useEffect(() => {
    setLeaveGuard(key, active);
    return () => setLeaveGuard(key, false);
  }, [key, active]);
}
