// Turns extraction flags into user-facing issues and decides whether a
// candidate is safe to save without review. The decision never relies on a
// confidence score: every rule below must hold.

import type { AnalyzedCandidate, Candidate, Issue, IssueCode } from './types';
import { CATEGORY_LABELS, FIELD_SPECS, fieldLabel, requiredFields } from './fields';

const MESSAGES: Record<IssueCode, (label: string) => string> = {
  missing: l => `${l}: לא נמצא בטקסט — יש להשלים`,
  ambiguous: l => `${l}: הערך לא חד-משמעי — יש לאשר`,
  year_missing: l => `${l}: לא צוינה שנה — השנה הוצעה, יש לאשר`,
  inconsistent: l => `${l}: הערך אינו מתיישב עם שאר הפרטים`,
  currency_missing: l => `${l}: לא זוהה מטבע`,
  price_unclear: l => `${l}: נמצאו כמה סכומים — יש לאשר את המחיר הכולל`,
  payment_unclear: l => `${l}: פרטי התשלום אינם חד-משמעיים — יש לאשר את ההוצאה`,
  category_unclear: () => 'סוג ההזמנה לא זוהה בוודאות',
  trip_unclear: () => 'יש לבחור טיול',
  trip_mismatch: () => 'התאריכים אינם תואמים לטיול שממנו התחלת את הייבוא',
  possible_duplicate: () => 'ייתכן שההזמנה כבר קיימת',
  update: () => 'ההזמנה כבר קיימת עם פרטים שונים — יש לאשר עדכון',
  cancellation: () => 'זוהתה הודעת ביטול — שום דבר לא ישתנה ללא אישורך',
  modification: () => 'זהו עדכון להזמנה קיימת — שום דבר לא ישתנה ללא אישורך',
  ocr_uncertain: l => `${l}: נקרא מתמונה בוודאות נמוכה — יש לוודא מול המקור`,
  ocr_low_quality: () => 'הטקסט זוהה מתמונה או מסריקה באיכות נמוכה — יש לבדוק את כל הפרטים לפני שמירה',
};

export function issueMessage(code: IssueCode, label = ''): string {
  return MESSAGES[code](label);
}

export function buildFieldIssues(c: Candidate): Issue[] {
  const issues: Issue[] = [];
  const known = new Set(FIELD_SPECS[c.category].map(f => f.key));
  for (const key of requiredFields(c.category)) {
    if (!c.fields[key] && !c.uncertain[key]) issues.push({ field: key, code: 'missing', message: issueMessage('missing', fieldLabel(c.category, key)) });
  }
  for (const [key, code] of Object.entries(c.uncertain)) {
    // Every doubt blocks the automatic save, also on fields the form doesn't show.
    issues.push({ field: known.has(key) ? key : undefined, code, message: issueMessage(code, fieldLabel(c.category, key)) });
  }
  for (const key of AUTO_SAVE_CRITICAL[c.category] ?? []) {
    if (!c.fields[key] && !c.uncertain[key]) issues.push({ field: key, code: 'missing', message: issueMessage('missing', fieldLabel(c.category, key)) });
  }
  if (c.fields.totalPrice && !c.fields.currency && !c.uncertain.currency) {
    issues.push({ field: 'currency', code: 'currency_missing', message: issueMessage('currency_missing', 'מטבע') });
  }
  if (!c.categoryCertain) issues.push({ code: 'category_unclear', message: `${issueMessage('category_unclear')} (הוצע: ${CATEGORY_LABELS[c.category]})` });
  if (c.isCancellation) issues.push({ code: 'cancellation', message: issueMessage('cancellation') });
  return issues;
}

// Not required to save, but an automatic save needs them (a hotel booking
// whose number of guests is unknown is reviewed by the user).
const AUTO_SAVE_CRITICAL: Partial<Record<Candidate['category'], string[]>> = {
  hotel: ['guests'],
  car_rental: ['returnLocation'],
};

// All of these must hold for an automatic save.
export function canAutoSave(a: Omit<AnalyzedCandidate, 'autoSave'>): boolean {
  if (a.isCancellation || !a.categoryCertain) return false;
  if (a.issues.length > 0) return false;
  if (a.trip.status !== 'matched' || a.trip.mismatchPreferred) return false;
  if (a.duplicate) return false;
  if (!a.fingerprint) return false;
  // Every essential field must come with source evidence.
  return requiredFields(a.category).every(k => a.fields[k] && a.evidence[k]);
}
