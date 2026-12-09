// Pure analysis step: extraction result + user's trips + bookings already in
// those trips → analyzed candidates with issues, trip match, duplicates and
// the auto-save decision. No I/O here (the UI loads the data).

import type { Trip } from '../types';
import type { AnalyzedCandidate, Candidate, ExtractionResult, Issue } from './types';
import { buildFieldIssues, canAutoSave, issueMessage } from './validate';
import { bookingSpan, matchTrip } from './tripMatch';
import { findDuplicate, fingerprint, type ExistingBookings } from './duplicates';
import { targetTableFor } from './fields';

export interface AnalyzeInput {
  extraction: ExtractionResult;
  trips: Trip[];
  preferredTripId?: string;
  existingByTrip: Record<string, ExistingBookings | undefined>;
}

// Segments of one booking are matched as a unit (outbound + return).
function groupSpans(candidates: Candidate[]): Map<string, { start?: string; end?: string }> {
  const spans = new Map<string, { start?: string; end?: string }>();
  for (const c of candidates) {
    if (!c.groupKey) continue;
    const s = bookingSpan(c);
    const cur = spans.get(c.groupKey) ?? {};
    spans.set(c.groupKey, {
      start: [cur.start, s.start].filter(Boolean).sort()[0],
      end: [cur.end, s.end, s.start].filter(Boolean).sort().slice(-1)[0],
    });
  }
  return spans;
}

// Trips whose bookings must be loaded before duplicate detection.
export function tripsToLoad(extraction: ExtractionResult, trips: Trip[], preferredTripId?: string): string[] {
  const spans = groupSpans(extraction.candidates);
  const ids = new Set<string>();
  for (const c of extraction.candidates) {
    const m = matchTrip(c, trips, preferredTripId, c.groupKey ? spans.get(c.groupKey) : undefined);
    m.candidateTripIds.forEach(id => ids.add(id));
  }
  return [...ids];
}

export function analyzeCandidates(input: AnalyzeInput): AnalyzedCandidate[] {
  const { extraction, trips, preferredTripId, existingByTrip } = input;
  const spans = groupSpans(extraction.candidates);
  const seenFingerprints = new Set<string>();

  const analyzed = extraction.candidates.map(c => {
    const trip = matchTrip(c, trips, preferredTripId, c.groupKey ? spans.get(c.groupKey) : undefined);
    const issues: Issue[] = buildFieldIssues(c);
    if (trip.status !== 'matched') issues.push({ code: 'trip_unclear', message: issueMessage('trip_unclear') });
    if (trip.mismatchPreferred) issues.push({ code: 'trip_mismatch', message: issueMessage('trip_mismatch') });

    const duplicate = trip.tripId ? findDuplicate(c, existingByTrip[trip.tripId]) : undefined;
    if (duplicate?.kind === 'possible') issues.push({ code: 'possible_duplicate', message: issueMessage('possible_duplicate') });
    if (duplicate?.kind === 'changed') issues.push({ code: 'update', message: issueMessage('update') });
    // An amendment never becomes a new booking on its own; without the
    // original in the trip the user decides what to do with it.
    if (c.isModification && !duplicate) {
      issues.push({ code: 'modification', message: 'זהו עדכון להזמנה, אך ההזמנה המקורית לא נמצאה בטיול — בדקו לפני שמירה כהזמנה חדשה' });
    } else if (c.isModification && duplicate?.kind === 'possible') {
      issues.push({ code: 'modification', message: issueMessage('modification') });
    }

    let fp = fingerprint(c);
    // The same booking pasted twice in one import is a duplicate of itself.
    if (fp && seenFingerprints.has(fp)) {
      issues.push({ code: 'possible_duplicate', message: 'ההזמנה מופיעה יותר מפעם אחת בייבוא הזה' });
      fp = null;
    } else if (fp) seenFingerprints.add(fp);

    const analyzed: Omit<AnalyzedCandidate, 'autoSave'> = {
      ...c, issues, trip, duplicate, fingerprint: fp, targetTable: targetTableFor(c.category),
    };
    return { ...analyzed, autoSave: canAutoSave(analyzed) };
  });
  // Segments of one booking are saved together or reviewed together: an
  // outbound flight is never saved while its return still needs review.
  const blockedGroups = new Set(analyzed.filter(x => x.groupKey && !x.autoSave).map(x => x.groupKey));
  return analyzed.map(x => (x.groupKey && blockedGroups.has(x.groupKey) ? { ...x, autoSave: false } : x));
}
