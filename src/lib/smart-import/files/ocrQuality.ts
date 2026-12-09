// OCR-specific safety: conservative clean-up of classic misreads inside
// numbers, and flags on any critical field whose source text OCR wasn't
// sure about. Nothing is invented: uncertain values go to review. Pure.

import type { Candidate } from '../types';
import { OCR } from './limits';

export interface OcrWord { text: string; confidence: number }

export interface OcrInfo {
  confidence: number;                    // average word confidence, 0–100
  lowWords: string[];                    // words below OCR.lowWordConfidence
}

// Only where the context is unambiguously numeric: "1O:3O" → "10:30",
// "2O27" → "2027", "l2.03" → "12.03", "10 : 30" → "10:30".
export function cleanOcrText(text: string): string {
  return text
    .replace(/[‎‏‪-‮⁦-⁩]/g, '')          // invisible bidi marks
    // A date wrapped by the screen width: "Friday, March 12,⏎2027".
    .replace(/(\b(?:\d{1,2}|[A-Za-z]{3,9}\.?\s+\d{1,2}),?)[ \t]*\n[ \t]*((?:19|20)\d{2})\b/g, '$1 $2')
    .replace(/(?<=\d)[Oo](?=[\d:.,/\-]|\b)/g, '0')
    .replace(/(?<![\p{L}])[Oo](?=\d)/gu, '0')
    .replace(/(?<=\d)[lI|](?=\d)/g, '1')
    .replace(/(?<![\p{L}])[lI|](?=\d{1,3}[:.]\d{2}\b)/gu, '1')
    .replace(/\b(\d{1,2})\s+:\s+(\d{2})\b/g, '$1:$2')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function summarizeOcr(words: OcrWord[]): OcrInfo {
  const real = words.filter(w => w.text.trim());
  if (!real.length) return { confidence: 0, lowWords: [] };
  const confidence = Math.round(real.reduce((s, w) => s + w.confidence, 0) / real.length);
  const lowWords = [...new Set(real.filter(w => w.confidence < OCR.lowWordConfidence).map(w => norm(w.text)).filter(w => w.length >= 1))];
  return { confidence, lowWords };
}

// Fields where one misread character changes the booking.
const CRITICAL = new Set([
  'date', 'time', 'endTime', 'checkIn', 'checkOut', 'departureDate', 'departureTime', 'arrivalDate', 'arrivalTime',
  'pickupDate', 'pickupTime', 'returnDate', 'returnTime', 'startDate', 'endDate',
  'bookingReference', 'flightNumber', 'serviceNumber', 'totalPrice', 'currency', 'deposit', 'paidAmount', 'balanceDue',
  'guests', 'passengers', 'tickets', 'from', 'to',
]);

function norm(v: string): string {
  return v.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

// Marks critical fields that rest on a low-confidence word, and the whole
// booking when the page itself was hard to read.
export function flagOcrUncertainty(candidates: Candidate[], info: OcrInfo): Candidate[] {
  const low = new Set(info.lowWords.filter(w => /\d/.test(w) || w.length >= 2));
  return candidates.map(c => {
    const uncertain = { ...c.uncertain };
    for (const [field, value] of Object.entries(c.fields)) {
      if (!CRITICAL.has(field) || uncertain[field]) continue;
      const tokens = `${value} ${c.evidence[field] ?? ''}`.split(/\s+/).map(norm).filter(Boolean);
      if (tokens.some(t => low.has(t))) uncertain[field] = 'ocr_uncertain';
    }
    if (info.confidence < OCR.autoSaveMinConfidence) uncertain.ocr = 'ocr_low_quality';
    return { ...c, uncertain, ocr: { confidence: info.confidence } };
  });
}
