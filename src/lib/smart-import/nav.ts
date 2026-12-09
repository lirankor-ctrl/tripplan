// Smart Import navigation: keeps the trip it was opened from (?trip=<id>)
// across history / review pages, and guards against leaving with work that
// is still running or not saved.

export const TRIP_PARAM = 'trip';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isTripId(v: unknown): v is string {
  return typeof v === 'string' && UUID.test(v);
}

// Adds the originating trip to a Smart Import link.
export function withTrip(href: string, tripId?: string): string {
  if (!isTripId(tripId)) return href;
  return `${href}${href.includes('?') ? '&' : '?'}${TRIP_PARAM}=${tripId}`;
}

// ---- leave guard ----
const active = new Set<string>();
const LEAVE_TEXT = 'יש ייבוא שעדיין בתהליך או שינויים שלא נשמרו. לצאת בכל זאת?';

function onBeforeUnload(e: BeforeUnloadEvent) {
  e.preventDefault();
  e.returnValue = '';                    // older browsers need a value
}

export function setLeaveGuard(key: string, on: boolean): void {
  if (typeof window === 'undefined') return;
  const before = active.size;
  if (on) active.add(key);
  else active.delete(key);
  if (!before && active.size) window.addEventListener('beforeunload', onBeforeUnload);
  if (before && !active.size) window.removeEventListener('beforeunload', onBeforeUnload);
}

export function hasUnsavedImportWork(): boolean {
  return active.size > 0;
}

// True when it is fine to leave (nothing pending, or the user agreed).
export function confirmLeave(): boolean {
  return !hasUnsavedImportWork() || window.confirm(LEAVE_TEXT);
}
