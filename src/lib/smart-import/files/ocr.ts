'use client';
// Local OCR with Tesseract.js (English + Hebrew). The library, its WASM core
// and the language data are self-hosted under /vendor/tesseract and loaded
// only when an image or scanned page is processed. Nothing is uploaded.

import type { Worker } from 'tesseract.js';
import { OCR } from './limits';
import { FileImportError, throwIfAborted } from './errors';
import { summarizeOcr, type OcrWord } from './ocrQuality';

const BASE = '/vendor/tesseract';
const LANGS = ['eng', 'heb'];

export interface OcrPageResult { text: string; words: OcrWord[]; confidence: number }

let workerPromise: Promise<Worker> | null = null;
let onProgress: ((p: number) => void) | null = null;

function getWorker(): Promise<Worker> {
  workerPromise ??= (async () => {
    const { createWorker, OEM } = await import('tesseract.js');
    const worker = await createWorker(LANGS, OEM.LSTM_ONLY, {
      workerPath: `${BASE}/worker.min.js`,
      corePath: `${BASE}/core`,
      langPath: `${BASE}/lang`,
      gzip: true,
      workerBlobURL: false,
      logger: m => { if (m.status === 'recognizing text') onProgress?.(m.progress); },
    });
    // Keep runs of spaces: table columns become tabs below.
    await worker.setParameters({ preserve_interword_spaces: '1' });
    return worker;
  })().catch(e => {
    workerPromise = null;
    throw e instanceof FileImportError ? e : new FileImportError('ocr_unavailable');
  });
  return workerPromise;
}

// Stops a running recognition (Tesseract can't cancel a job, so the worker
// is terminated and recreated on next use).
export async function stopOcr(): Promise<void> {
  const w = workerPromise;
  workerPromise = null;
  if (w) await w.then(x => x.terminate()).catch(() => {});
}

export async function recognize(canvas: HTMLCanvasElement, opts: { signal?: AbortSignal; onProgress?: (p: number) => void } = {}): Promise<OcrPageResult> {
  throwIfAborted(opts.signal);
  const worker = await getWorker();
  const abort = () => { void stopOcr(); };
  opts.signal?.addEventListener('abort', abort, { once: true });
  onProgress = opts.onProgress ?? null;
  try {
    const { data } = await worker.recognize(canvas, {}, { text: true, blocks: true });
    throwIfAborted(opts.signal);
    const words: OcrWord[] = [];
    for (const b of data.blocks ?? []) for (const p of b.paragraphs) for (const l of p.lines) for (const w of l.words) {
      words.push({ text: w.text, confidence: w.confidence });
    }
    const text = (data.text ?? '').replace(/ {3,}/g, '\t');
    return { text, words, confidence: summarizeOcr(words).confidence };
  } catch (e) {
    throwIfAborted(opts.signal);
    throw e instanceof FileImportError ? e : new FileImportError('ocr_unavailable');
  } finally {
    onProgress = null;
    opts.signal?.removeEventListener('abort', abort);
  }
}

// OCR a picture; when it reads badly, try the other orientations (a photo
// of a rotated printout) and keep the clearest result.
export async function recognizeBestOrientation(
  prepare: (rotation: number) => HTMLCanvasElement,
  opts: { signal?: AbortSignal; onProgress?: (p: number) => void } = {},
): Promise<OcrPageResult & { rotation: number }> {
  let best = { ...(await recognize(prepare(0), opts)), rotation: 0 };
  if (best.confidence >= 70 && best.words.length >= 8) return best;
  for (const rotation of [90, 270, 180]) {
    const r = await recognize(prepare(rotation), opts);
    if (r.confidence > best.confidence + 5 && r.words.length >= 4) best = { ...r, rotation };
    if (best.confidence >= 80) break;
  }
  return best;
}

export const OCR_UNUSABLE = OCR.unusableConfidence;
