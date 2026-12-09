// Regenerates the SYNTHETIC PDF / image fixtures in this folder (all names,
// codes and addresses are invented). Not part of the test run.
//   Requires: Google Chrome + puppeteer-core (not a project dependency):
//   npm i --no-save puppeteer-core && node tests/fixtures/files/generate.cjs
/* eslint-disable */
const fs = require('node:fs');
const path = require('node:path');
const puppeteer = require('puppeteer-core');

const OUT = __dirname;
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';

const CSS = `
  body { font-family: Arial, Helvetica, sans-serif; color: #1f2937; margin: 32px; }
  .brand { font-size: 22px; font-weight: bold; color: #1d4ed8; }
  h1 { font-size: 18px; margin: 8px 0 16px; }
  table { border-collapse: collapse; margin: 8px 0 16px; }
  td { padding: 5px 28px 5px 0; vertical-align: top; font-size: 14px; }
  td.l { color: #6b7280; }
  p { font-size: 14px; margin: 6px 0; }
  .hdr p { font-size: 12px; color: #4b5563; margin: 2px 0; }
  .card { border: 1px solid #e5e7eb; border-radius: 14px; padding: 18px; margin: 12px 0; }
  .page { page-break-after: always; }
`;
const rows = r => `<table>${r.map(([l, v]) => `<tr><td class="l">${l}</td><td>${v}</td></tr>`).join('')}</table>`;
const doc = (body, dir = 'ltr') => `<!doctype html><html dir="${dir}"><head><meta charset="utf-8"><style>${CSS}</style></head><body>${body}</body></html>`;

const FLIGHT = doc(`
  <div class="brand">Example Air</div>
  <h1>Booking confirmation</h1>
  <p>Dear Passenger, thank you for flying with Example Air.</p>
  ${rows([['Booking reference', 'QX7P2L'], ['Passenger', 'TEST/ALEX MR']])}
  <p><b>Outbound flight</b></p>
  <p>Flight EX 315</p>
  <p>Tel Aviv (TLV) → London Heathrow (LHR)</p>
  ${rows([['Departure:', 'Wed, 10 Mar 2027 08:15 Terminal 3'], ['Arrival:', 'Wed, 10 Mar 2027 11:55 Terminal 4']])}
  <p>Baggage: 1 x 23kg checked bag</p>
  ${rows([['Total price:', 'USD 612.30'], ['Amount paid:', 'USD 612.30']])}
`);

const HOTEL_EN = `
  <div class="hdr"><p>From: Hotel Sample Riverside &lt;reservations@example.com&gt;</p><p>Subject: Your booking is confirmed - 4123.556.789</p></div>
  <div class="brand">Hotel Sample Riverside</div>
  <p>Thanks, Alex! Your booking in Hotel Sample Riverside is confirmed.</p>
  ${rows([['Confirmation number:', '4123.556.789'], ['Check-in', 'Monday, 10 March 2027 (from 15:00)'], ['Check-out', 'Wednesday, 17 March 2027 (until 11:00)'],
    ['Address:', '12 Example Street, London, W1 0AA, United Kingdom'], ['Room:', 'Double Room with City View'], ['Guests:', '2 adults']])}
  <p>7 nights</p>
  <p>Total price € 1,540.00</p>
  <p>You'll pay when you stay at Hotel Sample Riverside.</p>
  <p>Cancellation policy: Free cancellation until 8 March 2027 23:59</p>`;

const RESTAURANT = `
  <div class="hdr"><p>From: Trattoria Esempio &lt;bookings@example.com&gt;</p><p>Subject: Reservation confirmed</p></div>
  <div class="brand">Trattoria Esempio</div>
  <p>You're all set at Trattoria Esempio!</p>
  <p>Reservation confirmed for 4 people</p>
  ${rows([['Date:', 'Friday, March 12, 2027'], ['Time:', '8:30 PM'], ['Address:', 'Via Esempio 5, Rome'], ['Confirmation #:', '210045']])}`;

const MULTI = doc(`<div class="page">${HOTEL_EN}</div><div>${RESTAURANT}</div>`);

const HOTEL_HE = doc(`
  <div class="brand">מלון הדגמה ים המלח</div>
  <h1>אישור הזמנה</h1>
  ${rows([['שם המלון:', 'מלון הדגמה ים המלח'], ['מספר אישור:', '77812'], ["צ'ק אין:", '14/04/2027'], ["צ'ק אאוט:", '16/04/2027'], ['אורחים:', '2 מבוגרים']])}
  <p>2 לילות</p>
  <div style="page-break-before: always"></div>
  <p><b>פרטי תשלום</b></p>
  ${rows([['סה"כ:', '2,480 ש"ח'], ['מקדמה ששולמה:', '500 ש"ח'], ['יתרה לתשלום במלון:', '1,980 ש"ח']])}
`, 'rtl');

const AMENDED = doc(`
  <div class="hdr"><p>From: Alpine Table Zürich &lt;reservations@example.com&gt;</p><p>Subject: Updated reservation AT-270126</p></div>
  <div class="brand">Alpine Table Zürich</div>
  <p>Your reservation has been updated.</p>
  ${rows([['Reservation number:', 'AT-270126'], ['Date:', '26 January 2027'], ['Previous time:', '19:30'], ['New confirmed time:', '20:30'],
    ['Guests:', '2 adults'], ['Address:', 'Example Street 12, Zürich, Switzerland']])}
  <p>This confirmation replaces the previous confirmation.</p>
`);

// Phone-sized screenshots.
// Activity voucher whose name is only the big heading (no "Activity:" label).
const ACTIVITY_HEADING = doc(`
  <div class="brand">Example Cooking Studio</div>
  <h1 style="font-size:26px">Pasta Making Workshop</h1>
  ${rows([['Order number:', 'PW-2203'], ['Date:', 'Friday, 2 April 2027'], ['Start:', '17:00'], ['End:', '20:00'], ['Guests:', '2 adults'], ['Meeting point:', 'Via Esempio 5, Rome, Italy'], ['Total:', 'EUR 150.00']])}
  <p>Aprons and ingredients are included.</p>
`);

const SHOT_RESTAURANT = doc(`<div class="card">${RESTAURANT.replace(/<div class="hdr">[\s\S]*?<\/div>/, '')}</div>`);
const SHOT_FLIGHT = doc(`<div class="card">
  <div class="brand">Example Air</div><h1>Your trip is booked</h1>
  <p>Booking reference: KP4M2Z</p>
  <p>Flight EX 712</p><p>Tel Aviv (TLV) → Athens (ATH)</p>
  <p>Departure: 22 May 2027 06:40</p><p>Arrival: 22 May 2027 09:05</p>
  <p>Passengers: 2 adults</p><p>Total price: EUR 388.00</p></div>`);
const SHOT_HOTEL_HE = doc(`<div class="card">
  <div class="brand">מלון הדגמה הכרמל</div>
  <p>אישור הזמנה</p><p>שם המלון: מלון הדגמה הכרמל</p><p>מספר אישור: 55120</p>
  <p>צ'ק אין: 03/06/2027</p><p>צ'ק אאוט: 05/06/2027</p><p>אורחים: 2 מבוגרים</p><p>סה"כ: 1,760 ש"ח</p></div>`, 'rtl');

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--font-render-hinting=none'] });
  const page = await browser.newPage();
  const pdf = async (name, html) => { await page.setContent(html); await page.pdf({ path: path.join(OUT, name), format: 'A4', printBackground: true }); };
  const shot = async (name, html, type = 'png') => {
    await page.setViewport({ width: 390, height: 640, deviceScaleFactor: 2 });
    await page.setContent(html);
    const el = await page.$('.card');
    return el.screenshot({ path: name ? path.join(OUT, name) : undefined, type, ...(type === 'jpeg' ? { quality: 90 } : {}) });
  };
  await pdf('flight-confirmation.pdf', FLIGHT);
  await pdf('two-bookings.pdf', MULTI);
  await pdf('hotel-hebrew-2-pages.pdf', HOTEL_HE);
  await pdf('restaurant-amended.pdf', AMENDED);
  await pdf('activity-heading.pdf', ACTIVITY_HEADING);
  await shot('restaurant-screenshot.png', SHOT_RESTAURANT);
  await shot('flight-screenshot.png', SHOT_FLIGHT);
  await shot('hotel-hebrew.png', SHOT_HOTEL_HE);

  // Derived images: rotated, low quality, and an image-only ("scanned") PDF.
  const png = fs.readFileSync(path.join(OUT, 'restaurant-screenshot.png')).toString('base64');
  await page.setViewport({ width: 1000, height: 1000 });
  await page.setContent('<canvas id="c"></canvas>');
  const derived = await page.evaluate(async b64 => {
    const img = new Image(); img.src = `data:image/png;base64,${b64}`; await img.decode();
    const c = document.getElementById('c'); const x = c.getContext('2d');
    c.width = img.height; c.height = img.width;
    x.translate(c.width / 2, c.height / 2); x.rotate(Math.PI / 2); x.drawImage(img, -img.width / 2, -img.height / 2);
    const rotated = c.toDataURL('image/jpeg', 0.9);
    c.width = Math.round(img.width * 0.6); c.height = Math.round(img.height * 0.6);
    x.setTransform(1, 0, 0, 1, 0, 0); x.filter = 'blur(0.6px) contrast(0.8) brightness(1.08)';
    x.drawImage(img, 0, 0, c.width, c.height);
    const low = c.toDataURL('image/jpeg', 0.45);
    return { rotated, low };
  }, png);
  fs.writeFileSync(path.join(OUT, 'restaurant-rotated.jpg'), Buffer.from(derived.rotated.split(',')[1], 'base64'));
  fs.writeFileSync(path.join(OUT, 'restaurant-low-quality.jpg'), Buffer.from(derived.low.split(',')[1], 'base64'));
  const hotelShot = Buffer.from(await shot(null, doc(`<div class="card">${HOTEL_EN.replace(/<div class="hdr">[\s\S]*?<\/div>/, '')}</div>`))).toString('base64');
  await page.setViewport({ width: 800, height: 1100 });
  await pdf('hotel-scanned.pdf', `<!doctype html><html><body style="margin:0"><img src="data:image/png;base64,${hotelShot}" style="width:100%"></body></html>`);
  await browser.close();

  // Broken / unsupported inputs.
  fs.writeFileSync(path.join(OUT, 'corrupted.pdf'), '%PDF-1.7\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n%%garbage-truncated');
  fs.writeFileSync(path.join(OUT, 'html-renamed.pdf'), '<!doctype html><html><body><script>alert(1)</script>Not a PDF</body></html>');
  fs.writeFileSync(path.join(OUT, 'text-renamed.png'), 'This is plain text pretending to be an image.\n'.repeat(5));
  // Password-protected: a standard security handler dictionary whose
  // password check fails for the empty password.
  const hex = n => Buffer.alloc(32, n).toString('hex');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>',
    `<< /Filter /Standard /V 1 /R 2 /O <${hex(0x41)}> /U <${hex(0x42)}> /P -44 >>`,
  ];
  let body = '%PDF-1.4\n'; const offs = [];
  objs.forEach((o, i) => { offs.push(body.length); body += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = body.length;
  body += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  body += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Encrypt 4 0 R /ID [<${'ab'.repeat(16)}> <${'ab'.repeat(16)}>] >>\nstartxref\n${xref}\n%%EOF\n`;
  fs.writeFileSync(path.join(OUT, 'password-protected.pdf'), body);
  console.log('fixtures written to', OUT);
})();
