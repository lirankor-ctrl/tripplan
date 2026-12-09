// ANONYMIZED regression fixtures: booking confirmations as they arrive when
// copied from Gmail (Hebrew interface) — Gmail UI lines, Gmail's own summary
// card above the sender, tab-separated table cells, HTML image placeholders
// and long legal notices. The layouts reproduce three real confirmations
// (a SIXT car rental, a hotel via the Seekda booking engine, an EL AL
// e-ticket receipt) but every name, booking reference, ticket and document
// number, loyalty number, address, phone number and e-mail is invented.
// Amounts and dates are kept because the tests assert the arithmetic.

const GMAIL_TOP = (counter: string, subject: string) => `לא נבחר אף פריט

דילוג לתוכן
שימוש ב-Gmail עם קוראי מסך
label:נסיעות-סקי
${counter}
${subject}
נסיעות/סקי`;

export const GMAIL_SIXT = `${GMAIL_TOP('2 מתוך 60', 'Your booking at Zurich Airport (Kloten) is confirmed: #5550001234')}


SIXT <booking@sixt.example>
12:49 ‎(לפני 3 שעות)‎
אני

נראה שההודעה הזו היא באנגלית
SIXT\t
Manage booking
   |   \t
‌5550001234
Confirmation-Banner
Your booking is confirmed!
We look forward to seeing you, Dana.
Your itinerary
Pickup on Jan 19, 2027 at 12:00 pm
Zurich Airport (Kloten) - Car Rental Center, level 1
See directions
Return on Jan 26, 2027 at 10:00 am
Zurich Airport (Kloten) - Parking 3, 2st Floor, Zürich, Switzerland 8060
See map
View or modify booking
Your booked category is Premium Elite SUV
Volvo XC60, BMW X3, Mercedes-Benz GLC or similar
Automatic_icon\tAutomatic
 \t
airline-reclainer-icon\t5
 \t
luggage-icon\t5

car-img
Your car is fully protected
Enjoy your trip! You have 100% coverage for damages, theft, and more.
View protection details
Fuel policy
Return the car with the same fuel level as when you picked it up. If the fuel level is lower, we’ll refill it for you.
Return at any fuel level
Skip the gas stop. Pay one fixed price, no refueling needed.
Add prepaid fuel
Driving outside Switzerland?
Add cross-border driving to keep your rental protection valid abroad.
Cross borders, stay covered
More countries, more freedom. Have full peace of mind that your protection is valid.
Add cross-border driving
Additional driver policy
Additional drivers must present a valid driver’s license at pickup.
Additional driver
Add driver
Payment details
Rental charges
Rental (7 days)\tCHF 821.56
All Inclusive Protection\tCHF 237.29
No deductible
24/7 Breakdown assistance\tIncluded
Third party insurance\tIncluded
GPS and Android Auto / Apple CarPlay\tIncluded
Unlimited kilometers\tIncluded


Fees and taxes
Registration Fee / Road Tax\tCHF 37.99
Premium Location Fee\tCHF 226.80
Tires suitable for winter\tCHF 37.23


Total (incl. tax)\tCHF 1’360.87
Final price may vary based on add-ons selected at pickup.


Refundable deposit hold
At pickup, a CHF 500 deposit is held on your card. This is not a charge and will be released within a few days once you return your car.
info-icon\t
Free cancellation until Jan 19, 2027
You can modify or cancel your booking for free before pickup.
Modify booking
What you need to bring at pickup
driver-license-icon\t
Driver's license
Each driver must bring their valid, physical license.
Good to know
Toll-icon\t
Tolls and traffic fines
Any tolls, traffic fines, or parking violations during your rental period will be emailed to you. Admin fees may apply.
mobile_frame
SIXT is better on the app
...

[ההודעה נחתכה]  הצגת ההודעה כולה
מציג את image0.png.
`;

export const GMAIL_SEEKDA_HOTEL = `${GMAIL_TOP('3 מתוך 60', 'ALPENGLOW ARTHOTEL Adults Only - Booking Confirmation - TST4K2Q9Z7HB')}
‫19 בינו׳ 2027 עד 25 בינו׳ 2027
ALPENGLOW ARTHOTEL Adults Only

אין אירועים בתאריך הזה
על סמך האימייל הזה
המידע נכון?

ALPENGLOW ARTHOTEL Adults Only <no-reply@seekda.example>
קבצים מצורפים
יום א׳, 6 בדצמ׳, 13:34 ‎(לפני יומיים (2))‎
אני

נראה שההודעה הזו היא באנגלית

Booking Confirmation
Dear Dana Example,

Your booking TST4K2Q9Z7HB has been confirmed. Please find all details below.

Yours sincerely,
ALPENGLOW ARTHOTEL Adults Only

Download as PDF

Booking Summary
Booking ID\tTST4K2Q9Z7HB
Check-In\t1/19/27
Check-Out\t1/25/27
Nights\t6 nights
Total Rooms\t1
Guests\t2 adults
Name\tMs. Dana Example
Address\t1 Example Street, 1234567 Testville, Israel
Email\tguest@example.test
Phone\t+972 0500000000
Creation date\t12/6/26, 12:34:55 PM CET

Pricing Details
Panorama Suite\tEUR 11160.00
Total Price\tEUR 11160.00
Additional fees to be paid onsite
Visitor's Tax
4.00 EUR per person per night
EUR 48.00


Payment information
Online Payment
Prepayment for hotel\tEUR 10044.00
To be paid on site\tEUR 1116.00
Credit Card\tmastercard
Card Number\tSecurely stored


Panorama Suite
Type: Suite , non-smoking
room-teaser
Panorama Suite: 100 square meters of luxury

The suites provide a luxurious retreat with refined décor and every conceivable comfort, an open-plan living room with its own dining area, and wide panoramic windows with a view of the slopes.

Room amenities

Panoramic view onto piste and Alps
Walk-in wardrobe
Spacious balcony
Beds\t1 x (Double)
Amenities
Mountain view, Balcony/terrace, Premium movie channels, High speed Internet connection, Mini bar, Bathtub, Shower, Hairdryer, Safe

Rates / Meal plan
Breakfast - Breakfast
Breakfast buffet with a large selection of high-quality (organic) products.

INCLUDED IN THE PRICE

Breakfast buffet
Welcome drink
WIFI
car parking (open parking area)
SPA & RELAX INCLUSIVE
Infinity pool with glass front
Sauna
1/19/27
EUR 1860.00
1/20/27
EUR 1860.00
1/21/27
EUR 1860.00
1/22/27
EUR 1860.00
1/23/27
EUR 1860.00
1/24/27
EUR 1860.00
Cancellation policy
The following cancellation charges apply.

Cancellation from\tPenalty Description\tAmount
12/6/26, 12:34:55 PM CET\t
within 90 days before arrival 40 %

*Processing your Cancellation
For every booking, transaction fees are incurred by the payment service providers, which we unfortunately have to pass on to you in the event of a cancellation. This fee amounts to 5% of the amount paid by card and applies even to free cancellations up to 90 days before arrival.

EUR 4464.00
12/19/26, 11:59:00 PM CET\t
within 30 days before arrival 70 %

EUR 7812.00
1/11/27, 11:59:00 PM CET\t
within 7 days before arrival 90 %

EUR 10044.00

Pets Policy

Check in / Check out
Check in: 15:00 - Check out: 11:00

Check in
On the day of arrival, the rooms are available from 3 p.m.

Cancellation
You need to cancel your reservation? By clicking the following link you can manage your booking: Manage Your Booking

Booking ID: TST4K2Q9Z7HB

Map and Travel Instructions
ALPENGLOW ARTHOTEL Adults Only
Testbahnweg 9
6561 Ischgl, Tirol, Austria
+43 5555 0100
info@alpenglow.example
https://www.alpenglow.example/

Transportation
Closest airport Innsbruck (INN) ca. 100 km

hotel-teaser\t
The first art hotel in the Alps! Corridors and rooms are transformed into a gallery of contemporary art.
 2קבצים מצורפים
  •  נסרק על ידי Gmail
מציג את image0.png.
`;

export const GMAIL_ELAL = `${GMAIL_TOP('5 מתוך 60', 'EXAMPLE/DANA: Your EL AL Booking Confirmation')}
‫TEL AVIV YAFO אל ZURICH
‫יום ג׳, 19 בינו׳ • 8:30 - 12:00
TLV
8:30
4 שע׳ 30 דק׳
ZRH
12:00
אישור
ZXQWPA
EL AL
LY347
‫ZURICH אל TEL AVIV YAFO
‫יום ה׳, 28 בינו׳ • 13:40 - 18:35
על סמך 2 אימיילים
המידע נכון?

ELAL Israel Airlines LTD <noreply@elal-ticketing.example>
קבצים מצורפים
יום א׳, 6 בדצמ׳, 13:29 ‎(לפני יומיים (2))‎
אני


EXAMPLE/DANA: YOUR EL AL BOOKING CONFIRMATION


Passenger : Example Dana Ms (ADT)
LY Booking code : ZXQWPA
Ticket number : 1140000000001
Issuing office:
INTERNET BOOKING, ELAL ISRAEL AIRLINES, HEAD OFFICE, BEN-GURION, LOD ISRAEL
Telephone:972 3 0000000
Date:06Dec2026
TICKET RECEIPT


To manage your booking please click here

 אפשר לנהל ולערוך את ההזמנה שלך כאן

From\t\tTo\t\tFlight\t\tDeparture\t\tArrival\t\tLast check-in\t
TEL AVIV YAFO BEN GURION INTL
Terminal: 3\t\tZURICH ZURICH AIRPORT\t\tLY347\t\t08:30
19Jan2027\t\t12:00
19Jan2027\t\t----\t
Class :
Business Classic (D)\tOperated by :
EL AL\t
Seat :
04H*
Marketed by :
EL AL
NVB :
19Jan2027 (2)
Baggage:
2PC (4)
Booking status:
OK (1)
NVA:
19Jan2027 (3)
Fare basis:
DC2PR
Frequent flyer number:
000001
Duration:
04:30
Special Service Request:\t
LYPV - EL AL PROTECT VCHR - CONFIRMED
ZURICH ZURICH AIRPORT\t\tTEL AVIV YAFO BEN GURION INTL
Terminal: 3\t\tLY348\t\t13:40
28Jan2027\t\t18:35
28Jan2027\t\t----\t
Class :
Business Classic (Z)\tOperated by :
EL AL\t
Seat :
03H*
Marketed by :
EL AL
NVB :
28Jan2027 (2)
Baggage:
2PC (4)
Booking status:
OK (1)
NVA:
28Jan2027 (3)
Fare basis:
ZC2PR
Frequent flyer number:
000001
Duration:
03:55
Special Service Request:\t
LYPV - EL AL PROTECT VCHR - CONFIRMED
(1) OK = Confirmed (2) NVB = Not valid before (3) NVA = Not valid after (4) Each passenger can check in a specific amount of baggage at no extra cost as indicated above in the column baggage.

TICKET REMARKS
For the terms and conditions of the ticket in English, including cancellation and change policies, please click on this link



PAYMENT DETAILS
FARE DETAILS
Fare Calculation: TLV LY ZRH Q60.00 810.00LY TLV Q60.00 685.00NUC1615.00END ROE1.00
Form of payment: EXTCP
Form of payment: EXTCC
Endorsements: /C1-2 FARE RESTRICTIONS APPLY
total cost for passenger: 66567 matmid points + usd1252.60
Fare:\t \tUSD 1615.00
Taxes/Fees/Charges:\t \tUSD 8.00AP
USD 37.68IL
USD 35.70CH
Total Amount:\t \tUSD 1696.38


קיימות מגבלות להטסת חומרים מסוכנים ובפרט סוללות מסוג ליתיום.

There are limitations for carriage of hazardous materials,especially lithium batteries. It is mandatory to check the terms of carrying them on board on the EL AL website.

ELECTRONIC MISCELLANEOUS DOCUMENT (EMD)
Document Number : 114 0000000002\tBooking code : ZXQWPA
In connection with : 114 0000000001\tDate : 06Dec2026
Coupon\tService\tDate\t\t

1\tEl Al Protect Vchr\t28JAN2027\t\t
From : ZURICH ZURICH AIRPORT\tTo : TEL AVIV YAFO BEN GURION INTL\tFlight : LY348
Non-refundable



PAYMENT DETAILS\tFARE DETAILS
 \t
Fare Calculation: ZRH LY TLV50.00USD50.00END
Form of payment: EXT
Fare:\tUSD 50.00
Total Amount:\tUSD 50.00


LEGAL AND PASSENGER NOTICES

Ticket
Important notice to passengers traveling to/from U.S

Advice to International Passengers on Limitations of Liability: Passengers embarking upon a journey involving an ultimate destination or a stop in a country other than the country of departure are advised that the provisions of an international treaty (the Warsaw Convention, the 1999 Montreal Convention, or other treaty) may be applicable to their entire journey.

Privacy notice

 Data protection notice: Your personal data will be processed in accordance with the applicable carriers privacy policy and, if your booking is made via a Travel Agent with its privacy policy.

As part of our compliance with new European regulations, we inform our customers that starting October 12, 2025, the Entry/Exit System (EES) will be gradually implemented at the borders of EU member states.

This system is designed to enhance border management by digitally recording entry and exit data of non-EU nationals, including biometric data (fingerprints and facial image), passport details, travel dates and locations.

ELECTRONIC MISCELLANEOUS DOCUMENT (EMD)
Privacy notice: Data protection notice: Your personal data will be processed in accordance with the applicable carriers privacy policy and, if your booking is made via a Travel Agent with its privacy policy.

To view EL AL's terms of contract, please click on this link

 קובץ מצורף אחד
  •  נסרק על ידי Gmail
מציג את image0.png.
`;
