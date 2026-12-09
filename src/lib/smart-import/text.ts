// Text clean-up and splitting of a paste into separate confirmations.

const BIDI_MARKS = /[‎‏‪-‮⁦-⁩﻿]/g;
const HEBREW_CHAR = /[֐-׿]/g;
const LATIN_CHAR = /[A-Za-z]/g;

export const MAX_TEXT_CHARS = 100_000;

// Normalize: strip bidi control marks and zero-width chars, unify spaces,
// dashes, quotes and line breaks; collapse runs of blank lines. Content is
// otherwise left untouched (no case changes) so evidence snippets stay true.
export function normalizeText(input: string): string {
  return input
    .slice(0, MAX_TEXT_CHARS)
    .replace(/\r\n?/g, '\n')
    .replace(BIDI_MARKS, '')
    .replace(/[​‌‍⁠­]/g, '')
    .replace(/[  -   　]/g, ' ')
    .replace(/[‐-―−]/g, '-')
    .replace(/[‘’‛ʼ]/g, "'")
    .replace(/[“”„]/g, '"')
    .replace(/→|⟶|➝|➔|=>|->/g, ' → ')
    // Table cells copied from HTML e-mails arrive tab-separated: keep one
    // tab as a cell boundary (labels.ts reads "Label<TAB>Value" rows).
    .replace(/[ ]*\t[ \t]*/g, '\t')
    .replace(/[ ]{2,}/g, ' ')
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function hebrewRatio(text: string): number {
  const he = (text.match(HEBREW_CHAR) ?? []).length;
  const la = (text.match(LATIN_CHAR) ?? []).length;
  return he + la === 0 ? 0 : he / (he + la);
}

export function isMostlyHebrew(text: string): boolean {
  return hebrewRatio(text) > 0.3;
}

// Lines that start a new forwarded / separate confirmation.
const SEPARATORS = [
  /^-{3,}\s*(forwarded message|original message|הודעה שהועברה|הודעה מקורית)\s*-*$/i,
  /^(begin forwarded message|הודעה מועברת)\s*:?$/i,
  /^[-=_*#]{5,}$/,
];
const HEADER_START = /^(from|מאת)\s*:/i;
// An e-mail header names a mailbox ("From: Shop <a@b.c>") or is followed by
// header-only fields (Subject / Sent / Cc). "To:" and "Date:" alone prove
// nothing: an itinerary has "From: Zürich HB / To: Zürich Flughafen /
// Date: …" and must stay one booking.
const HEADER_ONLY_FIELD = /^(?:sent|subject|cc|bcc|reply-to|נשלח|נושא|עותק)\s*:/i;
const MAILBOX = /@|<[^>]+>/;

export function isEmailHeader(lines: string[], i: number): boolean {
  if (!HEADER_START.test(lines[i].trim()) || lines[i].includes('\t')) return false;
  return MAILBOX.test(lines[i]) || lines.slice(i + 1, i + 5).some(l => HEADER_ONLY_FIELD.test(l.trim()));
}

// Lines of an e-mail header block (never booking fields): the sender and
// recipients with a mailbox, the subject, the sending date/time.
export function isEmailHeaderLine(line: string): boolean {
  const t = line.trim();
  return /^(?:from|to|cc|bcc|reply-to|מאת|אל|עותק)\s*:/i.test(t) && MAILBOX.test(t)
    || /^(?:subject|נושא|sent|נשלח)\s*:/i.test(t);
}

// Split a paste into independent confirmations. Headers ("From:") only start
// a new segment when the current one already has substantial content, so the
// header block of a single email stays together.
export function splitSegments(text: string): string[] {
  const lines = text.split('\n');
  const segments: string[][] = [[]];
  for (const [i, line] of lines.entries()) {
    const current = segments[segments.length - 1];
    const trimmed = line.trim();
    const isSeparator = SEPARATORS.some(re => re.test(trimmed));
    const isNewHeader = isEmailHeader(lines, i) && current.join(' ').length > 200;
    if ((isSeparator || isNewHeader) && current.some(l => l.trim())) {
      segments.push(isSeparator ? [] : [line]);
      continue;
    }
    if (!isSeparator) current.push(line);
  }
  return segments
    .map(s => s.join('\n').trim())
    .filter(s => s.replace(/\s/g, '').length >= 20);
}

export function toLines(text: string): string[] {
  return text.split('\n').map(l => l.trim()).filter(Boolean);
}

// Short excerpt for evidence display (never logged).
export function snippet(text: string, max = 140): string {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

export function normalizeName(s: string): string {
  return s.toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9֐-׿]+/g, ' ')
    .replace(/\b(the|hotel|resort|apartments?|by|and|&)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
