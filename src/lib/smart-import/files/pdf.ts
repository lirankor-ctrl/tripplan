// Text from a PDF, page by page, with pdf.js. pdf.js is passed in (lazy
// loaded in the browser, the Node build in tests). Pages without usable
// text (scans) are rendered and handed to OCR by the caller.
// The document is only parsed: no scripts, no forms, no eval.

import { FILE_LIMITS, MIN_PAGE_TEXT_CHARS } from './limits';
import { layoutPage, usableChars, type PdfTextItem } from './pdfLayout';
import { FileImportError, throwIfAborted } from './errors';

type PdfJs = typeof import('pdfjs-dist');
type PdfPage = Awaited<ReturnType<Awaited<ReturnType<PdfJs['getDocument']>['promise']>['getPage']>>;

export interface PdfPageText { page: number; text: string; scanned: boolean }

export interface PdfReadResult {
  pages: PdfPageText[];
  totalPages: number;
  truncated: boolean;                    // more pages than FILE_LIMITS.maxPdfPages
}

export interface PdfReadOptions {
  signal?: AbortSignal;
  assetBase?: string;                    // where cmaps / fonts / wasm are served
  onPage?: (done: number, total: number) => void;
  // Render a scanned page and return its OCR text (browser only).
  ocrPage?: (page: PdfPage, pageNo: number) => Promise<string>;
}

export async function readPdf(pdfjs: PdfJs, data: Uint8Array, opts: PdfReadOptions = {}): Promise<PdfReadResult> {
  const base = opts.assetBase;
  const task = pdfjs.getDocument({
    // pdf.js transfers (empties) the buffer it gets: give it a copy so the
    // caller's bytes stay intact (they are hashed / uploaded too).
    data: data.slice(),
    isEvalSupported: false,
    enableXfa: false,
    disableAutoFetch: true,
    disableFontFace: true,
    stopAtErrors: false,
    ...(base ? { cMapUrl: `${base}/cmaps/`, cMapPacked: true, standardFontDataUrl: `${base}/standard_fonts/`, wasmUrl: `${base}/wasm/` } : {}),
  });
  const abort = () => { void task.destroy(); };
  opts.signal?.addEventListener('abort', abort, { once: true });
  try {
    let doc;
    try {
      doc = await task.promise;
    } catch (e) {
      throwIfAborted(opts.signal);
      const name = (e as { name?: string })?.name;
      if (name === 'PasswordException') throw new FileImportError('encrypted');
      if (name === 'InvalidPDFException' || name === 'FormatError') throw new FileImportError('corrupted');
      throw new FileImportError('corrupted');
    }
    const total = doc.numPages;
    const count = Math.min(total, FILE_LIMITS.maxPdfPages);
    const pages: PdfPageText[] = [];
    let ocrUsed = 0;
    for (let n = 1; n <= count; n++) {
      throwIfAborted(opts.signal);
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      let text = layoutPage(content.items.filter((i): i is PdfTextItem & typeof i => 'str' in i) as PdfTextItem[]);
      const scanned = usableChars(text) < MIN_PAGE_TEXT_CHARS;
      if (scanned && opts.ocrPage && ocrUsed < FILE_LIMITS.maxOcrPages) {
        ocrUsed++;
        const ocrText = await opts.ocrPage(page, n);
        if (usableChars(ocrText) > usableChars(text)) text = ocrText;
      }
      pages.push({ page: n, text, scanned });
      page.cleanup();
      opts.onPage?.(n, count);
    }
    return { pages, totalPages: total, truncated: total > count };
  } finally {
    opts.signal?.removeEventListener('abort', abort);
    await task.destroy().catch(() => {});
  }
}

// Pages joined for the Smart Import pipeline. A page break is a blank line:
// a booking that continues on the next page stays one booking; separate
// confirmations are split by the pipeline's own header / separator rules.
export function pdfPagesToText(pages: PdfPageText[]): string {
  return pages.map(p => p.text).filter(Boolean).join('\n\n');
}
