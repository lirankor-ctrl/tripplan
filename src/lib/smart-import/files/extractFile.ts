'use client';
// File → text for the existing Smart Import pipeline. Text PDFs are read
// directly; images and scanned PDF pages go through local OCR.

import type { DetectedType } from './signature';
import { FILE_LIMITS, OCR } from './limits';
import { FileImportError, throwIfAborted } from './errors';
import { pdfPagesToText, readPdf } from './pdf';
import { cleanOcrText, summarizeOcr, type OcrInfo, type OcrWord } from './ocrQuality';
import { usableChars } from './pdfLayout';

const PDF_ASSETS = '/vendor/pdfjs';

export type ExtractionMethod = 'pdf_text' | 'ocr' | 'mixed';

export interface FileExtraction {
  text: string;
  method: ExtractionMethod;
  pages?: number;
  ocr?: OcrInfo;                         // present when any text came from OCR
  warnings: string[];                    // Hebrew, shown next to the file
}

export interface ExtractOptions {
  signal?: AbortSignal;
  onProgress?: (fraction: number, stage: string) => void;
}

let pdfjsPromise: Promise<typeof import('pdfjs-dist')> | null = null;
function loadPdfjs() {
  // The prebuilt module is loaded as-is from /vendor (not through the
  // bundler, whose ESM interop breaks pdf.js; also keeps it out of the app
  // bundle). Same-origin file copied by scripts/copy-vendor-assets.mjs.
  const url = `${PDF_ASSETS}/pdf.min.mjs`;
  pdfjsPromise ??= (import(/* webpackIgnore: true */ /* turbopackIgnore: true */ url) as Promise<typeof import('pdfjs-dist')>).then(m => {
    m.GlobalWorkerOptions.workerSrc = `${PDF_ASSETS}/pdf.worker.min.mjs`;
    return m;
  }).catch(e => { pdfjsPromise = null; throw e instanceof FileImportError ? e : new FileImportError('reader_unavailable'); });
  return pdfjsPromise;
}

export async function extractFileText(file: Blob, type: DetectedType, opts: ExtractOptions = {}): Promise<FileExtraction> {
  const result = type.kind === 'pdf' ? await extractPdf(file, opts) : await extractImage(file, type.mime, opts);
  const text = result.text.slice(0, FILE_LIMITS.maxTextChars);
  if (result.text.length > FILE_LIMITS.maxTextChars) result.warnings.push('הטקסט ארוך מאוד — נלקח רק החלק הראשון.');
  if (usableChars(text) < 20) throw new FileImportError(result.ocr ? 'unreadable' : 'no_text');
  if (result.ocr && result.ocr.confidence < OCR.unusableConfidence) throw new FileImportError('unreadable');
  return { ...result, text };
}

async function extractImage(file: Blob, mime: string, opts: ExtractOptions): Promise<FileExtraction> {
  const { decodeImage, prepareForOcr } = await import('./image');
  const { recognizeBestOrientation } = await import('./ocr');
  opts.onProgress?.(0.05, 'פותח תמונה');
  const bitmap = await decodeImage(file, mime);
  try {
    throwIfAborted(opts.signal);
    opts.onProgress?.(0.1, 'טוען רכיב זיהוי טקסט');
    const r = await recognizeBestOrientation(rot => prepareForOcr(bitmap, rot), {
      signal: opts.signal,
      onProgress: p => opts.onProgress?.(0.15 + p * 0.85, 'מזהה טקסט'),
    });
    const ocr = summarizeOcr(r.words);
    const warnings = [];
    if (r.rotation) warnings.push(`התמונה סובבה ${r.rotation}° לזיהוי.`);
    if (ocr.confidence < OCR.autoSaveMinConfidence) warnings.push('איכות הזיהוי נמוכה — כדאי לבדוק את הטקסט לפני הייבוא.');
    return { text: cleanOcrText(r.text), method: 'ocr', ocr, warnings };
  } finally {
    bitmap.close();
  }
}

async function extractPdf(file: Blob, opts: ExtractOptions): Promise<FileExtraction> {
  opts.onProgress?.(0.02, 'טוען קורא PDF');
  const pdfjs = await loadPdfjs();
  const data = new Uint8Array(await file.arrayBuffer());
  const ocrWords: OcrWord[] = [];
  let total = 1;
  const result = await readPdf(pdfjs, data, {
    signal: opts.signal,
    assetBase: PDF_ASSETS,
    onPage: (done, count) => { total = count; opts.onProgress?.(0.05 + (done / count) * 0.95, `עמוד ${done} מתוך ${count}`); },
    ocrPage: async (page, n) => {
      const { prepareForOcr } = await import('./image');
      const { recognize } = await import('./ocr');
      const viewport = page.getViewport({ scale: 1 });
      const scale = Math.min(3, 2000 / Math.max(viewport.width, viewport.height));
      const vp = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(vp.width);
      canvas.height = Math.round(vp.height);
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new FileImportError('image_decode');
      await page.render({ canvas, canvasContext: ctx, viewport: vp }).promise;
      const r = await recognize(prepareForOcr(canvas), {
        signal: opts.signal,
        onProgress: p => opts.onProgress?.(0.05 + ((n - 1 + p) / total) * 0.95, `מזהה טקסט בעמוד סרוק ${n}`),
      });
      ocrWords.push(...r.words);
      return cleanOcrText(r.text);
    },
  });
  const scanned = result.pages.filter(p => p.scanned).length;
  const warnings: string[] = [];
  if (result.truncated) warnings.push(`נקראו ${FILE_LIMITS.maxPdfPages} העמודים הראשונים מתוך ${result.totalPages}.`);
  if (scanned > FILE_LIMITS.maxOcrPages) warnings.push(`זוהו בסריקה רק ${FILE_LIMITS.maxOcrPages} עמודים סרוקים.`);
  const ocr = ocrWords.length ? summarizeOcr(ocrWords) : undefined;
  if (ocr && ocr.confidence < OCR.autoSaveMinConfidence) warnings.push('חלק מהעמודים סרוקים ואיכות הזיהוי נמוכה — כדאי לבדוק את הטקסט.');
  const method: ExtractionMethod = !scanned ? 'pdf_text' : scanned === result.pages.length ? 'ocr' : 'mixed';
  return { text: pdfPagesToText(result.pages), method, pages: result.pages.length, ocr, warnings };
}
