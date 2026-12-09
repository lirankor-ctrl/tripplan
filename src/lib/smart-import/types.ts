// Shared types for Smart Import (ייבוא חכם).
//
// The extraction engine is deterministic and runs entirely in the browser.
// Imported text is treated as untrusted DATA: it is parsed with regular
// expressions and never interpreted as instructions or rendered as HTML.

export type BookingCategory =
  | 'flight' | 'hotel' | 'car_rental' | 'transfer' | 'train' | 'bus' | 'ferry'
  | 'restaurant' | 'activity' | 'insurance' | 'other_document';

export type IssueCode =
  | 'missing'            // required field not found
  | 'ambiguous'          // several possible values / day-month order unclear
  | 'year_missing'       // date without a year; a year was suggested
  | 'inconsistent'       // e.g. check-out before check-in
  | 'currency_missing'   // amount found without a currency
  | 'price_unclear'      // several different totals / derived total
  | 'payment_unclear'    // points + cash, ancillary charges, mixed currencies
  | 'category_unclear'   // classification wasn't decisive
  | 'trip_unclear'       // zero or several matching trips
  | 'trip_mismatch'      // preferred trip doesn't fit the booking dates
  | 'possible_duplicate'
  | 'update'             // same booking already exists with different details
  | 'cancellation'       // a cancellation notice — never applied automatically
  | 'modification'       // an amended booking — applied only after approval
  | 'ocr_uncertain'      // read from an image / scan with low confidence
  | 'ocr_low_quality';   // the whole image / scan was hard to read

export interface Issue {
  field?: string;
  code: IssueCode;
  message: string; // Hebrew, user-facing
}

// Field values are normalized strings: dates YYYY-MM-DD, times HH:MM,
// amounts plain decimals ("1234.5"), currency symbol (₪ $ € £ ¥) or ISO code.
export type Fields = Record<string, string>;

export interface Candidate {
  key: string;                    // unique within one analysis
  sourceRef: string;              // which input it came from
  segmentIndex: number;
  category: BookingCategory;
  categoryCertain: boolean;
  provider?: string;
  isCancellation: boolean;
  // An amended / rescheduled confirmation: updates an existing booking
  // after the user approves; never saved as a new one automatically.
  isModification?: boolean;
  fields: Fields;
  evidence: Record<string, string>;   // field → source snippet it came from
  uncertain: Record<string, IssueCode>; // field → why it needs review
  groupKey?: string;              // segments of one booking (round trip, connections)
  priceIncludedWith?: string;     // key of the segment that carries the group price
  // Structured facts that are not single editable values (cancellation
  // tiers, inclusions, offered extras, ancillaries). Saved into details.
  details?: Record<string, unknown>;
  // Text came from OCR (image / scanned PDF): average confidence 0–100.
  ocr?: { confidence: number };
}

export interface ExtractionResult {
  candidates: Candidate[];
  segmentCount: number;
  notes: string[];                // Hebrew, e.g. "לא זוהו הזמנות בקטע 2"
}

export type TargetTable = 'flights' | 'hotels' | 'restaurants' | 'events' | 'trip_documents';

export interface TripMatch {
  status: 'matched' | 'ambiguous' | 'none';
  tripId?: string;
  candidateTripIds: string[];
  mismatchPreferred?: boolean;    // the trip the import started from doesn't fit
  suggestedTrip?: { destination: string; startDate: string; endDate: string };
}

export interface DuplicateMatch {
  table: Exclude<TargetTable, 'trip_documents'>;
  id: string;
  kind: 'identical' | 'changed' | 'possible';
  diffs: Array<{ field: string; label: string; existing: string; incoming: string }>;
}

export interface AnalyzedCandidate extends Candidate {
  issues: Issue[];
  trip: TripMatch;
  duplicate?: DuplicateMatch;
  fingerprint: string | null;
  targetTable: TargetTable;
  autoSave: boolean;
}
