// Limits for file import. The server enforces size, type and quota again
// (smart_import_reserve_file + the private bucket's own limits).

export const FILE_LIMITS = {
  maxFiles: 10,                       // per batch
  maxFileBytes: 10 * 1024 * 1024,     // = bucket file_size_limit / settings.max_file_bytes
  maxPdfPages: 20,
  maxOcrPages: 8,                     // scanned pages OCR'd per PDF
  maxImagePixels: 40_000_000,         // decode guard (≈ 8000×5000)
  ocrMaxSide: 2400,                   // images are scaled down to this before OCR
  maxTextChars: 100_000,              // = settings.max_text_chars
} as const;

// A PDF page with fewer usable characters than this is treated as scanned.
export const MIN_PAGE_TEXT_CHARS = 30;

// OCR quality gates (Tesseract confidences are 0–100).
export const OCR = {
  lowWordConfidence: 75,              // a word below this makes a field it touches uncertain
  autoSaveMinConfidence: 85,          // page average below this → whole booking reviewed
  unusableConfidence: 35,             // below this the result is reported as unreadable
} as const;
