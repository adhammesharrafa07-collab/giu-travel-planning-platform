// Creates a complete, realistic dataset for manual or browser UI testing through the public API:
// an airline + moderator, flights (one-way, return, a tiny cabin, a soon-departing flight), a hotel + moderator
// with rooms, a traveler with a CONFIRMED flight booking and a CONFIRMED hotel reservation (real Stripe test
// PaymentIntents, confirmed by a signed webhook replay), a published post and a public itinerary.
// Writes the ids and test credentials to UI_STATE (a JSON file outside the repository).
// Refuses to run unless MONGODB_URI names an isolated database (audit / test / e2e).
import { createHmac, randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';

if (!/audit|test|e2e/i.test(new URL(process.env.MONGODB_URI ?? 'mongodb://x/none').pathname)) throw new Error('ui-fixture writes test data: use an isolated database');
const stripeKey = process.env.STRIPE_SECRET_KEY ?? '';
if (!/^(sk|rk)_test_/.test(stripeKey)) throw new Error('Stripe TEST key required');
const API = (process.env.E2E_API ?? 'http://localhost:3001') + '/api';
const run = randomUUID().slice(0, 6);
const password = 'Ui' + run + '7q';
const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

class Client {
  constructor() { this.cookies = new Map(); }
  async call(method, path, body) {
    const headers = {};
    if (this.cookies.size) headers.cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(API + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    for (const c of res.headers.getSetCookie?.() ?? []) { const [pair] = c.split(';'); const i = pair.indexOf('='); this.cookies.set(pair.slice(0, i), pair.slice(i + 1)); }
    const data = (res.headers.get('content-type') ?? '').includes('json') ? await res.json() : await res.text();
    if (res.status >= 400) throw new Error(`${method} ${path} -> ${res.status} ${JSON.stringify(data).slice(0, 300)}`);
    return data;
  }
}
const stripe = async (path, body) => (await fetch('https://api.stripe.com' + path, { method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + stripeKey, 'Content-Type': 'application/x-www-form-urlencoded' }, body: body ? new URLSearchParams(body) : undefined })).json();
async function payAndConfirm(client, bookingId, bookingType) {
  await client.call('POST', `/bookings/${bookingType}/${bookingId}/accept-policies`);
  const pay = await client.call('POST', '/payments', { bookingId, bookingType });
  const intentId = pay.clientSecret.split('_secret_')[0];
  await stripe(`/v1/payment_intents/${intentId}/confirm`, { payment_method: 'pm_card_visa', return_url: 'http://localhost:3000/' });
  const intent = await stripe('/v1/payment_intents/' + intentId);
  if (intent.livemode || intent.status !== 'succeeded') throw new Error('Stripe test payment did not succeed');
  const payload = JSON.stringify({ id: 'evt_ui_' + randomUUID().replace(/-/g, ''), object: 'event', livemode: false, type: 'payment_intent.succeeded', data: { object: intent } });
  const t = Math.floor(Date.now() / 1000);
  const sig = createHmac('sha256', process.env.STRIPE_WEBHOOK_SECRET).update(`${t}.${payload}`).digest('hex');
  const res = await fetch(API + '/payments/webhook', { method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': `t=${t},v1=${sig}` }, body: payload });
  if (res.status !== 201) throw new Error('webhook replay failed ' + res.status);
}

const admin = new Client();
await admin.call('POST', '/auth/login', { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD });
const ap = Object.fromEntries((await admin.call('GET', '/airports')).map((a) => [a.code, a._id]));
const code = Array.from({ length: 2 }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join('');
const airline = await admin.call('POST', '/airlines', { name: 'Nile Wings ' + run, code });
const hotel = await admin.call('POST', '/hotels', { name: 'Corniche Grand ' + run, description: 'A calm hotel on the Nile corniche with river views.', cityId: 'cairo', address: '12 Corniche El Nil', starRating: 4, checkInTime: '15:00', checkOutTime: '12:00', amenities: ['wifi', 'pool', 'breakfast'] });

const users = {};
for (const [role, key, id] of [['airline_moderator', 'assignedAirline', airline._id], ['hotel_moderator', 'assignedHotel', hotel._id]]) {
  const email = `ui-${role.split('_')[0]}-${run}@e2e.test`;
  const temp = 'Tmp' + run + '3k';
  await admin.call('POST', '/admin/moderators', { name: (role === 'airline_moderator' ? 'Omar Airline ' : 'Huda Hotel ') + run, email, password: temp, role, [key]: id });
  const c = new Client();
  await c.call('POST', '/auth/login', { email, password: temp });
  await c.call('PATCH', '/auth/change-password', { currentPassword: temp, newPassword: password });
  await c.call('POST', '/auth/login', { email, password });
  users[role] = { email, client: c };
}
// A moderator still on a temporary password, to test the forced-change screen.
const pendingEmail = `ui-pending-${run}@e2e.test`;
await admin.call('POST', '/admin/moderators', { name: 'Pending Mod ' + run, email: pendingEmail, password: 'Tmp' + run + '3k', role: 'airline_moderator', assignedAirline: airline._id });

const air = users.airline_moderator.client;
await air.call('PUT', `/airlines/${airline._id}/baggage-policy`, { carryOnAllowanceKg: 7, checkedBaggageAllowanceKg: 23, extraBagPrice: 30, maxExtraBagsPerPassenger: 2 });
await air.call('PUT', `/airlines/${airline._id}/cancellation-policy`, { rules: [{ hoursBeforeDeparture: 30 * 24, refundPercentage: 90 }, { hoursBeforeDeparture: 7 * 24, refundPercentage: 50 }], refundPercentageAfterDeparture: 0 });
const mkFlight = (n, from, to, d, hh, cabins) => air.call('POST', '/flights', { flightNumber: code + n, airlineId: airline._id, originAirportId: ap[from], destinationAirportId: ap[to], departureTime: `${day(d)}T${hh}:00:00Z`, arrivalTime: `${day(d)}T${String(Number(hh) + 4).padStart(2, '0')}:00:00Z`, cabins });
const cabins = [{ class: 'economy', capacity: 30, price: 180, freeBaggageCount: 1, maxWeightKgPerBag: 23 }, { class: 'business', capacity: 6, price: 520, freeBaggageCount: 2, maxWeightKgPerBag: 32 }];
const outbound = await mkFlight(101, 'CAI', 'DXB', 40, '06', cabins);
const inbound = await mkFlight(102, 'DXB', 'CAI', 47, '14', cabins);
const later = await mkFlight(103, 'CAI', 'DXB', 41, '09', [{ class: 'economy', capacity: 20, price: 210, freeBaggageCount: 1, maxWeightKgPerBag: 23 }]);
const tiny = await mkFlight(104, 'CAI', 'DXB', 40, '18', [{ class: 'economy', capacity: 1, price: 99, freeBaggageCount: 0, maxWeightKgPerBag: 20 }]);

const hm = users.hotel_moderator.client;
await hm.call('PUT', `/hotels/${hotel._id}/policies`, { checkInTime: '15:00', checkOutTime: '12:00', cancellationRules: [{ hoursBeforeCheckIn: 14 * 24, refundPercentage: 100 }, { hoursBeforeCheckIn: 3 * 24, refundPercentage: 50 }] });
const rooms = [];
for (const [name, type, beds, capacity, price] of [['Nile 101', 'Double', 1, 2, 95], ['Nile 102', 'Twin', 2, 2, 85], ['Family 201', 'Family', 3, 4, 160]]) rooms.push(await hm.call('POST', `/hotels/${hotel._id}/rooms`, { roomName: name, roomType: type, beds, capacity, pricePerNight: price }));

const travelerEmail = `ui-traveler-${run}@e2e.test`;
const traveler = new Client();
await traveler.call('POST', '/auth/register', { name: 'Salma Traveler', email: travelerEmail, password, acceptedTerms: true });
await traveler.call('POST', '/auth/login', { email: travelerEmail, password });
const flightBooking = await traveler.call('POST', '/flight-bookings/hold', { legs: [{ flightId: outbound._id, cabinClass: 'economy', seatCount: 1 }, { flightId: inbound._id, cabinClass: 'economy', seatCount: 1 }], passengers: [{ firstName: 'Salma', lastName: 'Traveler', passportNumber: 'A1234567', nationality: 'Egyptian', dateOfBirth: '1995-03-14', extraBagWeightsKg: [20] }] });
await payAndConfirm(traveler, flightBooking._id, 'flight');
const hotelBooking = await traveler.call('POST', '/hotel-bookings', { hotelId: hotel._id, roomIds: [rooms[0]._id], checkIn: day(60), checkOut: day(63), roomGuests: [{ roomId: rooms[0]._id, adults: 2, childrenAges: [] }], policyAccepted: true });
await payAndConfirm(traveler, hotelBooking._id, 'hotel');

const post = await traveler.call('POST', '/posts', { title: 'Three slow days in Islamic Cairo ' + run, content: 'Start early at Al-Azhar Park, then walk down to Khan el-Khalili before the crowds. The light at sunset from the citadel is worth the climb.', tags: ['cairo', 'food', 'walking'], status: 'published' });
const draft = await traveler.call('POST', '/posts', { title: 'Draft notes ' + run, content: 'Unfinished draft', status: 'draft' });
const trip = await traveler.call('POST', '/itineraries', { title: 'Cairo and Dubai ' + run, countryCodes: ['EG', 'AE'], startDate: day(60) });
for (const cityId of ['cairo', 'cairo', 'dubai']) await traveler.call('POST', `/itineraries/${trip._id}/days`, { cityId, notes: 'Exploring ' + cityId });
await traveler.call('PATCH', `/itineraries/${trip._id}/visibility`, { visibility: 'public' }).catch(() => traveler.call('PATCH', `/itineraries/${trip._id}`, { visibility: 'public' }));

const second = `ui-second-${run}@e2e.test`;
await new Client().call('POST', '/auth/register', { name: 'Karim Second', email: second, password, acceptedTerms: true });

const state = {
  run, password, site: process.env.E2E_SITE ?? 'http://localhost:3000',
  admin: { email: process.env.ADMIN_EMAIL },
  traveler: { email: travelerEmail }, second: { email: second },
  airlineMod: { email: users.airline_moderator.email }, hotelMod: { email: users.hotel_moderator.email },
  pendingMod: { email: pendingEmail, temp: 'Tmp' + run + '3k' },
  airports: ap, airline, hotel, rooms, flights: { outbound, inbound, later, tiny },
  flightBookingId: flightBooking._id, hotelBookingId: hotelBooking._id, postId: post._id, draftId: draft._id, itineraryId: trip._id,
};
writeFileSync(process.env.UI_STATE ?? 'ui-state.json', JSON.stringify(state, null, 2));
console.log('fixture ready', run);
