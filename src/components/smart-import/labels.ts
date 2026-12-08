import type { TargetTable } from '@/lib/smart-import/types';

export const ITEM_STATUS: Record<string, { label: string; tone: 'green' | 'orange' | 'gray' | 'blue' | 'purple' }> = {
  saved: { label: 'נשמר', tone: 'green' },
  updated: { label: 'עודכן', tone: 'blue' },
  needs_review: { label: 'ממתין לבדיקה', tone: 'orange' },
  duplicate: { label: 'כבר קיים', tone: 'gray' },
  skipped: { label: 'דולג', tone: 'gray' },
  failed: { label: 'נכשל', tone: 'orange' },
  reverted: { label: 'בוטל', tone: 'gray' },
  target_deleted: { label: 'נמחק מהטיול', tone: 'gray' },
};

export const IMPORT_STATUS: Record<string, string> = {
  processing: 'בעיבוד',
  imported: 'יובא',
  needs_review: 'ממתין לבדיקה',
  duplicate: 'כפילות',
  partial: 'יובא חלקית',
  failed: 'נכשל',
  reverted: 'בוטל',
};

const MODULE_PATH: Record<TargetTable, string> = {
  flights: 'flights', hotels: 'hotels', restaurants: 'restaurants', events: 'events', trip_documents: 'documents',
};

export function modulePath(tripId: string, table: TargetTable): string {
  return `/trips/${tripId}/${MODULE_PATH[table]}`;
}
