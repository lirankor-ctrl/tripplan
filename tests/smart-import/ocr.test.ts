// Real OCR (Tesseract.js, English + Hebrew, the same language data the app
// serves) on synthetic screenshots, then the unchanged Smart Import
// pipeline. Runs offline: language data comes from node_modules.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createWorker, OEM, type Worker } from 'tesseract.js';
import { cleanOcrText, flagOcrUncertainty, summarizeOcr } from '@/lib/smart-import/files/ocrQuality';
import { extractBookings } from '@/lib/smart-import/extract';

const FIX = path.resolve(__dirname, '../fixtures/files');
let worker: Worker;
let dir: string;

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'tp-ocr-'));
  for (const lang of ['eng', 'heb']) {
    copyFileSync(path.resolve(`node_modules/@tesseract.js-data/${lang}/4.0.0_best_int/${lang}.traineddata.gz`), path.join(dir, `${lang}.traineddata.gz`));
  }
  worker = await createWorker(['eng', 'heb'], OEM.LSTM_ONLY, { langPath: dir, cachePath: dir, gzip: true });
  await worker.setParameters({ preserve_interword_spaces: '1' });
}, 120_000);

afterAll(async () => {
  await worker?.terminate();
  rmSync(dir, { recursive: true, force: true });
});

async function ocr(file: string) {
  const { data } = await worker.recognize(path.join(FIX, file), {}, { text: true, blocks: true });
  const words = (data.blocks ?? []).flatMap(b => b.paragraphs.flatMap(p => p.lines.flatMap(l => l.words.map(w => ({ text: w.text, confidence: w.confidence })))));
  const info = summarizeOcr(words);
  const text = cleanOcrText(data.text.replace(/ {3,}/g, '\t'));
  return { info, text, candidates: flagOcrUncertainty(extractBookings(text).candidates, info) };
}

describe('OCR → Smart Import', () => {
  it('flight app screenshot', async () => {
    const { candidates: [c], info } = await ocr('flight-screenshot.png');
    expect(info.confidence).toBeGreaterThan(85);
    expect(c.category).toBe('flight');
    expect(c.fields).toMatchObject({ flightNumber: 'EX712', from: 'TLV', to: 'ATH', departureDate: '2027-05-22', departureTime: '06:40', bookingReference: 'KP4M2Z', totalPrice: '388', currency: '€' });
  }, 60_000);

  it('restaurant screenshot (date wrapped over two lines)', async () => {
    const { candidates: [c] } = await ocr('restaurant-screenshot.png');
    expect(c.category).toBe('restaurant');
    expect(c.fields).toMatchObject({ name: 'Trattoria Esempio', date: '2027-03-12', time: '20:30', guests: '4' });
  }, 60_000);

  it('Hebrew hotel image', async () => {
    const { candidates: [c] } = await ocr('hotel-hebrew.png');
    expect(c.category).toBe('hotel');
    expect(c.fields).toMatchObject({ checkIn: '2027-06-03', checkOut: '2027-06-05', bookingReference: '55120', guests: '2', totalPrice: '1760', currency: '₪' });
  }, 60_000);

  it('low-quality photo still reads the critical fields, and never invents the missing ones', async () => {
    const { candidates: [c] } = await ocr('restaurant-low-quality.jpg');
    expect(c.fields).toMatchObject({ date: '2027-03-12', time: '20:30' });
    if (c.fields.bookingReference) expect(c.fields.bookingReference).toBe('210045');
  }, 60_000);

  it('an unrotated sideways photo is unusable as is (the app retries other orientations)', async () => {
    const { candidates, info } = await ocr('restaurant-rotated.jpg');
    expect(candidates.filter(c => c.fields.date === '2027-03-12')).toHaveLength(0);
    expect(info.confidence).toBeLessThan(85);
  }, 60_000);
});
