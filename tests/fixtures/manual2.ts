// Fictional confirmations from the second round of manual testing
// (invented providers, references and addresses).

export const SKI_LESSON = `From: Alpine Snow School <reservations@example.com>
Subject: Private ski lesson confirmation SS-270121

Dear Test Guest,
Your private ski lesson is confirmed.
Booking reference: SS-270121
Date: 21 Jan 2027
Start: 09:00
Finish: 12:00
Participants: 2 adults
Meeting point: Example ski school office, Ischgl, Austria
Lesson total: EUR 240.00
Prepayment: EUR 80.00
Balance due: EUR 160.00
Equipment rental is not included.
Cancellation: free until 48 hours before the lesson.
Kind regards,
Alpine Snow School`;

export const TRAIN = `From: Swiss Example Rail <reservations@example.com>
Subject: Train ticket confirmation TR-270128

Dear Test Guest,
Your rail tickets are confirmed.
Booking reference: TR-270128
Travel date: 28 January 2027
From: Zürich HB
To: Zürich Flughafen
Departure: 10:02
Arrival: 10:14
Train: IC 999
Class: 1st class
Passengers: 2 adults
Total paid: CHF 32.00
Tickets are non-refundable.
Kind regards,
Swiss Example Rail`;

export const RESTAURANT_UPDATE = `From: Alpine Table Zürich <reservations@example.com>
Subject: Updated reservation – AT-270126

Dear Test Guest,
Your existing reservation has been changed.
Reservation ID: AT-270126
Date: Tuesday, 26 January 2027
Previous time: 19:30
New confirmed time: 20:30
Guests: 2 adults
Address: Example Street 12, Zürich, Switzerland
No deposit or prepayment required.
This confirmation replaces the previous confirmation.
Kind regards,
Alpine Table Zürich`;

// The original reservation the update refers to.
export const RESTAURANT_ORIGINAL = `From: Alpine Table Zürich <reservations@example.com>
Subject: Reservation confirmed – AT-270126

Dear Test Guest,
Your table is reserved.
Reservation ID: AT-270126
Date: Tuesday, 26 January 2027
Time: 19:30
Guests: 2 adults
Address: Example Street 12, Zürich, Switzerland
No deposit or prepayment required.
Kind regards,
Alpine Table Zürich`;

// The three flows that already worked (re-created, fictional).
export const RESTAURANT_PLAIN = `From: Bistro Example <bookings@example.com>
Subject: Your reservation at Bistro Example is confirmed

Dear Test Guest,
Your table at Bistro Example is confirmed.
Reservation number: BX-552190
Date: 22 January 2027
Time: 19:00
Party size: 2 people
Address: Dorfstrasse 5, Ischgl, Austria
No prepayment required.
See you soon,
Bistro Example`;

export const RESTAURANT_DEPOSIT = `From: Chalet Grill <reservations@example.com>
Subject: Reservation confirmation CG-88213

Dear Test Guest,
Thank you for your reservation at Chalet Grill.
Reservation number: CG-88213
Date: 24 January 2027
Time: 20:00
Guests: 4
Address: Bergweg 2, Ischgl, Austria
Set menu total: EUR 320.00
Deposit paid: EUR 100.00
Balance due on the evening: EUR 220.00
Kind regards,
Chalet Grill`;

export const MUSEUM_TOUR = `From: City Museum Tours <tickets@example.com>
Subject: Booking confirmed: Guided tour of the Kunsthaus

Dear Test Guest,
Your guided museum tour is booked.
Booking reference: MT-40417
Tour: Guided tour of the Kunsthaus
Date: 27 January 2027
Time: 14:00
Duration: 2 hours
Tickets: 2 adults
Meeting point: Main entrance, Heimplatz 1, Zürich
Total paid: CHF 64.00
Kind regards,
City Museum Tours`;
