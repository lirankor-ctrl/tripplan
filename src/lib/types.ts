export type FlightType = 'international' | 'internal';

// Sub-type of a transport item. The route + DB column are still called "flight"
// for backwards-compatibility with existing production data; this enum decides
// which icon and label we render. Existing rows default to 'flight' via SQL.
export type TransportType = 'flight' | 'train' | 'bus' | 'car' | 'ferry' | 'other';

// Booking metadata shared by the bookable modules. Every field is optional:
// rows created before the Smart Import migration (or by hand) don't have them.
export type BookingStatus = 'confirmed' | 'pending' | 'cancelled';

export interface PaymentDetails {
  currency?: string;      // symbol (₪ $ € £ ¥) or ISO code
  total?: number;
  deposit?: number;
  paid?: number;
  balance?: number;
  refund?: number;
  taxes?: number;
  status?: 'paid' | 'partial' | 'unpaid' | 'refunded';
  // Mandatory charges paid locally (visitor's tax) — included in the price.
  extras?: Array<{ label: string; amount: number }>;
  // Refundable hold on the card — never an expense.
  securityDeposit?: number;
  securityDepositCurrency?: string;
  // Paid with loyalty points: `total` is the cash part, fareValue the ticket valuation.
  points?: number;
  pointsProgram?: string;
  fareValue?: number;
  // Separate service documents (EMD) — shown, never added automatically.
  ancillaries?: Array<{ label: string; amount: number; currency?: string }>;
}

export interface CancellationTier {
  from?: string;
  percent?: number;
  amount?: number;
  currency?: string;
  description?: string;
}

export interface CarRentalDetails {
  vehicle?: string;
  models?: string;
  transmission?: string;
  passengerCapacity?: number;
  luggageCapacity?: number;
  rentalDays?: number;
  insurance?: string;
  deductible?: string;
  mileage?: string;
  fuelPolicy?: string;
  inclusions?: string[];
  offers?: string[];
  priceNote?: string;
}

export interface BookingDetails {
  payment?: PaymentDetails;
  // Set on secondary segments of a multi-segment booking whose single price
  // is stored on the first segment — prevents double counting.
  priceIncludedWith?: string;
  terminal?: string;
  arrivalTerminal?: string;
  baggage?: string;
  passengers?: string;
  seats?: string;
  guests?: string;
  roomType?: string;
  cancellationPolicy?: string;
  endTime?: string;            // activities: when it finishes
  exclusions?: string[];       // what the booking explicitly does not include
  address?: string;
  extra?: Record<string, string>;
  // Imported details (all optional; manually created bookings have none).
  cabinClass?: string;
  segmentStatus?: string;
  duration?: string;
  operatedBy?: string;
  roomName?: string;
  guestsDetail?: string;
  rooms?: number;
  nights?: number;
  checkInTime?: string;
  checkOutTime?: string;
  mealPlan?: string;
  amenities?: string;
  phone?: string;
  website?: string;
  email?: string;
  freeCancellationUntil?: string;
  cancellationTiers?: CancellationTier[];
  cancellationNotes?: string[];
  inclusions?: string[];
  car?: CarRentalDetails;
}

export interface BookingMeta {
  bookingReference?: string;
  provider?: string;
  bookingStatus?: BookingStatus;
  details?: BookingDetails;
  importSourceId?: string;
}

export interface Trip {
  id: string;
  name: string;
  destination: string;
  startDate: string;
  endDate: string;
  coverImage?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Flight extends BookingMeta {
  id: string;
  tripId: string;
  type: FlightType;
  // Optional: rows from before the migration, or from older clients, won't have it.
  // The UI must always treat undefined as 'flight'.
  transportType?: TransportType;
  airline: string;
  departureAirport: string;
  arrivalAirport: string;
  departureDate: string;
  departureTime: string;
  price?: string;
  // Local times as printed on the booking; arrival may be on a later date.
  flightNumber?: string;
  arrivalDate?: string;
  arrivalTime?: string;
}

export interface Hotel extends BookingMeta {
  id: string;
  tripId: string;
  city: string;
  hotelName: string;
  arrivalDate: string;
  departureDate: string;
  notes?: string;
  price?: string;
}

export interface Restaurant extends BookingMeta {
  id: string;
  tripId: string;
  city: string;
  name: string;
  date: string;
  time: string;
  location?: string;
  notes?: string;
  imageUrl?: string;
  price?: string;
}

export type ActivityType =
  | 'concert' | 'play' | 'museum' | 'amusement_park' | 'nature_park' | 'beach'
  | 'trip' | 'guided_tour' | 'shopping' | 'winery' | 'culinary' | 'exhibition'
  | 'sports_event' | 'festival' | 'other';

export interface Event extends BookingMeta {
  id: string;
  tripId: string;
  city: string;
  name: string;
  date: string;
  time: string;
  location?: string;
  notes?: string;
  imageUrl?: string;
  price?: string;
  // Optional: rows from before this feature, or from older clients, won't
  // have it. The UI must always treat undefined/null as 'concert' (הופעה).
  activityType?: ActivityType;
}

export interface PackingItem {
  id: string;
  tripId: string;
  name: string;
  category?: string;
  isDone: boolean;
}

export interface Photo {
  id: string;
  tripId: string;
  imageUrl: string;
  caption?: string;
  createdAt: string;
}

export interface TripNote {
  id: string;
  tripId: string;
  content: string;
  updatedAt: string;
}

export type DocumentCategory =
  | 'passport'
  | 'insurance'
  | 'flight_ticket'
  | 'hotel_booking'
  | 'car_rental'
  | 'event_ticket'
  | 'visa'
  | 'other';

export interface TripDocument {
  id: string;
  tripId: string;
  name: string;
  category: DocumentCategory;
  // Public/signed URL the browser uses to display or download the file.
  // Empty when the row is metadata-only (storage bucket not configured).
  fileUrl?: string;
  // Storage object path — kept so we can delete the file when the row is deleted.
  filePath?: string;
  fileType?: string;
  fileSize?: number;
  notes?: string;
  // Set when the row points at an original kept by Smart Import (pasted
  // text, or a file in the private bucket) instead of a manual upload.
  importSourceId?: string;
  storageBucket?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CalendarEvent {
  id: string;
  date: string;
  title: string;
  type: 'flight' | 'hotel' | 'restaurant' | 'event' | 'note';
  // Only set when type === 'flight' — the calendar uses it to pick the right
  // mode-of-transport icon (plane / train / bus / car / map).
  transportType?: TransportType;
  // Only set when type === 'event' — the calendar uses it to pick the right
  // activity-category icon (concert / museum / hike / ...).
  activityType?: ActivityType;
  time?: string;
  details?: string;
  sourceId: string;
}
