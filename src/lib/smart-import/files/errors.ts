// User-facing errors of file import (Hebrew). Nothing is saved when one occurs.

export type FileErrorCode =
  | 'encrypted' | 'corrupted' | 'no_text' | 'unreadable' | 'heic_unsupported' | 'image_decode'
  | 'image_too_large' | 'ocr_unavailable' | 'reader_unavailable' | 'cancelled' | 'unsupported' | 'too_large' | 'empty';

export const FILE_ERROR_TEXT: Record<FileErrorCode, string> = {
  encrypted: 'הקובץ מוגן בסיסמה. פתחו אותו, שמרו עותק ללא סיסמה (או הדפיסו ל-PDF) ונסו שוב.',
  corrupted: 'לא ניתן לקרוא את הקובץ — ייתכן שהוא פגום. נסו להוריד אותו שוב.',
  no_text: 'לא נמצא טקסט בקובץ. אפשר לנסות צילום מסך ברור יותר או להדביק את הטקסט.',
  unreadable: 'הטקסט בתמונה לא זוהה בבירור. נסו תמונה חדה יותר, ישרה ובתאורה טובה.',
  heic_unsupported: 'הדפדפן הזה לא פותח תמונות HEIC. צלמו מסך, או שמרו את התמונה כ-JPG ונסו שוב.',
  image_decode: 'לא ניתן לפתוח את התמונה. נסו קובץ JPG או PNG.',
  image_too_large: 'התמונה גדולה מדי לעיבוד. נסו צילום מסך או תמונה ברזולוציה נמוכה יותר.',
  ocr_unavailable: 'רכיב זיהוי הטקסט לא נטען. בדקו את החיבור לאינטרנט ונסו שוב.',
  reader_unavailable: 'קורא ה-PDF לא נטען. בדקו את החיבור לאינטרנט ונסו שוב.',
  cancelled: 'העיבוד בוטל.',
  unsupported: 'סוג הקובץ אינו נתמך. אפשר להעלות PDF, JPG, PNG, WEBP או HEIC.',
  too_large: 'הקובץ גדול מדי (עד 10MB).',
  empty: 'הקובץ ריק.',
};

export class FileImportError extends Error {
  constructor(readonly code: FileErrorCode) {
    super(FILE_ERROR_TEXT[code]);
    this.name = 'FileImportError';
  }
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new FileImportError('cancelled');
}

// Hebrew for the user; unexpected technical errors are logged, not shown.
export function fileErrorText(e: unknown, fallback = 'לא ניתן היה לעבד את הקובץ. נסו שוב, או העלו צילום מסך של האישור.'): string {
  if (e instanceof FileImportError) return e.message;
  console.warn('[smart-import] file processing failed', e);
  return fallback;
}
