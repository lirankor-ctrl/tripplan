// Hybrid storage layer.
//
// Routing rule: if Supabase is configured AND a user is currently signed in,
// every operation goes to Postgres. Otherwise we fall back to the existing
// browser-localStorage behaviour, so the app keeps working without env vars.
//
// All public functions are async — the previous synchronous shape couldn't
// represent network calls. Pages await them and show a small loading state.

import type {
  Trip, Flight, Hotel, Restaurant, Event, PackingItem, Photo, TripNote, TripDocument, TransportType,
  ActivityType, BookingDetails, BookingMeta, BookingStatus,
} from './types';
import { hideExactDuplicates } from './dedupe';
import { v4 as uuidv4 } from 'uuid';
import { getSupabaseBrowser } from './supabase/client';
import { isSupabaseConfigured } from './supabase/config';

export type BackupData = {
  version: number;
  exportedAt: string;
  data: {
    trips: Trip[];
    flights: Flight[];
    hotels: Hotel[];
    restaurants: Restaurant[];
    events: Event[];
    packingItems: PackingItem[];
    photos: Photo[];
    notes: TripNote[];
    documents?: TripDocument[];
  };
};

const KEYS = {
  trips: 'tripplan_trips',
  flights: 'tripplan_flights',
  hotels: 'tripplan_hotels',
  restaurants: 'tripplan_restaurants',
  events: 'tripplan_events',
  packingItems: 'tripplan_packing',
  photos: 'tripplan_photos',
  notes: 'tripplan_notes',
  documents: 'tripplan_documents',
};

// ---------- Mode detection ----------

// We need the *user* to be signed in, not just env vars to be present.
// getSession is local (no network) — fast enough to call per-request.
async function getActiveUserId(): Promise<string | null> {
  if (!isSupabaseConfigured()) return null;
  const supabase = getSupabaseBrowser();
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session?.user?.id ?? null;
}

// ---------- localStorage helpers ----------

// Returns the stored list exactly as saved. Reads never rewrite storage —
// duplicate hiding happens in memory only (see lib/dedupe.ts).
function lsGetAll<T extends { id: string }>(key: string): T[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T[]) : [];
  } catch {
    return [];
  }
}

function lsSaveAll<T>(key: string, items: T[]): void {
  if (typeof window === 'undefined') return;
  localStorage.setItem(key, JSON.stringify(items));
}

// ---------- Row mapping (snake_case <-> camelCase) ----------
// Keep the app-level shape camelCase so the components don't all need to change.

type TripRow = {
  id: string; user_id: string; name: string; destination: string | null;
  start_date: string | null; end_date: string | null; cover_image: string | null;
  created_at: string; updated_at: string;
};
const tripFromRow = (r: TripRow): Trip => ({
  id: r.id, name: r.name, destination: r.destination ?? '',
  startDate: r.start_date ?? '', endDate: r.end_date ?? '',
  coverImage: r.cover_image ?? undefined,
  createdAt: r.created_at, updatedAt: r.updated_at,
});

// Booking columns added by the 2026_12_08 Smart Import migration. Absent on
// older databases (undefined) — every mapper treats them as optional.
type BookingRowMeta = {
  booking_reference?: string | null; provider?: string | null; booking_status?: string | null;
  details?: BookingDetails | null; import_source_id?: string | null;
};
const BOOKING_META_COLUMNS = ['booking_reference', 'provider', 'booking_status', 'details', 'import_source_id'];

const bookingMetaFromRow = (r: BookingRowMeta): BookingMeta => ({
  bookingReference: r.booking_reference ?? undefined,
  provider: r.provider ?? undefined,
  bookingStatus: (r.booking_status as BookingStatus | null | undefined) ?? undefined,
  details: r.details ?? undefined,
  importSourceId: r.import_source_id ?? undefined,
});

// Only fields present on the input are written, so editing a booking in the
// existing forms (which don't know these fields) never clears them.
function bookingMetaToRow(d: Partial<BookingMeta>): Record<string, unknown> {
  const p: Record<string, unknown> = {};
  if (d.bookingReference !== undefined) p.booking_reference = d.bookingReference || null;
  if (d.provider !== undefined) p.provider = d.provider || null;
  if (d.bookingStatus !== undefined) p.booking_status = d.bookingStatus || null;
  if (d.details !== undefined) p.details = d.details ?? null;
  return p;
}

type FlightRow = BookingRowMeta & {
  id: string; user_id: string; trip_id: string; type: 'international' | 'internal';
  // transport_type column exists once the 2026_05_11 migration has been run.
  // Older clients / pre-migration rows return undefined → treat as 'flight'.
  transport_type?: TransportType | null;
  airline: string | null; departure_airport: string | null; arrival_airport: string | null;
  departure_date: string | null; departure_time: string | null; price: string | null;
  flight_number?: string | null; arrival_date?: string | null; arrival_time?: string | null;
};
const flightFromRow = (r: FlightRow): Flight => ({
  id: r.id, tripId: r.trip_id, type: r.type,
  transportType: (r.transport_type as TransportType | undefined) ?? 'flight',
  airline: r.airline ?? '', departureAirport: r.departure_airport ?? '',
  arrivalAirport: r.arrival_airport ?? '', departureDate: r.departure_date ?? '',
  departureTime: r.departure_time ?? '', price: r.price ?? undefined,
  flightNumber: r.flight_number ?? undefined,
  arrivalDate: r.arrival_date ?? undefined,
  arrivalTime: r.arrival_time ?? undefined,
  ...bookingMetaFromRow(r),
});

type HotelRow = BookingRowMeta & {
  id: string; user_id: string; trip_id: string; city: string | null; hotel_name: string | null;
  arrival_date: string | null; departure_date: string | null; notes: string | null; price: string | null;
};
const hotelFromRow = (r: HotelRow): Hotel => ({
  id: r.id, tripId: r.trip_id, city: r.city ?? '', hotelName: r.hotel_name ?? '',
  arrivalDate: r.arrival_date ?? '', departureDate: r.departure_date ?? '',
  notes: r.notes ?? undefined, price: r.price ?? undefined,
  ...bookingMetaFromRow(r),
});

type RestaurantRow = BookingRowMeta & {
  id: string; user_id: string; trip_id: string; city: string | null; name: string;
  date: string | null; time: string | null; location: string | null;
  notes: string | null; image_url: string | null; price?: string | null;
};
const restaurantFromRow = (r: RestaurantRow): Restaurant => ({
  id: r.id, tripId: r.trip_id, city: r.city ?? '', name: r.name,
  date: r.date ?? '', time: r.time ?? '',
  location: r.location ?? undefined, notes: r.notes ?? undefined, imageUrl: r.image_url ?? undefined,
  price: r.price ?? undefined,
  ...bookingMetaFromRow(r),
});

// activity_type exists once the 2026_07_30 migration has been run. Older
// clients / pre-migration rows return undefined/null → the UI treats both
// as 'concert' (see activityTypeOf in lib/activityTypes.ts) — never defaulted
// here, so we never write an implicit value back to storage.
type EventRow = RestaurantRow & { activity_type?: string | null };
const eventFromRow = (r: EventRow): Event => ({
  id: r.id, tripId: r.trip_id, city: r.city ?? '', name: r.name,
  date: r.date ?? '', time: r.time ?? '',
  location: r.location ?? undefined, notes: r.notes ?? undefined, imageUrl: r.image_url ?? undefined,
  price: r.price ?? undefined,
  activityType: (r.activity_type as ActivityType | null | undefined) ?? undefined,
  ...bookingMetaFromRow(r),
});

type PackingRow = {
  id: string; user_id: string; trip_id: string; name: string;
  category: string | null; is_done: boolean;
};
const packingFromRow = (r: PackingRow): PackingItem => ({
  id: r.id, tripId: r.trip_id, name: r.name,
  category: r.category ?? undefined, isDone: r.is_done,
});

type PhotoRow = {
  id: string; user_id: string; trip_id: string; image_url: string;
  caption: string | null; created_at: string;
};
const photoFromRow = (r: PhotoRow): Photo => ({
  id: r.id, tripId: r.trip_id, imageUrl: r.image_url,
  caption: r.caption ?? undefined, createdAt: r.created_at,
});

type NoteRow = { id: string; user_id: string; trip_id: string; content: string; updated_at: string };
const noteFromRow = (r: NoteRow): TripNote => ({
  id: r.id, tripId: r.trip_id, content: r.content, updatedAt: r.updated_at,
});

type DocumentRow = {
  id: string; user_id: string; trip_id: string;
  name: string; category: string | null;
  file_url: string | null; file_path: string | null;
  file_type: string | null; file_size: number | string | null;
  notes: string | null;
  import_source_id?: string | null; storage_bucket?: string | null;
  created_at: string; updated_at: string;
};
const documentFromRow = (r: DocumentRow): TripDocument => ({
  importSourceId: r.import_source_id ?? undefined,
  storageBucket: r.storage_bucket ?? undefined,
  id: r.id, tripId: r.trip_id,
  name: r.name,
  // Treat unknown/legacy categories as 'other' so the UI never crashes.
  category: ((r.category as TripDocument['category']) ?? 'other'),
  fileUrl: r.file_url ?? undefined,
  filePath: r.file_path ?? undefined,
  fileType: r.file_type ?? undefined,
  // bigint comes back from postgrest as a string; coerce safely.
  fileSize: r.file_size == null ? undefined : Number(r.file_size),
  notes: r.notes ?? undefined,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

// ---------- Trips ----------

export const tripsStorage = {
  // Trips are never hidden or deleted on read: two trips with the same name
  // and dates can hold different bookings, and deleting a trip cascades.
  async getAll(): Promise<Trip[]> {
    const userId = await getActiveUserId();
    if (userId) {
      const supabase = getSupabaseBrowser()!;
      const { data, error } = await supabase
        .from('trips').select('*').order('created_at', { ascending: false });
      if (error) { console.error(error); return []; }
      return (data as TripRow[]).map(tripFromRow);
    }
    return lsGetAll<Trip>(KEYS.trips);
  },

  async getById(id: string): Promise<Trip | undefined> {
    const userId = await getActiveUserId();
    if (userId) {
      const supabase = getSupabaseBrowser()!;
      const { data, error } = await supabase
        .from('trips').select('*').eq('id', id).maybeSingle();
      if (error || !data) return undefined;
      return tripFromRow(data as TripRow);
    }
    return lsGetAll<Trip>(KEYS.trips).find(t => t.id === id);
  },

  async create(data: Omit<Trip, 'id' | 'createdAt' | 'updatedAt'>): Promise<Trip> {
    const userId = await getActiveUserId();
    if (userId) {
      const supabase = getSupabaseBrowser()!;
      const { data: row, error } = await supabase.from('trips').insert({
        user_id: userId,
        name: data.name,
        destination: data.destination || null,
        start_date: data.startDate || null,
        end_date: data.endDate || null,
        cover_image: data.coverImage || null,
      }).select().single();
      if (error) throw error;
      return tripFromRow(row as TripRow);
    }
    const trip: Trip = { ...data, id: uuidv4(), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    lsSaveAll(KEYS.trips, [...lsGetAll<Trip>(KEYS.trips), trip]);
    return trip;
  },

  async update(id: string, data: Partial<Trip>): Promise<Trip | undefined> {
    const userId = await getActiveUserId();
    if (userId) {
      const supabase = getSupabaseBrowser()!;
      const patch: Record<string, unknown> = {};
      if (data.name !== undefined) patch.name = data.name;
      if (data.destination !== undefined) patch.destination = data.destination || null;
      if (data.startDate !== undefined) patch.start_date = data.startDate || null;
      if (data.endDate !== undefined) patch.end_date = data.endDate || null;
      if (data.coverImage !== undefined) patch.cover_image = data.coverImage || null;
      const { data: row, error } = await supabase.from('trips').update(patch).eq('id', id).select().single();
      if (error || !row) return undefined;
      return tripFromRow(row as TripRow);
    }
    const trips = lsGetAll<Trip>(KEYS.trips);
    const idx = trips.findIndex(t => t.id === id);
    if (idx === -1) return undefined;
    trips[idx] = { ...trips[idx], ...data, updatedAt: new Date().toISOString() };
    lsSaveAll(KEYS.trips, trips);
    return trips[idx];
  },

  async delete(id: string): Promise<void> {
    const userId = await getActiveUserId();
    if (userId) {
      const supabase = getSupabaseBrowser()!;
      // Cascade is configured at the DB level via on delete cascade.
      await supabase.from('trips').delete().eq('id', id);
      return;
    }
    lsSaveAll(KEYS.trips, lsGetAll<Trip>(KEYS.trips).filter(t => t.id !== id));
    await flightsStorage.deleteByTrip(id);
    await hotelsStorage.deleteByTrip(id);
    await restaurantsStorage.deleteByTrip(id);
    await eventsStorage.deleteByTrip(id);
    await packingStorage.deleteByTrip(id);
    await photosStorage.deleteByTrip(id);
    await notesStorage.deleteByTrip(id);
    await documentsStorage.deleteByTrip(id);
  },
};

// ---------- Generic factory for the simple per-trip child tables ----------

type ChildOps<T extends { id: string; tripId: string }, Insert> = {
  table: string;
  toRowInsert: (data: Insert, userId: string) => Record<string, unknown>;
  toRowUpdate: (data: Partial<T>) => Record<string, unknown>;
  fromRow: (row: any) => T; // eslint-disable-line @typescript-eslint/no-explicit-any
  lsKey: string;
  // Columns added by a later migration that may not exist yet on older
  // databases. If insert/update fails because the column is missing
  // (PGRST204), the call is retried with these columns stripped. Lets the
  // app keep working while the user is mid-migration.
  optionalColumns?: string[];
};

// Supabase / PostgREST surfaces "column not found" as PGRST204 and
// "table not found" as PGRST205. We treat both as "schema cache miss".
function isMissingColumnError(err: unknown): boolean {
  return !!err && typeof err === 'object' && (err as { code?: string }).code === 'PGRST204';
}
function isMissingTableError(err: unknown): boolean {
  return !!err && typeof err === 'object' && (err as { code?: string }).code === 'PGRST205';
}

// Translate Supabase errors to a user-facing Hebrew sentence. Falls back to
// the raw message so debug info isn't lost when the error isn't recognised.
export function formatStorageError(err: unknown, context?: string): string {
  if (isMissingColumnError(err)) {
    return 'מסד הנתונים אינו מעודכן (חסר עמודה). יש להריץ את קובץ ההגירה supabase/migrations/2026_05_11_transport_type_and_documents.sql.';
  }
  if (isMissingTableError(err)) {
    return 'הטבלה הדרושה לא קיימת במסד הנתונים. יש להריץ את קובץ ההגירה supabase/migrations/2026_05_11_transport_type_and_documents.sql.';
  }
  if (err && typeof err === 'object' && 'message' in err) {
    const msg = String((err as { message: unknown }).message);
    return context ? `${context}: ${msg}` : msg;
  }
  return context ?? 'אירעה שגיאה לא צפויה.';
}

function stripColumns<T extends Record<string, unknown>>(payload: T, cols: string[] | undefined): T {
  if (!cols?.length) return payload;
  const out: Record<string, unknown> = { ...payload };
  for (const c of cols) delete out[c];
  return out as T;
}

function makeChildStorage<T extends { id: string; tripId: string }, Insert extends { tripId: string }>(
  ops: ChildOps<T, Insert>,
) {
  return {
    // Read-only: never deletes or rewrites rows. Exact copies are hidden in
    // memory only (see lib/dedupe.ts).
    async getByTrip(tripId: string): Promise<T[]> {
      const userId = await getActiveUserId();
      if (userId) {
        const supabase = getSupabaseBrowser()!;
        const { data, error } = await supabase.from(ops.table).select('*').eq('trip_id', tripId);
        if (error) { console.error(error); return []; }
        return hideExactDuplicates((data as unknown[]).map(ops.fromRow), ops.table);
      }
      const local = lsGetAll<T>(ops.lsKey).filter(i => i.tripId === tripId);
      return hideExactDuplicates(local, ops.table);
    },

    async create(data: Insert): Promise<T> {
      const userId = await getActiveUserId();
      if (userId) {
        const supabase = getSupabaseBrowser()!;
        const payload = ops.toRowInsert(data, userId);
        let { data: row, error } = await supabase
          .from(ops.table).insert(payload).select().single();
        // Pre-migration recovery: if the optional column doesn't exist yet,
        // strip it and retry. Existing rows already get the table default.
        if (isMissingColumnError(error) && ops.optionalColumns?.length) {
          console.warn(
            `[${ops.table}] schema cache missing column(s); retrying without ${ops.optionalColumns.join(', ')}. ` +
            'Run the pending files in supabase/migrations/ to remove this warning.',
          );
          const reduced = stripColumns(payload, ops.optionalColumns);
          ({ data: row, error } = await supabase
            .from(ops.table).insert(reduced).select().single());
        }
        if (error) throw error;
        return ops.fromRow(row);
      }
      const item = { ...(data as object), id: uuidv4() } as unknown as T;
      lsSaveAll(ops.lsKey, [...lsGetAll<T>(ops.lsKey), item]);
      return item;
    },

    async update(id: string, data: Partial<T>): Promise<void> {
      const userId = await getActiveUserId();
      if (userId) {
        const supabase = getSupabaseBrowser()!;
        const payload = ops.toRowUpdate(data);
        let { error } = await supabase.from(ops.table).update(payload).eq('id', id);
        if (isMissingColumnError(error) && ops.optionalColumns?.length) {
          console.warn(
            `[${ops.table}] schema cache missing column(s) on update; retrying without ${ops.optionalColumns.join(', ')}.`,
          );
          const reduced = stripColumns(payload, ops.optionalColumns);
          ({ error } = await supabase.from(ops.table).update(reduced).eq('id', id));
        }
        if (error) throw error;
        return;
      }
      const items = lsGetAll<T>(ops.lsKey);
      const idx = items.findIndex(i => i.id === id);
      if (idx !== -1) { items[idx] = { ...items[idx], ...data }; lsSaveAll(ops.lsKey, items); }
    },

    async delete(id: string): Promise<void> {
      const userId = await getActiveUserId();
      if (userId) {
        const supabase = getSupabaseBrowser()!;
        await supabase.from(ops.table).delete().eq('id', id);
        return;
      }
      lsSaveAll(ops.lsKey, lsGetAll<T>(ops.lsKey).filter(i => i.id !== id));
    },

    async deleteByTrip(tripId: string): Promise<void> {
      const userId = await getActiveUserId();
      if (userId) {
        const supabase = getSupabaseBrowser()!;
        await supabase.from(ops.table).delete().eq('trip_id', tripId);
        return;
      }
      lsSaveAll(ops.lsKey, lsGetAll<T>(ops.lsKey).filter(i => i.tripId !== tripId));
    },
  };
}

// ---------- Flights ----------

// Adds a key to an insert payload only when the app actually has a value, so
// rows created by the existing forms never mention columns that an older
// (pre-migration) database doesn't have.
function withOptional(base: Record<string, unknown>, extra: Record<string, unknown>): Record<string, unknown> {
  const out = { ...base };
  for (const [k, v] of Object.entries(extra)) if (v !== undefined && v !== null && v !== '') out[k] = v;
  return out;
}

export const flightsStorage = makeChildStorage<Flight, Omit<Flight, 'id'>>({
  table: 'flights',
  lsKey: KEYS.flights,
  fromRow: flightFromRow,
  // transport_type: 2026_05_11 migration; the rest: 2026_12_08 (Smart Import).
  // Stripped and retried if the column doesn't exist yet.
  optionalColumns: ['transport_type', 'flight_number', 'arrival_date', 'arrival_time', ...BOOKING_META_COLUMNS],
  toRowInsert: (d, userId) => withOptional({
    user_id: userId, trip_id: d.tripId, type: d.type,
    transport_type: d.transportType ?? 'flight',
    airline: d.airline || null,
    departure_airport: d.departureAirport || null,
    arrival_airport: d.arrivalAirport || null,
    departure_date: d.departureDate || null,
    departure_time: d.departureTime || null,
    price: d.price || null,
  }, {
    flight_number: d.flightNumber, arrival_date: d.arrivalDate, arrival_time: d.arrivalTime,
    ...bookingMetaToRow(d),
  }),
  toRowUpdate: (d) => {
    const p: Record<string, unknown> = {};
    if (d.type !== undefined) p.type = d.type;
    if (d.transportType !== undefined) p.transport_type = d.transportType;
    if (d.airline !== undefined) p.airline = d.airline || null;
    if (d.departureAirport !== undefined) p.departure_airport = d.departureAirport || null;
    if (d.arrivalAirport !== undefined) p.arrival_airport = d.arrivalAirport || null;
    if (d.departureDate !== undefined) p.departure_date = d.departureDate || null;
    if (d.departureTime !== undefined) p.departure_time = d.departureTime || null;
    if (d.price !== undefined) p.price = d.price || null;
    if (d.flightNumber !== undefined) p.flight_number = d.flightNumber || null;
    if (d.arrivalDate !== undefined) p.arrival_date = d.arrivalDate || null;
    if (d.arrivalTime !== undefined) p.arrival_time = d.arrivalTime || null;
    return { ...p, ...bookingMetaToRow(d) };
  },
});

// ---------- Hotels ----------

export const hotelsStorage = makeChildStorage<Hotel, Omit<Hotel, 'id'>>({
  table: 'hotels',
  lsKey: KEYS.hotels,
  fromRow: hotelFromRow,
  optionalColumns: BOOKING_META_COLUMNS,
  toRowInsert: (d, userId) => withOptional({
    user_id: userId, trip_id: d.tripId,
    city: d.city || null,
    hotel_name: d.hotelName || null,
    arrival_date: d.arrivalDate || null,
    departure_date: d.departureDate || null,
    notes: d.notes || null,
    price: d.price || null,
  }, bookingMetaToRow(d)),
  toRowUpdate: (d) => {
    const p: Record<string, unknown> = {};
    if (d.city !== undefined) p.city = d.city || null;
    if (d.hotelName !== undefined) p.hotel_name = d.hotelName || null;
    if (d.arrivalDate !== undefined) p.arrival_date = d.arrivalDate || null;
    if (d.departureDate !== undefined) p.departure_date = d.departureDate || null;
    if (d.notes !== undefined) p.notes = d.notes || null;
    if (d.price !== undefined) p.price = d.price || null;
    return { ...p, ...bookingMetaToRow(d) };
  },
});

// ---------- Restaurants ----------

export const restaurantsStorage = makeChildStorage<Restaurant, Omit<Restaurant, 'id'>>({
  table: 'restaurants',
  lsKey: KEYS.restaurants,
  fromRow: restaurantFromRow,
  // price was added by the 2026_12_08 migration (restaurants had none).
  optionalColumns: ['price', ...BOOKING_META_COLUMNS],
  toRowInsert: (d, userId) => withOptional({
    user_id: userId, trip_id: d.tripId,
    city: d.city || null, name: d.name,
    date: d.date || null, time: d.time || null,
    location: d.location || null, notes: d.notes || null, image_url: d.imageUrl || null,
  }, { price: d.price, ...bookingMetaToRow(d) }),
  toRowUpdate: (d) => {
    const p: Record<string, unknown> = {};
    if (d.city !== undefined) p.city = d.city || null;
    if (d.name !== undefined) p.name = d.name;
    if (d.date !== undefined) p.date = d.date || null;
    if (d.time !== undefined) p.time = d.time || null;
    if (d.location !== undefined) p.location = d.location || null;
    if (d.notes !== undefined) p.notes = d.notes || null;
    if (d.imageUrl !== undefined) p.image_url = d.imageUrl || null;
    if (d.price !== undefined) p.price = d.price || null;
    return { ...p, ...bookingMetaToRow(d) };
  },
});

// ---------- Events ----------

export const eventsStorage = makeChildStorage<Event, Omit<Event, 'id'>>({
  table: 'events',
  lsKey: KEYS.events,
  fromRow: eventFromRow,
  // activity_type: 2026_07_30 migration; price + booking columns: 2026_12_08.
  // Stripped and retried if missing — the UI still falls back to 'concert'.
  optionalColumns: ['activity_type', 'price', ...BOOKING_META_COLUMNS],
  toRowInsert: (d, userId) => withOptional({
    user_id: userId, trip_id: d.tripId,
    city: d.city || null, name: d.name,
    date: d.date || null, time: d.time || null,
    location: d.location || null, notes: d.notes || null, image_url: d.imageUrl || null,
    activity_type: d.activityType || null,
  }, { price: d.price, ...bookingMetaToRow(d) }),
  toRowUpdate: (d) => {
    const p: Record<string, unknown> = {};
    if (d.city !== undefined) p.city = d.city || null;
    if (d.name !== undefined) p.name = d.name;
    if (d.date !== undefined) p.date = d.date || null;
    if (d.time !== undefined) p.time = d.time || null;
    if (d.location !== undefined) p.location = d.location || null;
    if (d.notes !== undefined) p.notes = d.notes || null;
    if (d.imageUrl !== undefined) p.image_url = d.imageUrl || null;
    if (d.activityType !== undefined) p.activity_type = d.activityType || null;
    if (d.price !== undefined) p.price = d.price || null;
    return { ...p, ...bookingMetaToRow(d) };
  },
});

// ---------- Packing items ----------

export const packingStorage = makeChildStorage<PackingItem, Omit<PackingItem, 'id'>>({
  table: 'packing_items',
  lsKey: KEYS.packingItems,
  fromRow: packingFromRow,
  toRowInsert: (d, userId) => ({
    user_id: userId, trip_id: d.tripId,
    name: d.name, category: d.category || null, is_done: d.isDone,
  }),
  toRowUpdate: (d) => {
    const p: Record<string, unknown> = {};
    if (d.name !== undefined) p.name = d.name;
    if (d.category !== undefined) p.category = d.category || null;
    if (d.isDone !== undefined) p.is_done = d.isDone;
    return p;
  },
});

// ---------- Photos ----------


export const photosStorage = {
  async getByTrip(tripId: string): Promise<Photo[]> {
    const userId = await getActiveUserId();
    if (userId) {
      const supabase = getSupabaseBrowser()!;
      const { data, error } = await supabase
        .from('photos').select('*').eq('trip_id', tripId).order('created_at', { ascending: true });
      if (error) { console.error(error); return []; }
      return hideExactDuplicates((data as PhotoRow[]).map(photoFromRow), 'photos');
    }
    return hideExactDuplicates(lsGetAll<Photo>(KEYS.photos).filter(p => p.tripId === tripId), 'photos');
  },
  async create(data: Omit<Photo, 'id' | 'createdAt'>): Promise<Photo> {
    const userId = await getActiveUserId();
    if (userId) {
      const supabase = getSupabaseBrowser()!;
      const { data: row, error } = await supabase.from('photos').insert({
        user_id: userId, trip_id: data.tripId,
        image_url: data.imageUrl, caption: data.caption || null,
      }).select().single();
      if (error) throw error;
      return photoFromRow(row as PhotoRow);
    }
    const item: Photo = { ...data, id: uuidv4(), createdAt: new Date().toISOString() };
    lsSaveAll(KEYS.photos, [...lsGetAll<Photo>(KEYS.photos), item]);
    return item;
  },
  async update(id: string, data: Partial<Photo>): Promise<void> {
    const userId = await getActiveUserId();
    if (userId) {
      const supabase = getSupabaseBrowser()!;
      const p: Record<string, unknown> = {};
      if (data.caption !== undefined) p.caption = data.caption || null;
      if (data.imageUrl !== undefined) p.image_url = data.imageUrl;
      await supabase.from('photos').update(p).eq('id', id);
      return;
    }
    const items = lsGetAll<Photo>(KEYS.photos);
    const idx = items.findIndex(i => i.id === id);
    if (idx !== -1) { items[idx] = { ...items[idx], ...data }; lsSaveAll(KEYS.photos, items); }
  },
  async delete(id: string): Promise<void> {
    const userId = await getActiveUserId();
    if (userId) {
      const supabase = getSupabaseBrowser()!;
      await supabase.from('photos').delete().eq('id', id);
      return;
    }
    lsSaveAll(KEYS.photos, lsGetAll<Photo>(KEYS.photos).filter(i => i.id !== id));
  },
  async deleteByTrip(tripId: string): Promise<void> {
    const userId = await getActiveUserId();
    if (userId) {
      const supabase = getSupabaseBrowser()!;
      await supabase.from('photos').delete().eq('trip_id', tripId);
      return;
    }
    lsSaveAll(KEYS.photos, lsGetAll<Photo>(KEYS.photos).filter(i => i.tripId !== tripId));
  },
};

// ---------- Notes (one row per trip) ----------

export const notesStorage = {
  async getByTrip(tripId: string): Promise<TripNote | undefined> {
    const userId = await getActiveUserId();
    if (userId) {
      const supabase = getSupabaseBrowser()!;
      const { data, error } = await supabase
        .from('trip_notes').select('*').eq('trip_id', tripId).maybeSingle();
      if (error || !data) return undefined;
      return noteFromRow(data as NoteRow);
    }
    return lsGetAll<TripNote>(KEYS.notes).find(n => n.tripId === tripId);
  },
  async save(tripId: string, content: string): Promise<TripNote> {
    const userId = await getActiveUserId();
    if (userId) {
      const supabase = getSupabaseBrowser()!;
      // Upsert by unique (trip_id) constraint.
      const { data, error } = await supabase
        .from('trip_notes')
        .upsert({ user_id: userId, trip_id: tripId, content }, { onConflict: 'trip_id' })
        .select().single();
      if (error) throw error;
      return noteFromRow(data as NoteRow);
    }
    const notes = lsGetAll<TripNote>(KEYS.notes);
    const idx = notes.findIndex(n => n.tripId === tripId);
    const item: TripNote = { id: idx >= 0 ? notes[idx].id : uuidv4(), tripId, content, updatedAt: new Date().toISOString() };
    if (idx >= 0) notes[idx] = item; else notes.push(item);
    lsSaveAll(KEYS.notes, notes);
    return item;
  },
  async deleteByTrip(tripId: string): Promise<void> {
    const userId = await getActiveUserId();
    if (userId) {
      const supabase = getSupabaseBrowser()!;
      await supabase.from('trip_notes').delete().eq('trip_id', tripId);
      return;
    }
    lsSaveAll(KEYS.notes, lsGetAll<TripNote>(KEYS.notes).filter(n => n.tripId !== tripId));
  },
};

// ---------- Trip documents ----------
//
// File bytes live in Supabase Storage at `{user_id}/{trip_id}/{filename}` when
// the storage bucket is configured. The DB row holds metadata only (name,
// category, public URL, storage path) so the page can list / download / delete.
//
// When storage isn't configured, we still allow saving rows without a file URL
// — the page surfaces a "storage not configured" notice. Existing rows render
// fine in either mode.

export const documentsStorage = makeChildStorage<TripDocument, Omit<TripDocument, 'id' | 'createdAt' | 'updatedAt'>>({
  table: 'trip_documents',
  lsKey: KEYS.documents,
  fromRow: documentFromRow,
  toRowInsert: (d, userId) => ({
    user_id: userId, trip_id: d.tripId,
    name: d.name,
    category: d.category,
    file_url: d.fileUrl || null,
    file_path: d.filePath || null,
    file_type: d.fileType || null,
    file_size: d.fileSize ?? null,
    notes: d.notes || null,
  }),
  toRowUpdate: (d) => {
    const p: Record<string, unknown> = {};
    if (d.name !== undefined) p.name = d.name;
    if (d.category !== undefined) p.category = d.category;
    if (d.fileUrl !== undefined) p.file_url = d.fileUrl || null;
    if (d.filePath !== undefined) p.file_path = d.filePath || null;
    if (d.fileType !== undefined) p.file_type = d.fileType || null;
    if (d.fileSize !== undefined) p.file_size = d.fileSize ?? null;
    if (d.notes !== undefined) p.notes = d.notes || null;
    return p;
  },
});

// ---------- Backup / Restore (local-only — used to bootstrap cloud accounts) ----------

export const backupStorage = {
  exportLocal: (): BackupData => ({
    version: 1,
    exportedAt: new Date().toISOString(),
    data: {
      trips: lsGetAll<Trip>(KEYS.trips),
      flights: lsGetAll<Flight>(KEYS.flights),
      hotels: lsGetAll<Hotel>(KEYS.hotels),
      restaurants: lsGetAll<Restaurant>(KEYS.restaurants),
      events: lsGetAll<Event>(KEYS.events),
      packingItems: lsGetAll<PackingItem>(KEYS.packingItems),
      photos: lsGetAll<Photo>(KEYS.photos),
      notes: lsGetAll<TripNote>(KEYS.notes),
      documents: lsGetAll<TripDocument>(KEYS.documents),
    },
  }),
  restoreLocal: (backup: BackupData): void => {
    if (backup.version !== 1 || !backup.data) throw new Error('קובץ גיבוי לא תקין');
    const d = backup.data;
    lsSaveAll(KEYS.trips, d.trips ?? []);
    lsSaveAll(KEYS.flights, d.flights ?? []);
    lsSaveAll(KEYS.hotels, d.hotels ?? []);
    lsSaveAll(KEYS.restaurants, d.restaurants ?? []);
    lsSaveAll(KEYS.events, d.events ?? []);
    lsSaveAll(KEYS.packingItems, d.packingItems ?? []);
    lsSaveAll(KEYS.photos, d.photos ?? []);
    lsSaveAll(KEYS.notes, d.notes ?? []);
    lsSaveAll(KEYS.documents, d.documents ?? []);
  },
  hasLocalData: (): boolean => {
    if (typeof window === 'undefined') return false;
    return lsGetAll<Trip>(KEYS.trips).length > 0;
  },
  clearLocal: (): void => {
    if (typeof window === 'undefined') return;
    Object.values(KEYS).forEach(k => localStorage.removeItem(k));
  },

  // One-shot upload of all localStorage data into the signed-in user's cloud account.
  // Trip IDs are remapped because the cloud generates fresh UUIDs, so child rows
  // are inserted with the *new* trip_id.
  async migrateLocalToCloud(): Promise<{ trips: number; total: number } | { error: string }> {
    const userId = await getActiveUserId();
    if (!userId) return { error: 'יש להתחבר כדי לסנכרן לענן' };
    const supabase = getSupabaseBrowser()!;

    const localTrips = lsGetAll<Trip>(KEYS.trips);
    if (localTrips.length === 0) return { trips: 0, total: 0 };

    const idMap = new Map<string, string>();
    let total = 0;

    for (const t of localTrips) {
      const { data: row, error } = await supabase.from('trips').insert({
        user_id: userId,
        name: t.name,
        destination: t.destination || null,
        start_date: t.startDate || null,
        end_date: t.endDate || null,
        cover_image: t.coverImage || null,
      }).select('id').single();
      if (error || !row) continue;
      idMap.set(t.id, row.id as string);
      total++;
    }

    const remapTrip = (oldId: string) => idMap.get(oldId);

    // Flights
    for (const f of lsGetAll<Flight>(KEYS.flights)) {
      const newTrip = remapTrip(f.tripId);
      if (!newTrip) continue;
      await supabase.from('flights').insert({
        user_id: userId, trip_id: newTrip, type: f.type,
        transport_type: f.transportType ?? 'flight',
        airline: f.airline || null,
        departure_airport: f.departureAirport || null,
        arrival_airport: f.arrivalAirport || null,
        departure_date: f.departureDate || null,
        departure_time: f.departureTime || null,
        price: f.price || null,
      });
      total++;
    }

    for (const h of lsGetAll<Hotel>(KEYS.hotels)) {
      const newTrip = remapTrip(h.tripId);
      if (!newTrip) continue;
      await supabase.from('hotels').insert({
        user_id: userId, trip_id: newTrip,
        city: h.city || null, hotel_name: h.hotelName || null,
        arrival_date: h.arrivalDate || null, departure_date: h.departureDate || null,
        notes: h.notes || null, price: h.price || null,
      });
      total++;
    }

    for (const r of lsGetAll<Restaurant>(KEYS.restaurants)) {
      const newTrip = remapTrip(r.tripId);
      if (!newTrip) continue;
      await supabase.from('restaurants').insert({
        user_id: userId, trip_id: newTrip,
        city: r.city || null, name: r.name,
        date: r.date || null, time: r.time || null,
        location: r.location || null, notes: r.notes || null, image_url: r.imageUrl || null,
      });
      total++;
    }

    for (const e of lsGetAll<Event>(KEYS.events)) {
      const newTrip = remapTrip(e.tripId);
      if (!newTrip) continue;
      await supabase.from('events').insert({
        user_id: userId, trip_id: newTrip,
        city: e.city || null, name: e.name,
        date: e.date || null, time: e.time || null,
        location: e.location || null, notes: e.notes || null, image_url: e.imageUrl || null,
      });
      total++;
    }

    for (const p of lsGetAll<PackingItem>(KEYS.packingItems)) {
      const newTrip = remapTrip(p.tripId);
      if (!newTrip) continue;
      await supabase.from('packing_items').insert({
        user_id: userId, trip_id: newTrip,
        name: p.name, category: p.category || null, is_done: p.isDone,
      });
      total++;
    }

    for (const ph of lsGetAll<Photo>(KEYS.photos)) {
      const newTrip = remapTrip(ph.tripId);
      if (!newTrip) continue;
      await supabase.from('photos').insert({
        user_id: userId, trip_id: newTrip,
        image_url: ph.imageUrl, caption: ph.caption || null,
      });
      total++;
    }

    for (const n of lsGetAll<TripNote>(KEYS.notes)) {
      const newTrip = remapTrip(n.tripId);
      if (!newTrip) continue;
      await supabase.from('trip_notes').insert({
        user_id: userId, trip_id: newTrip, content: n.content,
      });
      total++;
    }

    return { trips: localTrips.length, total };
  },
};
