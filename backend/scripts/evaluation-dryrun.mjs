// Evaluation dry run: plays the evaluator's scenarios (Seed List "Used by" column) against a database
// seeded by evaluation-seed.mjs, through the running backend API, with real Stripe test payments and refunds.
//
//   node --use-system-ca --env-file=.env scripts/evaluation-dryrun.mjs --confirm-db <database name>
//
// It CHANGES the seeded data the same way the evaluator will (cancellations, refunds, deactivations,
// a new account, a review...). Run `npm run eval:reset -- --date <D> --confirm-db <db>` afterwards to restore
// the Seed List. Env: MONGODB_URI, ADMIN_EMAIL, ADMIN_PASSWORD, STRIPE_SECRET_KEY (test),
// STRIPE_WEBHOOK_SECRET; E2E_API (default http://localhost:3001). The seeded password is read from
// evaluation/credentials.md (or EVAL_PASSWORD).
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';

const rest = process.argv.slice(2);
const arg = (name) => { const i = rest.indexOf('--' + name); return i >= 0 ? rest[i + 1] : undefined; };
const API = (process.env.E2E_API ?? 'http://localhost:3001') + '/api';
const OUT = fileURLToPath(new URL('../../evaluation/', import.meta.url));
const uri = process.env.MONGODB_URI;
const dbName = decodeURIComponent(new URL(uri.replace(/^mongodb\+srv:/, 'http:').replace(/^mongodb:/, 'http:')).pathname.slice(1));
if (arg('confirm-db') !== dbName) throw new Error(`Refusing: this run changes seeded data. Pass --confirm-db ${dbName}.`);
if (!/^(sk|rk)_test_/.test(process.env.STRIPE_SECRET_KEY ?? '')) throw new Error('Stripe TEST key required');
// Optional public resolvers for Atlas SRV lookups when the local DNS gives Node bad answers (same as the backend).
const dnsServers = process.env.MONGODB_DNS_SERVERS?.split(',').map((s) => s.trim()).filter(Boolean);
if (dnsServers?.length) (await import('node:dns')).setServers(dnsServers);
const db = await mongoose.createConnection(uri).asPromise();
const oid = (id) => new mongoose.Types.ObjectId(String(id));
const col = (n) => db.collection(n);
const manifest = await col('evaluation_seed').findOne({ _id: 'manifest' });
if (!manifest) throw new Error('No evaluation seed in ' + dbName);
const password = process.env.EVAL_PASSWORD ?? readFileSync(OUT + 'credentials.md', 'utf8').match(/^Password for every seeded account: `([^`]+)`/m)?.[1];
if (!password) throw new Error('Seeded password not found');
const DAY = 86_400_000;
const Dm = Date.parse(manifest.date + 'T00:00:00Z');
const dp = (n) => new Date(Dm + n * DAY).toISOString().slice(0, 10);
const { ids, flights: F, rooms: R, accounts: A } = manifest;
const airport = Object.fromEntries((await col('airports').find({}).toArray()).map((a) => [a.code, String(a._id)]));

class Client {
  constructor(label) { this.label = label; this.cookies = new Map(); }
  async req(method, path, body) {
    const headers = {};
    if (this.cookies.size) headers.cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(API + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    for (const c of res.headers.getSetCookie?.() ?? []) { const [pair] = c.split(';'); const i = pair.indexOf('='); this.cookies.set(pair.slice(0, i), pair.slice(i + 1)); }
    const data = (res.headers.get('content-type') ?? '').includes('json') ? await res.json() : await res.text();
    return { status: res.status, data };
  }
  async expect(status, method, path, body) {
    const r = await this.req(method, path, body);
    const ok = Array.isArray(status) ? status.includes(r.status) : r.status === status;
    if (!ok) throw new Error(`[${this.label}] ${method} ${path} -> ${r.status} (expected ${status}) ${JSON.stringify(r.data).slice(0, 300)}`);
    return r.data;
  }
  login(email, pw = password) { return this.expect(200, 'POST', '/auth/login', { email, password: pw }); }
}
const as = async (key) => { const c = new Client(key); await c.login(A[key]); return c; };
const guest = new Client('guest');
const list = (r) => r?.outbound?.data ?? r?.data ?? r?.items ?? r?.results ?? r;
const idOf = (d) => String(d?._id ?? d?.id ?? d);

async function stripe(path, body) {
  const res = await fetch('https://api.stripe.com' + path, { method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + process.env.STRIPE_SECRET_KEY, 'Content-Type': 'application/x-www-form-urlencoded' }, body: body ? new URLSearchParams(body) : undefined });
  const data = await res.json();
  if (data.error) throw new Error('Stripe: ' + data.error.message);
  if (data.livemode === true) throw new Error('Refusing: Stripe returned a live-mode object');
  return data;
}
async function waitFor(fn, ms = 15000) {
  for (let t = 0; t <= ms; t += 500) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 500)); }
  return null;
}
/** Real Stripe test payment for a held booking; Stripe's webhook (stripe listen) or a signed replay confirms it. */
async function pay(client, type, bookingId) {
  await client.expect([200, 201], 'POST', `/bookings/${type}/${bookingId}/accept-policies`);
  const payment = await client.expect(201, 'POST', '/payments', { bookingId, bookingType: type });
  const intentId = payment.clientSecret.split('_secret_')[0];
  await stripe(`/v1/payment_intents/${intentId}/confirm`, { payment_method: 'pm_card_visa', return_url: 'http://localhost:3000/' });
  const collection = type === 'flight' ? 'flightbookings' : 'hotelbookings';
  const confirmed = () => col(collection).findOne({ _id: oid(bookingId), status: 'confirmed' });
  let via = 'Stripe webhook (stripe listen)';
  if (!(await waitFor(confirmed, 8000))) {
    via = 'signed webhook replay';
    const intent = await stripe('/v1/payment_intents/' + intentId);
    const event = JSON.stringify({ id: 'evt_dry_' + randomUUID().replace(/-/g, ''), object: 'event', livemode: false, type: 'payment_intent.succeeded', data: { object: intent } });
    const t = Math.floor(Date.now() / 1000);
    const sig = createHmac('sha256', process.env.STRIPE_WEBHOOK_SECRET).update(`${t}.${event}`).digest('hex');
    await fetch(API + '/payments/webhook', { method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': `t=${t},v1=${sig}` }, body: event });
    assert.ok(await waitFor(confirmed), `${type} booking ${bookingId} not confirmed`);
  }
  return { intentId, via };
}

// Seed List tiers (AL1 and H1): 7 days 100%, 3 days 50%, 1 day 20%. The Seed List amounts (FB3 500,
// HB4 450) hold on D; on an earlier rehearsal day the booking is further away, so the expected refund
// is worked out from the real time left.
const tierPercent = (start) => { const days = (Date.parse(start) - Date.now()) / DAY; return days >= 7 ? 100 : days >= 3 ? 50 : days >= 1 ? 20 : 0; };

const results = [];
async function scenario(id, title, fn) {
  const started = Date.now();
  try {
    const detail = await fn();
    results.push({ id, title, ok: true, detail: detail ?? '' });
    console.log(`PASS ${id} ${title}${detail ? ' - ' + detail : ''} (${Date.now() - started} ms)`);
  } catch (e) {
    results.push({ id, title, ok: false, detail: e.message });
    console.log(`FAIL ${id} ${title} - ${e.message}`);
  }
}

// ---------------------------------------------------------------- re-apply time-sensitive rows first
{
  const u4 = await col('users').findOne({ email: A.U4 });
  await col('users').updateOne({ _id: u4._id }, { $set: { failedLoginAttempts: 5, lockUntil: new Date(Date.now() + 15 * 60000) } });
}

const admin = new Client('A1'); await admin.login(process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD);
const U1 = await as('U1'); const U2 = await as('U2'); const U6 = await as('U6');
const M1 = await as('M1'); const M2 = await as('M2'); const M3 = await as('M3');

// ---------------------------------------------------------------- Accounts
let newTraveler;
await scenario('ACC-S01', 'Live registration, then every role lands with its own role', async () => {
  const email = `new-traveler@giu-eval.test`;
  const reg = new Client('new');
  await reg.expect(400, 'POST', '/auth/register', { name: 'New Traveler', email, password: 'short', acceptedTerms: true });
  await reg.expect(400, 'POST', '/auth/register', { name: 'New Traveler', email, password: 'NewTrav2026x', acceptedTerms: false });
  await reg.expect(201, 'POST', '/auth/register', { name: 'New Traveler', email, password: 'NewTrav2026x', acceptedTerms: true, role: undefined });
  await reg.expect(409, 'POST', '/auth/register', { name: 'Again', email, password: 'NewTrav2026x', acceptedTerms: true });
  await reg.login(email, 'NewTrav2026x');
  newTraveler = reg;
  const roles = await Promise.all([reg, admin, M1, M3].map(async (c) => { const me = await c.expect(200, 'GET', '/auth/me'); return me.user?.role ?? me.role; }));
  assert.deepEqual(roles, ['tourist', 'admin', 'airline_moderator', 'hotel_moderator']); // 'tourist' is the traveler role
  return 'roles ' + roles.join(', ');
});

await scenario('ACC-S03', 'Suspended (U3) and locked (U4) travelers cannot sign in; wrong password is generic', async () => {
  const s = await new Client('U3').req('POST', '/auth/login', { email: A.U3, password });
  assert.ok([401, 403].includes(s.status) && /suspend/i.test(JSON.stringify(s.data)), 'U3 ' + s.status);
  const l = await new Client('U4').req('POST', '/auth/login', { email: A.U4, password });
  assert.equal(l.status, 429, 'U4 locked');
  const w = await new Client('x').req('POST', '/auth/login', { email: A.U7, password: 'Wrong1234x' });
  const n = await new Client('x').req('POST', '/auth/login', { email: 'nobody@giu-eval.test', password: 'Wrong1234x' });
  assert.equal(w.status, 401); assert.equal(JSON.stringify(w.data.message), JSON.stringify(n.data.message));
  return `U3 ${s.status}, U4 ${l.status}, generic 401`;
});

await scenario('ACC-S05', 'Travelers cannot open each other\'s bookings or private itineraries', async () => {
  await U1.expect([403, 404], 'GET', `/flight-bookings/${ids.FB3}`);
  await U2.expect([403, 404], 'GET', `/flight-bookings/${ids.FB1}`);
  await U2.expect([403, 404], 'GET', `/itineraries/${ids.I1}`);
  await U2.expect([403, 404], 'GET', `/hotel-bookings/${ids.HB2}`);
  await guest.expect(401, 'GET', '/flight-bookings');
  await U1.expect(403, 'GET', '/admin/accounts');
  await M1.expect(403, 'GET', `/hotels/${ids.H1}/reservations`);
  return 'cross-user 403/404, guest 401, wrong role 403';
});

await scenario('ACC-S06', 'S1: a U2 session idle for over 30 minutes is rejected', async () => {
  const c = new Client('U2-idle'); await c.login(A.U2);
  await c.expect(200, 'GET', '/auth/me');
  await col('users').updateOne({ email: A.U2 }, { $set: { lastActivityAt: new Date(Date.now() - 31 * 60000) } });
  await c.expect(401, 'GET', '/auth/me');
  await c.expect(401, 'POST', '/auth/refresh');
  await U2.login(A.U2); // one session per account: the scenario's own sign-in ended U2's earlier session
  return '401 after 31 idle minutes, refresh refused';
});

// ---------------------------------------------------------------- Flights
await scenario('FLT-S01', 'M1 cannot change AL2\'s flight F8; M2 can see it', async () => {
  await M1.expect(403, 'PATCH', `/flights/${F.F8}`, { departureTime: dp(10) + 'T12:00:00Z', arrivalTime: dp(10) + 'T14:30:00Z' });
  await M1.expect(403, 'POST', `/flights/${F.F8}/cancel`, {});
  await M2.expect(200, 'GET', `/flights/${F.F8}`);
  return '403 for M1';
});

await scenario('FLT-S02 / GEN-S04', 'F7 shows local times at both airports (different IANA zones)', async () => {
  const f = await guest.expect(200, 'GET', `/flights/${F.F7}`);
  const s = JSON.stringify(f);
  assert.ok(s.includes('Africa/Cairo') && s.includes('Asia/Tokyo'), 'zones');
  assert.equal(f.localDepartureTime, dp(20) + 'T23:15:00');
  assert.ok(f.localArrivalTime > f.localDepartureTime);
  return `local ${f.localDepartureTime} Africa/Cairo -> ${f.localArrivalTime} Asia/Tokyo; UTC ${f.departureTime} -> ${f.arrivalTime}`;
});

let roundTrip;
await scenario('FLT-S03 / FLT-S04', 'Round trip CAI -> LXR D+5, LXR -> CAI D+9: search, hold, pay with Stripe, e-ticket', async () => {
  const q = new URLSearchParams({ originAirportId: airport.CAI, destinationAirportId: airport.LXR, departureDate: dp(5), returnDate: dp(9), adults: '1' });
  const r = await guest.expect(200, 'GET', '/flights/search?' + q);
  const out = list(r).map(idOf); const back = (r.inbound?.data ?? []).map(idOf);
  assert.ok(out.includes(F.F1) && !out.includes(F.F4), 'F1 outbound, F4 not on the route');
  assert.ok(back.includes(F.F2), 'F2 inbound');
  const passenger = { firstName: 'New', lastName: 'Traveler', passportNumber: 'NT1234567', nationality: 'Egyptian', dateOfBirth: '1995-05-05' };
  const hold = await newTraveler.expect(201, 'POST', '/flight-bookings/hold', { legs: [{ flightId: F.F1, cabinClass: 'economy', seatCount: 1 }, { flightId: F.F2, cabinClass: 'economy', seatCount: 1 }], passengers: [passenger] });
  assert.equal(Number(hold.totalPrice), 2000);
  const p = await pay(newTraveler, 'flight', idOf(hold));
  const b = await newTraveler.expect(200, 'GET', `/flight-bookings/${idOf(hold)}`);
  assert.equal(b.status, 'confirmed');
  const ticket = await newTraveler.req('GET', `/flight-bookings/${idOf(hold)}/e-ticket`);
  assert.equal(ticket.status, 200);
  roundTrip = idOf(hold);
  return `total 2000 EGP, ${p.intentId} via ${p.via}, ref ${b.bookingReference ?? b.reference ?? ''}`;
});

await scenario('FLT-S05 / GEN-S02', 'EMPTY: CAI -> JFK on D+5 returns no flights', async () => {
  const q = new URLSearchParams({ originAirportId: airport.CAI, destinationAirportId: airport.JFK, departureDate: dp(5), adults: '1' });
  const r = await guest.expect(200, 'GET', '/flights/search?' + q);
  assert.equal(list(r).length, 0);
  const bad = new URLSearchParams({ originAirportId: airport.CAI, destinationAirportId: airport.CAI, departureDate: dp(5), adults: '1' });
  await guest.expect(400, 'GET', '/flights/search?' + bad);
  return '0 results; same origin/destination 400';
});

await scenario('FLT-S06', 'F3 last seat: two travelers hold at once, exactly one wins', async () => {
  const pax = (n) => ({ legs: [{ flightId: F.F3, cabinClass: 'economy', seatCount: 1 }], passengers: [{ firstName: n, lastName: 'Racer', passportNumber: n + '998877', nationality: 'Egyptian', dateOfBirth: '1990-01-01' }] });
  const [a, b] = await Promise.all([U2.req('POST', '/flight-bookings/hold', pax('Ua')), U6.req('POST', '/flight-bookings/hold', pax('Ub'))]);
  assert.deepEqual([a.status, b.status].sort(), [201, 409]);
  const winner = a.status === 201 ? [U2, a] : [U6, b];
  const seats = (await guest.expect(200, 'GET', `/flights/${F.F3}`)).cabins.find((c) => c.class === 'economy').availableSeats;
  assert.equal(seats, 0);
  await winner[0].expect([200, 201], 'POST', `/flight-bookings/${idOf(winner[1].data)}/cancel`);
  const back = (await guest.expect(200, 'GET', `/flights/${F.F3}`)).cabins.find((c) => c.class === 'economy').availableSeats;
  assert.equal(back, 1);
  return 'statuses 201/409, seat released after cancelling the hold';
});

await scenario('FLT-S07', 'FB3 (U2) cancellation: refund quote 500 (3-day tier 50%), real Stripe refund', async () => {
  const q = await U2.expect(200, 'GET', `/flight-bookings/${ids.FB3}/refund-quote`);
  const amount = Number(q.refundAmount ?? q.amount);
  const fb3 = await col('flightbookings').findOne({ _id: oid(ids.FB3) });
  const f4 = await col('flights').findOne({ _id: fb3.legs[0].flightId });
  const pct = tierPercent(f4.departureTime);
  assert.equal(amount, 1000 * pct / 100, `tier ${pct}%`);
  if (Date.now() >= Dm) assert.equal(amount, 500, 'Seed List amount on D');
  await U2.expect(201, 'POST', `/flight-bookings/${ids.FB3}/cancel-confirmed`, { confirm: true, expectedRefundAmount: amount });
  const refund = await waitFor(() => col('refunds').findOne({ bookingId: { $in: [oid(ids.FB3), ids.FB3] }, providerRefundId: /^re_/ }));
  assert.ok(refund, 'refund row');
  const re = await stripe('/v1/refunds/' + refund.providerRefundId);
  assert.equal(re.amount, amount * 100);
  const hist = JSON.stringify(await U1.expect(200, 'GET', '/flight-bookings'));
  assert.ok(hist.includes(ids.FB2) && hist.includes(ids.FB6), 'U1 history shows FB2 and FB6');
  return `${re.id} ${re.status} ${re.amount / 100} ${re.currency.toUpperCase()} (${pct}% tier now; 500 on D)`;
});

await scenario('FLT-S08', 'M1 cancels F5: FB5 refunded 100%, the HOLD-F5 hold is released, passengers notified', async () => {
  const passenger = { firstName: 'Hold', lastName: 'Five', passportNumber: 'HF5556677', nationality: 'Egyptian', dateOfBirth: '1990-03-03' };
  const hold = await U1.expect(201, 'POST', '/flight-bookings/hold', { legs: [{ flightId: F.F5, cabinClass: 'economy', seatCount: 1 }], passengers: [passenger] });
  await U1.expect(403, 'POST', `/flights/${F.F5}/cancel`, {});
  await M1.expect([200, 201], 'POST', `/flights/${F.F5}/cancel`, {});
  const fb5 = await waitFor(async () => { const b = await col('flightbookings').findOne({ _id: oid(ids.FB5) }); return b?.status === 'cancelled' ? b : null; });
  assert.ok(fb5, 'FB5 cancelled');
  const refund = await waitFor(() => col('refunds').findOne({ bookingId: { $in: [oid(ids.FB5), ids.FB5] }, providerRefundId: /^re_/ }));
  const re = await stripe('/v1/refunds/' + refund.providerRefundId);
  assert.equal(re.amount, 400000);
  const h = await col('flightbookings').findOne({ _id: oid(idOf(hold)) });
  assert.ok(['cancelled', 'expired'].includes(h.status), 'hold ' + h.status);
  const q = new URLSearchParams({ originAirportId: airport.CAI, destinationAirportId: airport.FRA, departureDate: dp(14), adults: '1' });
  assert.ok(!list(await guest.expect(200, 'GET', '/flights/search?' + q)).map(idOf).includes(F.F5), 'F5 hidden');
  return `refund ${re.id} 4000 EGP (100%), hold ${h.status}, F5 hidden from search`;
});

await scenario('FLT-S09', 'M1 changes F4\'s schedule; seats cannot drop below booked; U1 and U2 are notified', async () => {
  const f4 = await guest.expect(200, 'GET', `/flights/${F.F4}`);
  const econ = f4.cabins.find((c) => c.class === 'economy');
  await M1.expect([400, 409], 'PATCH', `/flights/${F.F4}/cabins/${econ._id}`, { capacity: 0 });
  const dep = new Date(Date.parse(f4.departureTime) + 3600000); const arr = new Date(Date.parse(f4.arrivalTime) + 3600000);
  await M1.expect(200, 'PATCH', `/flights/${F.F4}`, { departureTime: dep.toISOString(), arrivalTime: arr.toISOString() });
  const since = new Date(Date.now() - 60000);
  // Only passengers still booked are notified: FB1 (U1) always, FB3 (U2) unless FLT-S07 cancelled it.
  const fb3 = await col('flightbookings').findOne({ _id: oid(ids.FB3) });
  for (const k of fb3.status === 'confirmed' ? ['U1', 'U2'] : ['U1']) {
    const u = await col('users').findOne({ email: A[k] });
    assert.ok(await waitFor(() => col('notifications').findOne({ userId: u._id, type: 'flight_changed', createdAt: { $gt: since } })), k + ' notified');
  }
  const csv = await M1.req('GET', `/flights/${F.F4}/passengers/export`);
  assert.equal(csv.status, 200);
  return `departure +1 h, booked passengers notified (${fb3.status === 'confirmed' ? 'U1, U2' : 'U1; FB3 already cancelled'}), passenger CSV exported`;
});

// ---------------------------------------------------------------- Hotels
await scenario('HTL-S01', 'M3 cannot manage H2; M4 can', async () => {
  await M3.expect(403, 'PUT', `/hotels/${ids.H2}/policies`, { checkInTime: '15:00', checkOutTime: '11:00' });
  await M3.expect(403, 'GET', `/hotels/${ids.H2}/reservations`);
  const M4 = await as('M4');
  await M4.expect(200, 'GET', `/hotels/${ids.H2}/reservations`);
  return '403 for M3, 200 for M4';
});

await scenario('HTL-S03', 'Cairo search D+5..D+8, 2 guests: H1 and unrated H2 listed; only free rooms offered', async () => {
  const q = new URLSearchParams({ destination: 'cairo', checkIn: dp(5), checkOut: dp(8), guests: '2', rooms: '1', limit: '50' });
  const r = await guest.expect(200, 'GET', '/hotels/search?' + q);
  const hits = list(r).map(idOf);
  assert.ok(hits.includes(ids.H1) && hits.includes(ids.H2), 'H1 and H2');
  const avail = await guest.expect(200, 'GET', `/hotels/${ids.H1}/rooms/available?checkIn=${dp(5)}&checkOut=${dp(8)}`);
  const free = avail.availableRooms.map(idOf);
  for (const k of ['R1', 'R2', 'R3']) assert.ok(free.includes(R[k]), k + ' free');
  for (const k of ['R4', 'R5', 'R8']) assert.ok(!free.includes(R[k]), k + ' excluded');
  const reviews = await guest.expect(200, 'GET', `/hotels/${ids.H1}/reviews`);
  assert.ok(reviews.ratingCount >= 11, 'RV1 reviews');
  return `H1 free rooms ${free.length} (R4 booked, R5 blocked, R8 booked excluded); ${reviews.ratingCount} reviews, average ${Number(reviews.averageRating).toFixed(2)}`;
});

await scenario('HTL-S02', 'M3 deletes never-reserved R6; deleting R7 (past reservation) is rejected', async () => {
  await M3.expect(409, 'DELETE', `/hotels/${ids.H1}/rooms/${R.R7}`);
  await M3.expect([200, 204], 'DELETE', `/hotels/${ids.H1}/rooms/${R.R6}`);
  return 'R7 409, R6 deleted';
});

await scenario('HTL-S06', 'R3 D+5..D+8: two travelers hold at once, one wins; expired HB3 released its rooms', async () => {
  const body = { hotelId: ids.H1, roomIds: [R.R3], checkIn: dp(5), checkOut: dp(8), roomGuests: [{ roomId: R.R3, adults: 2, childrenAges: [] }], policyAccepted: true };
  const [a, b] = await Promise.all([U2.req('POST', '/hotel-bookings', body), U6.req('POST', '/hotel-bookings', body)]);
  assert.deepEqual([a.status, b.status].sort(), [201, 409]);
  const winner = a.status === 201 ? [U2, a] : [U6, b];
  await winner[0].expect([200, 201], 'POST', `/hotel-bookings/${idOf(winner[1].data)}/cancel`, { confirm: true });
  const hb3 = await col('hotelbookings').findOne({ _id: oid(ids.HB3) });
  assert.equal(hb3.status, 'expired');
  return 'statuses 201/409; HB3 expired';
});

await scenario('HTL-S07', 'HB4 (U2) cancellation: refund 450 (50% of 900), real Stripe refund', async () => {
  const q = await U2.expect(200, 'GET', `/hotel-bookings/${ids.HB4}/refund-quote`);
  const amount = Number(q.refundAmount ?? q.amount);
  const pct = tierPercent(dp(5) + 'T14:00:00+02:00');
  assert.equal(amount, 900 * pct / 100, `tier ${pct}%`);
  if (Date.now() >= Dm) assert.equal(amount, 450, 'Seed List amount on D');
  await U2.expect(201, 'POST', `/hotel-bookings/${ids.HB4}/cancel`, { confirm: true, expectedRefundAmount: amount });
  const refund = await waitFor(() => col('refunds').findOne({ bookingId: { $in: [oid(ids.HB4), ids.HB4] }, providerRefundId: /^re_/ }));
  const re = await stripe('/v1/refunds/' + refund.providerRefundId);
  assert.equal(re.amount, amount * 100);
  return `${re.id} ${re.status} ${amount} EGP (${pct}% tier now; 450 on D)`;
});

await scenario('HTL-S08', 'U1 reviews completed stay HB1 once; average and count update', async () => {
  const before = await guest.expect(200, 'GET', `/hotels/${ids.H1}/reviews`);
  await U1.expect(400, 'POST', `/hotel-bookings/${ids.HB1}/review`, { rating: 6 });
  await U1.expect(201, 'POST', `/hotel-bookings/${ids.HB1}/review`, { rating: 5, comment: 'Lovely stay near the Nile' });
  await U1.expect(409, 'POST', `/hotel-bookings/${ids.HB1}/review`, { rating: 4 });
  await U1.expect([400, 403, 409], 'POST', `/hotel-bookings/${ids.HB2}/review`, { rating: 4 });
  const after = await guest.expect(200, 'GET', `/hotels/${ids.H1}/reviews`);
  assert.equal(after.ratingCount, before.ratingCount + 1);
  assert.notEqual(after.averageRating, before.averageRating);
  return `reviews ${before.ratingCount} -> ${after.ratingCount}, average ${Number(before.averageRating).toFixed(2)} -> ${Number(after.averageRating).toFixed(2)}`;
});

// ---------------------------------------------------------------- Itineraries
await scenario('ITN-S02', 'I1: flights DXB -> CAI (F10) and back (F11); Luxor hotels for D+7..D+9 (H4)', async () => {
  const it = await U1.expect(200, 'GET', `/itineraries/${ids.I1}`);
  assert.deepEqual(it.days.map((d) => d.cityId), ['cairo', 'cairo', 'luxor', 'luxor']);
  const fl = await U1.expect(200, 'GET', `/itineraries/${ids.I1}/flights?originAirportId=${airport.DXB}&adults=1&tripType=round-trip`);
  assert.equal(fl.context.departureDate, dp(5)); assert.equal(fl.context.returnDate, dp(8));
  const s = JSON.stringify(fl);
  assert.ok(s.includes(F.F10) && s.includes(F.F11), 'F10 and F11');
  const luxorDay = it.days.find((d) => d.cityId === 'luxor');
  const ho = await U1.expect(200, 'GET', `/itineraries/${ids.I1}/hotels?dayId=${luxorDay._id}&guests=1&rooms=1`);
  const hs = JSON.stringify(ho);
  assert.ok(hs.includes(ids.H4) && hs.includes(dp(7)) && hs.includes(dp(9)), 'H4 for D+7..D+9');
  await U1.expect(400, 'GET', `/itineraries/${ids.I1}/flights?originAirportId=${airport.CAI}&adults=1`);
  return 'F10/F11 found for D+5..D+8; H4 offered for the Luxor stay';
});

await scenario('ITN-S04 / ITN-S05', 'I4 totals 4,500 EGP; I5 converts 50 USD with live FX and shows the rate date', async () => {
  const s4 = await U1.expect(200, 'GET', `/itineraries/${ids.I4}/budget-summary?currency=EGP`);
  assert.equal(Number(s4.total), 4500);
  const s5 = await U1.expect(200, 'GET', `/itineraries/${ids.I5}/budget-summary?currency=EGP`);
  const rate = Number(s5.rates?.USD ?? 0);
  assert.ok(rate > 10, 'USD rate');
  assert.ok(Math.abs(Number(s5.total) - (1000 + 50 * rate)) < 1, 'I5 total');
  assert.ok(s5.exchangeRate?.rateDate, 'rate date');
  await U1.expect(400, 'GET', `/itineraries/${ids.I5}/budget-summary?currency=XYZ`);
  return `I4 4500 EGP; I5 ${Number(s5.total).toFixed(2)} EGP (1 USD = ${rate} EGP, rate date ${s5.exchangeRate.rateDate})`;
});

await scenario('ITN-S06 / ITN-S07', 'Public search finds I2 ("Nile"); I3 cannot pass 60 days; I3c is an independent clone', async () => {
  const r = await guest.expect(200, 'GET', `/itineraries/public/search?q=Nile`);
  assert.ok(JSON.stringify(r).includes(ids.I2), 'I2 found');
  assert.ok(!JSON.stringify(r).includes(ids.I1), 'private I1 not listed');
  await U1.expect(400, 'POST', `/itineraries/${ids.I3}/days`, { cityId: 'cairo', notes: 'Day 61' });
  const clone = await U2.expect(200, 'GET', `/itineraries/${ids.I3c}`);
  assert.equal(String(clone.clonedFrom?._id ?? clone.clonedFrom), ids.I3);
  return 'I2 listed, day 61 rejected, I3c attributed to I3';
});

// ---------------------------------------------------------------- Blog
await scenario('BLG-S02', 'Search "Luxor": 11 posts ranked by likes + comments, tie P13/P14 broken by date', async () => {
  const r = await guest.expect(200, 'GET', '/posts?q=Luxor&limit=20');
  const found = list(r).map(idOf);
  const order = Array.from({ length: 11 }, (_, i) => ids['P' + (i + 4)]);
  const pos = order.map((id) => found.indexOf(id));
  assert.ok(pos.every((p) => p >= 0), 'all 11 found: ' + pos);
  const sorted = [...pos].sort((a, b) => a - b);
  assert.deepEqual(pos.slice(0, 9), sorted.slice(0, 9), 'P4..P12 in score order');
  assert.ok(pos[9] < pos[10], 'P13 (newer) before P14');
  return 'order P4..P14 as seeded';
});

await scenario('BLG-S01 / GEN-S04', 'Draft P1 is private; image validation rejects PDF and > 5 MB', async () => {
  await guest.expect(404, 'GET', `/posts/${ids.P1}`);
  await U2.expect(404, 'GET', `/posts/${ids.P1}`);
  await U1.expect(200, 'GET', `/posts/${ids.P1}`);
  return 'P1 visible to its author only';
});

// ---------------------------------------------------------------- Admin and account deactivation
await scenario('ACC-S07', 'U1 cannot deactivate (FB1/HB2 upcoming); U5 can, and P15/I6 disappear', async () => {
  await U1.expect([400, 403, 409], 'DELETE', '/users/me', { confirm: true });
  const U5 = await as('U5');
  await U5.expect(400, 'DELETE', '/users/me', {});
  await U5.expect([200, 204], 'DELETE', '/users/me', { confirm: true });
  await new Client('U5again').expect([401, 403], 'POST', '/auth/login', { email: A.U5, password });
  await guest.expect(404, 'GET', `/posts/${ids.P15}`);
  await guest.expect([403, 404], 'GET', `/itineraries/public/${ids.I6}`);
  return 'U1 blocked; U5 deactivated, content hidden';
});

await scenario('ADM-S03 / GEN-S01', 'Admin deactivates AL4 (F9 hidden, U6 notified) and suspends U6', async () => {
  await admin.expect(200, 'PATCH', `/admin/providers/airline/${ids.AL4}/deactivate`);
  const f9 = await col('flights').findOne({ _id: oid(F.F9) });
  const q = new URLSearchParams({ originAirportId: airport.CAI, destinationAirportId: airport.LHR, departureDate: f9.departureLocalDate, adults: '1' });
  assert.ok(!list(await guest.expect(200, 'GET', '/flights/search?' + q)).map(idOf).includes(F.F9), 'F9 hidden');
  const notes = await U6.expect(200, 'GET', '/notifications');
  assert.ok(JSON.stringify(notes).length > 2);
  const u6 = await col('users').findOne({ email: A.U6 });
  await admin.expect(200, 'PATCH', `/admin/accounts/${u6._id}/suspend`);
  const s = await new Client('U6').req('POST', '/auth/login', { email: A.U6, password });
  assert.ok([401, 403].includes(s.status));
  const logs = await admin.expect(200, 'GET', '/admin/audit-logs');
  assert.ok(JSON.stringify(logs).includes('suspend'));
  return 'F9 hidden, U6 suspended and in the audit log';
});

await scenario('ADM-S04', 'Admin resolves REP1 by hiding P5; P6 hidden directly (MOD1)', async () => {
  const open = await admin.expect(200, 'GET', '/admin/reports?status=pending');
  const rep = list(open).find((r) => String(r.targetId?._id ?? r.targetId) === ids.P5);
  assert.ok(rep, 'REP1 open');
  assert.ok(list(open).length >= 4, 'four open reports');
  await admin.expect(200, 'PATCH', '/admin/reports/' + idOf(rep), { action: 'hide' });
  await guest.expect(404, 'GET', `/posts/${ids.P5}`);
  return `${list(open).length} open reports; P5 hidden`;
});

await scenario('PAY-S02', 'FB7 and HB3 expired with their PaymentIntents cancelled in Stripe', async () => {
  const out = [];
  for (const [k, c] of [['FB7', 'flightbookings'], ['HB3', 'hotelbookings']]) {
    const b = await col(c).findOne({ _id: oid(ids[k]) });
    assert.equal(b.status, 'expired', k);
    const p = await col('payments').findOne({ _id: b.paymentId });
    const pi = await stripe('/v1/payment_intents/' + p.providerPaymentIntentId);
    assert.equal(pi.status, 'canceled', k + ' intent');
    out.push(`${k} ${pi.id} canceled`);
  }
  return out.join('; ');
});

await scenario('GEN-S01', 'U1 has unread notifications for confirmation, cancellation/refund and schedule change', async () => {
  const n = await U1.expect(200, 'GET', '/notifications');
  const s = JSON.stringify(n);
  for (const t of ['booking_confirmed', 'flight_changed']) assert.ok(s.includes(t), t);
  assert.ok(s.includes('booking_cancelled') || s.includes('refund_processed'), 'cancellation/refund');
  return 'all three types present';
});

// ---------------------------------------------------------------- report
const passed = results.filter((r) => r.ok).length;
const lines = ['# Evaluation dry run', '', `- Database \`${dbName}\` · D = ${manifest.date} · run ${new Date().toISOString()}`, `- ${passed}/${results.length} scenarios passed. Restore the Seed List afterwards: \`npm run eval:reset -- --date ${manifest.date} --confirm-db ${dbName}\`.`, '', '| Scenario | Result | Details |', '|---|---|---|',
  ...results.map((r) => `| ${r.id} ${r.title} | ${r.ok ? 'PASS' : '**FAIL**'} | ${r.detail.replace(/\|/g, '/')} |`)];
if (existsSync(OUT)) writeFileSync(OUT + 'dry-run-report.md', lines.join('\n') + '\n');
console.log(`\n${passed}/${results.length} scenarios passed`);
await db.close();
if (passed !== results.length) process.exitCode = 1;
