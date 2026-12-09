// Small hand-written reference tables (facts, no third-party dataset).
// Airports: IATA code → city (English, Hebrew) and ISO country. Used to
// recognise airport codes and to match bookings to trips whose destination
// is written in Hebrew or English. Unknown codes still work inside explicit
// patterns like "(XYZ)" — they just don't help trip matching.

export interface AirportInfo { city: string; he: string; country: string }

const A = (city: string, he: string, country: string): AirportInfo => ({ city, he, country });

export const AIRPORTS: Record<string, AirportInfo> = {
  TLV: A('Tel Aviv', 'תל אביב', 'IL'), ETM: A('Eilat', 'אילת', 'IL'), HFA: A('Haifa', 'חיפה', 'IL'),
  LHR: A('London', 'לונדון', 'GB'), LGW: A('London', 'לונדון', 'GB'), STN: A('London', 'לונדון', 'GB'),
  LTN: A('London', 'לונדון', 'GB'), LCY: A('London', 'לונדון', 'GB'), MAN: A('Manchester', 'מנצ\'סטר', 'GB'),
  EDI: A('Edinburgh', 'אדינבורו', 'GB'), DUB: A('Dublin', 'דבלין', 'IE'),
  CDG: A('Paris', 'פריז', 'FR'), ORY: A('Paris', 'פריז', 'FR'), BVA: A('Paris', 'פריז', 'FR'),
  NCE: A('Nice', 'ניס', 'FR'), MRS: A('Marseille', 'מרסיי', 'FR'), LYS: A('Lyon', 'ליון', 'FR'),
  AMS: A('Amsterdam', 'אמסטרדם', 'NL'), EIN: A('Eindhoven', 'איינדהובן', 'NL'), BRU: A('Brussels', 'בריסל', 'BE'),
  CRL: A('Brussels', 'בריסל', 'BE'), FRA: A('Frankfurt', 'פרנקפורט', 'DE'), MUC: A('Munich', 'מינכן', 'DE'),
  BER: A('Berlin', 'ברלין', 'DE'), HAM: A('Hamburg', 'המבורג', 'DE'), DUS: A('Dusseldorf', 'דיסלדורף', 'DE'),
  CGN: A('Cologne', 'קלן', 'DE'), STR: A('Stuttgart', 'שטוטגרט', 'DE'), ZRH: A('Zurich', 'ציריך', 'CH'),
  GVA: A('Geneva', 'ז\'נבה', 'CH'), BSL: A('Basel', 'באזל', 'CH'), VIE: A('Vienna', 'וינה', 'AT'),
  SZG: A('Salzburg', 'זלצבורג', 'AT'), INN: A('Innsbruck', 'אינסברוק', 'AT'), PRG: A('Prague', 'פראג', 'CZ'),
  BUD: A('Budapest', 'בודפשט', 'HU'), WAW: A('Warsaw', 'ורשה', 'PL'), KRK: A('Krakow', 'קרקוב', 'PL'),
  OTP: A('Bucharest', 'בוקרשט', 'RO'), SOF: A('Sofia', 'סופיה', 'BG'), VAR: A('Varna', 'ורנה', 'BG'),
  BEG: A('Belgrade', 'בלגרד', 'RS'), ZAG: A('Zagreb', 'זאגרב', 'HR'), SPU: A('Split', 'ספליט', 'HR'),
  DBV: A('Dubrovnik', 'דוברובניק', 'HR'), LJU: A('Ljubljana', 'לובליאנה', 'SI'), TIV: A('Tivat', 'טיבאט', 'ME'),
  TBS: A('Tbilisi', 'טביליסי', 'GE'), BUS: A('Batumi', 'באטומי', 'GE'), EVN: A('Yerevan', 'ירוואן', 'AM'),
  GYD: A('Baku', 'באקו', 'AZ'),
  FCO: A('Rome', 'רומא', 'IT'), CIA: A('Rome', 'רומא', 'IT'), MXP: A('Milan', 'מילאנו', 'IT'),
  LIN: A('Milan', 'מילאנו', 'IT'), BGY: A('Milan', 'מילאנו', 'IT'), VCE: A('Venice', 'ונציה', 'IT'),
  TSF: A('Venice', 'ונציה', 'IT'), NAP: A('Naples', 'נאפולי', 'IT'), FLR: A('Florence', 'פירנצה', 'IT'),
  PSA: A('Pisa', 'פיזה', 'IT'), BLQ: A('Bologna', 'בולוניה', 'IT'), CTA: A('Catania', 'קטניה', 'IT'),
  PMO: A('Palermo', 'פלרמו', 'IT'), BRI: A('Bari', 'בארי', 'IT'), OLB: A('Olbia', 'אולביה', 'IT'),
  CAG: A('Cagliari', 'קליארי', 'IT'), TRN: A('Turin', 'טורינו', 'IT'), VRN: A('Verona', 'ורונה', 'IT'),
  MAD: A('Madrid', 'מדריד', 'ES'), BCN: A('Barcelona', 'ברצלונה', 'ES'), AGP: A('Malaga', 'מלאגה', 'ES'),
  PMI: A('Palma de Mallorca', 'מיורקה', 'ES'), VLC: A('Valencia', 'ולנסיה', 'ES'), SVQ: A('Seville', 'סביליה', 'ES'),
  IBZ: A('Ibiza', 'איביזה', 'ES'), TFS: A('Tenerife', 'טנריף', 'ES'), LPA: A('Gran Canaria', 'גראן קנריה', 'ES'),
  LIS: A('Lisbon', 'ליסבון', 'PT'), OPO: A('Porto', 'פורטו', 'PT'), FAO: A('Faro', 'פארו', 'PT'),
  FNC: A('Madeira', 'מדיירה', 'PT'),
  ATH: A('Athens', 'אתונה', 'GR'), SKG: A('Thessaloniki', 'סלוניקי', 'GR'), HER: A('Heraklion', 'הרקליון', 'GR'),
  CHQ: A('Chania', 'חאניה', 'GR'), RHO: A('Rhodes', 'רודוס', 'GR'), JTR: A('Santorini', 'סנטוריני', 'GR'),
  JMK: A('Mykonos', 'מיקונוס', 'GR'), CFU: A('Corfu', 'קורפו', 'GR'), KGS: A('Kos', 'קוס', 'GR'),
  LCA: A('Larnaca', 'לרנקה', 'CY'), PFO: A('Paphos', 'פאפוס', 'CY'),
  IST: A('Istanbul', 'איסטנבול', 'TR'), SAW: A('Istanbul', 'איסטנבול', 'TR'), AYT: A('Antalya', 'אנטליה', 'TR'),
  DLM: A('Dalaman', 'דלמן', 'TR'), BJV: A('Bodrum', 'בודרום', 'TR'),
  CPH: A('Copenhagen', 'קופנהגן', 'DK'), ARN: A('Stockholm', 'שטוקהולם', 'SE'), OSL: A('Oslo', 'אוסלו', 'NO'),
  HEL: A('Helsinki', 'הלסינקי', 'FI'), KEF: A('Reykjavik', 'רייקיאוויק', 'IS'), RIX: A('Riga', 'ריגה', 'LV'),
  VNO: A('Vilnius', 'וילנה', 'LT'), TLL: A('Tallinn', 'טאלין', 'EE'), RAK: A('Marrakech', 'מרקש', 'MA'),
  CMN: A('Casablanca', 'קזבלנקה', 'MA'), CAI: A('Cairo', 'קהיר', 'EG'), SSH: A('Sharm el-Sheikh', 'שארם א-שייח\'', 'EG'),
  AMM: A('Amman', 'עמאן', 'JO'), AQJ: A('Aqaba', 'עקבה', 'JO'),
  DXB: A('Dubai', 'דובאי', 'AE'), AUH: A('Abu Dhabi', 'אבו דאבי', 'AE'), DOH: A('Doha', 'דוחה', 'QA'),
  BKK: A('Bangkok', 'בנגקוק', 'TH'), DMK: A('Bangkok', 'בנגקוק', 'TH'), HKT: A('Phuket', 'פוקט', 'TH'),
  CNX: A('Chiang Mai', "צ'יאנג מאי", 'TH'), USM: A('Koh Samui', 'קוסמוי', 'TH'), DEL: A('Delhi', 'דלהי', 'IN'),
  BOM: A('Mumbai', 'מומבאי', 'IN'), GOI: A('Goa', 'גואה', 'IN'), KTM: A('Kathmandu', 'קטמנדו', 'NP'),
  SGN: A('Ho Chi Minh City', 'הו צ\'י מין', 'VN'), HAN: A('Hanoi', 'האנוי', 'VN'), SIN: A('Singapore', 'סינגפור', 'SG'),
  HKG: A('Hong Kong', 'הונג קונג', 'HK'), NRT: A('Tokyo', 'טוקיו', 'JP'), HND: A('Tokyo', 'טוקיו', 'JP'),
  KIX: A('Osaka', 'אוסקה', 'JP'), ICN: A('Seoul', 'סיאול', 'KR'), PEK: A('Beijing', 'בייג\'ינג', 'CN'),
  PVG: A('Shanghai', 'שנגחאי', 'CN'), DPS: A('Bali', 'באלי', 'ID'), MNL: A('Manila', 'מנילה', 'PH'),
  KUL: A('Kuala Lumpur', 'קואלה לומפור', 'MY'), CMB: A('Colombo', 'קולומבו', 'LK'), MLE: A('Male', 'האיים המלדיביים', 'MV'),
  SEZ: A('Seychelles', 'סיישל', 'SC'), MRU: A('Mauritius', 'מאוריציוס', 'MU'), ADD: A('Addis Ababa', 'אדיס אבבה', 'ET'),
  NBO: A('Nairobi', 'ניירובי', 'KE'), CPT: A('Cape Town', 'קייפטאון', 'ZA'), JNB: A('Johannesburg', 'יוהנסבורג', 'ZA'),
  ZNZ: A('Zanzibar', 'זנזיבר', 'TZ'),
  JFK: A('New York', 'ניו יורק', 'US'), EWR: A('New York', 'ניו יורק', 'US'), LGA: A('New York', 'ניו יורק', 'US'),
  BOS: A('Boston', 'בוסטון', 'US'), MIA: A('Miami', 'מיאמי', 'US'), MCO: A('Orlando', 'אורלנדו', 'US'),
  LAX: A('Los Angeles', 'לוס אנג\'לס', 'US'), SFO: A('San Francisco', 'סן פרנסיסקו', 'US'), LAS: A('Las Vegas', 'לאס וגאס', 'US'),
  ORD: A('Chicago', 'שיקגו', 'US'), IAD: A('Washington', 'וושינגטון', 'US'), ATL: A('Atlanta', 'אטלנטה', 'US'),
  SEA: A('Seattle', 'סיאטל', 'US'), DFW: A('Dallas', 'דאלאס', 'US'), YYZ: A('Toronto', 'טורונטו', 'CA'),
  YUL: A('Montreal', 'מונטריאול', 'CA'), YVR: A('Vancouver', 'ונקובר', 'CA'), MEX: A('Mexico City', 'מקסיקו סיטי', 'MX'),
  CUN: A('Cancun', 'קנקון', 'MX'), GRU: A('Sao Paulo', 'סאו פאולו', 'BR'), GIG: A('Rio de Janeiro', 'ריו דה ז\'ניירו', 'BR'),
  EZE: A('Buenos Aires', 'בואנוס איירס', 'AR'), LIM: A('Lima', 'לימה', 'PE'), BOG: A('Bogota', 'בוגוטה', 'CO'),
  SCL: A('Santiago', 'סנטיאגו', 'CL'), SYD: A('Sydney', 'סידני', 'AU'), MEL: A('Melbourne', 'מלבורן', 'AU'),
  AKL: A('Auckland', 'אוקלנד', 'NZ'),
};

// Airline designators → display name. Used to recognise flight numbers
// (e.g. "LY 315") without matching random two-letter words.
export const AIRLINES: Record<string, string> = {
  LY: 'EL AL', IZ: 'Arkia', '6H': 'Israir', FR: 'Ryanair', RK: 'Ryanair UK', U2: 'easyJet', EC: 'easyJet Europe',
  DS: 'easyJet Switzerland', W6: 'Wizz Air', W4: 'Wizz Air Malta', W9: 'Wizz Air UK', '5W': 'Wizz Air Abu Dhabi',
  TK: 'Turkish Airlines', PC: 'Pegasus', XQ: 'SunExpress', EK: 'Emirates', FZ: 'flydubai', EY: 'Etihad',
  QR: 'Qatar Airways', LH: 'Lufthansa', EW: 'Eurowings', '4Y': 'Discover Airlines', LX: 'SWISS', OS: 'Austrian',
  SN: 'Brussels Airlines', BA: 'British Airways', VS: 'Virgin Atlantic', AF: 'Air France', KL: 'KLM',
  HV: 'Transavia', TO: 'Transavia France', IB: 'Iberia', VY: 'Vueling', UX: 'Air Europa', TP: 'TAP Air Portugal',
  AZ: 'ITA Airways', A3: 'Aegean', OA: 'Olympic Air', CY: 'Cyprus Airways', SK: 'SAS', AY: 'Finnair',
  DY: 'Norwegian', D8: 'Norwegian', LO: 'LOT', OK: 'Czech Airlines', RO: 'TAROM', FB: 'Bulgaria Air',
  JU: 'Air Serbia', OU: 'Croatia Airlines', H4: 'HiSky', BT: 'airBaltic', FI: 'Icelandair', EI: 'Aer Lingus',
  MS: 'EgyptAir', RJ: 'Royal Jordanian', ET: 'Ethiopian Airlines', AT: 'Royal Air Maroc', GF: 'Gulf Air',
  WY: 'Oman Air', SV: 'Saudia', AI: 'Air India', '6E': 'IndiGo', TG: 'Thai Airways', VN: 'Vietnam Airlines',
  CX: 'Cathay Pacific', SQ: 'Singapore Airlines', NH: 'ANA', JL: 'Japan Airlines', KE: 'Korean Air',
  OZ: 'Asiana', CA: 'Air China', MU: 'China Eastern', HU: 'Hainan Airlines', DL: 'Delta', UA: 'United',
  AA: 'American Airlines', B6: 'JetBlue', AC: 'Air Canada', AM: 'Aeromexico', LA: 'LATAM', QF: 'Qantas',
  NZ: 'Air New Zealand', GE: 'Georgian Airways', A9: 'Georgian Airways', J2: 'Azerbaijan Airlines',
  BJ: 'Nouvelair', KM: 'KM Malta Airlines', V7: 'Volotea', LS: 'Jet2',
};

// ICAO-style prefixes some low-cost carriers print instead ("EZY1234").
export const AIRLINE_ICAO_PREFIX: Record<string, string> = {
  EZY: 'U2', EJU: 'EC', EZS: 'DS', WZZ: 'W6', WMT: 'W4', RYR: 'FR', ELY: 'LY', AIZ: 'IZ', ISR: '6H',
};

export function airportCity(code: string): AirportInfo | undefined {
  return AIRPORTS[code.toUpperCase()];
}

// Airport names as airlines print them in itinerary tables without codes
// ("TEL AVIV YAFO BEN GURION INTL", "ZURICH ZURICH AIRPORT"). Specific
// airport names first; a city name alone only identifies an airport when
// that city has exactly one airport in AIRPORTS.
const AIRPORT_ALIASES: Array<[string, string]> = [
  ['ben gurion', 'TLV'], ['בן גוריון', 'TLV'], ['ramon', 'ETM'], ['kloten', 'ZRH'],
  ['heathrow', 'LHR'], ['gatwick', 'LGW'], ['stansted', 'STN'], ['luton', 'LTN'], ['london city', 'LCY'],
  ['charles de gaulle', 'CDG'], ['roissy', 'CDG'], ['orly', 'ORY'], ['beauvais', 'BVA'],
  ['schiphol', 'AMS'], ['fiumicino', 'FCO'], ['leonardo da vinci', 'FCO'], ['ciampino', 'CIA'],
  ['malpensa', 'MXP'], ['linate', 'LIN'], ['orio al serio', 'BGY'], ['bergamo', 'BGY'],
  ['marco polo', 'VCE'], ['treviso', 'TSF'], ['barajas', 'MAD'], ['el prat', 'BCN'],
  ['zaventem', 'BRU'], ['charleroi', 'CRL'], ['schwechat', 'VIE'], ['sabiha', 'SAW'],
  ['suvarnabhumi', 'BKK'], ['don mueang', 'DMK'], ['narita', 'NRT'], ['haneda', 'HND'],
  ['eleftherios venizelos', 'ATH'], ['humberto delgado', 'LIS'], ['larnaca', 'LCA'],
];

const CITY_CODES = (() => {
  const byCity = new Map<string, string[]>();
  for (const [code, a] of Object.entries(AIRPORTS)) {
    for (const name of [a.city.toLowerCase(), a.he]) byCity.set(name, [...(byCity.get(name) ?? []), code]);
  }
  return [...byCity].filter(([, codes]) => codes.length === 1).map(([name, codes]) => [name, codes[0]] as [string, string]);
})();

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const NAME_RES: Array<[RegExp, string]> = [...AIRPORT_ALIASES, ...CITY_CODES]
  .sort((a, b) => b[0].length - a[0].length)
  .map(([name, code]) => [new RegExp(`(?:^|[^A-Za-z֐-׿])${escapeRe(name)}(?![A-Za-z֐-׿])`, 'i'), code]);

// IATA code of an airport written by name, or undefined.
export function airportCodeFromName(text: string): string | undefined {
  for (const [re, code] of NAME_RES) if (re.test(text)) return code;
  return undefined;
}

// ---------- Providers ----------

export interface ProviderInfo {
  name: string;
  detect: RegExp;
  kind?: 'hotel' | 'flight' | 'car_rental' | 'activity' | 'restaurant' | 'train' | 'bus' | 'ferry' | 'transfer' | 'insurance' | 'ota';
}

// Booking sites, airlines and suppliers. `kind` biases classification; OTAs
// (Expedia etc.) sell several kinds, so they don't.
export const PROVIDERS: ProviderInfo[] = [
  { name: 'Booking.com', detect: /booking\.com/i, kind: 'hotel' },
  { name: 'Airbnb', detect: /\bairbnb\b/i, kind: 'hotel' },
  { name: 'Hotels.com', detect: /hotels\.com/i, kind: 'hotel' },
  { name: 'Agoda', detect: /\bagoda\b/i, kind: 'hotel' },
  { name: 'Vrbo', detect: /\bvrbo\b/i, kind: 'hotel' },
  { name: 'Seekda', detect: /\bseekda\b/i, kind: 'hotel' },
  { name: 'Expedia', detect: /\bexpedia\b/i, kind: 'ota' },
  { name: 'Trip.com', detect: /trip\.com/i, kind: 'ota' },
  { name: 'eDreams', detect: /\bedreams\b/i, kind: 'ota' },
  { name: 'Kiwi.com', detect: /kiwi\.com/i, kind: 'flight' },
  { name: 'EL AL', detect: /\bel ?al\b|אל[- ]על/i, kind: 'flight' },
  { name: 'Arkia', detect: /\barkia\b|ארקיע/i, kind: 'flight' },
  { name: 'Israir', detect: /\bisrair\b|ישראייר/i, kind: 'flight' },
  { name: 'Lufthansa', detect: /\blufthansa\b/i, kind: 'flight' },
  { name: 'British Airways', detect: /british airways/i, kind: 'flight' },
  { name: 'Ryanair', detect: /\bryanair\b/i, kind: 'flight' },
  { name: 'easyJet', detect: /\beasyjet\b/i, kind: 'flight' },
  { name: 'Wizz Air', detect: /\bwizz ?air\b|\bwizzair\b/i, kind: 'flight' },
  { name: 'Turkish Airlines', detect: /turkish airlines|\bthy\b/i, kind: 'flight' },
  { name: 'Emirates', detect: /\bemirates\b/i, kind: 'flight' },
  { name: 'Aegean', detect: /\baegean\b/i, kind: 'flight' },
  { name: 'Sixt', detect: /\bsixt\b|שלמה סיקסט/i, kind: 'car_rental' },
  { name: 'Hertz', detect: /\bhertz\b/i, kind: 'car_rental' },
  { name: 'Avis', detect: /\bavis\b/i, kind: 'car_rental' },
  { name: 'Europcar', detect: /\beuropcar\b/i, kind: 'car_rental' },
  { name: 'Budget', detect: /\bbudget (?:rent|car)/i, kind: 'car_rental' },
  { name: 'Enterprise', detect: /\benterprise rent/i, kind: 'car_rental' },
  { name: 'Rentalcars.com', detect: /rentalcars\.com/i, kind: 'car_rental' },
  { name: 'Discover Cars', detect: /discover ?cars/i, kind: 'car_rental' },
  { name: 'Eldan', detect: /\beldan\b|אלדן/i, kind: 'car_rental' },
  { name: 'GetYourGuide', detect: /get ?your ?guide/i, kind: 'activity' },
  { name: 'Viator', detect: /\bviator\b/i, kind: 'activity' },
  { name: 'Tiqets', detect: /\btiqets\b/i, kind: 'activity' },
  { name: 'Klook', detect: /\bklook\b/i, kind: 'activity' },
  { name: 'Ticketmaster', detect: /ticketmaster/i, kind: 'activity' },
  { name: 'Eventim', detect: /\beventim\b/i, kind: 'activity' },
  { name: 'OpenTable', detect: /\bopentable\b/i, kind: 'restaurant' },
  { name: 'TheFork', detect: /\bthe ?fork\b|lafourchette/i, kind: 'restaurant' },
  { name: 'Resy', detect: /\bresy\b/i, kind: 'restaurant' },
  { name: 'Tabit', detect: /\btabit\b|טאביט/i, kind: 'restaurant' },
  { name: 'Ontopo', detect: /\bontopo\b|אונטופו/i, kind: 'restaurant' },
  { name: 'Trenitalia', detect: /\btrenitalia\b/i, kind: 'train' },
  { name: 'Italo', detect: /\bitalo\b|italotreno/i, kind: 'train' },
  { name: 'SNCF', detect: /\bsncf\b|ouigo|\btgv\b/i, kind: 'train' },
  { name: 'Deutsche Bahn', detect: /deutsche bahn|\bbahn\.de\b|\bICE \d/i, kind: 'train' },
  { name: 'Eurostar', detect: /\beurostar\b/i, kind: 'train' },
  { name: 'Renfe', detect: /\brenfe\b/i, kind: 'train' },
  { name: 'Trainline', detect: /\btrainline\b/i, kind: 'train' },
  { name: 'FlixBus', detect: /\bflix ?bus\b/i, kind: 'bus' },
  { name: 'Blue Star Ferries', detect: /blue star ferries/i, kind: 'ferry' },
  { name: 'Ferryhopper', detect: /ferryhopper/i, kind: 'ferry' },
  { name: 'Direct Ferries', detect: /direct ?ferries/i, kind: 'ferry' },
  { name: 'Welcome Pickups', detect: /welcome ?pickups/i, kind: 'transfer' },
  { name: 'Suntransfers', detect: /suntransfers/i, kind: 'transfer' },
  { name: 'PassportCard', detect: /passportcard|פספורטכארד/i, kind: 'insurance' },
  { name: 'Harel', detect: /\bharel\b|הראל/i, kind: 'insurance' },
  { name: 'Phoenix', detect: /הפניקס|\bphoenix insurance/i, kind: 'insurance' },
  { name: 'Migdal', detect: /מגדל ביטוח|\bmigdal\b/i, kind: 'insurance' },
  { name: 'Clal', detect: /כלל ביטוח|\bclal\b/i, kind: 'insurance' },
  { name: 'Menora', detect: /מנורה|\bmenora\b/i, kind: 'insurance' },
  { name: 'AIG', detect: /\baig\b/i, kind: 'insurance' },
  { name: 'Allianz', detect: /\ballianz\b/i, kind: 'insurance' },
  { name: 'World Nomads', detect: /world ?nomads/i, kind: 'insurance' },
];

export function detectProviders(text: string): ProviderInfo[] {
  return PROVIDERS.filter(p => p.detect.test(text));
}
