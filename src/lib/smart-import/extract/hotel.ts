import type { Candidate } from '../types';
import { daysBetween } from '../dates';
import { formatMoney } from '../../expenses';
import { L, cleanValue, findLabeled, findReference } from '../labels';
import { AIRPORTS } from '../reference';
import { sectionText } from '../sections';
import { normalizeName } from '../text';
import { CandidateBuilder, applyPayment, providerOf, setDate, timeIn, type SegmentContext } from './common';
import { cancellationSummary, extractCancellation } from './cancellation';

// "Your booking at X is confirmed", "Reservation confirmed for X", Hebrew forms.
const NAME_PATTERNS: RegExp[] = [
  /(?:booking|reservation|stay)\s+(?:is\s+confirmed\s+)?(?:at|in)\s+(.{3,80}?)(?:\s+is\s+(?:now\s+)?confirmed|\s+has been|[.!\n]|$)/i,
  /(?:confirmed|confirmation)[:!]?\s+(?:at|for)\s+(.{3,80}?)(?:[.!\n]|$)/i,
  /(?:you(?:'re| are) (?:going to|staying at))\s+(.{3,80}?)(?:[.!\n]|$)/i,
  /(?:thank you for|thanks for) (?:choosing|booking(?: with| at)?|staying (?:with|at))\s+(.{3,60}?)(?:[.!,\n]|$)/i,
  /ההזמנה (?:שלך|שלכם) (?:ב|ל)(.{3,60}?) (?:אושרה|מאושרת|הושלמה)/,
  /אישור הזמנה\s*[-:]\s*(.{3,60})$/m,
  // A short stand-alone line that is itself a hotel name ("Hotel Sample Riverside").
  /^((?:[Hh]otel|[Hh]ôtel|[Aa]lbergo|[Hh]ostal|[Hh]ostel|[Rr]esort|[Ii]nn)\s+[A-Z][^\n:\t]{2,50}|[A-Z][^\n:\t]{2,40}\s+(?:[Hh]otel|[Rr]esort|[Ii]nn|[Ss]uites|B&B))$/m,
];
// "SAMPLE ARTHOTEL Adults Only - Booking Confirmation - TST4K2…"
const SUBJECT_NAME = /^(.{3,80}?)\s+[-–|:]\s+(?:booking|reservation)\s+(?:confirmation|confirmed)\b|^(?:booking|reservation)\s+(?:confirmation|confirmed)\s*[-–|:]\s+(.{3,80}?)(?:\s+[-–|]|$)/i;
const SIGNATURE = /(?:yours sincerely|sincerely|kind regards|best regards|warm regards|regards|בברכה|בכבוד רב),?\s*\n([^\n]{3,80})\n/i;
const GENERIC_SENDER = /^(?:no-?reply|noreply|booking|bookings|reservations?|info|support|customer service|notifications?|confirmations?)$/i;
const PLATFORM_DOMAINS = /booking\.com|expedia|hotels\.com|agoda|airbnb|vrbo|trip\.com|priceline|kayak|edreams/i;

const ROOM_WORD = /\b(?:suite|room|studio|apartment|chalet|villa|bungalow|cabin|loft|penthouse|double|twin|single|triple|family|deluxe|superior|junior|king|queen)\b|חדר|סוויטה|דירה/i;
const IMPORTANT_AMENITIES: Array<[RegExp, string]> = [
  [/mountain view/i, 'Mountain view'], [/sea view|ocean view/i, 'Sea view'], [/lake view/i, 'Lake view'],
  [/balcony|terrace/i, 'Balcony'], [/\bparking\b/i, 'Parking'], [/\bpool\b/i, 'Pool'], [/\bspa\b|sauna/i, 'Spa'],
  [/kitchen(?:ette)?/i, 'Kitchen'], [/air[- ]?condition/i, 'Air conditioning'], [/wi-?fi|w-lan|internet/i, 'WiFi'],
  [/ski[- ]in/i, 'Ski-in/ski-out'],
];
const MEAL_KEYWORDS: Array<[RegExp, string]> = [
  [/all[- ]inclusive/i, 'All inclusive'], [/full board/i, 'Full board'], [/half board/i, 'Half board'],
  [/breakfast (?:is )?included|including breakfast|bed (?:and|&) breakfast|breakfast buffet/i, 'Breakfast'],
  [/room only/i, 'Room only'], [/ארוחת בוקר/, 'Breakfast'], [/חצי פנסיון/, 'Half board'],
];
const PHONE = /^(?:tel(?:ephone)?|phone|t|טלפון)?\s*[:.]?\s*(\+?\d[\d\s().-]{6,20}\d)$/i;
const EMAIL = /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/;
const URL = /\b(?:https?:\/\/)?(?:www\.)[\w.-]+\.[a-z]{2,}(?:\/[^\s]*)?|\bhttps?:\/\/[\w.-]+\.[a-z]{2,}\/?/i;
const POSTAL_CITY = /^(?:[A-Z]{1,2}-)?\d{4,5}\s+([A-Za-zÀ-ÿ֐-׿][A-Za-zÀ-ÿ֐-׿ .'-]{1,40}?)(?:,|$)/;

const CITY_NAMES = new Set(Object.values(AIRPORTS).flatMap(a => [a.city.toLowerCase(), a.he]));

function cityFromAddress(address: string): string | undefined {
  for (const part of address.split(',').map(p => p.trim())) {
    const m = POSTAL_CITY.exec(part);
    if (m) return m[1].trim();
  }
  const parts = address.split(',').map(p => p.replace(/\d{3,}/g, '').trim()).filter(Boolean);
  return parts.reverse().find(p => CITY_NAMES.has(p.toLowerCase()) || CITY_NAMES.has(p));
}

export function hasHotelSignals(ctx: SegmentContext): boolean {
  return !!findLabeled(ctx.lines, L.checkIn, { allowNoColon: true }) && !!findLabeled(ctx.lines, L.checkOut, { allowNoColon: true });
}

interface NameHit { value: string; evidence: string; source: string }

function nameCandidates(ctx: SegmentContext): NameHit[] {
  const out: NameHit[] = [];
  const named = findLabeled(ctx.lines, L.hotelName);
  if (named) out.push({ value: cleanValue(named.value, 120), evidence: named.line, source: 'label' });
  const subj = ctx.subject ? SUBJECT_NAME.exec(ctx.subject) : null;
  if (subj) out.push({ value: cleanValue(subj[1] ?? subj[2], 120), evidence: ctx.subject!, source: 'subject' });
  const sig = SIGNATURE.exec(ctx.text);
  if (sig && !/team|staff|customer|service|צוות/i.test(sig[1])) out.push({ value: cleanValue(sig[1], 120), evidence: sig[0], source: 'signature' });
  const s = ctx.sender;
  if (s && !GENERIC_SENDER.test(s.name) && !PLATFORM_DOMAINS.test(s.email) && s.name.length >= 3) {
    out.push({ value: cleanValue(s.name, 120), evidence: `${s.name} <${s.email}>`, source: 'sender' });
  }
  for (const re of NAME_PATTERNS) {
    const m = re.exec(ctx.text);
    if (m) { out.push({ value: cleanValue(m[1], 120), evidence: m[0], source: 'phrase' }); break; }
  }
  return out.filter(h => h.value.length >= 3 && !/^(?:confirmed|confirmation|booking|your booking)$/i.test(h.value));
}

// Pick the name most sources agree on; a single labelled or subject name is
// trusted, anything else is offered for confirmation.
function chooseName(hits: NameHit[]): { hit: NameHit; certain: boolean } | null {
  if (!hits.length) return null;
  const groups = new Map<string, NameHit[]>();
  for (const h of hits) {
    const k = normalizeName(h.value);
    groups.set(k, [...(groups.get(k) ?? []), h]);
  }
  const ranked = [...groups.values()].sort((a, b) => b.length - a.length);
  const best = ranked[0];
  // Two sources agreeing, or one explicit source without a conflicting one.
  const conflict = ranked.length > 1 && ranked[1].length === best.length;
  const certain = best.length >= 2 || (!conflict && ['label', 'subject', 'phrase'].includes(best[0].source));
  // Prefer the longest spelling (keeps the official full name).
  const hit = best.reduce((a, b) => (b.value.length > a.value.length ? b : a));
  return { hit, certain };
}

// Contact block: the hotel's name followed by address lines, phone, e-mail
// and website ("Map and travel instructions" in most booking engines).
function contactBlock(ctx: SegmentContext, name?: string) {
  const rows = ctx.rows;
  const nameKey = name ? normalizeName(name) : '';
  const starts: number[] = [];
  rows.forEach((r, i) => { if (nameKey && normalizeName(r) === nameKey) starts.push(i); });
  const contactSection = rows.findIndex(r => /^(?:map and travel instructions|contact(?: details)?|hotel (?:address|details)|property details)$/i.test(r.trim()));
  if (contactSection >= 0) starts.unshift(contactSection);
  for (const start of starts) {
    const address: string[] = [];
    let phone: string | undefined; let email: string | undefined; let website: string | undefined;
    for (let i = start + 1; i < Math.min(rows.length, start + 8); i++) {
      const r = rows[i].trim();
      if (!r) continue;
      if (nameKey && normalizeName(r) === nameKey) continue;
      const ph = PHONE.exec(r);
      if (ph) { phone ??= ph[1].trim(); continue; }
      if (EMAIL.test(r) && r.length < 60) { email ??= EMAIL.exec(r)![0]; continue; }
      if (URL.test(r) && r.length < 80) { website ??= URL.exec(r)![0]; continue; }
      if (phone || email || website) break;
      if (r.length > 70 || !/\d/.test(r) && address.length === 0) break;
      address.push(r.replace(/\t/g, ', '));
      if (address.length >= 3) break;
    }
    if (address.length && /\d/.test(address.join(' '))) return { address: address.join(', '), phone, email, website, evidence: rows.slice(start, start + 6).join(' ') };
  }
  return null;
}

// A labelled "Address" inside the guest's own details (Name / Email / Phone
// around it) is the guest's address, never the hotel's.
function isGuestDetails(ctx: SegmentContext, index: number): boolean {
  const near = ctx.lines.slice(Math.max(0, index - 4), index + 5).join('\n');
  return /^(?:name|guest name|e-?mail|phone|mobile|שם|דוא"ל|טלפון)\b/im.test(near) && /^(?:e-?mail|phone|mobile|דוא"ל|טלפון)\b/im.test(near);
}

function roomName(ctx: SegmentContext): { name?: string; type?: string; evidence?: string } {
  const typeHit = findLabeled(ctx.lines, L.roomCategory);
  const labelled = findLabeled(ctx.lines, L.roomType);
  if (labelled && ROOM_WORD.test(labelled.value)) return { name: cleanValue(labelled.value, 100), evidence: labelled.line };
  if (typeHit) {
    // "Panorama Suite\nType: Suite, non-smoking": the room's name is the line above.
    const row = ctx.rows.findIndex(r => r.includes(typeHit.line.split('\t')[0]));
    const above = row > 0 ? ctx.rows[row - 1].trim() : '';
    const type = cleanValue(typeHit.value.replace(/\s+,/g, ','), 100);
    if (above && ROOM_WORD.test(above) && above.length <= 60 && !above.includes('\t')) return { name: above, type, evidence: `${above} / ${typeHit.line}` };
    return { type, evidence: typeHit.line };
  }
  // A priced line in the payment section that names a room.
  const pricing = sectionText(ctx.rows, 'payment');
  const row = pricing.split('\n').find(r => r.includes('\t') && ROOM_WORD.test(r.split('\t')[0]) && !/total|tax|fee/i.test(r));
  if (row) return { name: cleanValue(row.split('\t')[0], 100), evidence: row };
  return {};
}

function count(value: string | undefined, re: RegExp): number | undefined {
  const m = value ? re.exec(value) : null;
  return m ? Number(m[1]) : undefined;
}

export function extractHotel(ctx: SegmentContext): Candidate[] {
  const inHit = findLabeled(ctx.lines, L.checkIn, { allowNoColon: true });
  const outHit = findLabeled(ctx.lines, L.checkOut, { allowNoColon: true });
  if (!inHit || !outHit) return [];
  const b = new CandidateBuilder(ctx, 'hotel', true);

  if (!setDate(b, 'checkIn', inHit.value, ctx, inHit.line)) b.c.uncertain.checkIn = 'missing';
  if (!setDate(b, 'checkOut', outHit.value, ctx, outHit.line)) b.c.uncertain.checkOut = 'missing';
  // Times: "Check in: 15:00 - Check out: 11:00", or a time inside the date value.
  const inTime = /check[- ]?in[^\n\d]{0,25}?(\d{1,2}[:.]\d{2})/i.exec(ctx.text)?.[1] ?? timeIn(inHit.value);
  const outTime = /check[- ]?out[^\n\d]{0,25}?(\d{1,2}[:.]\d{2})/i.exec(ctx.text)?.[1] ?? timeIn(outHit.value);
  if (inTime) b.set('checkInTime', inTime.replace('.', ':').padStart(5, '0'), inTime);
  if (outTime) b.set('checkOutTime', outTime.replace('.', ':').padStart(5, '0'), outTime);

  const chosen = chooseName(nameCandidates(ctx));
  if (chosen) b.set('name', chosen.hit.value, chosen.hit.evidence, chosen.certain ? undefined : 'ambiguous');

  const contact = contactBlock(ctx, b.c.fields.name);
  const labelledAddress = findLabeled(ctx.lines, L.address);
  if (contact) {
    b.set('address', cleanValue(contact.address, 200), contact.evidence);
    if (contact.phone) b.set('phone', contact.phone, contact.evidence);
    if (contact.website) b.set('website', contact.website, contact.evidence);
    if (contact.email) b.c.fields.hotelEmail = contact.email;
  } else if (labelledAddress && !isGuestDetails(ctx, labelledAddress.index)) {
    b.set('address', cleanValue(labelledAddress.value, 200), labelledAddress.line);
  }
  if (b.c.fields.address) {
    const city = cityFromAddress(b.c.fields.address);
    if (city) b.set('city', city, b.c.fields.address);
  }
  if (!b.c.fields.website) {
    const site = /\bwww\.[\w-]+(?:\.[\w-]+)+/i.exec(ctx.text);
    if (site && !PLATFORM_DOMAINS.test(site[0])) b.set('website', site[0], site[0]);
  }

  const ref = findReference(ctx.lines, ctx.text);
  if (ref) b.set('bookingReference', ref.value, ref.line);

  // Nights / rooms / guests: labelled values first; inline phrases only within one line.
  const nightsHit = findLabeled(ctx.lines, L.nights);
  const nights = count(nightsHit?.value, /(\d{1,3})/) ?? count(ctx.text, /(\d{1,2})[ \t]*(?:nights?|לילות|לילה)\b/i);
  if (nights) b.set('nights', String(nights), nightsHit?.line ?? `${nights} nights`);
  const roomsHit = findLabeled(ctx.lines, L.rooms);
  const rooms = count(roomsHit?.value, /^(\d{1,2})\b/) ?? count(ctx.text, /(\d{1,2})[ \t]*(?:rooms?|חדרים)\b/i);
  if (rooms) b.set('rooms', String(rooms), roomsHit?.line ?? `${rooms} rooms`);

  const guestsHit = findLabeled(ctx.lines, L.guests);
  const guestText = guestsHit?.value ?? /(\d{1,2}[ \t]*(?:adults?|guests?|people|persons|מבוגרים|אורחים)(?:[ \t,]*(?:and|&|\+|ו-?)?[ \t]*\d{1,2}[ \t]*(?:child(?:ren)?|kids?|ילדים|ילד))?)/i.exec(ctx.text)?.[1];
  if (guestText) {
    const adults = count(guestText, /(\d{1,2})\s*(?:adults?|מבוגרים)/i);
    const children = count(guestText, /(\d{1,2})\s*(?:child(?:ren)?|kids?|ילדים|ילד)/i) ?? 0;
    const plain = count(guestText, /^(\d{1,2})\b/);
    const total = adults != null ? adults + children : plain;
    if (total) {
      b.set('guests', String(total), guestsHit?.line ?? guestText);
      b.c.fields.guestsDetail = cleanValue(guestText, 60);
    } else b.set('guests', cleanValue(guestText, 60), guestsHit?.line ?? guestText, 'ambiguous');
  }

  const room = roomName(ctx);
  if (room.name) b.set('roomName', room.name, room.evidence ?? room.name);
  if (room.type) b.set('roomType', room.type, room.evidence ?? room.type);

  const meal = findLabeled(ctx.lines, L.mealPlan);
  if (meal) {
    // "Breakfast - Breakfast" → "Breakfast"
    const parts = meal.value.split(/\s+[-–]\s+/);
    const v = parts.length === 2 && parts[0].toLowerCase() === parts[1].toLowerCase() ? parts[0] : meal.value;
    b.set('mealPlan', cleanValue(v, 80), meal.line);
  } else {
    const kw = MEAL_KEYWORDS.find(([re]) => re.test(ctx.text));
    if (kw) b.set('mealPlan', kw[1], kw[1]);
  }

  // Important amenities: labelled list + what the price includes.
  const amenitiesHit = findLabeled(ctx.lines, L.amenities);
  const included = sectionText(ctx.rows, 'inclusions');
  const pool = [amenitiesHit?.value ?? '', included].join('\n');
  const amenities = IMPORTANT_AMENITIES.filter(([re]) => re.test(pool)).map(([, label]) => label);
  if (amenities.length) b.set('amenities', amenities.join(', '), amenitiesHit?.line ?? 'included in the price');
  if (included) b.detail('inclusions', included.split('\n').map(l => l.trim()).filter(l => l.length > 2 && l.length < 80 && !/\d/.test(l)).slice(0, 12));

  const terms = extractCancellation(ctx);
  const summary = cancellationSummary(terms, (n, cur) => formatMoney(n, cur ?? b.c.fields.currency ?? ''));
  if (summary) b.set('cancellationPolicy', summary, terms.evidence ?? summary);
  else {
    const cancel = findLabeled(ctx.lines, L.cancellation, { allowNoColon: true });
    if (cancel && !/^the following|apply\.?$/i.test(cancel.value)) b.set('cancellationPolicy', cleanValue(cancel.value, 200), cancel.line);
  }
  if (terms.freeUntil) b.c.fields.freeCancellationUntil = terms.freeUntil;
  b.detail('cancellationTiers', terms.tiers).detail('cancellationNotes', terms.notes);

  const provider = providerOf(ctx, ['hotel']);
  if (provider) b.set('provider', provider.name, provider.name);
  applyPayment(b, ctx.text);

  const { checkIn, checkOut } = b.c.fields;
  if (checkIn && checkOut) {
    const span = daysBetween(checkIn, checkOut);
    if (span <= 0) b.c.uncertain.checkOut = 'inconsistent';
    else if (b.c.fields.nights && Number(b.c.fields.nights) !== span) b.c.uncertain.nights = 'inconsistent';
  }
  if (!b.has('name')) b.c.uncertain.name = 'missing';
  return [b.c];
}
