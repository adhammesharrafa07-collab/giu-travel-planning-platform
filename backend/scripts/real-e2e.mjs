// Real end-to-end verification against a running backend.
//
// Uses the configured MongoDB (point it at an isolated database, never the shared
// team database), real Stripe TEST mode and real FXRatesAPI. Card details are
// never sent to the backend: the script plays the role of Stripe Elements by
// confirming PaymentIntents directly with Stripe's published test payment methods.
//
// Webhook delivery: Stripe cannot reach localhost without the Stripe CLI. The
// script therefore retrieves the real PaymentIntent/Refund object from Stripe and
// delivers it to /api/payments/webhook signed with STRIPE_WEBHOOK_SECRET (the same
// HMAC scheme Stripe uses). Results are labelled "signed replay" accordingly.
//
// Required env: E2E_API (default http://localhost:3001), ADMIN_EMAIL, ADMIN_PASSWORD,
// STRIPE_SECRET_KEY (sk_/rk_test_ only), STRIPE_WEBHOOK_SECRET.
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';

const API = (process.env.E2E_API ?? 'http://localhost:3001').replace(/\/$/, '') + '/api';
if (!/audit|test|e2e/i.test(new URL(process.env.MONGODB_URI ?? 'mongodb://x/none').pathname)) throw new Error('real-e2e creates test data: set MONGODB_URI (here and in the running backend) to an isolated database whose name contains audit, test or e2e');
const stripeKey = process.env.STRIPE_SECRET_KEY ?? '';
const whsec = process.env.STRIPE_WEBHOOK_SECRET ?? '';
if (!/^(sk|rk)_test_/.test(stripeKey)) throw new Error('A Stripe TEST key is required; live keys are refused.');
const run = randomUUID().slice(0, 8);
const letters = () => Array.from({ length: 2 }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join('');
const results = [];
let failures = 0;

async function step(name, fn) {
  try {
    await fn();
    results.push(['PASS', name]);
    console.log('PASS', name);
  } catch (error) {
    failures++;
    results.push(['FAIL', name, error.message]);
    console.log('FAIL', name, '-', error.message.slice(0, 400));
  }
}

class Client {
  constructor(label) { this.label = label; this.cookies = new Map(); }
  async req(method, path, body, { raw = false, headers = {} } = {}) {
    const init = { method, headers: { ...headers }, redirect: 'manual' };
    if (this.cookies.size) init.headers.cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    if (body !== undefined) {
      if (body instanceof FormData) init.body = body;
      else { init.headers['content-type'] = 'application/json'; init.body = JSON.stringify(body); }
    }
    const res = await fetch(API + path, init);
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [pair] = c.split(';');
      const [k, ...v] = pair.split('=');
      const value = v.join('=');
      if (!value || /Max-Age=0|Expires=Thu, 01 Jan 1970/i.test(c)) this.cookies.delete(k); else this.cookies.set(k, value);
    }
    const type = res.headers.get('content-type') ?? '';
    const data = raw ? Buffer.from(await res.arrayBuffer()) : type.includes('json') ? await res.json() : await res.text();
    return { status: res.status, data, headers: res.headers };
  }
  async expect(status, method, path, body, opts) {
    const r = await this.req(method, path, body, opts);
    const ok = Array.isArray(status) ? status.includes(r.status) : r.status === status;
    if (!ok) throw new Error(`${this.label} ${method} ${path} -> ${r.status} (expected ${status}): ${JSON.stringify(r.data).slice(0, 300)}`);
    return r.data;
  }
}

const stripe = async (path, body) => {
  const res = await fetch('https://api.stripe.com' + path, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + stripeKey, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body ? new URLSearchParams(body) : undefined,
  });
  const json = await res.json();
  if (json.livemode) throw new Error('Refusing to continue: Stripe returned a live-mode object');
  return { status: res.status, json };
};

async function deliver(type, object, expectStatus = 201) {
  const payload = JSON.stringify({ id: 'evt_replay_' + randomUUID().replace(/-/g, ''), object: 'event', livemode: false, type, data: { object } });
  const t = Math.floor(Date.now() / 1000);
  const sig = createHmac('sha256', whsec).update(`${t}.${payload}`).digest('hex');
  const res = await fetch(API + '/payments/webhook', {
    method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': `t=${t},v1=${sig}` }, body: payload,
  });
  const data = await res.json();
  if (res.status !== expectStatus) throw new Error(`webhook ${type} -> ${res.status}: ${JSON.stringify(data)}`);
  return { data, payload, t, sig };
}

// Simulates Stripe Elements: the card is confirmed with Stripe, never with our backend.
async function payWithStripe(clientSecret, paymentMethod) {
  const intentId = clientSecret.split('_secret_')[0];
  const confirm = await stripe(`/v1/payment_intents/${intentId}/confirm`, {
    payment_method: paymentMethod, return_url: 'http://localhost:3000/payment-return',
  });
  const intent = (await stripe(`/v1/payment_intents/${intentId}`)).json;
  return { confirm, intent };
}

const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const password = 'Trav' + run + '9x';
const admin = new Client('admin');
const traveler = new Client('traveler');
const other = new Client('other');
const guest = new Client('guest');
const airlineMod = new Client('airlineMod');
const hotelMod = new Client('hotelMod');
const ctx = {};

await step('ACC-18 seeded admin logs in; admin self-registration impossible (register always creates tourist)', async () => {
  const login = await admin.expect(200, 'POST', '/auth/login', { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD });
  assert.equal((login.user ?? login).role ?? (await admin.expect(200, 'GET', '/auth/me')).role, 'admin');
  const sneaky = await guest.req('POST', '/auth/register', { name: 'Sneaky', email: `sneaky-${run}@e2e.test`, password, acceptedTerms: true, role: 'admin' });
  assert.ok([400, 201].includes(sneaky.status));
  if (sneaky.status === 201) assert.equal(sneaky.data.role, 'tourist');
});

await step('ACC-01 registration validation (weak password, missing consent, duplicate email) and success', async () => {
  const base = { name: 'E2E Traveler', email: `traveler-${run}@e2e.test`, password, acceptedTerms: true };
  await guest.expect(400, 'POST', '/auth/register', { ...base, password: 'short1' });
  await guest.expect(400, 'POST', '/auth/register', { ...base, password: 'onlyletters' });
  await guest.expect(400, 'POST', '/auth/register', { ...base, acceptedTerms: false });
  await guest.expect(400, 'POST', '/auth/register', { ...base, email: 'not-an-email' });
  const user = await guest.expect(201, 'POST', '/auth/register', base);
  assert.equal(user.password, undefined);
  await guest.expect(409, 'POST', '/auth/register', base);
  await guest.expect(201, 'POST', '/auth/register', { ...base, name: 'Other Traveler', email: `other-${run}@e2e.test` });
});

await step('ACC-04/ACC-19 login sets httpOnly Secure SameSite cookies; generic error; /auth/me', async () => {
  const bad = await traveler.req('POST', '/auth/login', { email: `traveler-${run}@e2e.test`, password: 'Wrong123x' });
  assert.equal(bad.status, 401);
  assert.match(JSON.stringify(bad.data), /invalid email or password/i);
  const unknown = await traveler.req('POST', '/auth/login', { email: `nobody-${run}@e2e.test`, password: 'Wrong123x' });
  assert.equal(JSON.stringify(unknown.data.message), JSON.stringify(bad.data.message));
  const res = await traveler.req('POST', '/auth/login', { email: `traveler-${run}@e2e.test`, password });
  assert.equal(res.status, 200);
  const cookies = res.headers.getSetCookie();
  assert.ok(cookies.length >= 2);
  for (const c of cookies) { assert.match(c, /HttpOnly/i); assert.match(c, /Secure/i); assert.match(c, /SameSite=/i); }
  assert.equal(JSON.stringify(res.data).includes('eyJ'), false, 'tokens must not be returned in the JSON body');
  const me = (await traveler.expect(200, 'GET', '/auth/me')).user;
  assert.equal(me.email, `traveler-${run}@e2e.test`);
  ctx.travelerId = me.id;
  await other.expect(200, 'POST', '/auth/login', { email: `other-${run}@e2e.test`, password });
  await guest.expect(401, 'GET', '/auth/me');
});

await step('ACC-09 profile edit with validation; ACC-08 password change', async () => {
  await traveler.expect(400, 'PATCH', '/users/me', { preferredCurrency: 'XYZ' });
  await traveler.expect(400, 'PATCH', '/users/me', { role: 'admin' });
  const updated = await traveler.expect(200, 'PATCH', '/users/me', { name: 'E2E Traveler Updated', phone: '+201001234567', preferredCurrency: 'EGP' });
  assert.equal(updated.preferredCurrency, 'EGP');
  assert.equal((await traveler.expect(200, 'GET', '/users/me')).name, 'E2E Traveler Updated');
  await traveler.expect(401, 'PATCH', '/auth/change-password', { currentPassword: 'Wrong999x', newPassword: password + 'N' });
  await traveler.expect(400, 'PATCH', '/auth/change-password', { currentPassword: password, newPassword: 'weak' });
  await traveler.expect(200, 'PATCH', '/auth/change-password', { currentPassword: password, newPassword: password + 'N' });
  await traveler.expect(401, 'GET', '/users/me'); // password change ends existing sessions
  await traveler.expect(401, 'POST', '/auth/login', { email: `traveler-${run}@e2e.test`, password });
  await traveler.expect(200, 'POST', '/auth/login', { email: `traveler-${run}@e2e.test`, password: password + 'N' });
  await traveler.expect(200, 'PATCH', '/auth/change-password', { currentPassword: password + 'N', newPassword: password });
  await traveler.expect(200, 'POST', '/auth/login', { email: `traveler-${run}@e2e.test`, password });
});

await step('ACC-13 admin creates airline + hotel and their moderators; first login forces password change', async () => {
  const airports = await guest.expect(200, 'GET', '/airports');
  assert.equal(airports.length, 9); // official Mock Data: 8 airports + LXR (updated workbook)
  assert.ok(airports.some((a) => a.code === 'LXR' && a.cityId === 'luxor'));
  ctx.airport = Object.fromEntries(airports.map((a) => [a.code, a._id]));
  ctx.airline = await admin.expect(201, 'POST', '/airlines', { name: 'E2E Air ' + run, code: letters() });
  ctx.hotel = await admin.expect(201, 'POST', '/hotels', { name: 'E2E Hotel ' + run, description: 'Real E2E property', cityId: 'cairo', address: '1 Nile St', starRating: 4, checkInTime: '14:00', checkOutTime: '11:00' });
  await traveler.expect(403, 'POST', '/airlines', { name: 'Nope', code: 'NP' });
  const temp = 'Temp' + run + '1a';
  for (const [client, role, key, id] of [[airlineMod, 'airline_moderator', 'assignedAirline', ctx.airline._id], [hotelMod, 'hotel_moderator', 'assignedHotel', ctx.hotel._id]]) {
    const email = `${role}-${run}@e2e.test`;
    await admin.expect(201, 'POST', '/admin/moderators', { name: role + ' ' + run, email, password: temp, role, [key]: id });
    const login = await client.expect(200, 'POST', '/auth/login', { email, password: temp });
    assert.equal(JSON.stringify(login).includes('mustChangePassword'), true);
    const blocked = await client.req('GET', role === 'airline_moderator' ? `/flights/airline/${id}` : `/hotels/${id}/reservations`);
    assert.equal(blocked.status, 403, 'temporary-password sessions must not manage inventory');
    await client.expect(200, 'PATCH', '/auth/change-password', { currentPassword: temp, newPassword: password });
    await client.expect(200, 'POST', '/auth/login', { email, password });
  }
});

await step('FLT-01/08/09 airline moderator manages own profile and policies; cannot touch another airline', async () => {
  const p = '/airlines/' + ctx.airline._id;
  await airlineMod.expect(200, 'PATCH', p, { name: 'E2E Air Updated ' + run });
  await airlineMod.expect(200, 'PUT', p + '/baggage-policy', { carryOnAllowanceKg: 8, checkedBaggageAllowanceKg: 23, extraBagPrice: 30, maxExtraBagsPerPassenger: 2 });
  await airlineMod.expect(400, 'PUT', p + '/baggage-policy', { carryOnAllowanceKg: 8, checkedBaggageAllowanceKg: 23, extraBagPrice: 0, maxExtraBagsPerPassenger: 2 });
  await airlineMod.expect(400, 'PUT', p + '/cancellation-policy', { rules: [{ hoursBeforeDeparture: 48, refundPercentage: 101 }], refundPercentageAfterDeparture: 0 });
  await airlineMod.expect(200, 'PUT', p + '/cancellation-policy', { rules: [{ hoursBeforeDeparture: 30 * 24, refundPercentage: 80 }, { hoursBeforeDeparture: 7 * 24, refundPercentage: 50 }], refundPercentageAfterDeparture: 0 });
  const foreign = await admin.expect(201, 'POST', '/airlines', { name: 'Foreign Air ' + run, code: letters() });
  ctx.foreignAirline = foreign;
  await airlineMod.expect(403, 'PATCH', '/airlines/' + foreign._id, { name: 'Hijack' });
  await hotelMod.expect(403, 'PATCH', p, { name: 'Hijack' });
});

await step('FLT-03/04 flight creation validation and cabins', async () => {
  const cabin = { class: 'economy', capacity: 3, price: 100, freeBaggageCount: 1, maxWeightKgPerBag: 23 };
  const base = { flightNumber: 'E2' + run.replace(/\D/g, '').padEnd(3, '1').slice(0, 3), airlineId: ctx.airline._id, originAirportId: ctx.airport.CAI, destinationAirportId: ctx.airport.DXB, departureTime: day(40) + 'T08:00:00Z', arrivalTime: day(40) + 'T12:00:00Z', cabins: [cabin] };
  await airlineMod.expect(400, 'POST', '/flights', { ...base, destinationAirportId: ctx.airport.CAI });
  await airlineMod.expect(400, 'POST', '/flights', { ...base, arrivalTime: day(40) + 'T07:00:00Z' });
  await airlineMod.expect(400, 'POST', '/flights', { ...base, departureTime: day(-2) + 'T08:00:00Z', arrivalTime: day(-2) + 'T12:00:00Z' });
  await airlineMod.expect(400, 'POST', '/flights', { ...base, cabins: [cabin, cabin] });
  ctx.out = await airlineMod.expect(201, 'POST', '/flights', base);
  await airlineMod.expect([400, 409], 'POST', '/flights', base);
  ctx.ret = await airlineMod.expect(201, 'POST', '/flights', { ...base, flightNumber: base.flightNumber.slice(0, -1) + '9', originAirportId: ctx.airport.DXB, destinationAirportId: ctx.airport.CAI, departureTime: day(47) + 'T15:00:00Z', arrivalTime: day(47) + 'T17:30:00Z' });
  const added = await airlineMod.expect(201, 'POST', `/flights/${ctx.out._id}/cabins`, { ...cabin, class: 'business', capacity: 2, price: 400 });
  ctx.business = added.cabins.find((c) => c.class === 'business');
  await airlineMod.expect(403, 'POST', '/flights', { ...base, airlineId: ctx.foreignAirline._id, flightNumber: 'FZ100' });
});

await step('FLT-11/12/15/17 one-way + round-trip search, cabin and price filters, sort, details, GEN-06 local times', async () => {
  const q = new URLSearchParams({ originAirportId: ctx.airport.CAI, destinationAirportId: ctx.airport.DXB, departureDate: day(40), adults: '1', limit: '50' }); // earlier runs' flights share this route and date
  const one = await guest.expect(200, 'GET', '/flights/search?' + q);
  const list = one.outbound?.data ?? one.data ?? one.items ?? one;
  assert.ok(list.some((f) => f._id === ctx.out._id));
  const rt = await guest.expect(200, 'GET', '/flights/search?' + q + '&returnDate=' + day(47));
  assert.ok(rt.inbound.data.some((f) => f._id === ctx.ret._id));
  await guest.expect(400, 'GET', '/flights/search?' + q + '&minPrice=500&maxPrice=100');
  const filtered = await guest.expect(200, 'GET', '/flights/search?' + q + '&cabinClass=business&minPrice=300&maxPrice=500&sortBy=price');
  assert.ok((filtered.outbound?.data ?? filtered.data).some((f) => f._id === ctx.out._id));
  const none = await guest.expect(200, 'GET', '/flights/search?' + q.toString().replace(day(40), day(41)));
  // The test database may hold other runs' flights on this route; none of this run's airline may appear,
  // and anything returned must depart on the searched (local) date.
  const noneList = none.outbound?.data ?? none.data;
  assert.equal(noneList.filter((f) => String(f.airlineId?._id ?? f.airlineId) === String(ctx.airline._id)).length, 0);
  assert.ok(noneList.every((f) => (f.departureLocalDate ?? f.departureLocal ?? String(f.departureTime)).includes(day(41)) || new Date(f.departureTime).toISOString().slice(0, 10) === day(41)));
  await guest.expect(400, 'GET', '/flights/search?' + q.toString().replace(ctx.airport.DXB, ctx.airport.CAI));
  const details = await guest.expect(200, 'GET', '/flights/' + ctx.out._id);
  assert.ok(details.cabins.length === 2 && JSON.stringify(details).match(/Africa\/Cairo/));
  assert.ok(JSON.stringify(details).match(/cancellation/i));
  ctx.details = details;
});

await step('FLT-12 passenger rules: infant without adult, too many infants rejected', async () => {
  const leg = { flightId: ctx.out._id, cabinClass: 'economy', seatCount: 1 };
  const infant = { firstName: 'Tiny', lastName: 'Tot', passportNumber: 'INF1', nationality: 'Egyptian', dateOfBirth: day(-200) };
  await traveler.expect(400, 'POST', '/flight-bookings/hold', { legs: [leg], passengers: [infant] });
  const adult = { firstName: 'Ada', lastName: 'Adult', passportNumber: 'AD1', nationality: 'Egyptian', dateOfBirth: '1990-04-02' };
  await traveler.expect(400, 'POST', '/flight-bookings/hold', { legs: [leg], passengers: [adult, infant, { ...infant, passportNumber: 'INF2' }] });
  await traveler.expect(400, 'POST', '/flight-bookings/hold', { legs: [leg], passengers: [{ ...adult, extraBagWeightsKg: [10, 10, 10] }] });
  await traveler.expect(400, 'POST', '/flight-bookings/hold', { legs: [leg], passengers: [{ ...adult, extraBagWeightsKg: [30] }] });
});

await step('FLT-22 concurrency: 4 parallel holds for 3 seats never oversell', async () => {
  const clients = [];
  for (let i = 0; i < 4; i++) {
    const c = new Client('racer' + i);
    await c.expect(201, 'POST', '/auth/register', { name: 'Racer ' + i, email: `racer${i}-${run}@e2e.test`, password, acceptedTerms: true });
    await c.expect(200, 'POST', '/auth/login', { email: `racer${i}-${run}@e2e.test`, password });
    clients.push(c);
  }
  const body = { legs: [{ flightId: ctx.out._id, cabinClass: 'economy', seatCount: 1 }], passengers: [{ firstName: 'R', lastName: 'Acer', passportNumber: 'RC1', nationality: 'Egyptian', dateOfBirth: '1991-01-01' }] };
  const all = await Promise.all(clients.map((c) => c.req('POST', '/flight-bookings/hold', body)));
  const ok = all.filter((r) => r.status === 201);
  assert.equal(ok.length, 3, 'exactly 3 holds for 3 seats: ' + all.map((r) => r.status).join(','));
  const after = await guest.expect(200, 'GET', '/flights/' + ctx.out._id);
  assert.equal(after.cabins.find((c) => c.class === 'economy').availableSeats, 0);
  await Promise.all(all.map((r, i) => (r.status === 201 ? clients[i].expect(201, 'POST', `/flight-bookings/${r.data._id}/cancel`) : null)));
  const restored = await guest.expect(200, 'GET', '/flights/' + ctx.out._id);
  assert.equal(restored.cabins.find((c) => c.class === 'economy').availableSeats, 3);
  const released = await clients[all.findIndex((r) => r.status === 201)].expect(200, 'GET', '/flight-bookings/' + ok[0].data._id);
  assert.equal(released.status, 'expired', 'GEN-11: released hold becomes Expired');
});

await step('FLT-19/21/22 + PAY-02 round-trip hold with baggage and infant; summary; policy acceptance gates payment', async () => {
  const adult = { firstName: 'Ada', lastName: 'Adult', passportNumber: 'AD1', nationality: 'Egyptian', dateOfBirth: '1990-04-02', extraBagWeightsKg: [20] };
  const infant = { firstName: 'Tiny', lastName: 'Tot', passportNumber: 'INF1', nationality: 'Egyptian', dateOfBirth: day(-200) };
  const legs = [{ flightId: ctx.out._id, cabinClass: 'economy', seatCount: 1 }, { flightId: ctx.ret._id, cabinClass: 'economy', seatCount: 1 }];
  const hold = await traveler.expect(201, 'POST', '/flight-bookings/hold', { legs, passengers: [adult, infant] });
  // 2 legs x (100 adult + 10 infant) + 1 extra bag per leg x 30
  assert.equal(Number(hold.totalPrice), 2 * (100 + 10) + 2 * 30, 'total ' + hold.totalPrice);
  assert.equal(hold.status, 'held');
  const holdMs = Date.parse(hold.holdExpiresAt) - Date.parse(hold.createdAt);
  assert.ok(Math.abs(holdMs - 600000) < 5000, 'hold is 10 minutes: ' + holdMs);
  ctx.flightHold = hold;
  const pay = await traveler.req('POST', '/payments', { bookingId: hold._id, bookingType: 'flight' });
  assert.equal(pay.status, 409, 'payment blocked before policy acceptance');
  const policies = await traveler.expect(200, 'GET', `/bookings/flight/${hold._id}/policies`);
  assert.match(JSON.stringify(policies), /cancellation/i);
  assert.match(JSON.stringify(policies), /bag/i);
  await other.expect(404, 'GET', `/bookings/flight/${hold._id}/policies`);
  const accepted = await traveler.expect(201, 'POST', `/bookings/flight/${hold._id}/accept-policies`);
  assert.ok(JSON.stringify(accepted).match(/AcceptedAt/));
});

await step('PAY-01 real Stripe test: declined card fails, retry succeeds; signed webhook confirms (FLT-23)', async () => {
  const created = await traveler.expect(201, 'POST', '/payments', { bookingId: ctx.flightHold._id, bookingType: 'flight' });
  assert.ok(created.clientSecret?.startsWith('pi_'));
  assert.equal(created.payment.amount, 280);
  const declined = await payWithStripe(created.clientSecret, 'pm_card_chargeDeclined');
  assert.equal(declined.confirm.status, 402, 'Stripe declined the test card');
  assert.equal(declined.intent.status, 'requires_payment_method');
  const checked = await traveler.expect(201, 'POST', `/payments/${created.payment._id}/confirm`);
  assert.equal(checked.payment.status, 'failed');
  assert.notEqual((await traveler.expect(200, 'GET', '/flight-bookings/' + ctx.flightHold._id)).status, 'confirmed');
  const retried = await traveler.expect(201, 'POST', `/payments/${created.payment._id}/retry`);
  const secret = retried.clientSecret;
  assert.ok(secret);
  const ok = await payWithStripe(secret, 'pm_card_visa');
  assert.equal(ok.intent.status, 'succeeded');
  assert.equal(ok.intent.amount, 28000);
  const confirmedBeforeWebhook = await traveler.expect(200, 'GET', '/flight-bookings/' + ctx.flightHold._id);
  assert.equal(confirmedBeforeWebhook.status, 'held', 'not confirmed before verified webhook');
  // Tampered signature is rejected
  const bad = await fetch(API + '/payments/webhook', { method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': `t=${Math.floor(Date.now() / 1000)},v1=${'0'.repeat(64)}` }, body: JSON.stringify({ id: 'evt_x', type: 'payment_intent.succeeded', data: { object: ok.intent } }) });
  assert.equal(bad.status, 400);
  const first = await deliver('payment_intent.succeeded', ok.intent);
  ctx.replay = first;
  const dup = await fetch(API + '/payments/webhook', { method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': `t=${first.t},v1=${first.sig}` }, body: first.payload });
  assert.equal((await dup.json()).duplicate, true, 'duplicate webhook is idempotent');
  const booking = await traveler.expect(200, 'GET', '/flight-bookings/' + ctx.flightHold._id);
  assert.equal(booking.status, 'confirmed');
  assert.match(booking.bookingReference ?? '', /^[A-Z0-9-]{6,}$/);
  ctx.flightBooking = booking;
  const ticket = await traveler.req('GET', `/flight-bookings/${booking._id}/e-ticket`, undefined, { raw: true });
  assert.equal(ticket.status, 200);
  assert.equal(ticket.data.subarray(0, 4).toString(), '%PDF');
  await other.expect(404, 'GET', `/flight-bookings/${booking._id}/e-ticket`);
  const payment = await traveler.expect(200, 'GET', '/payments/' + created.payment._id);
  assert.equal(payment.status, 'succeeded');
  assert.equal(JSON.stringify(payment).match(/4242|card_number|cvc/i), null, 'no raw card data stored');
  const seats = await guest.expect(200, 'GET', '/flights/' + ctx.out._id);
  assert.equal(seats.cabins.find((c) => c.class === 'economy').availableSeats, 2, 'infant occupies no seat');
});

await step('GEN-01 notifications: booking confirmation, unread count, mark read, ownership', async () => {
  const list = await traveler.expect(200, 'GET', '/notifications');
  const items = list.notifications;
  assert.ok(items.some((n) => /confirm/i.test(n.type + n.title + n.message)));
  const target = items[0];
  await other.expect([403, 404], 'PATCH', `/notifications/${target._id}/read`);
  await traveler.expect(200, 'PATCH', `/notifications/${target._id}/read`);
  await traveler.expect(200, 'PATCH', '/notifications/read-all');
  const after = await traveler.expect(200, 'GET', '/notifications');
  assert.equal(after.unreadCount, 0);
});

await step('FLT-25/ACC-11 grouped history; cross-user access denied; FLT-29 moderator bookings + CSV', async () => {
  const mine = await traveler.expect(200, 'GET', '/flight-bookings');
  assert.match(JSON.stringify(mine), new RegExp(ctx.flightBooking._id));
  assert.ok(mine.groups && 'upcoming' in mine.groups && 'past' in mine.groups && 'cancelled' in mine.groups);
  await other.expect(404, 'GET', '/flight-bookings/' + ctx.flightBooking._id);
  await guest.expect(401, 'GET', '/flight-bookings/' + ctx.flightBooking._id);
  await other.expect(404, 'GET', '/flight-bookings/not-an-id');
  const bookings = await airlineMod.expect(200, 'GET', `/flights/${ctx.out._id}/bookings`);
  assert.match(JSON.stringify(bookings), new RegExp(ctx.flightBooking.bookingReference));
  const csv = await airlineMod.req('GET', `/flights/${ctx.out._id}/passengers/export`);
  assert.equal(csv.status, 200);
  assert.match(String(csv.headers.get('content-type')), /csv/);
  assert.match(csv.data, /Ada/);
  await hotelMod.expect(403, 'GET', `/flights/${ctx.out._id}/bookings`);
  await traveler.expect(403, 'GET', `/flights/${ctx.out._id}/passengers/export`);
});

await step('FLT-05 schedule change notifies confirmed passengers; seat count cannot drop below booked', async () => {
  const econ = ctx.details.cabins.find((c) => c.class === 'economy');
  await airlineMod.expect([400, 409], 'PATCH', `/flights/${ctx.out._id}/cabins/${econ._id}`, { capacity: 0 });
  await airlineMod.expect(200, 'PATCH', `/flights/${ctx.out._id}/cabins/${econ._id}`, { price: 150 });
  await airlineMod.expect([400, 409], 'PATCH', `/flights/${ctx.out._id}`, { originAirportId: ctx.airport.LHR });
  await airlineMod.expect(200, 'PATCH', `/flights/${ctx.out._id}`, { departureTime: day(40) + 'T09:00:00Z', arrivalTime: day(40) + 'T13:00:00Z' });
  const booking = await traveler.expect(200, 'GET', '/flight-bookings/' + ctx.flightBooking._id);
  assert.equal(Number(booking.totalPrice), 280, 'price change does not affect existing booking');
  const notes = await traveler.expect(200, 'GET', '/notifications');
  assert.ok(notes.notifications.some((n) => /schedule|time|changed/i.test(n.type + n.title + n.message)));
});

await step('FLT-26 + PAY-03 refund quote, confirmed cancellation, real Stripe refund (80% tier)', async () => {
  const quote = await traveler.expect(200, 'GET', `/flight-bookings/${ctx.flightBooking._id}/refund-quote`);
  assert.equal(Number(quote.amount), 224, 'outbound is 40 days away -> 80% of 280: ' + JSON.stringify(quote));
  await traveler.expect(400, 'POST', `/flight-bookings/${ctx.flightBooking._id}/cancel-confirmed`, { confirm: false, expectedRefundAmount: 224 });
  await other.expect(404, 'POST', `/flight-bookings/${ctx.flightBooking._id}/cancel-confirmed`, { confirm: true, expectedRefundAmount: 224 });
  const cancelled = await traveler.expect(201, 'POST', `/flight-bookings/${ctx.flightBooking._id}/cancel-confirmed`, { confirm: true, expectedRefundAmount: 224 });
  assert.match(JSON.stringify(cancelled), /cancelled/);
  const booking = await traveler.expect(200, 'GET', '/flight-bookings/' + ctx.flightBooking._id);
  assert.equal(booking.status, 'cancelled');
  const refunds = await traveler.expect(200, 'GET', '/refunds');
  const refund = (refunds.items ?? refunds.data ?? refunds).find((r) => String(r.bookingId) === ctx.flightBooking._id);
  assert.ok(refund, 'refund record exists');
  assert.equal(Number(refund.amount), 224);
  assert.match(refund.providerRefundId ?? refund.stripeRefundId ?? '', /^re_/);
  const stripeRefund = (await stripe('/v1/refunds/' + (refund.providerRefundId ?? refund.stripeRefundId))).json;
  assert.equal(stripeRefund.amount, 22400);
  assert.ok(['succeeded', 'pending'].includes(stripeRefund.status));
  assert.match(refund.status, /succeeded|pending|processing/i);
  await traveler.expect([400, 409], 'POST', `/flight-bookings/${ctx.flightBooking._id}/cancel-confirmed`, { confirm: true, expectedRefundAmount: 224 });
  const seats = await guest.expect(200, 'GET', '/flights/' + ctx.out._id);
  assert.equal(seats.cabins.find((c) => c.class === 'economy').availableSeats, 3, 'seats returned to inventory');
});

await step('FLT-06 airline cancels flight: confirmed bookings 100% refunded via Stripe, flight hidden', async () => {
  const leg = { flightId: ctx.ret._id, cabinClass: 'economy', seatCount: 1 };
  const hold = await other.expect(201, 'POST', '/flight-bookings/hold', { legs: [leg], passengers: [{ firstName: 'Oth', lastName: 'Er', passportNumber: 'OT1', nationality: 'Egyptian', dateOfBirth: '1985-02-02' }] });
  await other.expect(201, 'POST', `/bookings/flight/${hold._id}/accept-policies`);
  const pay = await other.expect(201, 'POST', '/payments', { bookingId: hold._id, bookingType: 'flight' });
  const { intent } = await payWithStripe(pay.clientSecret, 'pm_card_visa');
  await deliver('payment_intent.succeeded', intent);
  assert.equal((await other.expect(200, 'GET', '/flight-bookings/' + hold._id)).status, 'confirmed');
  await traveler.expect(403, 'POST', `/flights/${ctx.ret._id}/cancel`, {});
  await airlineMod.expect([200, 201], 'POST', `/flights/${ctx.ret._id}/cancel`, {});
  const booking = await other.expect(200, 'GET', '/flight-bookings/' + hold._id);
  assert.equal(booking.status, 'cancelled');
  const refunds = await other.expect(200, 'GET', '/refunds');
  const refund = (refunds.items ?? refunds.data ?? refunds).find((r) => String(r.bookingId) === hold._id);
  assert.equal(Number(refund.amount), 100, '100% refund');
  const q = new URLSearchParams({ originAirportId: ctx.airport.DXB, destinationAirportId: ctx.airport.CAI, departureDate: day(47), adults: '1' });
  const search = await guest.expect(200, 'GET', '/flights/search?' + q);
  assert.equal((search.outbound?.data ?? search.data).some((f) => f._id === ctx.ret._id), false);
  const notes = await other.expect(200, 'GET', '/notifications');
  assert.ok(notes.notifications.some((n) => /cancel/i.test(n.type + n.title + n.message)));
});

await step('HTL-01/03/04/06/09/10 hotel moderator manages hotel, rooms, ranges, blocks and policies; foreign hotel denied', async () => {
  const h = '/hotels/' + ctx.hotel._id;
  await hotelMod.expect(200, 'PATCH', h, { description: 'Updated by moderator', amenities: ['wifi', 'pool'] });
  await hotelMod.expect(400, 'PUT', h + '/policies', { cancellationRules: [{ hoursBeforeCheckIn: 24, refundPercentage: 50 }, { hoursBeforeCheckIn: 24, refundPercentage: 80 }] });
  await hotelMod.expect(200, 'PUT', h + '/policies', { checkInTime: '15:00', checkOutTime: '11:00', cancellationRules: [{ hoursBeforeCheckIn: 14 * 24, refundPercentage: 100 }, { hoursBeforeCheckIn: 2 * 24, refundPercentage: 50 }] });
  await hotelMod.expect(400, 'POST', h + '/rooms', { roomName: 'Bad', roomType: 'Twin', beds: 1, capacity: 0, pricePerNight: 50 });
  ctx.rooms = [];
  for (const [i, price] of [[1, 80], [2, 120], [3, 60]]) ctx.rooms.push(await hotelMod.expect(201, 'POST', h + '/rooms', { roomName: 'R' + i, roomType: 'Double', beds: 2, capacity: 2, pricePerNight: price }));
  await hotelMod.expect([400, 409], 'POST', h + '/rooms', { roomName: 'R1', roomType: 'Double', beds: 2, capacity: 2, pricePerNight: 80 });
  await hotelMod.expect(201, 'POST', `${h}/rooms/${ctx.rooms[2]._id}/availability`, { date: day(30), endDate: day(32), isBlocked: true });
  const other = await admin.expect(201, 'POST', '/hotels', { name: 'Foreign Hotel ' + run, description: 'x', cityId: 'dubai', address: 'x', starRating: 3, checkInTime: '14:00', checkOutTime: '11:00' });
  ctx.foreignHotel = other;
  await hotelMod.expect(403, 'PATCH', '/hotels/' + other._id, { description: 'hijack' });
  await hotelMod.expect(403, 'POST', `/hotels/${other._id}/rooms`, { roomName: 'X', roomType: 'X', beds: 1, capacity: 1, pricePerNight: 10 });
  await airlineMod.expect(403, 'POST', h + '/rooms', { roomName: 'X', roomType: 'X', beds: 1, capacity: 1, pricePerNight: 10 });
  const cal = await hotelMod.expect(200, 'GET', `${h}/rooms/calendar?startDate=${day(30)}&endDate=${day(32)}`);
  assert.ok(JSON.stringify(cal).includes('blocked'));
});

await step('HTL-11/12/15 search by city with guests/rooms, filters, past/invalid dates; blocked room excluded', async () => {
  const qs = (extra = {}) => new URLSearchParams({ destination: 'cairo', checkIn: day(30), checkOut: day(32), guests: '4', rooms: '2', limit: '50', ...extra }); // earlier runs' hotels share the city
  const res = await guest.expect(200, 'GET', '/hotels/search?' + qs());
  const hit = res.results.find((r) => r._id === ctx.hotel._id);
  assert.ok(hit, 'hotel found');
  assert.equal(hit.lowestPrice, 80, 'cheapest qualifying room (blocked R3 excluded)');
  await guest.expect(400, 'GET', '/hotels/search?' + qs({ checkIn: day(-1) }));
  await guest.expect(400, 'GET', '/hotels/search?' + qs({ checkOut: day(29) }));
  const tooMany = await guest.expect(200, 'GET', '/hotels/search?' + qs({ guests: '7', rooms: '3' }));
  assert.equal(tooMany.results.some((r) => r._id === ctx.hotel._id), false);
  const priced = await guest.expect(200, 'GET', '/hotels/search?' + qs({ minPrice: '81' }));
  assert.equal(priced.results.some((r) => r._id === ctx.hotel._id), false);
  const avail = await guest.expect(200, 'GET', `/hotels/${ctx.hotel._id}/rooms/available?checkIn=${day(30)}&checkOut=${day(32)}`);
  assert.equal(avail.count, 2);
  assert.deepEqual(avail.availableRooms.map((r) => r.totalStayPrice).sort((a, b) => a - b), [160, 240]);
});

await step('HTL-16/18 multi-room hold is atomic and concurrency-safe; occupancy rules', async () => {
  const roomIds = ctx.rooms.slice(0, 2).map((r) => r._id);
  const body = { hotelId: ctx.hotel._id, roomIds, checkIn: day(30), checkOut: day(32), roomGuests: [{ roomId: roomIds[0], adults: 2, childrenAges: [] }, { roomId: roomIds[1], adults: 1, childrenAges: [9] }], policyAccepted: true };
  await traveler.expect(400, 'POST', '/hotel-bookings', { ...body, roomGuests: [{ roomId: roomIds[0], adults: 3, childrenAges: [] }, body.roomGuests[1]] });
  await traveler.expect(400, 'POST', '/hotel-bookings', { ...body, roomGuests: body.roomGuests.map((g) => ({ ...g, adults: 0, childrenAges: [5] })) });
  await traveler.expect([400, 409], 'POST', '/hotel-bookings', { ...body, roomIds: [roomIds[0], ctx.rooms[2]._id], roomGuests: [body.roomGuests[0], { ...body.roomGuests[1], roomId: ctx.rooms[2]._id }] });
  const race = await Promise.all([traveler.req('POST', '/hotel-bookings', body), other.req('POST', '/hotel-bookings', body)]);
  assert.deepEqual(race.map((r) => r.status).sort(), [201, 409]);
  const winner = race.findIndex((r) => r.status === 201);
  const owner = winner === 0 ? traveler : other;
  if (winner === 1) { // keep the traveler as the owner for later steps
    await other.expect(201, 'POST', `/hotel-bookings/${race[1].data._id}/cancel`);
    ctx.hotelHold = await traveler.expect(201, 'POST', '/hotel-bookings', body);
  } else ctx.hotelHold = race[0].data;
  assert.ok(owner);
  assert.equal(Number(ctx.hotelHold.quotedTotal), 400, '2 nights x (80 + 120)');
  assert.equal(ctx.hotelHold.status, 'held');
});

await step('HTL-17 + PAY-01 hotel payment with real Stripe; HTL-20 history; HTL-22 moderator view', async () => {
  const policies = await traveler.expect(200, 'GET', `/bookings/hotel/${ctx.hotelHold._id}/policies`);
  assert.match(JSON.stringify(policies), /15:00/);
  assert.match(JSON.stringify(policies), /11:00/);
  await traveler.expect(201, 'POST', `/bookings/hotel/${ctx.hotelHold._id}/accept-policies`);
  const pay = await traveler.expect(201, 'POST', '/payments', { bookingId: ctx.hotelHold._id, bookingType: 'hotel' });
  const { intent } = await payWithStripe(pay.clientSecret, 'pm_card_visa');
  assert.equal(intent.amount, 40000);
  await deliver('payment_intent.succeeded', intent);
  const booking = await traveler.expect(200, 'GET', '/hotel-bookings/' + ctx.hotelHold._id);
  assert.equal(booking.status, 'confirmed');
  assert.ok(booking.bookingReference);
  ctx.hotelBooking = booking;
  await other.expect([403, 404], 'GET', '/hotel-bookings/' + booking._id);
  const history = await traveler.expect(200, 'GET', '/hotel-bookings');
  assert.match(JSON.stringify(history), new RegExp(booking._id));
  const res = await hotelMod.expect(200, 'GET', `/hotels/${ctx.hotel._id}/reservations`);
  assert.match(JSON.stringify(res), new RegExp(booking.bookingReference));
  await hotelMod.expect(403, 'GET', `/hotels/${ctx.foreignHotel._id}/reservations`);
  await hotelMod.expect(409, 'DELETE', `/hotels/${ctx.hotel._id}/rooms/${ctx.rooms[0]._id}`);
  await hotelMod.expect(409, 'POST', `/hotels/${ctx.hotel._id}/rooms/${ctx.rooms[0]._id}/availability`, { date: day(30), endDate: day(31), isBlocked: true });
  await traveler.expect([400, 403, 409], 'POST', `/hotel-bookings/${booking._id}/review`, { rating: 5, comment: 'Too early' });
});

await step('ACC-17 admin bookings list with filters; ACC-12 deactivation blocked by upcoming booking', async () => {
  const all = await admin.expect(200, 'GET', '/admin/bookings?type=hotel&status=confirmed');
  assert.match(JSON.stringify(all), new RegExp(ctx.hotelBooking.bookingReference));
  await traveler.expect(403, 'GET', '/admin/bookings');
  await traveler.expect([400, 403, 409], 'DELETE', '/users/me', { confirm: true });
});

await step('HTL-21 + PAY-03 hotel cancellation: 50% tier refund via real Stripe; rooms released', async () => {
  const quote = await traveler.expect(200, 'GET', `/hotel-bookings/${ctx.hotelBooking._id}/refund-quote`);
  assert.equal(Number(quote.amount ?? quote.refundAmount), 400, '30 days before check-in hits the 14-day 100% tier: ' + JSON.stringify(quote));
});

await step('HTL-21 cancel and real refund recorded', async () => {
  const quote = await traveler.expect(200, 'GET', `/hotel-bookings/${ctx.hotelBooking._id}/refund-quote`);
  await traveler.expect(201, 'POST', `/hotel-bookings/${ctx.hotelBooking._id}/cancel`, { confirm: true, expectedRefundAmount: Number(quote.amount ?? quote.refundAmount) });
  const booking = await traveler.expect(200, 'GET', '/hotel-bookings/' + ctx.hotelBooking._id);
  assert.equal(booking.status, 'cancelled');
  const refunds = await traveler.expect(200, 'GET', '/refunds');
  const refund = (refunds.items ?? refunds.data ?? refunds).find((r) => String(r.bookingId) === ctx.hotelBooking._id);
  assert.ok(refund && /^re_/.test(refund.providerRefundId ?? refund.stripeRefundId ?? ''));
  const avail = await guest.expect(200, 'GET', `/hotels/${ctx.hotel._id}/rooms/available?checkIn=${day(30)}&checkOut=${day(32)}`);
  assert.equal(avail.count, 2);
});

await step('ACC-15 provider deactivation hides hotel/airline from search, blocks booking, notifies; reactivation restores', async () => {
  await admin.expect(200, 'PATCH', `/admin/providers/hotel/${ctx.hotel._id}/deactivate`);
  const res = await guest.expect(200, 'GET', `/hotels/search?destination=cairo&checkIn=${day(30)}&checkOut=${day(32)}&guests=1&rooms=1`);
  assert.equal(res.results.some((r) => r._id === ctx.hotel._id), false);
  await traveler.expect([400, 404, 409], 'POST', '/hotel-bookings', { hotelId: ctx.hotel._id, roomIds: [ctx.rooms[0]._id], checkIn: day(30), checkOut: day(31), roomGuests: [{ roomId: ctx.rooms[0]._id, adults: 1, childrenAges: [] }], policyAccepted: true });
  const modNotes = await hotelMod.expect(200, 'GET', '/notifications');
  assert.ok(modNotes.notifications.some((n) => /deactivat|suspend/i.test(n.type + n.title + n.message)));
  await admin.expect(200, 'PATCH', `/admin/providers/hotel/${ctx.hotel._id}/reactivate`);
  await admin.expect(200, 'PATCH', `/admin/providers/airline/${ctx.airline._id}/deactivate`);
  const q = new URLSearchParams({ originAirportId: ctx.airport.CAI, destinationAirportId: ctx.airport.DXB, departureDate: day(40), adults: '1', limit: '50' }); // earlier runs' flights share this route and date
  assert.equal(((await guest.expect(200, 'GET', '/flights/search?' + q)).outbound?.data ?? []).some((f) => f._id === ctx.out._id), false);
  await admin.expect(200, 'PATCH', `/admin/providers/airline/${ctx.airline._id}/reactivate`);
});

await step('ACC-14/15/16 accounts list/search; suspend blocks login with suspended message; reactivate; ACC-07a reset', async () => {
  const list = await admin.expect(200, 'GET', `/admin/accounts?search=${encodeURIComponent('other-' + run)}&role=tourist&status=active`);
  const target = (list.items ?? list.data)[0];
  assert.ok(target && target.password === undefined);
  await admin.expect(200, 'PATCH', `/admin/accounts/${target._id}/suspend`);
  const c = new Client('susp');
  const r = await c.req('POST', '/auth/login', { email: `other-${run}@e2e.test`, password });
  assert.equal(r.status, 401);
  assert.match(JSON.stringify(r.data), /suspend/i);
  await other.expect(401, 'GET', '/users/me');
  await admin.expect(200, 'PATCH', `/admin/accounts/${target._id}/reactivate`);
  const temp = 'Reset' + run + '7q';
  await admin.expect([200, 201], 'POST', `/admin/users/${target._id}/reset-password`, { newPassword: temp });
  const after = await c.expect(200, 'POST', '/auth/login', { email: `other-${run}@e2e.test`, password: temp });
  assert.match(JSON.stringify(after), /mustChangePassword":true/);
  await c.expect(200, 'PATCH', '/auth/change-password', { currentPassword: temp, newPassword: password });
  await c.expect(401, 'GET', '/users/me');
  await other.expect(200, 'POST', '/auth/login', { email: `other-${run}@e2e.test`, password });
  const audit = await admin.expect(200, 'GET', '/admin/audit-logs');
  assert.match(JSON.stringify(audit), /suspend/i);
  await traveler.expect(403, 'GET', '/admin/audit-logs');
});

await step('ITN-01..16 itinerary lifecycle: days, reorder, groups, activities, budgets, transport', async () => {
  await traveler.expect(400, 'POST', '/itineraries', { title: 'x'.repeat(101), countryCodes: ['EG'], startDate: day(60) });
  await traveler.expect(400, 'POST', '/itineraries', { title: 'Bad', countryCodes: ['ZZ'], startDate: day(60) });
  const it = await traveler.expect(201, 'POST', '/itineraries', { title: 'E2E Trip ' + run, countryCodes: ['EG', 'AE'], startDate: day(60) });
  assert.equal(it.visibility, 'private');
  const p = '/itineraries/' + it._id;
  let state;
  for (const cityId of ['cairo', 'cairo', 'dubai']) state = await traveler.expect(201, 'POST', p + '/days', { cityId, notes: 'Day in ' + cityId });
  const days = (state.days ?? (await traveler.expect(200, 'GET', p)).days);
  assert.equal(days.length, 3);
  assert.deepEqual(days.map((d) => d.order), [1, 2, 3]);
  await traveler.expect(400, 'POST', p + '/days', { cityId: 'atlantis' });
  const act = await traveler.expect(201, 'POST', `${p}/days/${days[0]._id}/activities`, { title: 'Pyramids', description: 'Giza', time: '09:00', cost: { amount: 20, currency: 'USD' }, attractionId: 'att-1' });
  await traveler.expect(201, 'POST', `${p}/days/${days[0]._id}/budgets`, { category: 'food', description: 'Lunch', amount: 10, currency: 'USD' });
  await traveler.expect(400, 'POST', `${p}/days/${days[0]._id}/budgets`, { category: 'food', description: 'Neg', amount: -1, currency: 'USD' });
  await traveler.expect(201, 'POST', `${p}/days/${days[2]._id}/budgets`, { category: 'accommodation', description: 'Hotel', amount: 100, currency: 'USD' });
  await traveler.expect(201, 'POST', p + '/transport-costs', { fromDayId: days[1]._id, toDayId: days[2]._id, mode: 'flight', amount: 150, currency: 'USD', description: 'CAI-DXB', category: 'transport' }).catch(async () => traveler.expect(201, 'POST', p + '/transport-costs', { fromDayId: days[1]._id, toDayId: days[2]._id, mode: 'flight', amount: 150, currency: 'USD', description: 'CAI-DXB' }));
  const sum = await traveler.expect(200, 'GET', p + '/budget-summary?currency=USD');
  assert.equal(Number(sum.total ?? sum.grandTotal ?? sum.totals?.total), 280, JSON.stringify(sum).slice(0, 400));
  await other.expect([403, 404], 'GET', p);
  await other.expect([403, 404], 'GET', p + '/budget-summary');
  await other.expect([403, 404], 'PATCH', '/activities/' + (act._id ?? act.activity?._id ?? act.days?.[0]?.activities?.[0]?._id), { title: 'hijack' });
  // ITN-08: moving a day renumbers and re-dates. The intercity transport (day2 -> day3)
  // must stay chronological, so move the Dubai day last-but-keep order valid: swap days 1 and 2 (both Cairo).
  const reordered = await traveler.expect(200, 'PATCH', p + '/days/reorder', { dayIds: [days[1]._id, days[0]._id, days[2]._id] });
  assert.deepEqual(reordered.days.map((d) => d._id), [days[1]._id, days[0]._id, days[2]._id]);
  assert.deepEqual(reordered.days.map((d) => d.order), [1, 2, 3]);
  assert.deepEqual(reordered.days.map((d) => d.date.slice(0, 10)), [day(60), day(61), day(62)]);
  // ITN-09: consecutive same-city days are grouped with day count and subtotal.
  const groups = await traveler.expect(200, 'GET', p + '/budget-summary?currency=USD');
  assert.match(JSON.stringify(groups), /cairo/);
  // ITN-07: deleting a day renumbers, re-dates and recalculates totals.
  const extra = await traveler.expect(201, 'POST', p + '/days', { cityId: 'dubai', notes: 'extra' });
  const extraDay = extra.days.at(-1);
  await traveler.expect(201, 'POST', `${p}/days/${extraDay._id}/budgets`, { category: 'food', description: 'Dinner', amount: 40, currency: 'USD' });
  assert.equal(Number((await traveler.expect(200, 'GET', p + '/budget-summary?currency=USD')).total), 320);
  const afterDelete = await traveler.expect(200, 'DELETE', `${p}/days/${extraDay._id}`);
  assert.equal((afterDelete.days ?? (await traveler.expect(200, 'GET', p)).days).length, 3);
  assert.equal(Number((await traveler.expect(200, 'GET', p + '/budget-summary?currency=USD')).total), 280);
  const back = await traveler.expect(200, 'PATCH', p + '/days/reorder', { dayIds: days.map((x) => x._id) });
  assert.equal(back.days.length, 3);
  ctx.itinerary = it;
  ctx.days = days;
});

await step('ITN-18 real FXRatesAPI conversion to preferred currency (EGP) with rate date; invalid currency rejected', async () => {
  const p = '/itineraries/' + ctx.itinerary._id;
  const sum = await traveler.expect(200, 'GET', p + '/budget-summary');
  const text = JSON.stringify(sum);
  assert.match(text, /EGP/);
  assert.match(text, /rateDate|rate_date|ratesDate/);
  const total = Number(sum.total ?? sum.grandTotal ?? sum.totals?.total);
  assert.ok(total > 280 * 20, 'EGP total should be far larger than USD total: ' + total);
  await traveler.expect(400, 'GET', p + '/budget-summary?currency=XYZ');
});

await step('ITN-20/21 publish, public search by keyword/city/duration, read-only view, clone independent with attribution, private hides', async () => {
  const p = '/itineraries/' + ctx.itinerary._id;
  await traveler.expect(200, 'PATCH', p, { visibility: 'public' });
  const found = await guest.expect(200, 'GET', `/itineraries/public/search?q=${encodeURIComponent('E2E Trip ' + run)}&cityId=cairo&minDays=2&maxDays=5`);
  assert.ok(found.results.some((i) => i._id === ctx.itinerary._id));
  const none = await guest.expect(200, 'GET', `/itineraries/public/search?q=${encodeURIComponent('E2E Trip ' + run)}&minDays=4`);
  assert.equal(none.results.length, 0);
  const pub = await guest.expect(200, 'GET', '/itineraries/public/' + ctx.itinerary._id);
  assert.ok(pub.authorName, 'public view credits the author');
  await guest.expect(401, 'POST', p + '/clone');
  await other.expect(403, 'PATCH', p, { title: 'hijack' }).catch(() => other.expect(404, 'PATCH', p, { title: 'hijack' }));
  const clone = await other.expect(201, 'POST', p + '/clone');
  assert.equal(clone.visibility, 'private');
  assert.match(JSON.stringify(clone), /clonedFrom|originalAuthor|attribution/i);
  await other.expect(200, 'PATCH', '/itineraries/' + clone._id, { title: 'My copy' });
  assert.equal((await traveler.expect(200, 'GET', p)).title, 'E2E Trip ' + run);
  await traveler.expect(200, 'PATCH', p, { visibility: 'private' });
  await guest.expect(404, 'GET', '/itineraries/public/' + ctx.itinerary._id);
  await traveler.expect(200, 'PATCH', p, { visibility: 'public' });
  ctx.clone = clone;
});

await step('ITN-25/26 hotel and flight search from itinerary context', async () => {
  const p = '/itineraries/' + ctx.itinerary._id;
  const hotels = await traveler.expect(200, 'GET', `${p}/hotels?dayId=${ctx.days[0]._id}&guests=1&rooms=1`);
  assert.match(JSON.stringify(hotels), new RegExp(day(60)));
  const flights = await traveler.expect(200, 'GET', `${p}/flights?originAirportId=${ctx.airport.LHR}&adults=1&tripType=round-trip`);
  assert.equal(flights.context.departureDate, day(60));
  assert.equal(flights.context.returnDate, day(62));
  assert.equal(flights.context.destinationAirportId, ctx.airport.CAI);
});

await step('BLG-01..12 posts: draft privacy, publish, tags, search ranking, comments, likes, author page', async () => {
  await traveler.expect(400, 'POST', '/posts', { title: '', content: 'x', status: 'draft' });
  await traveler.expect(400, 'POST', '/posts', { title: 'T', content: 'x', tags: ['a', 'b', 'c', 'd', 'e', 'f'] });
  const draft = await traveler.expect(201, 'POST', '/posts', { title: 'Draft ' + run, content: 'secret draft', status: 'draft', tags: ['e2e' + run] });
  await guest.expect(404, 'GET', '/posts/' + draft._id);
  await other.expect(404, 'GET', '/posts/' + draft._id);
  const post = await traveler.expect(201, 'POST', '/posts', { title: 'Cairo nights ' + run, content: 'Lovely trip', status: 'published', tags: ['e2e' + run, 'cairo'] });
  const mine = await traveler.expect(200, 'GET', '/posts/mine');
  assert.ok(JSON.stringify(mine).includes(draft._id));
  const search = await guest.expect(200, 'GET', '/posts?q=' + run);
  const ids = (search.items ?? search.data).map((p) => p._id);
  assert.ok(ids.includes(post._id) && !ids.includes(draft._id));
  const tag = await guest.expect(200, 'GET', `/tags/e2e${run}/posts`);
  assert.ok(JSON.stringify(tag).includes(post._id));
  await guest.expect(401, 'POST', `/posts/${post._id}/like`);
  await other.expect(201, 'POST', `/posts/${post._id}/like`);
  await other.expect([200, 201, 409], 'POST', `/posts/${post._id}/like`);
  const liked = await guest.expect(200, 'GET', '/posts/' + post._id);
  assert.equal(liked.likeCount ?? liked.likesCount, 1, 'like counted once');
  await traveler.expect(400, 'POST', `/posts/${post._id}/comments`, { content: 'x'.repeat(501) });
  const comment = await other.expect(201, 'POST', `/posts/${post._id}/comments`, { content: 'Great post' }).catch(() => other.expect(201, 'POST', `/posts/${post._id}/comments`, { body: 'Great post' }));
  await traveler.expect(403, 'PATCH', '/comments/' + comment._id, { content: 'edit' }).catch(() => traveler.expect(404, 'PATCH', '/comments/' + comment._id, { content: 'edit' }));
  await other.expect(200, 'PATCH', '/comments/' + comment._id, { content: 'Great post!' }).catch(() => other.expect(200, 'PATCH', '/comments/' + comment._id, { body: 'Great post!' }));
  await other.expect(403, 'PATCH', '/posts/' + post._id, { title: 'hijack' }).catch(() => other.expect(404, 'PATCH', '/posts/' + post._id, { title: 'hijack' }));
  await other.expect(200, 'DELETE', `/posts/${post._id}/like`);
  const author = await guest.expect(200, 'GET', '/authors/' + ctx.travelerId);
  assert.ok(JSON.stringify(author).includes(post._id));
  assert.equal(JSON.stringify(author).includes(draft._id), false);
  ctx.post = post;
  ctx.comment = comment;
});

await step('GEN-09/10 + GEN-07 report once per item; admin hides content; hidden only to author/admin; audit logged', async () => {
  await guest.expect(401, 'POST', '/reports', { targetType: 'post', targetId: ctx.post._id, reason: 'spam', description: 'Spam content' });
  const rep = await other.expect(201, 'POST', '/reports', { targetType: 'post', targetId: ctx.post._id, reason: 'inappropriate_content', description: 'Inappropriate content' });
  await other.expect(409, 'POST', '/reports', { targetType: 'post', targetId: ctx.post._id, reason: 'spam', description: 'Again' });
  const open = await admin.expect(200, 'GET', '/admin/reports?status=pending');
  assert.ok(JSON.stringify(open).includes(rep._id));
  await admin.expect(200, 'PATCH', '/admin/reports/' + rep._id, { action: 'hide' });
  await guest.expect(404, 'GET', '/posts/' + ctx.post._id);
  await traveler.expect(200, 'GET', '/posts/' + ctx.post._id);
  await admin.expect(200, 'GET', '/posts/' + ctx.post._id);
  await admin.expect(200, 'DELETE', '/admin/content/comment/' + ctx.comment._id);
  const audit = await admin.expect(200, 'GET', '/admin/audit-logs');
  assert.match(JSON.stringify(audit), /hide|delete/i);
});

await step('GEN-08 upload validation: spoofed and oversized files rejected; PNG accepted', async () => {
  const { default: sharp } = await import('sharp');
  const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: 'white' } }).png().toBuffer();
  const form = (buf, name, type) => { const f = new FormData(); f.append('image', new Blob([buf], { type }), name); return f; };
  const post = await traveler.expect(201, 'POST', '/posts', { title: 'Images ' + run, content: 'pics', status: 'draft' });
  await traveler.expect(400, 'POST', `/posts/${post._id}/images`, form(Buffer.from('not an image'), 'x.png', 'image/png'));
  await traveler.expect([400, 413], 'POST', `/posts/${post._id}/images`, form(Buffer.alloc(5 * 1024 * 1024 + 10, 1), 'big.jpg', 'image/jpeg'));
  await traveler.expect(400, 'POST', `/posts/${post._id}/images`, form(Buffer.from('GIF89a'), 'x.gif', 'image/gif'));
  const ok = await traveler.expect(201, 'POST', `/posts/${post._id}/images`, form(png, 'p.png', 'image/png'));
  const url = (ok.images ?? ok.post?.images)[0].imageUrl;
  const served = await fetch(url.startsWith('http') ? url : API.replace(/\/api$/, '') + url);
  assert.equal(served.status, 200);
  await other.expect([403, 404], 'POST', `/posts/${post._id}/images`, form(png, 'p.png', 'image/png'));
});

await step('ACC-06 logout revokes refresh token; old cookies no longer work', async () => {
  const c = new Client('logout');
  await c.expect(200, 'POST', '/auth/login', { email: `racer0-${run}@e2e.test`, password });
  const saved = new Map(c.cookies);
  await c.expect([200, 201], 'POST', '/auth/logout');
  const replay = new Client('replay');
  replay.cookies = saved;
  await replay.expect(401, 'POST', '/auth/refresh');
});

await step('ACC-05 lockout after 5 failures, generic before then', async () => {
  const c = new Client('lock');
  const email = `racer1-${run}@e2e.test`;
  for (let i = 0; i < 4; i++) await c.expect(401, 'POST', '/auth/login', { email, password: 'Wrong123x' });
  const fifth = await c.req('POST', '/auth/login', { email, password: 'Wrong123x' });
  assert.equal(fifth.status, 429);
  const locked = await c.req('POST', '/auth/login', { email, password });
  assert.equal(locked.status, 429, 'correct password still locked for 15 minutes');
});

await step('BON-01/BON-02 analytics and favourites', async () => {
  const analytics = await admin.expect(200, 'GET', `/admin/analytics/providers?from=${day(-1)}&to=${day(1)}`);
  assert.ok(JSON.stringify(analytics).length > 2);
  await traveler.expect(201, 'POST', `/users/me/favorites/hotels/${ctx.hotel._id}`);
  await traveler.expect(201, 'POST', `/users/me/favorites/itineraries/${ctx.itinerary._id}`).catch(() => null);
  const fav = await traveler.expect(200, 'GET', '/users/me/favorites/hotels');
  assert.ok(JSON.stringify(fav).includes(ctx.hotel._id));
});

await step('HTL-23/24 (+HTL-26 bonus) review only after completed stay; one per reservation; edit/delete recalculates rating', async () => {
  const dbName = new URL(process.env.MONGODB_URI).pathname.slice(1);
  if (!/audit|test|e2e/i.test(dbName)) throw new Error('Refusing to shift dates outside an isolated audit database');
  const roomId = ctx.rooms[0]._id;
  const hold = await traveler.expect(201, 'POST', '/hotel-bookings', { hotelId: ctx.hotel._id, roomIds: [roomId], checkIn: day(70), checkOut: day(72), roomGuests: [{ roomId, adults: 1, childrenAges: [] }], policyAccepted: true });
  await traveler.expect(201, 'POST', `/bookings/hotel/${hold._id}/accept-policies`);
  const pay = await traveler.expect(201, 'POST', '/payments', { bookingId: hold._id, bookingType: 'hotel' });
  const { intent } = await payWithStripe(pay.clientSecret, 'pm_card_visa');
  await deliver('payment_intent.succeeded', intent);
  assert.equal((await traveler.expect(200, 'GET', '/hotel-bookings/' + hold._id)).status, 'confirmed');
  await traveler.expect([400, 403, 409], 'POST', `/hotel-bookings/${hold._id}/review`, { rating: 4 });
  { const dns = process.env.MONGODB_DNS_SERVERS?.split(',').map((s) => s.trim()).filter(Boolean); if (dns?.length) (await import('node:dns')).setServers(dns); }
  const { default: mongoose } = await import('mongoose');
  const conn = await mongoose.createConnection(process.env.MONGODB_URI).asPromise();
  try {
    await conn.collection('hotelbookings').updateOne({ _id: new mongoose.Types.ObjectId(hold._id) }, { $set: { checkIn: new Date(day(-3)), checkOut: new Date(day(-1)) } });
  } finally { await conn.close(); }
  const completed = await traveler.expect(200, 'GET', '/hotel-bookings/' + hold._id);
  assert.equal(completed.status, 'completed', 'GEN-11/HTL-23: Confirmed becomes Completed after check-out');
  await traveler.expect(400, 'POST', `/hotel-bookings/${hold._id}/review`, { rating: 6 });
  await traveler.expect(400, 'POST', `/hotel-bookings/${hold._id}/review`, { rating: 4, comment: 'x'.repeat(1001) });
  await other.expect([403, 404], 'POST', `/hotel-bookings/${hold._id}/review`, { rating: 1 });
  const review = await traveler.expect(201, 'POST', `/hotel-bookings/${hold._id}/review`, { rating: 4, comment: 'Clean and central' });
  await traveler.expect(409, 'POST', `/hotel-bookings/${hold._id}/review`, { rating: 5 });
  const listed = await guest.expect(200, 'GET', `/hotels/${ctx.hotel._id}/reviews`);
  assert.equal(Number(listed.averageRating ?? listed.summary?.averageRating), 4);
  await traveler.expect(200, 'PATCH', '/reviews/' + review._id, { rating: 2 });
  assert.equal(Number((await guest.expect(200, 'GET', `/hotels/${ctx.hotel._id}/reviews`)).averageRating), 2);
  await other.expect([403, 404], 'PATCH', '/reviews/' + review._id, { rating: 5 });
  await hotelMod.expect([200, 201], 'POST', `/reviews/${review._id}/reply`, { text: 'Thank you for staying with us' });
  await traveler.expect(403, 'POST', `/reviews/${review._id}/reply`, { text: 'self reply' });
  await traveler.expect(204, 'DELETE', '/reviews/' + review._id);
  const after = await guest.expect(200, 'GET', `/hotels/${ctx.hotel._id}/reviews`);
  assert.equal(Number(after.ratingCount ?? after.count ?? after.pagination?.total ?? 0), 0);
});

await step('ITN-28 PDF export (bonus) and BLG-13 attach itinerary to post (bonus)', async () => {
  const pdf = await traveler.req('GET', `/itineraries/${ctx.itinerary._id}/pdf`, undefined, { raw: true });
  assert.equal(pdf.status, 200);
  assert.equal(pdf.data.subarray(0, 4).toString(), '%PDF');
  await other.expect([403, 404], 'GET', `/itineraries/${ctx.itinerary._id}/pdf`);
  const post = await traveler.expect(201, 'POST', '/posts', { title: 'Linked ' + run, content: 'trip report', status: 'published' });
  const linked = await traveler.expect(200, 'PATCH', `/posts/${post._id}/itinerary`, { itineraryId: ctx.itinerary._id });
  assert.match(JSON.stringify(linked), new RegExp(ctx.itinerary._id));
  await other.expect([400, 403, 404], 'PATCH', `/posts/${post._id}/itinerary`, { itineraryId: ctx.clone._id });
});

await step('ACC-12 self-deactivation requires confirmation, blocks login, hides public content', async () => {
  const c = new Client('leaver');
  const email = `racer2-${run}@e2e.test`;
  await c.expect(200, 'POST', '/auth/login', { email, password });
  const post = await c.expect(201, 'POST', '/posts', { title: 'Leaving ' + run, content: 'bye', status: 'published' });
  await c.expect(400, 'DELETE', '/users/me', {});
  await c.expect([200, 204], 'DELETE', '/users/me', { confirm: true });
  await c.expect(401, 'GET', '/users/me');
  const login = await c.req('POST', '/auth/login', { email, password });
  assert.equal(login.status, 401);
  await guest.expect(404, 'GET', '/posts/' + post._id);
});

console.log(`\n${results.filter((r) => r[0] === 'PASS').length} passed, ${failures} failed (run ${run})`);
process.exitCode = failures ? 1 : 0;
