// Restaurants and activities share a shape: a name, a date, a time, a place.

import type { ActivityType } from '../../types';
import type { Candidate } from '../types';
import { L, cleanValue, findLabeled, findReference } from '../labels';
import { CandidateBuilder, applyPayment, dateIn, datesIn, providerOf, timeIn, type SegmentContext } from './common';

export const RESTAURANT_CUE = /\brestaurant\b|table for|party of|\bdiners?\b|dinner|lunch|brunch|opentable|thefork|\bresy\b|מסעדה|שולחן ל|סועדים|ארוחת/i;
export const ACTIVITY_CUE = /tickets?|admission|entry|\btour\b|museum|concert|\bshow\b|performance|theat(?:er|re)|attraction|excursion|experience|activity|match|game|stadium|venue|festival|exhibition|park|cruise|כרטיס|כניסה|סיור|מוזיאון|הופעה|מופע|הצגה|אטרקציה|פעילות|משחק|אצטדיון|פסטיבל|תערוכה|פארק|שייט/i;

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
  const t = timeHit ? timeIn(timeHit.value) : (dateHit ? timeIn(dateHit.value) : null);
  if (t) b.set('time', t, (timeHit ?? dateHit)!.line);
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
  const named = findLabeled(ctx.lines, L.restaurant);
  if (named) b.set('name', cleanValue(named.value, 100), named.line);
  else for (const re of RESTAURANT_NAME) {
    const m = re.exec(ctx.text);
    if (m) { b.set('name', cleanValue(m[1], 100), m[0]); break; }
  }
  fillWhenWhere(b, ctx);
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

export function extractActivity(ctx: SegmentContext): Candidate[] {
  if (!ACTIVITY_CUE.test(ctx.text)) return [];
  const b = new CandidateBuilder(ctx, 'activity', true);
  const named = findLabeled(ctx.lines, L.activity);
  if (named) b.set('name', cleanValue(named.value, 120), named.line);
  else for (const re of ACTIVITY_NAME) {
    const m = re.exec(ctx.text);
    if (m) { b.set('name', cleanValue(m[1], 120), m[0]); break; }
  }
  fillWhenWhere(b, ctx);
  const venue = findLabeled(ctx.lines, L.venue);
  if (venue) b.set('venue', cleanValue(venue.value, 160), venue.line);
  const tickets = findLabeled(ctx.lines, L.tickets);
  const inline = /(\d{1,2})\s*(?:x\s*)?(?:tickets?|adults?|participants|כרטיסים|משתתפים)/i.exec(ctx.text);
  if (tickets) b.set('tickets', cleanValue(tickets.value, 60), tickets.line);
  else if (inline) b.set('tickets', inline[1], inline[0]);
  const type = guessActivityType(`${b.c.fields.name ?? ''}\n${ctx.text}`);
  if (type) b.set('activityType', type, b.c.fields.name ?? type);
  const provider = providerOf(ctx, ['activity']);
  if (provider) b.set('provider', provider.name, provider.name);
  applyPayment(b, ctx.text);
  if (!b.has('name')) b.c.uncertain.name = 'missing';
  if (!b.has('date')) b.c.uncertain.date = 'missing';
  return b.has('name') || b.has('date') ? [b.c] : [];
}
