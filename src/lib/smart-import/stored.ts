// What is stored per import item (import_items.extracted) and the commit
// payload sent to smart_import_commit. Pure: no I/O.

import { z } from 'zod';
import type { AnalyzedCandidate, BookingCategory, Candidate, Fields } from './types';
import { toBooking } from './toBooking';
import { requiredFields } from './fields';

const CATEGORIES = [
  'flight', 'hotel', 'car_rental', 'transfer', 'train', 'bus', 'ferry',
  'restaurant', 'activity', 'insurance', 'other_document',
] as const satisfies readonly BookingCategory[];

const str = z.string().max(4000);

// Read back from the DB → validated before the review screen uses it.
export const StoredExtractedSchema = z.object({
  category: z.enum(CATEGORIES),
  categoryCertain: z.boolean().default(true),
  isCancellation: z.boolean().default(false),
  fields: z.record(z.string(), str).default({}),
  evidence: z.record(z.string(), str).default({}),
  uncertain: z.record(z.string(), z.string()).default({}),
  priceIncludedWith: z.string().optional(),
  groupKey: z.string().optional(),
  key: z.string().optional(),
  suggestedTrip: z.object({ destination: z.string(), startDate: z.string(), endDate: z.string() }).optional(),
  candidateTripIds: z.array(z.string()).default([]),
  duplicate: z.object({
    table: z.enum(['flights', 'hotels', 'restaurants', 'events']), id: z.string(), kind: z.enum(['identical', 'changed', 'possible']),
    diffs: z.array(z.object({ field: z.string(), label: z.string(), existing: z.string(), incoming: z.string() })),
  }).optional(),
  saved_booking: z.record(z.string(), z.unknown()).optional(),
  details: z.record(z.string(), z.unknown()).optional(),
}).passthrough();

export type StoredExtracted = z.infer<typeof StoredExtractedSchema>;

export const StoredIssueSchema = z.object({ field: z.string().optional(), code: z.string(), message: z.string().optional() });

export function parseStored(raw: unknown): StoredExtracted | null {
  const r = StoredExtractedSchema.safeParse(raw);
  return r.success ? r.data : null;
}

// A secondary segment's price lives on the first segment, unless the user
// typed a price for it during review.
export function bookingFor(category: BookingCategory, fields: Record<string, string>, opts: { priceIncludedWith?: string; cancelled?: boolean; details?: Record<string, unknown> }) {
  return toBooking(category, fields, {
    priceIncludedWith: fields.totalPrice ? undefined : opts.priceIncludedWith,
    cancelled: opts.cancelled,
    details: opts.details,
  });
}

// Rebuild a candidate from a stored item with the user's edited fields, so
// the fingerprint reflects what will actually be saved.
export function candidateFromStored(x: StoredExtracted, fields: Fields): Candidate {
  return {
    key: x.key ?? '', sourceRef: 's1', segmentIndex: 0, category: x.category, categoryCertain: true,
    isCancellation: x.isCancellation, fields, evidence: x.evidence, uncertain: {},
    groupKey: x.groupKey, priceIncludedWith: x.priceIncludedWith, details: x.details,
  };
}

export function missingRequired(category: BookingCategory, fields: Fields): string[] {
  return requiredFields(category).filter(k => !fields[k]?.trim());
}

export interface CommitPayload {
  client_request_id: string;
  preferred_trip_id: string | null;
  sources: Array<{ ref: string; kind: 'text' | 'pdf' | 'image'; description: string; sha256: string; raw_text: string; extraction?: Record<string, unknown> }>;
  items: Array<Record<string, unknown>>;
}

export function buildCommitPayload(args: {
  requestId: string;
  preferredTripId?: string;
  // kind pdf / image: the file was reserved and stored first (sha256 of its bytes).
  source: { sha256: string; rawText: string; description: string; kind?: 'text' | 'pdf' | 'image'; extraction?: Record<string, unknown> };
  analyzed: AnalyzedCandidate[];
}): CommitPayload {
  const { analyzed } = args;
  return {
    client_request_id: args.requestId,
    preferred_trip_id: args.preferredTripId ?? null,
    sources: [{
      ref: 's1', kind: args.source.kind ?? 'text', description: args.source.description.slice(0, 200),
      sha256: args.source.sha256, raw_text: args.source.rawText,
      ...(args.source.extraction ? { extraction: args.source.extraction } : {}),
    }],
    items: analyzed.map((a, position) => {
      const payload = bookingFor(a.category, a.fields, { priceIncludedWith: a.priceIncludedWith, details: a.details });
      const identical = a.duplicate?.kind === 'identical';
      const extracted: StoredExtracted = {
        category: a.category, categoryCertain: a.categoryCertain, isCancellation: a.isCancellation,
        fields: a.fields, evidence: a.evidence, uncertain: a.uncertain,
        priceIncludedWith: a.priceIncludedWith, groupKey: a.groupKey, key: a.key,
        suggestedTrip: a.trip.suggestedTrip, candidateTripIds: a.trip.candidateTripIds,
        duplicate: a.duplicate,
        details: a.details,
        ...(a.ocr ? { ocr: a.ocr } : {}),
      };
      return {
        source_ref: 's1',
        position,
        category: a.category,
        fingerprint: a.fingerprint,
        trip_id: a.trip.tripId ?? null,
        auto_save: a.autoSave,
        status: identical ? 'duplicate' : undefined,
        duplicate_of: a.duplicate ? { table: a.duplicate.table, id: a.duplicate.id } : null,
        target_table: payload.table,
        booking: payload.booking,
        has_expense: payload.hasExpense,
        doc_category: payload.docCategory,
        doc_name: payload.docName,
        extracted,
        issues: a.issues,
      };
    }),
  };
}
