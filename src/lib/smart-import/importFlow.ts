'use client';
// One Smart Import run, shared by pasted text and uploaded files: extract →
// analyse against the user's trips → (file: store the original once) →
// commit. Files reuse exactly the same extraction engine as pasted text.

import { tripsStorage } from '../storage';
import { extractBookings } from './extract';
import { analyzeCandidates, tripsToLoad } from './analyze';
import { buildCommitPayload } from './stored';
import { commitImport, loadExistingBookings, sha256Hex, type CommitResult } from './api';
import { cleanEmailText } from './noise';
import { normalizeText } from './text';
import { flagOcrUncertainty, type OcrInfo } from './files/ocrQuality';
import { storeOriginal } from './files/storage';
import type { FileKind } from './files/signature';

export interface FileSourceInput {
  file: Blob;
  kind: FileKind;
  mime: string;
  sha256: string;                        // of the file bytes
  name: string;                          // safe display name
  extraction: { method: string; pages?: number; ocrConfidence?: number };
  ocr?: OcrInfo;
}

export type RunResult =
  | { status: 'no_booking'; notes: string[] }
  | { status: 'committed'; result: CommitResult; originalStored?: boolean };

export async function runSmartImport(a: {
  text: string;
  requestId: string;
  preferredTripId?: string;
  file?: FileSourceInput;
}): Promise<RunResult> {
  const rawText = a.text.trim();
  let extraction;
  try {
    extraction = extractBookings(rawText);
  } catch {
    throw new Error('ניתוח הטקסט נכשל ושום דבר לא נשמר. נסו להדביק רק את גוף המייל, או הוסיפו את ההזמנה ידנית.');
  }
  if (!extraction.candidates.length) return { status: 'no_booking', notes: extraction.notes };
  // OCR text: anything resting on a low-confidence word needs review.
  if (a.file?.ocr) extraction.candidates = flagOcrUncertainty(extraction.candidates, a.file.ocr);

  const trips = await tripsStorage.getAll();
  const existingByTrip = await loadExistingBookings(tripsToLoad(extraction, trips, a.preferredTripId));
  const analyzed = analyzeCandidates({ extraction, trips, preferredTripId: a.preferredTripId, existingByTrip });

  let originalStored: boolean | undefined;
  let source;
  if (a.file) {
    originalStored = (await storeOriginal(a.file)).stored;
    source = { kind: a.file.kind, sha256: a.file.sha256, rawText, description: a.file.name, extraction: a.file.extraction };
  } else {
    const cleaned = cleanEmailText(normalizeText(rawText));
    const firstLine = cleaned.subject ?? cleaned.text.split('\n').find(l => l.trim())?.trim() ?? 'טקסט מודבק';
    source = { sha256: await sha256Hex(rawText), rawText, description: firstLine };
  }
  const payload = buildCommitPayload({ requestId: a.requestId, preferredTripId: a.preferredTripId, analyzed, source });
  return { status: 'committed', result: await commitImport(payload), originalStored };
}
