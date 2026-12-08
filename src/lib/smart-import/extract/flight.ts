// Flight segments: one candidate per flight number (round trips and
// connections become several segments of one booking group).
//
// Two itinerary layouts are supported:
//   * cards — the flight number comes first, route and times below it;
//   * table rows (airline e-ticket receipts) — "From | To | Flight |
//     Departure | Arrival": the route precedes the flight number and the
//     times, dates and per-segment details (class, seat, baggage) follow it.
// The layout is decided by which side of each flight number its route is
// closest to.

import type { Candidate } from '../types';
import { AIRLINES, AIRLINE_ICAO_PREFIX, AIRPORTS, airportCodeFromName } from '../reference';
import { addDays, findTimes, minutesBetween } from '../dates';
import { L, cleanValue, findLabeled, findReference } from '../labels';
import { headingKind, sectionText } from '../sections';
import { CandidateBuilder, applyPayment, datesIn, providerOf, type SegmentContext } from './common';

interface FlightHit { code: string; number: string; index: number; end: number; line: string }
interface AirportHit { code: string; index: number; end: number; name?: string }

const FLIGHT_RE = /(^|[^A-Za-z0-9])([A-Z][A-Z0-9]|[0-9][A-Z])\s?(\d{1,4})(?![\d:.,])/g;
const ICAO_RE = /\b(EZY|EJU|EZS|WZZ|WMT|RYR|ELY|AIZ|ISR)\s?(\d{1,4})\b/g;
const PAREN_CODE_RE = /\(([A-Z]{3})\)/g;
const ROUTE_RE = /\b([A-Z]{3})\b\s*(?:→|-|>|\bto\b|\/)\s*\b([A-Z]{3})\b/g;
const BARE_CODE_RE = /\b([A-Z]{3})\b/g;
const AIRPORT_CUE = /\bairport\b|\bintl\b|\binternational\b|\baeroporto\b|\baéroport\b|\bflughafen\b|\baeropuerto\b|נמל התעופה|שדה התעופה/i;
const DURATION_LINE = /duration|flight time|travel time|layover|stopover|connection time|משך|זמן טיסה|עצירת ביניים|המתנה/i;
const DEP_LABEL = /\b(departure|departs?|depart(?:ing)?|takes? off)\b|המראה|יציאה/i;
const ARR_LABEL = /\b(arrival|arrives?|arriv(?:ing)?|lands?)\b|נחיתה|הגעה/i;
const BOUNDARY_KINDS = new Set(['payment', 'ancillary', 'remarks', 'cancellation', 'policy']);
const CONFIRMED_STATUS = /^(?:ok|hk|kk|rr|confirmed|מאושר)$/i;
const BOOKING_CUE = /e-?ticket|ticket (?:number|receipt)|booking (?:code|reference|confirmation)|\bpnr\b|itinerary|boarding|כרטיס טיסה|הזמנת טיסה|אישור הזמנה/i;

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

// Airports inside text[a, b), with absolute positions.
function airportsBetween(text: string, a: number, b: number): AirportHit[] {
  const window = text.slice(a, b);
  const found: AirportHit[] = [];
  const add = (h: AirportHit) => {
    if (!found.some(f => f.index < h.end && h.index < f.end)) found.push(h);
  };
  // Codes in parentheses only when they are real airports ("(EMD)", "(ADT)" are not).
  for (const m of window.matchAll(PAREN_CODE_RE)) if (AIRPORTS[m[1]]) add({ code: m[1], index: a + m.index! + 1, end: a + m.index! + 4 });
  for (const m of window.matchAll(ROUTE_RE)) {
    if (!AIRPORTS[m[1]] && !AIRPORTS[m[2]]) continue;
    const i2 = m.index! + m[0].lastIndexOf(m[2]);
    add({ code: m[1], index: a + m.index!, end: a + m.index! + 3 });
    add({ code: m[2], index: a + i2, end: a + i2 + 3 });
  }
  let offset = 0;
  for (const line of window.split('\n')) {
    // Bare known codes only on lines that also carry a time (itinerary rows).
    if (findTimes(line).length) {
      for (const m of line.matchAll(BARE_CODE_RE)) if (AIRPORTS[m[1]]) add({ code: m[1], index: a + offset + m.index!, end: a + offset + m.index! + 3 });
    }
    // Airports written by name in a table cell ("ZURICH ZURICH AIRPORT").
    let cellOffset = 0;
    for (const cell of line.split('\t')) {
      const c = cell.replace(/^(?:from|to|מ|אל)\s*:\s*/i, '').trim();
      if (c && c.length <= 60 && AIRPORT_CUE.test(c)) {
        const code = airportCodeFromName(c);
        const start = a + offset + cellOffset + cell.indexOf(c);
        if (code) add({ code, index: start, end: start + c.length, name: c });
      }
      cellOffset += cell.length + 1;
    }
    offset += line.length + 1;
  }
  found.sort((x, y) => x.index - y.index);
  return found.filter((f, i) => i === 0 || f.code !== found[i - 1].code);
}

function cityNamesNear(window: string, code: string): string | undefined {
  const m = new RegExp(`([A-Za-z\\u0590-\\u05ff][A-Za-z\\u0590-\\u05ff .'-]{1,40})\\s*\\(${code}\\)`).exec(window);
  return m ? m[1].trim() : undefined;
}

interface Times { dep?: string; arr?: string; arrNextDay: number }

function timesIn(window: string): Times {
  const raw = window.split('\n');
  const lines: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    if (DURATION_LINE.test(raw[i])) {
      if (!findTimes(raw[i]).length) i++; // "Duration:" with its value on the next line
      continue;
    }
    lines.push(raw[i]);
  }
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

// End of a flight's own text: the next section heading (payment, EMD …).
function cutAtSection(text: string, start: number, end: number): number {
  let offset = start;
  for (const line of text.slice(start, end).split('\n')) {
    const k = headingKind(line);
    if (k && BOUNDARY_KINDS.has(k) && offset > start) return offset;
    offset += line.length + 1;
  }
  return end;
}

const cellsOf = (s: string) => s.split('\n').flatMap(l => l.split('\t')).map(c => c.trim()).filter(Boolean);
const stripFootnote = (v: string) => v.replace(/\s*\(\d\)\s*$/, '').replace(/\*+$/, '').trim();

function segmentDetails(b: CandidateBuilder, schedule: string): void {
  const cells = cellsOf(schedule);
  const cabin = findLabeled(cells, L.cabinClass);
  if (cabin) b.set('cabinClass', cleanValue(cabin.value, 40), cabin.line);
  const seat = findLabeled(cells, L.seats);
  if (seat && /^\d{1,2}[A-K]\*?$/i.test(seat.value)) b.set('seats', stripFootnote(seat.value), seat.line);
  const bag = findLabeled(cells, L.baggage);
  if (bag) b.set('baggage', cleanValue(stripFootnote(bag.value), 40), bag.line);
  const status = findLabeled(cells, L.segmentStatus);
  if (status) {
    const v = stripFootnote(status.value);
    b.set('segmentStatus', CONFIRMED_STATUS.test(v) ? 'confirmed' : cleanValue(v, 30), status.line);
  }
  const duration = findLabeled(cells, L.duration);
  if (duration && /^\d{1,2}:\d{2}$|^\d{1,2}h/i.test(duration.value)) b.set('duration', duration.value, duration.line);
  const operated = findLabeled(cells, L.operatedBy);
  if (operated) b.c.fields.operatedBy = cleanValue(operated.value, 40);
}

// The separate service document (EMD) of an airline receipt.
function ancillaryDescription(ctx: SegmentContext): string | undefined {
  const section = sectionText(ctx.rows, 'ancillary');
  if (!section) return undefined;
  const rows = section.split('\n');
  const header = rows.findIndex(r => /\bservice\b/i.test(r) && r.includes('\t'));
  if (header >= 0) {
    const col = rows[header].split('\t').findIndex(c => /\bservice\b/i.test(c));
    const value = rows.slice(header + 1).find(r => r.split('\t').length > col)?.split('\t')[col]?.trim();
    if (value) return cleanValue(value, 60);
  }
  return undefined;
}

export function extractFlights(ctx: SegmentContext): Candidate[] {
  const hits = findFlightNumbers(ctx.text);
  if (!hits.length) return [];

  // Unique flights in order of first appearance (summaries often repeat them).
  const seen = new Map<string, FlightHit>();
  for (const h of hits) if (!seen.has(`${h.code}${h.number}`)) seen.set(`${h.code}${h.number}`, h);
  const flights = [...seen.values()];
  const text = ctx.text;

  // Route before or after the flight number? Vote per flight by distance.
  let beforeVotes = 0;
  let afterVotes = 0;
  const routeBefore = flights.map((f, i) => {
    const from = i === 0 ? Math.max(0, f.index - 400) : flights[i - 1].end;
    const ap = airportsBetween(text, from, f.index).slice(-2);
    return ap.length === 2 && ap[0].code !== ap[1].code ? { pair: ap, distance: f.index - ap[1].end } : null;
  });
  const routeAfter = flights.map((f, i) => {
    const to = cutAtSection(text, f.end, flights[i + 1]?.index ?? Math.min(text.length, f.end + 900));
    const ap = airportsBetween(text, f.end, to).slice(0, 2);
    return ap.length === 2 ? { pair: ap, distance: ap[0].index - f.end } : null;
  });
  flights.forEach((_, i) => {
    const bf = routeBefore[i];
    const af = routeAfter[i];
    if (bf && (!af || bf.distance < af.distance)) beforeVotes++;
    else if (af) afterVotes++;
  });
  const tableRows = beforeVotes > afterVotes;

  const refHit = findReference(ctx.lines, ctx.text);
  const reference = refHit?.value ?? null;
  const provider = providerOf(ctx, ['flight']);
  const passengers = findLabeled(ctx.lines, L.passengers);
  const baggage = findLabeled(ctx.lines, L.baggage);

  const out: Candidate[] = [];
  let groupKey: string | undefined;
  let firstKey: string | undefined;

  flights.forEach((f, i) => {
    let pair: AirportHit[];
    let scheduleEnd: number;
    if (tableRows) {
      pair = routeBefore[i]?.pair ?? [];
      const nextRouteStart = routeBefore[i + 1]?.pair[0].index ?? flights[i + 1]?.index;
      scheduleEnd = cutAtSection(text, f.index, nextRouteStart ?? Math.min(text.length, f.end + 900));
    } else {
      pair = routeAfter[i]?.pair ?? [];
      scheduleEnd = cutAtSection(text, f.index, flights[i + 1]?.index ?? text.length);
    }
    if (pair.length < 2) return; // a flight number without a route isn't a booking segment
    const schedule = text.slice(f.index, scheduleEnd);
    const routeStart = Math.min(pair[0].index, f.index);
    const row = text.slice(routeStart, scheduleEnd);

    const b = new CandidateBuilder(ctx, 'flight', true);
    b.set('flightNumber', `${f.code}${f.number}`, f.line);
    b.set('carrier', AIRLINES[f.code], f.line);
    b.set('from', pair[0].code, text.slice(pair[0].index, pair[0].end));
    b.set('to', pair[1].code, text.slice(pair[1].index, pair[1].end));
    const fromName = pair[0].name ?? cityNamesNear(row, pair[0].code);
    const toName = pair[1].name ?? cityNamesNear(row, pair[1].code);
    if (fromName) b.c.fields.fromName = fromName;
    if (toName) b.c.fields.toName = toName;

    // Dates: inside the segment, else the nearest date just before it
    // (leg headers such as "Outbound · Wed 10 Mar 2027").
    let dates = datesIn(schedule, ctx);
    if (!dates.length) {
      const lead = text.slice(Math.max(0, routeStart - 160), routeStart);
      dates = datesIn(lead, ctx).slice(-1);
    }
    const t = timesIn(schedule);
    if (dates[0]) b.set('departureDate', dates[0].iso, dates[0].hit.text, dates[0].issue);
    if (t.dep) b.set('departureTime', t.dep, schedule);
    if (t.arr) b.set('arrivalTime', t.arr, schedule);

    const dep = b.c.fields.departureDate;
    if (dep) {
      const explicitArr = dates.find((d, idx) => idx > 0 && d.iso >= dep);
      if (t.arrNextDay) {
        b.set('arrivalDate', addDays(dep, t.arrNextDay), schedule);
      } else if (explicitArr) {
        b.set('arrivalDate', explicitArr.iso, explicitArr.hit.text, explicitArr.issue);
      } else if (t.dep && t.arr && t.arr < t.dep) {
        // Arrival clock earlier than departure and no "+1": probably the next
        // day, but date-line crossings exist — ask instead of guessing.
        b.c.uncertain.arrivalDate = 'ambiguous';
      } else if (t.arr) {
        b.set('arrivalDate', dep, schedule);
      }
    }

    const { departureDate: d1, departureTime: t1, arrivalDate: d2, arrivalTime: t2 } = b.c.fields;
    if (d1 && t1 && d2 && t2) {
      const mins = minutesBetween(d1, t1, d2, t2);
      // Local times: allow date-line/time-zone shifts, reject impossible spans.
      if (mins < -16 * 60 || mins > 40 * 60) b.c.uncertain.arrivalDate = 'inconsistent';
    }

    // Terminals: in table rows a terminal belongs to the airport printed just
    // before it; on cards the first is departure, the second arrival.
    const terminals = [...row.matchAll(/(?:terminal|טרמינל)\s*:?\s*([A-Z0-9]{1,3})\b/gi)];
    for (const [n, m] of terminals.entries()) {
      const abs = routeStart + m.index!;
      let isArrival = n === 1;
      if (tableRows) {
        const owner = [...pair].reverse().find(p => p.index < abs);
        isArrival = owner === pair[1];
      }
      if (isArrival && !b.c.fields.arrivalTerminal) b.c.fields.arrivalTerminal = m[1];
      else if (!isArrival && !b.has('terminal')) b.set('terminal', m[1], m[0]);
    }

    segmentDetails(b, schedule);
    if (reference) b.set('bookingReference', reference, refHit!.line);
    if (provider) b.set('provider', provider.name, provider.name);
    if (passengers) b.set('passengers', cleanValue(passengers.value.replace(/\s*\((?:ADT|CHD|INF|ADULT|CHILD)\)\s*$/i, ''), 120), passengers.line);
    if (!b.has('baggage') && baggage) b.set('baggage', cleanValue(stripFootnote(baggage.value), 60), baggage.line);

    groupKey ??= `${ctx.sourceRef}:${ctx.segmentIndex}:${reference ?? 'flight'}`;
    b.c.groupKey = groupKey;
    if (!firstKey) {
      firstKey = b.c.key;
      // One booking price → stored once, on the first segment.
      const pay = applyPayment(b, ctx.text);
      if (pay.ancillaries.length) {
        const desc = ancillaryDescription(ctx);
        if (desc) b.c.fields.ancillaryDescription = desc;
      }
    } else {
      b.c.priceIncludedWith = firstKey;
    }
    out.push(b.c);
  });

  // Flight numbers of a real airline booking but no readable route: keep
  // the booking for review instead of dropping it.
  if (!out.length && BOOKING_CUE.test(text) && ctx.providers.some(p => p.kind === 'flight')) {
    const f = flights[0];
    const b = new CandidateBuilder(ctx, 'flight', false);
    b.set('flightNumber', `${f.code}${f.number}`, f.line);
    b.set('carrier', AIRLINES[f.code], f.line);
    if (reference) b.set('bookingReference', reference, refHit!.line);
    if (provider) b.set('provider', provider.name, provider.name);
    applyPayment(b, ctx.text);
    out.push(b.c);
  }
  return out;
}
