// Phase 2 file import: byte-signature checks, PDF layout and text
// extraction (real pdf.js on synthetic PDFs), OCR safety rules, and the
// hand-off to the unchanged Smart Import pipeline.

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { checkFile, detectFileType, safeFileName } from '@/lib/smart-import/files/signature';
import { layoutPage, type PdfTextItem } from '@/lib/smart-import/files/pdfLayout';
import { pdfPagesToText, readPdf } from '@/lib/smart-import/files/pdf';
import { FileImportError } from '@/lib/smart-import/files/errors';
import { cleanOcrText, flagOcrUncertainty, summarizeOcr } from '@/lib/smart-import/files/ocrQuality';
import { extractBookings } from '@/lib/smart-import/extract';
import { analyzeCandidates } from '@/lib/smart-import/analyze';
import type { ExistingBookings } from '@/lib/smart-import/duplicates';
import type { Trip } from '@/lib/types';

const DIR = path.resolve(__dirname, '../fixtures/files');
const bytes = (f: string) => new Uint8Array(readFileSync(path.join(DIR, f)));
const pdfjs = () => import('pdfjs-dist/legacy/build/pdf.mjs') as unknown as Promise<typeof import('pdfjs-dist')>;
const pdfText = async (f: string) => pdfPagesToText((await readPdf(await pdfjs(), bytes(f))).pages);
const TRIPS: Trip[] = [
  { id: 'lon', name: 'London', destination: 'London', startDate: '2027-03-09', endDate: '2027-03-18', createdAt: '', updatedAt: '' },
  { id: 'zrh', name: 'Zürich', destination: 'Zürich', startDate: '2027-01-19', endDate: '2027-01-28', createdAt: '', updatedAt: '' },
];
const EMPTY: ExistingBookings = { flights: [], hotels: [], restaurants: [], events: [] };

describe('file type by content, not by name', () => {
  it('recognises real PDFs and images', () => {
    expect(detectFileType(bytes('flight-confirmation.pdf'))?.mime).toBe('application/pdf');
    expect(detectFileType(bytes('restaurant-screenshot.png'))?.mime).toBe('image/png');
    expect(detectFileType(bytes('restaurant-rotated.jpg'))?.mime).toBe('image/jpeg');
    const webp = new Uint8Array([...Buffer.from('RIFF'), 0, 0, 0, 0, ...Buffer.from('WEBPVP8 ')]);
    expect(detectFileType(webp)?.mime).toBe('image/webp');
    const heic = new Uint8Array([0, 0, 0, 24, ...Buffer.from('ftypheic'), 0, 0, 0, 0]);
    expect(detectFileType(heic)?.mime).toBe('image/heic');
  });
  it('rejects disguised, empty and oversized files', () => {
    expect(checkFile(75, bytes('html-renamed.pdf'))).toEqual({ problem: 'unsupported' });
    expect(checkFile(230, bytes('text-renamed.png'))).toEqual({ problem: 'unsupported' });
    expect(checkFile(0, new Uint8Array(16))).toEqual({ problem: 'empty' });
    expect(checkFile(11 * 1024 * 1024, bytes('flight-confirmation.pdf'))).toEqual({ problem: 'too_large' });
    expect(checkFile(100, bytes('restaurant-screenshot.png'), 'pdf')).toEqual({ problem: 'wrong_kind' });
  });
  it('display names are stripped of paths and markup', () => {
    expect(safeFileName('C:\\Users\\x\\..\\<script>a.pdf')).toBe('scripta.pdf');
    expect(safeFileName('../../etc/passwd')).toBe('passwd');
    expect(safeFileName('\u0000\u0007')).toBe('קובץ');
    expect(safeFileName('x'.repeat(300))).toHaveLength(120);
  });
});

describe('PDF layout', () => {
  const item = (str: string, x: number, y: number, w = str.length * 6): PdfTextItem => ({ str, transform: [12, 0, 0, 12, x, y], width: w, height: 12 });
  it('keeps label: value on one line and separates table columns with a tab', () => {
    expect(layoutPage([item('Check-in', 40, 700), item('10 Mar 2027', 160, 700), item('Room 2', 320, 700)])).toBe('Check-in\t10 Mar 2027\tRoom 2');
    expect(layoutPage([item('Total:', 40, 700), item('EUR 50', 160, 700)])).toBe('Total: EUR 50');
  });
  it('orders Hebrew lines right to left even when a date dominates the line', () => {
    expect(layoutPage([item('14/04/2027', 300, 700), item("צ'ק אין:", 450, 700)])).toBe("צ'ק אין: 14/04/2027");
  });
  it('a big vertical gap becomes a blank line', () => {
    expect(layoutPage([item('A', 40, 700), item('B', 40, 686), item('C', 40, 600)])).toBe('A\nB\n\nC');
  });
});

describe('text PDFs through the existing pipeline', () => {
  it('flight confirmation', async () => {
    const [c] = extractBookings(await pdfText('flight-confirmation.pdf')).candidates;
    expect(c.category).toBe('flight');
    expect(c.fields).toMatchObject({ flightNumber: 'EX315', from: 'TLV', to: 'LHR', departureDate: '2027-03-10', departureTime: '08:15', bookingReference: 'QX7P2L', totalPrice: '612.3' });
  });
  it('two confirmations in one PDF → two bookings', async () => {
    const cs = extractBookings(await pdfText('two-bookings.pdf')).candidates;
    expect(cs.map(c => c.category)).toEqual(['hotel', 'restaurant']);
    expect(cs[0].fields).toMatchObject({ name: 'Hotel Sample Riverside', checkIn: '2027-03-10', checkOut: '2027-03-17', totalPrice: '1540' });
    expect(cs[1].fields).toMatchObject({ name: 'Trattoria Esempio', date: '2027-03-12', time: '20:30', guests: '4' });
  });
  it('an activity named only by the PDF heading gets that name (not the studio)', async () => {
    const cs = extractBookings(await pdfText('activity-heading.pdf')).candidates;
    expect(cs).toHaveLength(1);
    expect(cs[0].category).toBe('activity');
    expect(cs[0].fields).toMatchObject({ name: 'Pasta Making Workshop', date: '2027-04-02', time: '17:00', bookingReference: 'PW-2203' });
  });
  it('heading names: generic titles, greetings and business names are never used', () => {
    const name = (t: string) => extractBookings(t).candidates[0]?.fields.name;
    expect(name('BOOKING CONFIRMATION\n\nVatican Museums Guided Tour\n\nReference: VT-55120\nDate: 14 March 2027\nTime: 10:30\nParticipants: 2')).toBe('Vatican Museums Guided Tour');
    expect(name('אישור הזמנה\n\nסיור מודרך בעיר העתיקה\n\nמספר הזמנה: JR-7781\nתאריך: 12.05.2027\nשעה: 09:30\nמשתתפים: 2')).toBe('סיור מודרך בעיר העתיקה');
    // Only a document title and the organiser → left empty for review, not guessed.
    expect(name('Booking confirmation\nAlpine Snow School\nDear Guest,\nReference: SS-1\nDate: 21 Jan 2027\nStart: 09:00\nParticipants: 2 adults')).toBeFalsy();
  });
  it('one Hebrew booking over two pages stays one booking, with the payment from page 2', async () => {
    const r = await readPdf(await pdfjs(), bytes('hotel-hebrew-2-pages.pdf'));
    expect(r.pages).toHaveLength(2);
    const cs = extractBookings(pdfPagesToText(r.pages)).candidates;
    expect(cs).toHaveLength(1);
    expect(cs[0].fields).toMatchObject({ name: 'מלון הדגמה ים המלח', checkIn: '2027-04-14', checkOut: '2027-04-16', bookingReference: '77812', totalPrice: '2480', deposit: '500', balanceDue: '1980' });
  });
  it('an amended reservation PDF is matched to the existing booking for an approved update', async () => {
    const extraction = extractBookings(await pdfText('restaurant-amended.pdf'));
    const existing = { ...EMPTY, restaurants: [{ id: 'r1', tripId: 'zrh', city: 'Zürich', name: 'Alpine Table Zürich', date: '2027-01-26', time: '19:30', bookingReference: 'AT-270126' }] };
    const [a] = analyzeCandidates({ extraction, trips: TRIPS, existingByTrip: { zrh: existing } });
    expect(a.isModification).toBe(true);
    expect(a.duplicate?.diffs.map(d => `${d.field} ${d.existing}→${d.incoming}`)).toEqual(['time 19:30→20:30']);
    expect(a.autoSave).toBe(false);
  });
});

describe('scanned, protected and broken PDFs', () => {
  it('pages without text are detected and sent to OCR', async () => {
    const seen: number[] = [];
    const r = await readPdf(await pdfjs(), bytes('hotel-scanned.pdf'), { ocrPage: async (_p, n) => { seen.push(n); return n === 1 ? 'Hotel Sample Riverside\nCheck-in: 10 March 2027' : ''; } });
    expect(r.pages.every(p => p.scanned)).toBe(true);
    expect(seen.length).toBeGreaterThan(0);
    expect(pdfPagesToText(r.pages)).toContain('Check-in: 10 March 2027');
  });
  it('password protection and corruption give clear errors, nothing else', async () => {
    await expect(readPdf(await pdfjs(), bytes('password-protected.pdf'))).rejects.toMatchObject({ code: 'encrypted' });
    await expect(readPdf(await pdfjs(), bytes('corrupted.pdf'))).rejects.toMatchObject({ code: 'corrupted' });
    expect(new FileImportError('encrypted').message).toContain('סיסמה');
  });
  it('can be cancelled', async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(readPdf(await pdfjs(), bytes('two-bookings.pdf'), { signal: ctrl.signal })).rejects.toMatchObject({ code: 'cancelled' });
  });
});

describe('OCR safety', () => {
  it('fixes only unambiguous digit misreads and wrapped dates', () => {
    expect(cleanOcrText('Time: 1O:3O\nDate: l2.03.2O27')).toBe('Time: 10:30\nDate: 12.03.2027');
    expect(cleanOcrText('Date: Friday, March 12,\n2027')).toBe('Date: Friday, March 12, 2027');
    expect(cleanOcrText('Hotel Orion\nOslo')).toBe('Hotel Orion\nOslo');
    expect(cleanOcrText('\u200eשם המלון: X')).toBe('שם המלון: X');
  });

  const text = 'Example Air\nBooking reference: KP4M2Z\nFlight EX 712\nTel Aviv (TLV) → Athens (ATH)\nDeparture: 22 May 2027 06:40\nArrival: 22 May 2027 09:05\nTotal price: EUR 388.00';
  const trip: Trip[] = [{ id: 'ath', name: 'Athens', destination: 'Athens', startDate: '2027-05-21', endDate: '2027-05-30', createdAt: '', updatedAt: '' }];
  const run = (words: Array<[string, number]>) => {
    const info = summarizeOcr(words.map(([t, c]) => ({ text: t, confidence: c })));
    const extraction = extractBookings(text);
    extraction.candidates = flagOcrUncertainty(extraction.candidates, info);
    return analyzeCandidates({ extraction, trips: trip, existingByTrip: { ath: EMPTY } })[0];
  };

  it('a clearly read screenshot may be saved like pasted text', () => {
    const a = run(text.split(/\s+/).map(w => [w, 95]));
    expect(a.ocr?.confidence).toBe(95);
    expect(a.issues).toEqual([]);
    expect(a.autoSave).toBe(true);
  });
  it('a doubtful booking reference / price / time blocks the automatic save', () => {
    const a = run([...text.split(/\s+/).map(w => [w, 95] as [string, number]), ['KP4M2Z', 41]]);
    expect(a.uncertain.bookingReference).toBe('ocr_uncertain');
    expect(a.autoSave).toBe(false);
    expect(a.issues.find(i => i.field === 'bookingReference')?.message).toContain('בוודאות נמוכה');
    expect(run([...text.split(/\s+/).map(w => [w, 95] as [string, number]), ['388.00', 50]]).uncertain.totalPrice).toBe('ocr_uncertain');
    expect(run([...text.split(/\s+/).map(w => [w, 95] as [string, number]), ['06:40', 60]]).uncertain.departureTime).toBe('ocr_uncertain');
  });
  it('a hard-to-read image is never saved automatically', () => {
    const a = run(text.split(/\s+/).map(w => [w, 78]));
    expect(a.uncertain.ocr).toBe('ocr_low_quality');
    expect(a.autoSave).toBe(false);
    expect(a.issues.some(i => i.code === 'ocr_low_quality')).toBe(true);
  });
});
