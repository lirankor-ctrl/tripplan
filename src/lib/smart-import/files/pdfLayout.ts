// Rebuilds readable lines from PDF text items (positions in page units).
// Items on one baseline become one line; a wide horizontal gap becomes a
// tab, which the Smart Import pipeline already treats as a table cell
// boundary ("Check-in<TAB>12 Mar"). Hebrew lines are ordered right to left.
// Pure: no pdf.js import, so it's unit-testable.

export interface PdfTextItem {
  str: string;
  dir?: string;                          // 'ltr' | 'rtl' | 'ttb'
  transform: number[];                   // [a, b, c, d, x, y]
  width: number;
  height: number;
  hasEOL?: boolean;
}

interface Placed { str: string; x: number; y: number; w: number; h: number }

const RTL_CHAR = /[\u0590-\u05ff\u0600-\u06ff]/g;
const LTR_LETTER = /[A-Za-z\u00c0-\u024f]/g;
const count = (s: string, re: RegExp) => s.match(re)?.length ?? 0;

function place(items: PdfTextItem[]): Placed[] {
  return items
    .filter(i => i.str && i.str.trim())
    .map(i => ({
      str: i.str,
      x: i.transform[4],
      y: i.transform[5],
      w: i.width,
      h: Math.abs(i.height) || Math.abs(i.transform[3]) || 10,
    }));
}

function groupLines(items: Placed[]): Placed[][] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: Placed[][] = [];
  for (const it of sorted) {
    const line = lines[lines.length - 1];
    // Same baseline (within 40% of the text height) → same line.
    if (line && Math.abs(line[0].y - it.y) <= Math.max(line[0].h, it.h) * 0.4) line.push(it);
    else lines.push([it]);
  }
  return lines;
}

function joinLine(line: Placed[]): string {
  // Direction by letters only: digits, dates and punctuation are neutral
  // ("צ'ק אין: 14/04/2027" is a right-to-left line).
  const all = line.map(i => i.str).join(' ');
  const rtl = count(all, RTL_CHAR) > 0 && count(all, RTL_CHAR) >= count(all, LTR_LETTER);
  // Reading order: right-to-left lines start at the largest x.
  const ordered = [...line].sort((a, b) => (rtl ? b.x + b.w - (a.x + a.w) : a.x - b.x));
  let out = '';
  for (let k = 0; k < ordered.length; k++) {
    const it = ordered[k];
    if (k > 0) {
      const prev = ordered[k - 1];
      const gap = rtl ? prev.x - (it.x + it.w) : it.x - (prev.x + prev.w);
      const em = Math.max(prev.h, it.h);
      // A wide gap is a new column — unless the previous cell is a label
      // ("שם המלון:"), whose value stays on the same "label: value" line.
      if (gap > em * 1.6) out += /[:：]$/.test(out) ? ' ' : '\t';
      else if (gap > em * 0.12 && !/\s$/.test(out) && !/^\s/.test(it.str)) out += ' ';
    }
    out += it.str;
  }
  return out.replace(/[  ]{2,}/g, ' ').trim();
}

export function layoutPage(items: PdfTextItem[]): string {
  const lines = groupLines(place(items));
  const out: string[] = [];
  for (let k = 0; k < lines.length; k++) {
    if (k > 0) {
      const gap = lines[k - 1][0].y - lines[k][0].y;
      // A clearly larger vertical gap marks a new block (paragraph / section).
      if (gap > lines[k][0].h * 2.2) out.push('');
    }
    out.push(joinLine(lines[k]));
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

// Usable characters on a page (letters and digits) — scanned pages have none.
export function usableChars(text: string): number {
  return (text.match(/[\p{L}\p{N}]/gu) ?? []).length;
}
