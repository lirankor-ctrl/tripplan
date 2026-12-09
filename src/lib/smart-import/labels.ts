// "Label: value" extraction over normalized lines, with a bilingual label
// dictionary. Handles "Label: value", "Label value" (for distinctive labels)
// and "Label" on one line with the value on the next — the usual shape of
// e-mails copied from HTML tables.

export interface LabeledValue { value: string; line: string; index: number }

export const L = {
  bookingReference: /^(?:booking|confirmation|reservation|order|itinerary|trip)\s*(?:reference|ref\.?|number|no\.?|code|#|id)(?![a-z])|^(?:pnr|record locator|reference|ref\.?|airline reference|booking code)(?![a-z])|^(?:מספר|מס['׳]?|קוד)\s*(?:ה?הזמנה|ה?אישור|אסמכתא)|^אסמכתא|^קוד הזמנה|^מספר אישור/i,
  hotelName: /^(?:hotel|property|accommodation|hotel name|property name|your stay at|listing)\b|^(?:שם ה?מלון|מלון|מקום ה?אירוח|נכס)/i,
  address: /^(?:address|location|hotel address|property address|venue address)\b|^(?:כתובת|מיקום)/i,
  checkIn: /^(?:check[- ]?in|arrival(?: date)?|arriving)\b|^(?:צ['׳]?ק[- ]?אין|כניסה|תאריך הגעה|הגעה)/i,
  checkOut: /^(?:check[- ]?out|departure date|departing)\b|^(?:צ['׳]?ק[- ]?אאוט|עזיבה|תאריך עזיבה)/i,
  roomType: /^(?:room(?: type)?|unit type|accommodation type)\b|^(?:סוג (?:ה)?חדר|חדר)/i,
  guests: /^(?:guests?|occupancy|party size|party of|number of guests|travell?ers|people|persons|diners)\b|^(?:אורחים|מספר אורחים|סועדים|מספר סועדים|נוסעים|משתתפים)/i,
  cancellation: /^(?:cancellation(?: policy)?|free cancellation)\b|^(?:מדיניות ביטול|ביטול)/i,
  date: /^(?:date|event date|reservation date|tour date|activity date|visit date|lesson date|class date|travel date|date of travel|journey date|departure date|new (?:confirmed )?date|updated date|when)\b|^(?:תאריך|מועד|תאריך נסיעה|תאריך חדש)/i,
  time: /^(?:time|start(?:ing)? time|start|starts(?: at)?|begins|reservation time|arrival time|doors(?: open)?|show ?time|kick[- ]?off)\b|^(?:שעה|שעת התחלה|התחלה|פתיחת דלתות)/i,
  // An amended booking's new value wins over the plain label.
  newTime: /^(?:new (?:confirmed )?time|updated time|confirmed new time|rescheduled (?:to|time))\b|^(?:שעה חדשה|השעה החדשה)/i,
  previousTime: /^(?:previous|original|old|former) time\b|^(?:שעה קודמת|השעה הקודמת)/i,
  endTime: /^(?:finish(?:es)?|end(?:s| time)?|until|ending at)\b|^(?:שעת סיום|סיום|עד השעה)/i,
  serviceNumber: /^(?:train(?: number| no\.?)?|bus(?: number| no\.?| line)?|service(?: number)?|line|route number|vessel|ship)\b|^(?:מספר רכבת|קו|מספר קו)/i,
  restaurant: /^(?:restaurant|venue name)\b|^(?:מסעדה|שם המסעדה)/i,
  activity: /^(?:activity|tour|event|show|experience|product|attraction|excursion|ticket type|option)\b|^(?:פעילות|סיור|אירוע|מופע|אטרקציה|הופעה)/i,
  venue: /^(?:venue|meeting point|location|starting point|place)\b|^(?:מקום|נקודת מפגש|אולם|מיקום)/i,
  tickets: /^(?:tickets?|participants|quantity|qty)\b|^(?:כרטיסים|כמות|משתתפים)/i,
  pickup: /^(?:pick[- ]?up|collection)\b|^(?:איסוף)/i,
  pickupLocation: /^(?:pick[- ]?up (?:location|desk|branch|point|address))\b|^(?:מקום איסוף|סניף איסוף)/i,
  pickupDate: /^(?:pick[- ]?up (?:date|time|date and time|date & time))\b|^(?:תאריך איסוף|מועד איסוף)/i,
  dropoff: /^(?:drop[- ]?off|return)\b|^(?:החזרה)/i,
  dropoffLocation: /^(?:(?:drop[- ]?off|return) (?:location|desk|branch|point|address))\b|^(?:מקום החזרה|סניף החזרה)/i,
  dropoffDate: /^(?:(?:drop[- ]?off|return) (?:date|time|date and time|date & time))\b|^(?:תאריך החזרה|מועד החזרה)/i,
  vehicle: /^(?:car|vehicle|car (?:type|group|class|category)|vehicle (?:type|group|class))\b|^(?:רכב|קבוצת רכב|סוג רכב|דגם)/i,
  supplier: /^(?:supplier|rental company|car rental company|provided by|operated by|operator)\b|^(?:ספק|חברת (?:ה)?השכרה|מפעיל)/i,
  insurance: /^(?:insurance|protection|coverage|cover)\b|^(?:ביטוח|כיסוי)/i,
  from: /^(?:from|origin|departure station|departure port|departing from|leaving from|pick[- ]?up from)\b|^(?:מ:|מוצא|תחנת מוצא|נמל יציאה|יציאה מ)/i,
  to: /^(?:to|destination|arrival station|arrival port|arriving at|drop[- ]?off at)\b|^(?:אל:|ל:|יעד|תחנת יעד|נמל הגעה)/i,
  departure: /^(?:departure|departs|depart|departing|leaves|outbound departure)\b|^(?:המראה|יציאה|שעת יציאה|זמן יציאה)/i,
  arrival: /^(?:arrival|arrives|arrive|arriving)\b|^(?:נחיתה|הגעה|שעת הגעה|זמן הגעה)/i,
  passengers: /^(?:passengers?|travell?ers?|passenger name)\b|^(?:נוסעים|נוסע|שם הנוסע)/i,
  baggage: /^(?:baggage|luggage|bags?|checked bag)\b|^(?:כבודה|מזוודה|מטען)/i,
  terminal: /^terminal\b|^טרמינל/i,
  seats: /^(?:seats?|coach|carriage|car \d)\b|^(?:מושב|מושבים|קרון)/i,
  policyNumber: /^(?:policy(?: number| no\.?)?|certificate(?: number)?)\b|^(?:מספר פוליסה|פוליסה)/i,
  insurer: /^(?:insurer|insurance company|provider|issued by)\b|^(?:חברת (?:ה)?ביטוח|מבטח)/i,
  coverage: /^(?:coverage period|period of (?:insurance|cover)|valid(?:ity)?|insurance period|travel dates|dates of travel)\b|^(?:תקופת (?:ה)?ביטוח|תקופת כיסוי|תוקף|תאריכי (?:ה)?נסיעה)/i,
  insured: /^(?:insured(?: persons?)?|policy ?holder|travell?ers? insured)\b|^(?:מבוטחים|מבוטח|בעל הפוליסה)/i,
  flight: /^(?:flight(?: number| no\.?)?)\b|^(?:טיסה|מספר טיסה)/i,
  rooms: /^(?:total rooms|rooms|number of rooms|no\.? of rooms)\b|^(?:חדרים|מספר חדרים)/i,
  nights: /^(?:nights|number of nights|length of stay)\b|^(?:לילות|מספר לילות)/i,
  roomCategory: /^(?:type|room category)(?=\s*[:：\t])/i,
  mealPlan: /^(?:meal plan|board(?: basis)?|rates? \/ meal plan|meals?)\b|^(?:ארוחות|פנסיון|בסיס אירוח)/i,
  amenities: /^(?:amenities|facilities|room facilities)\b|^(?:מתקנים|שירותים בחדר)/i,
  cabinClass: /^(?:class|cabin(?: class)?|travel class)\b|^(?:מחלקה|מחלקת נוסעים)/i,
  segmentStatus: /^(?:booking status|segment status|flight status)\b|^סטטוס(?: הזמנה)?/i,
  duration: /^(?:duration|flight time|travel time)\b|^(?:משך(?: הטיסה)?|זמן טיסה)/i,
  operatedBy: /^operated by\b|^מופעל על ידי/i,
  transmission: /^(?:transmission|gearbox)\b|^(?:תיבת הילוכים|גיר)/i,
  passengerCapacity: /^passenger capacity\b|^(?:מקומות ישיבה)/i,
  luggageCapacity: /^luggage capacity\b|^(?:מקום למזוודות)/i,
} satisfies Record<string, RegExp>;

export type LabelKey = keyof typeof L;

// Values that are really just another label are rejected.
function looksLikeLabel(v: string): boolean {
  return Object.values(L).some(re => re.test(v)) && v.length < 25 && !/\d/.test(v);
}

// Nothing but a label: "Return:", "Check-out" — not "מלון הדגמה" (a hotel
// name that happens to start with the word "hotel").
function isBareLabel(v: string): boolean {
  return Object.values(L).some(re => {
    const m = re.exec(v);
    return !!m && m.index === 0 && v.slice(m[0].length).replace(/[\s:：.\-–]/g, '') === '';
  });
}

// Separator between a label and its value: ':' / tab (table cell) / " - ".
// A glued dash ("hotel-teaser", "car-img") is part of a word, not a separator.
const SEPARATOR = /^(?:\s*[:：]|\t|\s+[-–]\s)/;

export function findLabeled(lines: string[], label: RegExp, opts: { allowNoColon?: boolean } = {}): LabeledValue | null {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const m = label.exec(line);
    if (!m) continue;
    let rest = line.slice(m.index + m[0].length);
    const hasColon = SEPARATOR.test(rest);
    if (!hasColon && /^[\w'-]/.test(rest)) continue; // the label is only the start of a word
    // A table row holds one value per cell: stop at the next cell.
    rest = rest.replace(/^(?:\s*[:：]\s*|\t|\s+[-–]\s+|\s+)/, '').split('\t')[0].trim();
    // After an explicit colon only a bare label ("Return:", "Check-out")
    // counts as "no value" — "שם המלון: מלון הדגמה" is a value.
    const labelOnly = hasColon ? isBareLabel(rest) || (looksLikeLabel(rest) && /[:：]$/.test(rest)) : looksLikeLabel(rest);
    if (rest && (hasColon || opts.allowNoColon) && !labelOnly) {
      return { value: rest, line, index: i };
    }
    // Label alone on its line (or followed only by ':') → value on next line.
    const next = lines[i + 1]?.split('\t')[0].trim();
    if (!rest && next && !looksLikeLabel(next)) {
      return { value: next, line: `${line} ${next}`, index: i + 1 };
    }
  }
  return null;
}

export function findAllLabeled(lines: string[], label: RegExp): LabeledValue[] {
  const out: LabeledValue[] = [];
  let offset = 0;
  while (offset < lines.length) {
    const hit = findLabeled(lines.slice(offset), label, { allowNoColon: true });
    if (!hit) break;
    out.push({ ...hit, index: hit.index + offset });
    offset += hit.index + 1;
  }
  return out;
}

// Booking codes: 5–20 chars of letters/digits/dashes, must contain a digit
// or be an all-caps 6-char PNR. Words like "confirmed" never qualify.
export function extractReference(value: string): string | null {
  const tokens = value.split(/[\s,;|]+/).map(t => t.replace(/^[#:]+|[.:,)]+$/g, ''));
  for (const t of tokens) {
    if (/^[A-Z0-9][A-Z0-9./-]{3,24}$/i.test(t) && (/\d/.test(t) || /^[A-Z]{6}$/.test(t))) return t.toUpperCase();
  }
  return null;
}

// Labeled reference first ("Booking reference: X"), then an inline phrase
// anywhere ("Expedia itinerary # 123…").
const INLINE_REF = /(?:itinerary|confirmation|booking|reservation|order)\s*(?:number|no\.?|#|code|reference|id)\s*:?\s*([A-Z0-9][A-Z0-9./-]{4,24})/i;
// "Your booking … is confirmed: #5550001234", "Booking #A1B2C3".
const HASH_REF = /(?:booking|reservation|order|confirmation|confirmed)\b[^\n#]{0,60}?#\s?([A-Z0-9][A-Z0-9-]{4,24})/i;

export function findReference(lines: string[], text: string): { value: string; line: string } | null {
  const hit = findLabeled(lines, L.bookingReference, { allowNoColon: true });
  const fromLabel = hit ? extractReference(hit.value) : null;
  if (fromLabel) return { value: fromLabel, line: hit!.line };
  for (const re of [INLINE_REF, HASH_REF]) {
    const m = re.exec(text);
    const inline = m ? extractReference(m[1]) : null;
    if (inline) return { value: inline, line: m![0] };
  }
  return null;
}

export function cleanValue(v: string, max = 160): string {
  return v.replace(/\s+/g, ' ').replace(/^[\s:,-]+|[\s:,-]+$/g, '').slice(0, max);
}
