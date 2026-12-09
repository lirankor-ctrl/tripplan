// Removes text that is not part of the booking itself, before extraction:
//   * Gmail interface lines copied together with the message (Hebrew and
//     English UI), including Gmail's own "smart card" summary above the
//     sender line, which repeats booking facts in a different layout;
//   * HTML image placeholders and icon names ("room-teaser", "car-img",
//     "luggage-icon"); icons that carry meaning become a plain label;
//   * long legal / privacy / regulatory paragraphs, which contain dates and
//     amounts that have nothing to do with the booking.
// Works on normalized text (see text.ts). The stored original is untouched.

export interface CleanedText {
  text: string;
  subject?: string;
  sender?: { name: string; email: string };
}

const GMAIL_UI: RegExp[] = [
  /^לא נבחר אף פריט$/, /^דילוג לתוכן$/, /^שימוש ב-?Gmail עם קוראי מסך$/, /^label:\S+$/i,
  /^\d+ (?:מתוך|of) [\d,]+$/i, /^אני$/, /^to me$/i, /^אל:? אני$/, /^נראה שההודעה הזו היא ב\S+$/,
  /^תרגום (?:ההודעה|ל)/, /^(?:translate message|turn off for: .+)$/i,
  /^אין אירועים בתאריך הזה$/, /^no events on this date$/i,
  /^על סמך (?:האימייל הזה|\d+ אימיילים)$/, /^based on (?:this email|\d+ emails)$/i,
  /^המידע נכון\?$/, /^is this (?:info|information) correct\?$/i,
  /^\d*\s*קבצים מצורפים$/, /^קובץ מצורף אחד$/, /^(?:\d+ )?attachments?$/i, /^one attachment$/i,
  /^•?\s*נסרק על ידי Gmail$/, /^•?\s*scanned by gmail$/i,
  /^\[ההודעה נחתכה\]/, /^\[message clipped\]/i, /^(?:הצגת ההודעה כולה|view entire message)$/i,
  /^מציג את .+\.(?:png|jpe?g|gif)\.?$/i, /^displaying .+\.(?:png|jpe?g|gif)\.?$/i,
  /^(?:skip to content|using gmail with screen readers|conversations|no item selected)$/i,
  /^(?:reply|forward|השב|העבר|השב לכולם|reply all)$/i, /^\.\.\.$/,
  // Timestamp lines: "12:49 (לפני 3 שעות)", "Sun, Dec 6, 1:34 PM (2 days ago)".
  /\((?:לפני .+|\d+ (?:minutes?|hours?|days?) ago)\)\s*$/i,
];

const SENDER = /^(.{1,100}?)\s*<([^<>\s@]+@[^<>\s]+)>$/;

// Placeholder / icon tokens left by HTML e-mails: single hyphen- or
// underscore-joined words that name an image or UI element.
const ARTIFACT_TOKEN = /^[A-Za-z][A-Za-z0-9]*(?:[-_][A-Za-z0-9]+)+$/;
const ARTIFACT_WORD = /(?:^|[-_])(?:icon|img|image|banner|teaser|logo|frame|badge|spacer|pixel|thumb|thumbnail|arrow|btn|button|divider|hero|placeholder|reclainer|recliner)(?:$|[-_])/i;
// Icons whose name is the only label of the value next to them.
const ICON_LABELS: Array<[RegExp, string]> = [
  [/luggage|baggage|suitcase|bag/i, 'Luggage capacity:'],
  [/passenger|seat|reclain|reclin|person|people|user/i, 'Passenger capacity:'],
  [/transmission|gear|automatic|manual/i, 'Transmission:'],
  [/door/i, 'Doors:'],
];

const LEGAL = /privacy|data protection|personal data|warsaw convention|montreal convention|limitation of liability|limitations of liability|conditions of carriage|hazardous materials?|dangerous (?:goods|materials?)|lithium batter|regulation|entry\/exit system|biometric|terms (?:and|&) conditions|unsubscribe|all rights reserved|copyright|security checks|הגנת נתונים|פרטיות|חומרים מסוכנים|תנאי התובלה|רגולצי|ביומטרי|כל הזכויות שמורות|בדיקות ביטחוניות|סוללות/i;
const LEGAL_HEADING = /^(?:legal(?: and passenger)? notices?|privacy notice|security notice|data protection notice|important notice to passengers.*|advice to international passengers.*)$/i;

function cleanCells(line: string): string {
  const cells = line.split('\t');
  const out: string[] = [];
  for (const cell of cells) {
    const c = cell.trim();
    if (ARTIFACT_TOKEN.test(c) && ARTIFACT_WORD.test(c)) {
      const label = ICON_LABELS.find(([re]) => re.test(c))?.[1];
      if (label) out.push(label);
      continue;
    }
    out.push(c);
  }
  // "Transmission:<TAB>Automatic" → one labeled cell.
  return out.filter(c => c !== '').join('\t').replace(/:\t/g, ': ');
}

// Gmail copies: [UI] [counter] SUBJECT [label chips] [smart card …] SENDER [timestamp] [to me] BODY.
function stripGmailHeader(lines: string[]): { lines: string[]; subject?: string; sender?: CleanedText['sender'] } {
  const counter = lines.findIndex(l => /^\d+ (?:מתוך|of) [\d,]+$/i.test(l));
  const senderIdx = lines.findIndex(l => SENDER.test(l));
  if (senderIdx < 0) return { lines };
  const m = SENDER.exec(lines[senderIdx])!;
  const sender = { name: m[1].replace(/^(?:from|מאת)\s*:\s*/i, '').replace(/^["']|["']$/g, '').trim(), email: m[2].toLowerCase() };
  if (counter < 0 || counter > senderIdx || senderIdx - counter > 60) {
    return { lines, sender };
  }
  const labelChip = lines.find(l => /^label:/i.test(l))?.slice(6).replace(/-/g, '/');
  const subjectIdx = lines.findIndex((l, i) => i > counter && l.trim() !== '' && l !== labelChip);
  const subject = subjectIdx >= 0 && subjectIdx < senderIdx ? lines[subjectIdx] : undefined;
  // Keep everything before the counter (UI, dropped later), the subject and
  // the sender; drop the smart card between them.
  const kept = [...lines.slice(0, counter + 1), ...(subject ? [subject] : []), ...lines.slice(senderIdx)];
  return { lines: kept, subject, sender };
}

export function cleanEmailText(text: string): CleanedText {
  const raw = text.split('\n');
  const { lines, subject, sender } = stripGmailHeader(raw);
  const labelChip = raw.find(l => /^label:/i.test(l))?.slice(6).replace(/-/g, '/');
  const out: string[] = [];
  for (const line of lines) {
    const t = line.trim();
    if (!t) { out.push(''); continue; }
    if (labelChip && t === labelChip) continue;
    if (GMAIL_UI.some(re => re.test(t))) continue;
    if (LEGAL_HEADING.test(t)) continue;
    if (t.length > 90 && LEGAL.test(t)) continue;
    const cleaned = cleanCells(t);
    if (cleaned) out.push(cleaned);
  }
  return {
    text: out.join('\n').replace(/\n{3,}/g, '\n\n').trim(),
    subject,
    sender,
  };
}
