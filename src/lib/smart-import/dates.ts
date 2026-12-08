// Date and time recognition for English, Hebrew and numeric formats.
//
// Rules (never guess silently):
//   * numeric dates like 03/04/2027 are only resolved when the day/month order
//     is known: from another date in the same text where one part is > 12,
//     or from Hebrew text (Israeli DD/MM convention). Otherwise: ambiguous.
//   * a date without a year is reported as yearMissing; callers may suggest
//     the year of the other full dates in the text but must flag it.

export type DateOrder = 'DMY' | 'MDY' | null;

export interface DateHit {
  iso: string | null;      // YYYY-MM-DD, or null when unresolved
  index: number;
  length: number;
  text: string;
  ambiguous: boolean;      // day/month order unknown (iso holds the DMY reading)
  yearMissing: boolean;
  month: number;
  day: number;
}

const EN_MONTHS: Array<[RegExp, number]> = [
  [/^jan/i, 1], [/^feb/i, 2], [/^mar/i, 3], [/^apr/i, 4], [/^may/i, 5], [/^jun/i, 6],
  [/^jul/i, 7], [/^aug/i, 8], [/^sep/i, 9], [/^oct/i, 10], [/^nov/i, 11], [/^dec/i, 12],
];
const HE_MONTHS: Array<[RegExp, number]> = [
  [/^ינו/, 1], [/^פבר/, 2], [/^מר[ץס]/, 3], [/^אפר/, 4], [/^מאי/, 5], [/^יונ/, 6],
  [/^יול/, 7], [/^אוג/, 8], [/^ספט/, 9], [/^אוק/, 10], [/^נוב/, 11], [/^דצמ/, 12],
];

const EN_MONTH_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const HE_MONTH_RE = '(ינואר|פברואר|מרץ|מרס|אפריל|מאי|יוני|יולי|אוגוסט|ספטמבר|אוקטובר|נובמבר|דצמבר)';

function monthFromName(name: string): number {
  for (const [re, m] of [...EN_MONTHS, ...HE_MONTHS]) if (re.test(name)) return m;
  return 0;
}

function fullYear(y: string | undefined): number | null {
  if (!y) return null;
  const n = Number(y);
  if (y.length === 2) return 2000 + n;
  return n;
}

export function isValidDate(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 2000 || y > 2100) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function toIso(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return toIso(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function daysBetween(a: string, b: string): number {
  const [y1, m1, d1] = a.split('-').map(Number);
  const [y2, m2, d2] = b.split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000);
}

const NUMERIC_RE = /(^|[^\d])(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})(?![\d])/g;
const ISO_RE = /\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/g;
const EN_DMY_RE = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?[\\s.-]*${EN_MONTH_RE}\\.?(?:,?[\\s.-]*(\\d{4}|'?\\d{2}(?![\\d:])))?`, 'gi');
const EN_MDY_RE = new RegExp(`\\b${EN_MONTH_RE}\\.?[\\s.-]+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s*(\\d{4}))?`, 'gi');
const HE_RE = new RegExp(`(\\d{1,2})\\s*(?:ב|ל|-)?\\s*${HE_MONTH_RE}(?:\\s*,?\\s*(\\d{4}))?`, 'g');

// Decide numeric day/month order for a whole text.
export function detectNumericOrder(text: string, hebrew: boolean): DateOrder {
  let dmy = false;
  let mdy = false;
  for (const m of text.matchAll(NUMERIC_RE)) {
    const a = Number(m[2]);
    const b = Number(m[3]);
    if (a > 12 && b <= 12) dmy = true;
    if (b > 12 && a <= 12) mdy = true;
  }
  if (dmy && !mdy) return 'DMY';
  if (mdy && !dmy) return 'MDY';
  if (dmy && mdy) return null;
  return hebrew ? 'DMY' : null;
}

export function findDates(text: string, order: DateOrder): DateHit[] {
  const hits: DateHit[] = [];
  const push = (h: DateHit) => hits.push(h);

  for (const m of text.matchAll(ISO_RE)) {
    const y = Number(m[1]); const mo = Number(m[2]); const d = Number(m[3]);
    if (isValidDate(y, mo, d)) push({ iso: toIso(y, mo, d), index: m.index!, length: m[0].length, text: m[0], ambiguous: false, yearMissing: false, month: mo, day: d });
  }
  for (const m of text.matchAll(NUMERIC_RE)) {
    const start = m.index! + m[1].length;
    const a = Number(m[2]); const b = Number(m[3]);
    const y = fullYear(m[4])!;
    let day: number; let month: number; let ambiguous = false;
    if (a > 12) { day = a; month = b; }
    else if (b > 12) { day = b; month = a; }
    else if (a === b) { day = a; month = b; }
    else if (order === 'MDY') { day = b; month = a; }
    else if (order === 'DMY') { day = a; month = b; }
    else { day = a; month = b; ambiguous = true; }
    if (!isValidDate(y, month, day)) continue;
    push({ iso: toIso(y, month, day), index: start, length: m[0].length - m[1].length, text: m[0].slice(m[1].length), ambiguous, yearMissing: false, month, day });
  }
  for (const m of text.matchAll(EN_DMY_RE)) {
    const d = Number(m[1]); const mo = monthFromName(m[2]);
    const yRaw = m[3]?.replace("'", '');
    const y = fullYear(yRaw);
    if (y !== null && !isValidDate(y, mo, d)) continue;
    if (y === null && (d < 1 || d > 31)) continue;
    push({ iso: y !== null ? toIso(y, mo, d) : null, index: m.index!, length: m[0].length, text: m[0], ambiguous: false, yearMissing: y === null, month: mo, day: d });
  }
  for (const m of text.matchAll(EN_MDY_RE)) {
    const mo = monthFromName(m[1]); const d = Number(m[2]);
    const y = fullYear(m[3]);
    if (y !== null && !isValidDate(y, mo, d)) continue;
    if (d < 1 || d > 31) continue;
    push({ iso: y !== null ? toIso(y, mo, d) : null, index: m.index!, length: m[0].length, text: m[0], ambiguous: false, yearMissing: y === null, month: mo, day: d });
  }
  for (const m of text.matchAll(HE_RE)) {
    const d = Number(m[1]); const mo = monthFromName(m[2]);
    const y = fullYear(m[3]);
    if (y !== null && !isValidDate(y, mo, d)) continue;
    push({ iso: y !== null ? toIso(y, mo, d) : null, index: m.index!, length: m[0].length, text: m[0], ambiguous: false, yearMissing: y === null, month: mo, day: d });
  }

  // Drop overlaps: prefer the longest match (it carries the most context).
  hits.sort((x, y) => x.index - y.index || y.length - x.length);
  const out: DateHit[] = [];
  for (const h of hits) {
    const last = out[out.length - 1];
    if (last && h.index < last.index + last.length) {
      if (h.length > last.length) out[out.length - 1] = h;
      continue;
    }
    out.push(h);
  }
  return out;
}

// When a date lacks its year, suggest one only if every full date in the
// same text shares a single year. The result is always flagged for review.
export function suggestYear(hit: DateHit, allHits: DateHit[]): string | null {
  const years = new Set(allHits.filter(h => h.iso && !h.yearMissing).map(h => h.iso!.slice(0, 4)));
  if (years.size !== 1) return null;
  const y = Number([...years][0]);
  return isValidDate(y, hit.month, hit.day) ? toIso(y, hit.month, hit.day) : null;
}

export interface TimeHit { hhmm: string; index: number; length: number; text: string; nextDay: number }

const TIME_RE = /(^|[^\d:.])([01]?\d|2[0-3])(?::|h)([0-5]\d)(?:\s*([ap])\.?\s?m\.?)?(?![\d]|\s?m(?:in)?\b)(\s*\(?\+\s?([12])\)?)?/gi;
const TIME_DOT_RE = /(^|[^\d.,])([01]?\d|2[0-3])\.([0-5]\d)\s*([ap])\.?\s?m\.?/gi;
const TIME_AMPM_RE = /(^|[^\d:.])(1[0-2]|0?[1-9])\s*([ap])\.?\s?m\.?(?![a-z])/gi;
// "בשעה 20.30" / "at 20.30" — dot times only with an explicit cue.
const TIME_CUE_DOT_RE = /(בשעה|שעה|at|um|à|alle)\s+([01]?\d|2[0-3])\.([0-5]\d)(?![\d])/gi;

function to24(h: number, min: number, ap?: string): string | null {
  let hour = h;
  if (ap) {
    if (h < 1 || h > 12) return null;
    const pm = ap.toLowerCase() === 'p';
    hour = h % 12 + (pm ? 12 : 0);
  }
  if (hour > 23 || min > 59) return null;
  return `${String(hour).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

export function findTimes(text: string): TimeHit[] {
  const hits: TimeHit[] = [];
  for (const m of text.matchAll(TIME_RE)) {
    const hhmm = to24(Number(m[2]), Number(m[3]), m[4]);
    if (!hhmm) continue;
    const start = m.index! + m[1].length;
    hits.push({ hhmm, index: start, length: m[0].length - m[1].length, text: m[0].slice(m[1].length), nextDay: m[6] ? Number(m[6]) : 0 });
  }
  for (const m of text.matchAll(TIME_DOT_RE)) {
    const hhmm = to24(Number(m[2]), Number(m[3]), m[4]);
    if (hhmm) hits.push({ hhmm, index: m.index! + m[1].length, length: m[0].length - m[1].length, text: m[0], nextDay: 0 });
  }
  for (const m of text.matchAll(TIME_CUE_DOT_RE)) {
    const hhmm = to24(Number(m[2]), Number(m[3]));
    if (hhmm) hits.push({ hhmm, index: m.index! + m[1].length + 1, length: m[0].length - m[1].length - 1, text: m[0], nextDay: 0 });
  }
  for (const m of text.matchAll(TIME_AMPM_RE)) {
    const hhmm = to24(Number(m[2]), 0, m[3]);
    if (hhmm) hits.push({ hhmm, index: m.index! + m[1].length, length: m[0].length - m[1].length, text: m[0], nextDay: 0 });
  }
  hits.sort((a, b) => a.index - b.index || b.length - a.length);
  const out: TimeHit[] = [];
  for (const h of hits) {
    const last = out[out.length - 1];
    if (last && h.index < last.index + last.length) continue;
    out.push(h);
  }
  // "(+1)", "next day", "למחרת" right after an arrival time.
  return out.map(h => {
    if (h.nextDay) return h;
    const after = text.slice(h.index + h.length, h.index + h.length + 16);
    if (/^\s*(\(?\+1\)?|next day|the following day|למחרת)/i.test(after)) return { ...h, nextDay: 1 };
    return h;
  });
}

// Minutes between two local date-times (ignores time zones on purpose).
export function minutesBetween(d1: string, t1: string, d2: string, t2: string): number {
  const [h1, m1] = t1.split(':').map(Number);
  const [h2, m2] = t2.split(':').map(Number);
  return daysBetween(d1, d2) * 1440 + (h2 * 60 + m2) - (h1 * 60 + m1);
}
