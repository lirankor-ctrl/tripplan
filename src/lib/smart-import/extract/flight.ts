// Flight segments: one candidate per flight number (round trips and
// connections become several segments of one booking group).

import type { Candidate } from '../types';
import { AIRLINES, AIRLINE_ICAO_PREFIX, AIRPORTS } from '../reference';
import { addDays, findTimes, minutesBetween } from '../dates';
import { L, cleanValue, findLabeled, findReference } from '../labels';
import { CandidateBuilder, applyPayment, datesIn, providerOf, type SegmentContext } from './common';

interface FlightHit { code: string; number: string; index: number; end: number; line: string }

const FLIGHT_RE = /(^|[^A-Za-z0-9])([A-Z][A-Z0-9]|[0-9][A-Z])\s?(\d{1,4})(?![\d:.,])/g;
const ICAO_RE = /\b(EZY|EJU|EZS|WZZ|WMT|RYR|ELY|AIZ|ISR)\s?(\d{1,4})\b/g;
const PAREN_CODE_RE = /\(([A-Z]{3})\)/g;
const ROUTE_RE = /\b([A-Z]{3})\b\s*(?:→|-|>|\bto\b|\/)\s*\b([A-Z]{3})\b/g;
const BARE_CODE_RE = /\b([A-Z]{3})\b/g;
const DURATION_LINE = /duration|flight time|travel time|layover|stopover|connection time|משך|זמן טיסה|עצירת ביניים|המתנה/i;
const DEP_LABEL = /\b(departure|departs?|depart(?:ing)?|takes? off)\b|המראה|יציאה/i;
const ARR_LABEL = /\b(arrival|arrives?|arriv(?:ing)?|lands?)\b|נחיתה|הגעה/i;

function findFlightNumbers(text: string): FlightHit[] {
  const hits: FlightHit[] = [];
  const lines = text.split('\n');
  let offset = 0;
  for (const line of lines) {
    const isFlightLine = L.flight.test(line) || /\bflight\b|טיסה/i.test(line);
    for (const m of line.matchAll(FLIGHT_RE)) {
      const code = m[2];
      if (!AIRLINES[code] && !(isFlightLine && /^[A-Z]{2}$/.test(code))) continue;
      // Skip things like "Terminal 3", currency codes, dates ("MAR 10").
      if (/^(TE|AM|PM|NO|GO|IN|AT|ON|TO|OF|OR|BY|UP|IS|IT|AN|AS|BE|DO|HE|IF|ME|MY|SO|US|WE)$/.test(code) && !AIRLINES[code]) continue;
      const start = offset + m.index! + m[1].length;
      hits.push({ code, number: m[3], index: start, end: start + m[0].length - m[1].length, line });
    }
    for (const m of line.matchAll(ICAO_RE)) {
      const start = offset + m.index!;
      hits.push({ code: AIRLINE_ICAO_PREFIX[m[1]], number: m[2], index: start, end: start + m[0].length, line });
    }
    offset += line.length + 1;
  }
  hits.sort((a, b) => a.index - b.index);
  // Drop overlaps (an ICAO match also matching the 2-letter pattern).
  return hits.filter((h, i) => i === 0 || h.index >= hits[i - 1].end);
}

function airportsIn(window: string): Array<{ code: string; index: number }> {
  const found: Array<{ code: string; index: number }> = [];
  const add = (code: string, index: number) => {
    if (!found.some(f => f.index === index)) found.push({ code, index });
  };
  for (const m of window.matchAll(PAREN_CODE_RE)) add(m[1], m.index! + 1);
  for (const m of window.matchAll(ROUTE_RE)) {
    if (!AIRPORTS[m[1]] && !AIRPORTS[m[2]]) continue;
    add(m[1], m.index!);
    add(m[2], m.index! + m[0].lastIndexOf(m[2]));
  }
  // Bare known codes only on lines that also carry a time (itinerary rows).
  let offset = 0;
  for (const line of window.split('\n')) {
    if (findTimes(line).length) {
      for (const m of line.matchAll(BARE_CODE_RE)) if (AIRPORTS[m[1]]) add(m[1], offset + m.index!);
    }
    offset += line.length + 1;
  }
  found.sort((a, b) => a.index - b.index);
  return found.filter((f, i) => i === 0 || f.code !== found[i - 1].code);
}

function cityNamesNear(window: string, code: string): string | undefined {
  const m = new RegExp(`([A-Za-z\\u0590-\\u05ff][A-Za-z\\u0590-\\u05ff .'-]{1,40})\\s*\\(${code}\\)`).exec(window);
  return m ? m[1].trim() : undefined;
}

interface Times { dep?: string; arr?: string; arrNextDay: number }

function timesIn(window: string): Times {
  const lines = window.split('\n').filter(l => !DURATION_LINE.test(l));
  const depLine = lines.find(l => DEP_LABEL.test(l) && findTimes(l).length);
  const arrLine = lines.find(l => ARR_LABEL.test(l) && findTimes(l).length && l !== depLine);
  if (depLine) {
    const dep = findTimes(depLine)[0];
    const arrHit = arrLine ? findTimes(arrLine)[0] : findTimes(depLine)[1];
    return { dep: dep.hhmm, arr: arrHit?.hhmm, arrNextDay: arrHit?.nextDay ?? 0 };
  }
  const all = findTimes(lines.join('\n'));
  return { dep: all[0]?.hhmm, arr: all[1]?.hhmm, arrNextDay: all[1]?.nextDay ?? 0 };
}

export function extractFlights(ctx: SegmentContext): Candidate[] {
  const hits = findFlightNumbers(ctx.text);
  if (!hits.length) return [];

  // Unique flights in order of first appearance (summaries often repeat them).
  const seen = new Map<string, FlightHit>();
  for (const h of hits) if (!seen.has(`${h.code}${h.number}`)) seen.set(`${h.code}${h.number}`, h);
  const flights = [...seen.values()];

  // Layout: are route details printed after or before each flight number?
  type Span = [number, number];
  const after = (i: number): Span => [flights[i].index, flights[i + 1]?.index ?? ctx.text.length];
  const before = (i: number): Span => [i === 0 ? Math.max(0, flights[0].index - 400) : flights[i - 1].end, flights[i].end];
  const slice = ([a, b]: Span) => ctx.text.slice(a, b);
  let afterScore = 0;
  let beforeScore = 0;
  flights.forEach((_, i) => {
    if (airportsIn(slice(after(i))).length >= 2) afterScore++;
    if (airportsIn(slice(before(i))).length >= 2) beforeScore++;
  });
  const windowOf = afterScore >= beforeScore ? after : before;

  const refHit = findReference(ctx.lines, ctx.text);
  const reference = refHit?.value ?? null;
  const provider = providerOf(ctx, ['flight']);
  const passengers = findLabeled(ctx.lines, L.passengers);
  const baggage = findLabeled(ctx.lines, L.baggage);

  const out: Candidate[] = [];
  let groupKey: string | undefined;
  let firstKey: string | undefined;

  flights.forEach((f, i) => {
    const span = windowOf(i);
    const window = slice(span);
    const airports = airportsIn(window);
    if (airports.length < 2) return; // a flight number without a route isn't a booking segment

    const b = new CandidateBuilder(ctx, 'flight', true);
    const flightNumber = `${f.code}${f.number}`;
    b.set('flightNumber', flightNumber, f.line);
    b.set('carrier', AIRLINES[f.code], f.line);
    b.set('from', airports[0].code, window);
    b.set('to', airports[1].code, window);
    const fromName = cityNamesNear(window, airports[0].code);
    const toName = cityNamesNear(window, airports[1].code);
    if (fromName) b.c.fields.fromName = fromName;
    if (toName) b.c.fields.toName = toName;

    // Dates: inside the window, else the nearest date just before it
    // (leg headers such as "Outbound · Wed 10 Mar 2027").
    let dates = datesIn(window, ctx);
    if (!dates.length) {
      const lead = ctx.text.slice(Math.max(0, span[0] - 160), span[0]);
      const leadDates = datesIn(lead, ctx);
      dates = leadDates.slice(-1);
    }
    const t = timesIn(window);
    if (dates[0]) b.set('departureDate', dates[0].iso, dates[0].hit.text, dates[0].issue);
    if (t.dep) b.set('departureTime', t.dep, window);
    if (t.arr) b.set('arrivalTime', t.arr, window);

    const dep = b.c.fields.departureDate;
    if (dep) {
      const explicitArr = dates.find((d, idx) => idx > 0 && d.iso >= dep);
      if (t.arrNextDay) {
        b.set('arrivalDate', addDays(dep, t.arrNextDay), window);
      } else if (explicitArr) {
        b.set('arrivalDate', explicitArr.iso, explicitArr.hit.text, explicitArr.issue);
      } else if (t.dep && t.arr && t.arr < t.dep) {
        // Arrival clock earlier than departure and no "+1": probably the next
        // day, but date-line crossings exist — ask instead of guessing.
        b.c.uncertain.arrivalDate = 'ambiguous';
      } else if (t.arr) {
        b.set('arrivalDate', dep, window);
      }
    }

    const { departureDate: d1, departureTime: t1, arrivalDate: d2, arrivalTime: t2 } = b.c.fields;
    if (d1 && t1 && d2 && t2) {
      const mins = minutesBetween(d1, t1, d2, t2);
      // Local times: allow date-line/time-zone shifts, reject impossible spans.
      if (mins < -16 * 60 || mins > 40 * 60) b.c.uncertain.arrivalDate = 'inconsistent';
    }

    const terminals = [...window.matchAll(/(?:terminal|טרמינל)\s*:?\s*([A-Z0-9]{1,3})\b/gi)].map(m => m[1]);
    if (terminals[0]) b.set('terminal', terminals[0], window);
    if (terminals[1]) b.c.fields.arrivalTerminal = terminals[1];

    if (reference) b.set('bookingReference', reference, refHit!.line);
    if (provider) b.set('provider', provider.name, provider.name);
    if (passengers) b.set('passengers', cleanValue(passengers.value), passengers.line);
    if (baggage) b.set('baggage', cleanValue(baggage.value), baggage.line);

    groupKey ??= `${ctx.sourceRef}:${ctx.segmentIndex}:${reference ?? 'flight'}`;
    b.c.groupKey = groupKey;
    if (!firstKey) {
      firstKey = b.c.key;
      applyPayment(b, ctx.text); // one booking price → stored once, on the first segment
    } else {
      b.c.priceIncludedWith = firstKey;
    }
    out.push(b.c);
  });
  return out;
}
