// Restaurants and activities share a shape: a name, a date, a time, a place.

import type { ActivityType } from '../../types';
import type { Candidate } from '../types';
import { L, cleanValue, findLabeled, findReference } from '../labels';
import { CandidateBuilder, applyPayment, businessName, plausibleName, cancellationNote, dateIn, datesIn, exclusionsIn, providerOf, timeIn, type SegmentContext } from './common';
import { findAllLabeled } from '../labels';

export const RESTAURANT_CUE = /\brestaurant\b|table for|party of|\bdiners?\b|dinner|lunch|brunch|opentable|thefork|\bresy\b|\btable\b|\bmenu\b|\bbistro\b|brasserie|trattoria|osteria|taverna|\bgrill\b|steakhouse|pizzeria|\bcaf[eé]\b|eatery|gastro(?:pub|nomy)?\b|מסעדה|שולחן|סועדים|ארוחת|ביסטרו/i;
// Paid experiences of any kind — tickets, tours, lessons, classes, workshops,
// excursions, sports. No need for the literal word "activity".
export const ACTIVITY_CUE = /tickets?|admission|entry|\btour\b|museum|concert|\bshow\b|performance|theat(?:er|re)|attraction|excursion|experience|activity|match|game|stadium|venue|festival|exhibition|park|cruise|\blessons?\b|workshop|\bcourse\b|\b(?:private|group|cooking|yoga|dance|art|pottery|surf|ski|snowboard|language|fitness|climbing|diving) class(?:es)?\b|ski school|snow school|ski pass|lift pass|meeting point|guided|sightseeing|safari|rafting|diving|snorkel|surfing|\byoga\b|climbing|paraglid|kayak|canoe|horse riding|bike tour|segway|escape room|\bspa\b|tasting|participants|כרטיס|כניסה|סיור|מוזיאון|הופעה|מופע|הצגה|אטרקציה|פעילות|משחק|אצטדיון|פסטיבל|תערוכה|פארק|שייט|שיעור|סדנה|קורס|נקודת מפגש|משתתפים/i;

const RESTAURANT_NAME: RegExp[] = [
  /(?:reservation|table|booking)\s+(?:is\s+confirmed\s+)?(?:at|for)\s+(.{2,60}?)(?:\s+(?:is|on|for)\b|[.!,\n]|$)/i,
  /you(?:'re| are) all set at\s+(.{2,60}?)(?:[.!,\n]|$)/i,
  /ההזמנה (?:שלך|שלכם) ל?(?:מסעדת|ב)\s*(.{2,40}?)(?: אושרה| בתאריך|[.,\n]|$)/,
];
const ACTIVITY_NAME: RegExp[] = [
  /(?:booking|tickets?|reservation|order)\s+(?:is\s+confirmed\s+)?(?:for|to)\s+(.{3,100}?)(?:\s+(?:is|on|has)\b|[.!\n]|$)/i,
  /booking confirmed[ \t]*[:-][ \t]*(.{3,100}?)(?:[!\n]|$)/i,
  /you(?:'re| are) going to\s+(.{3,100}?)(?:[.!\n]|$)/i,
  /(?:הכרטיסים|ההזמנה) (?:שלך|שלכם) ל(.{3,80}?)(?: אושרה| מוכנים|[.,\n]|$)/,
];
// "Your private ski lesson is confirmed." — the booked thing itself.
const YOUR_X_CONFIRMED = /\byour\s+([A-Za-z][A-Za-z' -]{2,60}?)\s+(?:is|are|has been|have been)\s+(?:confirmed|booked|reserved)\b/i;
const GENERIC_NOUN = /^(?:(?:existing|new|updated|online)\s+)?(?:booking|reservation|order|tickets?|table|payment|request|purchase|place|seat|spot|rail tickets?|train tickets?)$/i;
// Subject → name: "Private ski lesson confirmation SS-270121" → "Private ski lesson".
const SUBJECT_NOISE = /\b(?:booking|reservation|order|ticket|tickets)?\s*(?:confirmation|confirmed|receipt|details|voucher|e-?ticket)\b|\byour\b|\b(?:re|fwd?):\s*|#?\b[A-Z]{0,4}-?\d[\w-]{3,}\b|[:–—|-]\s*$/gi;

// Name from a label ("Restaurant: X"), the cell under a "Restaurant" table
// header, or a sentence pattern — whichever first gives a plausible name
// (never "Deposit", "4 - deposit required", "Reservation number: …").
function setName(b: CandidateBuilder, ctx: SegmentContext, label: RegExp, patterns: RegExp[], max: number): void {
  const named = findLabeled(ctx.lines, label);
  if (named && plausibleName(cleanValue(named.value, max))) { b.set('name', cleanValue(named.value, max), named.line); return; }
  const below = cellBelowHeader(ctx.rows, label);
  if (below && plausibleName(below.value)) { b.set('name', cleanValue(below.value, max), below.line); return; }
  for (const re of patterns) {
    const m = re.exec(ctx.text);
    if (m && plausibleName(cleanValue(m[1], max))) { b.set('name', cleanValue(m[1], max), m[0]); return; }
  }
}

// "Restaurant	Deposit" / "Chalet Example	€50" → "Chalet Example".
function cellBelowHeader(rows: string[], label: RegExp): { value: string; line: string } | null {
  for (let i = 0; i < rows.length - 1; i++) {
    const cells = rows[i].split('\t').map(c => c.trim());
    if (cells.length < 2) continue;
    const col = cells.findIndex(c => label.test(c) && c.replace(label, '').trim() === '');
    if (col < 0) continue;
    const value = rows[i + 1].split('\t')[col]?.trim();
    if (value) return { value, line: `${rows[i]} / ${rows[i + 1]}` };
  }
  return null;
}

// PDFs and printed vouchers often show the booked experience only as a
// heading ("Pasta Making Workshop") above the fields. Take it from the lines
// before the first "Label: value" row, only when it reads like an experience
// (ACTIVITY_CUE) and is not a document title, a greeting or the business.
const DOC_HEADING = /^(?:(?:booking|reservation|order|ticket|tour|activity|payment)\s+)?(?:confirmation|confirmed|receipt|invoice|voucher|e-?tickets?|summary|details)$|^(?:אישור\s+(?:הזמנה|רכישה|תשלום)|קבלה|חשבונית|שובר|כרטיס(?:ים)?)$/i;
const ORG_NAME = /\b(?:school|studio|academy|company|co\.?|ltd|gmbh|ag|inc|llc|agency|cent(?:re|er)|club|tours|travel|group)$/i;
const GREETING = /^(?:dear|hello|hi|thank|thanks|שלום|תודה|היי)\b/i;

function nameFromHeading(ctx: SegmentContext, business?: string): { name: string; line: string } | null {
  const rows = ctx.rows.map(r => r.replace(/\t+/g, ' ').trim()).filter(Boolean);
  for (const row of rows.slice(0, 8)) {
    if (/[:：]/.test(row)) break;                                   // fields start here
    const words = row.split(/\s+/).length;
    if (words > 10 || row.length > 80 || /[.,!?]$/.test(row)) continue;
    if (DOC_HEADING.test(row) || GENERIC_NOUN.test(row) || GREETING.test(row) || ORG_NAME.test(row)) continue;
    if (business && row.toLowerCase() === business.toLowerCase()) continue;
    if (!ACTIVITY_CUE.test(row) || !plausibleName(row)) continue;
    return { name: cleanValue(row, 120), line: row };
  }
  return null;
}

function capitalize(v: string): string {
  return v ? v[0].toUpperCase() + v.slice(1) : v;
}

function nameFromSubject(subject: string | undefined): string | null {
  if (!subject) return null;
  const name = cleanValue(subject.replace(SUBJECT_NOISE, ' ').replace(/\s{2,}/g, ' '), 120);
  return name.length >= 4 && !GENERIC_NOUN.test(name) ? capitalize(name) : null;
}

// First labeled value that really holds a time ("Start: 09:00").
function labeledTime(ctx: SegmentContext, label: RegExp): { time: string; line: string } | null {
  for (const hit of findAllLabeled(ctx.lines, label)) {
    const t = timeIn(hit.value);
    if (t) return { time: t, line: hit.line };
  }
  return null;
}

// Facts every reservation-like booking shares: amended times, end time,
// cancellation policy, what is not included.
function fillCommonFacts(b: CandidateBuilder, ctx: SegmentContext): void {
  const prev = labeledTime(ctx, L.previousTime);
  if (prev) b.detail('previous', { time: prev.time });
  const end = labeledTime(ctx, L.endTime);
  if (end && end.time !== b.c.fields.time) b.set('endTime', end.time, end.line);
  const cancel = cancellationNote(ctx);
  if (cancel) b.set('cancellationPolicy', cancel.text, cancel.evidence);
  const excluded = exclusionsIn(ctx);
  if (excluded.length) {
    b.set('notIncluded', excluded.join('; ').slice(0, 200), excluded[0]);
    b.detail('exclusions', excluded);
  }
}

const ACTIVITY_TYPE_CUES: Array<[ActivityType, RegExp]> = [
  // Concerts before sports: arenas and stadiums host both.
  ['concert', /concert|live music|\btour 20\d\d\b|world tour|orchestra|opera|\bband\b|הופעה|קונצרט|אופרה/i],
  ['sports_event', /\bmatch\b|\bgame\b|stadium|football|soccer|basketball|tennis|\bf1\b|grand prix| vs\.? |משחק|אצטדיון|כדורגל|כדורסל/i],
  ['play', /theat(?:er|re)|musical|broadway|west end|\bplay\b|הצגה|מחזמר|תיאטרון/i],
  ['museum', /museum|gallery|galleria|louvre|uffizi|prado|מוזיאון|גלריה/i],
  ['exhibition', /exhibition|expo\b|תערוכה/i],
  ['amusement_park', /disneyland|universal studios|theme park|amusement park|water ?park|legoland|פארק שעשועים|פארק מים/i],
  ['festival', /festival|פסטיבל/i],
  ['winery', /winery|wine tasting|vineyard|יקב|טעימות יין/i],
  ['culinary', /food tour|cooking class|tasting menu|culinary|סדנת בישול|קולינרי/i],
  ['guided_tour', /guided tour|walking tour|\btour\b|סיור/i],
  ['nature_park', /national park|hike|hiking|trail|gardens?|nature|שמורת|טיול רגלי|גן לאומי/i],
  ['beach', /beach club|beach|חוף/i],
  ['trip', /day trip|excursion|cruise|boat trip|טיול יום|שייט/i],
];

export function guessActivityType(text: string): ActivityType | null {
  for (const [type, re] of ACTIVITY_TYPE_CUES) if (re.test(text)) return type;
  return null;
}

function fillWhenWhere(b: CandidateBuilder, ctx: SegmentContext): void {
  const dateHit = findLabeled(ctx.lines, L.date, { allowNoColon: true });
  const timeHit = findLabeled(ctx.lines, L.time, { allowNoColon: true });
  const d = dateHit ? dateIn(dateHit.value, ctx) : null;
  if (d) b.set('date', d.iso, dateHit!.line, d.issue);
  else {
    // A single date in the whole text is unambiguous evidence; several are not.
    const all = datesIn(ctx.text, ctx);
    const distinct = [...new Set(all.map(x => x.iso))];
    if (distinct.length === 1) b.set('date', all[0].iso, all[0].hit.text, all[0].issue);
    else if (distinct.length > 1) { b.set('date', all[0].iso, all[0].hit.text, 'ambiguous'); }
  }
  // An amended booking's "New confirmed time" wins; "Previous time" never counts.
  const newTime = labeledTime(ctx, L.newTime);
  const startTime = labeledTime(ctx, L.time);
  const t = newTime?.time ?? startTime?.time ?? (timeHit ? timeIn(timeHit.value) : (dateHit ? timeIn(dateHit.value) : null));
  if (t) b.set('time', t, newTime?.line ?? startTime?.line ?? (timeHit ?? dateHit)!.line);
  else {
    const m = /(?:\bat\b|בשעה|@)\s*(\d{1,2}(?::\d{2})?\s*(?:[ap]\.?m\.?)?)/i.exec(ctx.text);
    const t2 = m ? timeIn(m[0].replace(/^(?:at|בשעה|@)\s*/i, '').replace(/^(\d{1,2})(\s*[ap])/i, '$1:00$2')) : null;
    if (t2) b.set('time', t2, m![0]);
  }
  const addr = findLabeled(ctx.lines, L.address);
  if (addr) b.set('address', cleanValue(addr.value, 200), addr.line);
  const ref = findReference(ctx.lines, ctx.text);
  if (ref) b.set('bookingReference', ref.value, ref.line);
}

export function extractRestaurant(ctx: SegmentContext): Candidate[] {
  if (!RESTAURANT_CUE.test(ctx.text)) return [];
  const b = new CandidateBuilder(ctx, 'restaurant', true);
  setName(b, ctx, L.restaurant, RESTAURANT_NAME, 100);
  const business = businessName(ctx);
  // The restaurant itself usually sends the confirmation.
  if (!b.has('name') && business && !providerOf(ctx, ['restaurant'])) b.set('name', business.name, business.evidence);
  fillWhenWhere(b, ctx);
  fillCommonFacts(b, ctx);
  const party = /(?:party of|table for|for)\s+(\d{1,2})\b(?:\s*(?:people|guests|persons|diners))?|(\d{1,2})\s*(?:people|guests|persons|diners|סועדים|אורחים)/i.exec(ctx.text);
  const guests = findLabeled(ctx.lines, L.guests);
  if (guests) b.set('guests', cleanValue(guests.value, 40), guests.line);
  else if (party) b.set('guests', party[1] ?? party[2], party[0]);
  const provider = providerOf(ctx, ['restaurant']);
  if (provider) b.set('provider', provider.name, provider.name);
  applyPayment(b, ctx.text);
  if (!b.has('name')) b.c.uncertain.name = 'missing';
  if (!b.has('date')) b.c.uncertain.date = 'missing';
  if (!b.has('time')) b.c.uncertain.time = 'missing';
  return b.has('name') || b.has('date') ? [b.c] : [];
}

export function extractActivity(ctx: SegmentContext, opts: { force?: boolean } = {}): Candidate[] {
  if (!opts.force && !ACTIVITY_CUE.test(ctx.text)) return [];
  const b = new CandidateBuilder(ctx, 'activity', true);
  setName(b, ctx, L.activity, ACTIVITY_NAME, 120);
  if (!b.has('name')) {
    const m = YOUR_X_CONFIRMED.exec(ctx.text);
    const thing = m ? cleanValue(m[1], 120) : '';
    if (thing && !GENERIC_NOUN.test(thing) && plausibleName(thing)) b.set('name', capitalize(thing), m![0]);
  }
  if (!b.has('name')) {
    const fromSubject = nameFromSubject(ctx.subject);
    if (fromSubject) b.set('name', fromSubject, `Subject: ${ctx.subject}`);
  }
  if (!b.has('name')) {
    const heading = nameFromHeading(ctx, businessName(ctx)?.name);
    if (heading) b.set('name', heading.name, heading.line);
  }
  fillWhenWhere(b, ctx);
  fillCommonFacts(b, ctx);
  const venue = findLabeled(ctx.lines, L.venue);
  if (venue) b.set('venue', cleanValue(venue.value, 160), venue.line);
  const tickets = findLabeled(ctx.lines, L.tickets);
  const inline = /(\d{1,2})\s*(?:x\s*)?(?:tickets?|adults?|participants|כרטיסים|משתתפים)/i.exec(ctx.text);
  if (tickets) b.set('tickets', cleanValue(tickets.value, 60), tickets.line);
  else if (inline) b.set('tickets', inline[1], inline[0]);
  const type = guessActivityType(`${b.c.fields.name ?? ''}\n${ctx.text}`);
  if (type) b.set('activityType', type, b.c.fields.name ?? type);
  const provider = providerOf(ctx, ['activity']);
  const business = businessName(ctx);
  if (provider) b.set('provider', provider.name, provider.name);
  else if (business) b.set('provider', business.name, business.evidence);
  applyPayment(b, ctx.text);
  if (!b.has('name')) b.c.uncertain.name = 'missing';
  if (!b.has('date')) b.c.uncertain.date = 'missing';
  return b.has('name') || b.has('date') ? [b.c] : [];
}
