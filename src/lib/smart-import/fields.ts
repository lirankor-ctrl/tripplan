// Field definitions per booking category: Hebrew labels, input types and
// which fields are essential before a booking may be saved automatically.
// The review screen renders straight from these specs.

import type { BookingCategory, TargetTable } from './types';

export type FieldType = 'text' | 'date' | 'time' | 'number' | 'amount' | 'currency' | 'activity' | 'payment';

export interface FieldSpec {
  key: string;
  label: string;
  type: FieldType;
  required?: boolean;
}

const PRICE_FIELDS: FieldSpec[] = [
  { key: 'totalPrice', label: 'מחיר כולל', type: 'amount' },
  { key: 'currency', label: 'מטבע', type: 'currency' },
  { key: 'deposit', label: 'מקדמה', type: 'amount' },
  { key: 'paidAmount', label: 'שולם', type: 'amount' },
  { key: 'balanceDue', label: 'יתרה לתשלום', type: 'amount' },
  { key: 'refundAmount', label: 'החזר', type: 'amount' },
  { key: 'paymentStatus', label: 'סטטוס תשלום', type: 'payment' },
];

const REF: FieldSpec = { key: 'bookingReference', label: 'מספר הזמנה', type: 'text' };
const PROVIDER: FieldSpec = { key: 'provider', label: 'ספק / אתר הזמנה', type: 'text' };

const TRANSPORT_FIELDS = (carrier: string, from: string, to: string): FieldSpec[] => [
  { key: 'carrier', label: carrier, type: 'text' },
  { key: 'from', label: from, type: 'text', required: true },
  { key: 'to', label: to, type: 'text', required: true },
  { key: 'departureDate', label: 'תאריך יציאה', type: 'date', required: true },
  { key: 'departureTime', label: 'שעת יציאה (מקומית)', type: 'time', required: true },
  { key: 'arrivalDate', label: 'תאריך הגעה', type: 'date' },
  { key: 'arrivalTime', label: 'שעת הגעה (מקומית)', type: 'time' },
  REF, PROVIDER,
  { key: 'passengers', label: 'נוסעים', type: 'text' },
  { key: 'seats', label: 'מושבים', type: 'text' },
];

export const FIELD_SPECS: Record<BookingCategory, FieldSpec[]> = {
  flight: [
    { key: 'carrier', label: 'חברת תעופה', type: 'text' },
    { key: 'flightNumber', label: 'מספר טיסה', type: 'text', required: true },
    { key: 'from', label: 'נמל המראה', type: 'text', required: true },
    { key: 'to', label: 'נמל נחיתה', type: 'text', required: true },
    { key: 'departureDate', label: 'תאריך המראה', type: 'date', required: true },
    { key: 'departureTime', label: 'שעת המראה (מקומית)', type: 'time', required: true },
    { key: 'arrivalDate', label: 'תאריך נחיתה', type: 'date' },
    { key: 'arrivalTime', label: 'שעת נחיתה (מקומית)', type: 'time' },
    { key: 'terminal', label: 'טרמינל', type: 'text' },
    REF, PROVIDER,
    { key: 'passengers', label: 'נוסעים', type: 'text' },
    { key: 'baggage', label: 'כבודה', type: 'text' },
    ...PRICE_FIELDS,
  ],
  train: [...TRANSPORT_FIELDS('חברת רכבת', 'תחנת מוצא', 'תחנת יעד'), ...PRICE_FIELDS],
  bus: [...TRANSPORT_FIELDS('חברת אוטובוס', 'תחנת יציאה', 'תחנת הגעה'), ...PRICE_FIELDS],
  ferry: [...TRANSPORT_FIELDS('חברת מעבורות', 'נמל יציאה', 'נמל הגעה'), ...PRICE_FIELDS],
  transfer: [...TRANSPORT_FIELDS('חברת הסעות', 'איסוף מ', 'יעד'), ...PRICE_FIELDS],
  car_rental: [
    { key: 'company', label: 'חברת השכרה', type: 'text', required: true },
    { key: 'vehicle', label: 'רכב / קבוצה', type: 'text' },
    { key: 'pickupLocation', label: 'מקום איסוף', type: 'text', required: true },
    { key: 'pickupDate', label: 'תאריך איסוף', type: 'date', required: true },
    { key: 'pickupTime', label: 'שעת איסוף', type: 'time' },
    { key: 'returnLocation', label: 'מקום החזרה', type: 'text' },
    { key: 'returnDate', label: 'תאריך החזרה', type: 'date', required: true },
    { key: 'returnTime', label: 'שעת החזרה', type: 'time' },
    { key: 'insurance', label: 'ביטוח', type: 'text' },
    REF, PROVIDER,
    ...PRICE_FIELDS,
  ],
  hotel: [
    { key: 'name', label: 'שם המלון', type: 'text', required: true },
    { key: 'city', label: 'עיר', type: 'text' },
    { key: 'address', label: 'כתובת', type: 'text' },
    { key: 'checkIn', label: "צ'ק אין", type: 'date', required: true },
    { key: 'checkOut', label: "צ'ק אאוט", type: 'date', required: true },
    { key: 'nights', label: 'לילות', type: 'number' },
    { key: 'guests', label: 'אורחים', type: 'text' },
    { key: 'roomType', label: 'סוג חדר', type: 'text' },
    { key: 'cancellationPolicy', label: 'מדיניות ביטול', type: 'text' },
    REF, PROVIDER,
    ...PRICE_FIELDS,
  ],
  restaurant: [
    { key: 'name', label: 'שם המסעדה', type: 'text', required: true },
    { key: 'city', label: 'עיר', type: 'text' },
    { key: 'address', label: 'כתובת', type: 'text' },
    { key: 'date', label: 'תאריך', type: 'date', required: true },
    { key: 'time', label: 'שעה', type: 'time', required: true },
    { key: 'guests', label: 'סועדים', type: 'text' },
    REF, PROVIDER,
    ...PRICE_FIELDS,
  ],
  activity: [
    { key: 'name', label: 'שם הפעילות', type: 'text', required: true },
    { key: 'activityType', label: 'סוג פעילות', type: 'activity' },
    { key: 'venue', label: 'מקום', type: 'text' },
    { key: 'address', label: 'כתובת', type: 'text' },
    { key: 'city', label: 'עיר', type: 'text' },
    { key: 'date', label: 'תאריך', type: 'date', required: true },
    { key: 'time', label: 'שעה', type: 'time' },
    { key: 'tickets', label: 'כרטיסים', type: 'text' },
    REF, PROVIDER,
    ...PRICE_FIELDS,
  ],
  insurance: [
    { key: 'provider', label: 'חברת ביטוח', type: 'text', required: true },
    { key: 'policyNumber', label: 'מספר פוליסה', type: 'text' },
    { key: 'startDate', label: 'תחילת כיסוי', type: 'date', required: true },
    { key: 'endDate', label: 'סוף כיסוי', type: 'date' },
    { key: 'insured', label: 'מבוטחים', type: 'text' },
    ...PRICE_FIELDS,
  ],
  other_document: [
    { key: 'name', label: 'שם המסמך', type: 'text', required: true },
    { key: 'provider', label: 'ספק', type: 'text' },
    { key: 'startDate', label: 'תאריך', type: 'date' },
    { key: 'bookingReference', label: 'מספר אסמכתא', type: 'text' },
  ],
};

export const CATEGORY_LABELS: Record<BookingCategory, string> = {
  flight: 'טיסה',
  hotel: 'מלון / לינה',
  car_rental: 'השכרת רכב',
  transfer: 'הסעה / העברה',
  train: 'רכבת',
  bus: 'אוטובוס',
  ferry: 'מעבורת',
  restaurant: 'מסעדה',
  activity: 'פעילות / אירוע',
  insurance: 'ביטוח נסיעות',
  other_document: 'מסמך אחר',
};

export const PAYMENT_STATUS_LABELS: Record<string, string> = {
  paid: 'שולם במלואו',
  partial: 'שולם חלקית',
  unpaid: 'טרם שולם',
  refunded: 'הוחזר',
};

export function targetTableFor(category: BookingCategory): TargetTable {
  switch (category) {
    case 'hotel': return 'hotels';
    case 'restaurant': return 'restaurants';
    case 'activity': return 'events';
    case 'insurance':
    case 'other_document': return 'trip_documents';
    default: return 'flights';
  }
}

export function requiredFields(category: BookingCategory): string[] {
  return FIELD_SPECS[category].filter(f => f.required).map(f => f.key);
}

export function fieldLabel(category: BookingCategory, key: string): string {
  return FIELD_SPECS[category].find(f => f.key === key)?.label ?? key;
}
