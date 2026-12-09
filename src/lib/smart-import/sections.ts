// Section-aware reading. Confirmation e-mails are organised under headings
// ("Payment details", "Cancellation policy", "Refundable deposit hold" …).
// The heading decides what an amount under it means: a penalty in a
// cancellation table is not a cost, a deposit hold is not a charge, an
// ancillary document (EMD) is not the ticket price. Each line of a text gets
// the kind of the section it sits in.

export type SectionKind =
  | 'body'          // no recognised heading yet
  | 'payment'       // prices, totals, payment schedule
  | 'onsite_extra'  // mandatory charges paid locally (city / visitor's tax)
  | 'hold'          // refundable security deposit / card hold
  | 'cancellation'  // cancellation policy and penalty tables
  | 'inclusions'    // what the price includes
  | 'ancillary'     // separate service documents (EMD), add-on services
  | 'contact'       // property address / directions / contact
  | 'policy'        // other policies and general information
  | 'remarks';      // ticket remarks, fine print

const HEADINGS: Array<[SectionKind, RegExp]> = [
  ['ancillary', /^electronic miscellaneous document|^\(?emd\)?$|^ancillary services?$|^שירותים נלווים$/i],
  ['onsite_extra', /^(?:additional|extra|local|mandatory)\s+(?:fees|charges|taxes|costs)\b.*|^(?:to be )?paid (?:on ?site|locally|at the (?:property|hotel))$|^(?:city|tourist|visitor'?s|resort|local) (?:tax|taxes|fee|fees)(?: to be paid.*)?$|^(?:מסים|היטלים|תשלומים) (?:נוספים|במקום|מקומיים)/i],
  ['hold', /^(?:refundable )?(?:security )?deposit(?: hold)?$|^refundable deposit.*$|^(?:card |credit card )?hold$|^פיקדון(?: ביטחון)?$/i],
  ['cancellation', /^cancell?ation(?: policy| policies| charges| conditions| fees| terms)?$|^(?:cancell?ation|change) (?:and|&) (?:refund|cancell?ation) polic(?:y|ies)$|^מדיניות ביטול$|^תנאי ביטול$/i],
  ['inclusions', /^included in (?:the )?(?:price|rate|rental|booking)$|^what'?s included$|^inclusions$|^your (?:rate|price|rental) includes$|^כלול במחיר$|^המחיר כולל$/i],
  ['payment', /^(?:payment|pricing|price|fare|rate)s?(?: details| information| summary| breakdown)?$|^rental charges$|^(?:fees|taxes) (?:and|&) (?:taxes|fees)$|^(?:charges|summary of charges|your price|price summary|cost summary|payment details\s+fare details)$|^fare details$|^פרטי (?:תשלום|מחיר)$|^תשלום$|^מחיר$/i],
  ['contact', /^(?:map and travel instructions|how to get there|directions|contact(?: details| us| information)?|getting there|property (?:details|information)|hotel (?:details|information|address)|location)$|^(?:פרטי קשר|הוראות הגעה|מיקום)$/i],
  ['remarks', /^(?:ticket remarks|remarks|fine print|notes)$|^הערות$/i],
  ['policy', /^[A-Za-z' /&-]{2,40} polic(?:y|ies)$|^(?:good to know|important information|what you need to bring.*|check[- ]?in \/ check[- ]?out|rates? \/ meal plan|room amenities|amenities|transportation|terms)$|^(?:מידע חשוב|טוב לדעת|מדיניות .{2,30})$/i],
];

// A heading is a short line on its own: no amount, no tab-separated value.
export function headingKind(line: string): SectionKind | null {
  const t = line.trim().replace(/[:：]$/, '');
  if (!t || t.length > 60 || t.includes('\t') || /\d{2,}/.test(t.replace(/\(emd\)/i, ''))) return null;
  for (const [kind, re] of HEADINGS) if (re.test(t)) return kind;
  return null;
}

export function lineSections(lines: string[]): SectionKind[] {
  let current: SectionKind = 'body';
  return lines.map(line => {
    const k = headingKind(line);
    if (k) current = k;
    return current;
  });
}

// Text of the first section of `kind` (heading excluded), up to the next heading.
export function sectionText(lines: string[], kind: SectionKind): string {
  const kinds = lineSections(lines);
  const start = kinds.findIndex((k, i) => k === kind && headingKind(lines[i]) === kind);
  if (start < 0) return '';
  const out: string[] = [];
  for (let i = start + 1; i < lines.length; i++) {
    if (headingKind(lines[i])) break;
    out.push(lines[i]);
  }
  return out.join('\n');
}

// Lines outside the given section kinds (e.g. the ticket text without its EMD part).
export function withoutSections(lines: string[], kinds: SectionKind[]): string {
  const ks = lineSections(lines);
  return lines.filter((_, i) => !kinds.includes(ks[i])).join('\n');
}
