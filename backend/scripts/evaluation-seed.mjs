// Final-evaluation seed (SP1_Final_Evaluation_Student_Pack.xlsx, sheet "Seed List").
//
//   node scripts/evaluation-seed.mjs seed    --date YYYY-MM-DD --confirm-db <database name>
//   node scripts/evaluation-seed.mjs reset   --date YYYY-MM-DD --confirm-db <database name>   (wipe + seed)
//   node scripts/evaluation-seed.mjs wipe    --confirm-db <database name>
//   node scripts/evaluation-seed.mjs reapply --confirm-db <database name> [--only lock,hold,session]
//   node scripts/evaluation-seed.mjs verify                                   (read-only check of every Seed List row)
//
// --date is the evaluation day D; every date in the Seed List is relative to it (D+5, D+9, ...).
// Everything is created through the running backend API (E2E_API, default http://localhost:3001),
// so validation, policies and notifications run exactly as in the app. Confirmed bookings are paid
// with real Stripe TEST PaymentIntents (card pm_card_visa). When the Stripe CLI forwards webhooks the
// booking is confirmed by Stripe's own event; otherwise the script delivers the real PaymentIntent as a
// webhook signed with STRIPE_WEBHOOK_SECRET. Direct database writes are used only for what the API
// cannot do by design: moving finished stays/flights into the past and expiring 10-minute holds.
//
// Every seeded account uses the e-mail domain @giu-eval.test; created providers are listed in the
// `evaluation_seed` collection. `wipe` removes exactly that data (and anything linked to it) and
// nothing else. Reference data (countries, cities, airports, attractions) is never modified: run
// `npm run seed` first to import the official datasets.
//
// Output (git-ignored): <repo>/evaluation/credentials.md and <repo>/evaluation/seed-report.md.
// Env: MONGODB_URI, ADMIN_EMAIL, ADMIN_PASSWORD, STRIPE_SECRET_KEY (test), STRIPE_WEBHOOK_SECRET,
//      optional EVAL_PASSWORD (otherwise one is generated and kept in evaluation/credentials.md),
//      optional EVAL_SECOND_CITY / EVAL_SECOND_AIRPORT (default luxor / LXR, from the official Mock Data workbook; leave unset).
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';

const [command, ...rest] = process.argv.slice(2);
const arg = (name) => { const i = rest.indexOf('--' + name); return i >= 0 ? rest[i + 1] : undefined; };
if (!['seed', 'reset', 'wipe', 'reapply', 'verify'].includes(command)) {
  console.error('Usage: node scripts/evaluation-seed.mjs <seed|reset|wipe|reapply|verify> [--date YYYY-MM-DD] --confirm-db <database name>');
  process.exit(1);
}

const API = (process.env.E2E_API ?? 'http://localhost:3001') + '/api';
const DOMAIN = 'giu-eval.test';
const OUT = fileURLToPath(new URL('../../evaluation/', import.meta.url));
const FILES = OUT + 'test-files/';
const SECOND_CITY = process.env.EVAL_SECOND_CITY ?? 'luxor';
const SECOND_AIRPORT = process.env.EVAL_SECOND_AIRPORT ?? 'LXR';
const DAY_MS = 86_400_000;
// F4/F6/F12 must not share F1's route (CAI -> second city). DXB is the usual stand-in for Luxor, so they fly to CDG then.
const OTHER_AIRPORT = SECOND_AIRPORT === 'DXB' ? 'CDG' : 'DXB';

// ---------------------------------------------------------------- safety checks
const uri = process.env.MONGODB_URI;
if (!uri) throw new Error('MONGODB_URI is required');
const dbName = decodeURIComponent(new URL(uri.replace(/^mongodb\+srv:/, 'http:').replace(/^mongodb:/, 'http:')).pathname.slice(1));
if (!dbName) throw new Error('MONGODB_URI must name a database');
if (command !== 'verify' && arg('confirm-db') !== dbName) {
  throw new Error(`Refusing to change data: pass --confirm-db ${dbName} to confirm the target database.`);
}
if (['seed', 'reset', 'reapply'].includes(command)) {
  if (!/^(sk|rk)_test_/.test(process.env.STRIPE_SECRET_KEY ?? '')) throw new Error('A Stripe TEST secret key (sk_test_/rk_test_) is required');
  if (!process.env.ADMIN_EMAIL || !process.env.ADMIN_PASSWORD) throw new Error('ADMIN_EMAIL and ADMIN_PASSWORD (the seeded admin, row A1) are required');
}

// Optional public resolvers for Atlas SRV lookups when the local DNS gives Node bad answers (same as the backend).
const dnsServers = process.env.MONGODB_DNS_SERVERS?.split(',').map((s) => s.trim()).filter(Boolean);
if (dnsServers?.length) (await import('node:dns')).setServers(dnsServers);
const db = await mongoose.createConnection(uri).asPromise();
const oid = (id) => new mongoose.Types.ObjectId(String(id));

// ---------------------------------------------------------------- dates
let D;
if (['seed', 'reset'].includes(command)) {
  const raw = arg('date');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw ?? '')) throw new Error('--date YYYY-MM-DD (the evaluation day D) is required');
  D = new Date(raw + 'T00:00:00Z');
  if (D.getTime() < Date.parse(new Date().toISOString().slice(0, 10))) throw new Error('The evaluation date must be today or later');
}
const dPlus = (n) => new Date(D.getTime() + n * DAY_MS).toISOString().slice(0, 10);
// "Past" data must be in the past both now and on D.
const pastBase = () => Math.min(D?.getTime() ?? Date.now(), Date.parse(new Date().toISOString().slice(0, 10)));
const pastDay = (n) => new Date(pastBase() - n * DAY_MS).toISOString().slice(0, 10);

/** Converts a local wall-clock time at an IANA zone to an ISO string with that zone's offset. */
function localIso(date, time, timeZone) {
  const guess = new Date(`${date}T${time}:00Z`);
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    .formatToParts(guess).map((p) => [p.type, p.value]));
  const asLocal = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute);
  const offsetMin = Math.round((asLocal - guess.getTime()) / 60000);
  const sign = offsetMin >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMin);
  return `${date}T${time}:00${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
}
const addMinutes = (iso, minutes) => new Date(Date.parse(iso) + minutes * 60000).toISOString();

// ---------------------------------------------------------------- API client
class Client {
  constructor(label) { this.label = label; this.cookies = new Map(); }
  async call(method, path, body, { expect } = {}) {
    const headers = {};
    if (this.cookies.size) headers.cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    let payload;
    if (body instanceof FormData) payload = body;
    else if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(API + path, { method, headers, body: payload });
    for (const c of res.headers.getSetCookie?.() ?? []) { const [pair] = c.split(';'); const i = pair.indexOf('='); this.cookies.set(pair.slice(0, i), pair.slice(i + 1)); }
    const data = (res.headers.get('content-type') ?? '').includes('json') ? await res.json() : await res.text();
    if (expect ? !expect.includes(res.status) : res.status >= 400) {
      throw new Error(`[${this.label}] ${method} ${path} -> ${res.status} ${JSON.stringify(data).slice(0, 400)}`);
    }
    return data;
  }
  login(email, password) { return this.call('POST', '/auth/login', { email, password }); }
}
const fileForm = (field, name, type = name.endsWith('.png') ? 'image/png' : 'image/jpeg') => {
  const form = new FormData();
  form.append(field, new Blob([readFileSync(FILES + name)], { type }), name);
  return form;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const idOf = (doc) => String(doc?._id ?? doc?.id);

// ---------------------------------------------------------------- Stripe (test mode only)
async function stripe(path, body) {
  const res = await fetch('https://api.stripe.com' + path, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + process.env.STRIPE_SECRET_KEY, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body ? new URLSearchParams(body) : undefined,
  });
  const data = await res.json();
  if (data.error) throw new Error('Stripe: ' + data.error.message);
  if (data.livemode) throw new Error('Refusing: Stripe returned a live-mode object');
  return data;
}
const bookingCollection = (type) => (type === 'flight' ? 'flightbookings' : 'hotelbookings');
async function waitForStatus(type, bookingId, status, ms) {
  for (let waited = 0; waited <= ms; waited += 500) {
    const b = await db.collection(bookingCollection(type)).findOne({ _id: oid(bookingId) });
    if (b?.status === status) return true;
    await sleep(500);
  }
  return false;
}
/** Pays a held booking with a real Stripe test PaymentIntent and waits until it is Confirmed. */
async function pay(client, type, bookingId) {
  await client.call('POST', `/bookings/${type}/${bookingId}/accept-policies`);
  const payment = await client.call('POST', '/payments', { bookingId, bookingType: type });
  const intentId = payment.clientSecret.split('_secret_')[0];
  await stripe(`/v1/payment_intents/${intentId}/confirm`, { payment_method: 'pm_card_visa', return_url: 'http://localhost:3000/' });
  const intent = await stripe('/v1/payment_intents/' + intentId);
  if (intent.status !== 'succeeded') throw new Error(`Stripe test payment ${intentId} did not succeed (${intent.status})`);
  // With `stripe listen` running, Stripe's own webhook confirms the booking.
  if (await waitForStatus(type, bookingId, 'confirmed', 8000)) return intentId;
  if (!process.env.STRIPE_WEBHOOK_SECRET) throw new Error('Booking not confirmed: start `stripe listen` or set STRIPE_WEBHOOK_SECRET');
  const event = JSON.stringify({ id: 'evt_seed_' + randomUUID().replace(/-/g, ''), object: 'event', livemode: false, type: 'payment_intent.succeeded', data: { object: intent } });
  const t = Math.floor(Date.now() / 1000);
  const signature = createHmac('sha256', process.env.STRIPE_WEBHOOK_SECRET).update(`${t}.${event}`).digest('hex');
  const res = await fetch(API + '/payments/webhook', { method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': `t=${t},v1=${signature}` }, body: event });
  if (res.status >= 300) throw new Error('Webhook delivery failed: ' + res.status);
  if (!(await waitForStatus(type, bookingId, 'confirmed', 15000))) throw new Error(`${type} booking ${bookingId} was not confirmed`);
  return intentId;
}

// ---------------------------------------------------------------- manifest + credentials
const manifestCol = db.collection('evaluation_seed');
const credentialsFile = OUT + 'credentials.md';
function evalPassword() {
  if (process.env.EVAL_PASSWORD) return process.env.EVAL_PASSWORD;
  if (existsSync(credentialsFile)) {
    const m = readFileSync(credentialsFile, 'utf8').match(/^Password for every seeded account: `([^`]+)`/m);
    if (m) return m[1];
  }
  return 'Eval' + randomBytes(5).toString('hex') + '7';
}

// ---------------------------------------------------------------- wipe
async function wipe() {
  const manifest = await manifestCol.findOne({ _id: 'manifest' });
  const users = await db.collection('users').find({ email: new RegExp(`@${DOMAIN.replace('.', '\\.')}$`, 'i') }).project({ _id: 1 }).toArray();
  const userIds = users.map((u) => u._id);
  const liveNames = manifest?.liveProviderNames ?? [];
  const airlineIds = [...(manifest?.airlines ?? []).map(oid), ...(await db.collection('airlines').find({ name: { $in: liveNames } }).project({ _id: 1 }).toArray()).map((a) => a._id)];
  const hotelIds = [...(manifest?.hotels ?? []).map(oid), ...(await db.collection('hotels').find({ name: { $in: liveNames } }).project({ _id: 1 }).toArray()).map((h) => h._id)];
  const flightIds = (await db.collection('flights').find({ airlineId: { $in: airlineIds } }).project({ _id: 1 }).toArray()).map((f) => f._id);
  const roomIds = (await db.collection('rooms').find({ hotelId: { $in: hotelIds } }).project({ _id: 1 }).toArray()).map((r) => r._id);
  const flightBookingIds = (await db.collection('flightbookings').find({ $or: [{ userId: { $in: userIds } }, { 'legs.flightId': { $in: flightIds } }] }).project({ _id: 1 }).toArray()).map((b) => b._id);
  const hotelBookingIds = (await db.collection('hotelbookings').find({ $or: [{ ownerId: { $in: userIds } }, { hotelId: { $in: hotelIds } }] }).project({ _id: 1 }).toArray()).map((b) => b._id);
  const bookingIds = [...flightBookingIds, ...hotelBookingIds];
  const postIds = (await db.collection('posts').find({ authorId: { $in: userIds } }).project({ _id: 1 }).toArray()).map((p) => p._id);
  const commentIds = (await db.collection('comments').find({ $or: [{ authorId: { $in: userIds } }, { postId: { $in: postIds } }] }).project({ _id: 1 }).toArray()).map((c) => c._id);
  const reviewIds = (await db.collection('reviews').find({ $or: [{ authorId: { $in: userIds } }, { hotelId: { $in: hotelIds } }] }).project({ _id: 1 }).toArray()).map((r) => r._id);
  const itineraryIds = (await db.collection('itineraries').find({ ownerId: { $in: userIds } }).project({ _id: 1 }).toArray()).map((i) => i._id);
  const targets = [...postIds, ...commentIds, ...reviewIds, ...itineraryIds];
  const both = (ids) => [...ids, ...ids.map(String)];
  const del = async (name, filter) => (await db.collection(name).deleteMany(filter)).deletedCount;
  const counts = {
    reports: await del('reports', { $or: [{ reporterId: { $in: userIds } }, { targetId: { $in: both(targets) } }] }),
    likes: await del('likes', { $or: [{ userId: { $in: userIds } }, { postId: { $in: postIds } }] }),
    comments: await del('comments', { _id: { $in: commentIds } }),
    posts: await del('posts', { _id: { $in: postIds } }),
    reviews: await del('reviews', { _id: { $in: reviewIds } }),
    itineraries: await del('itineraries', { _id: { $in: itineraryIds } }),
    refunds: await del('refunds', { $or: [{ userId: { $in: userIds } }, { bookingId: { $in: bookingIds } }] }),
    payments: await del('payments', { $or: [{ userId: { $in: userIds } }, { bookingId: { $in: bookingIds } }] }),
    flightchanges: await del('flightchanges', { bookingId: { $in: bookingIds } }),
    flightseatreservations: await del('flightseatreservations', { $or: [{ flightId: { $in: flightIds } }, { bookingId: { $in: bookingIds } }] }),
    flightbookings: await del('flightbookings', { _id: { $in: flightBookingIds } }),
    hotelroomnightlocks: await del('hotelroomnightlocks', { $or: [{ roomId: { $in: roomIds } }, { bookingId: { $in: hotelBookingIds } }] }),
    hotelbookings: await del('hotelbookings', { _id: { $in: hotelBookingIds } }),
    roomavailabilities: await del('roomavailabilities', { roomId: { $in: roomIds } }),
    rooms: await del('rooms', { _id: { $in: roomIds } }),
    flights: await del('flights', { _id: { $in: flightIds } }),
    moderatorassignments: await del('moderatorassignments', { $or: [{ moderatorId: { $in: userIds } }, { airlineId: { $in: airlineIds } }, { hotelId: { $in: hotelIds } }] }),
    airlines: await del('airlines', { _id: { $in: airlineIds } }),
    hotels: await del('hotels', { _id: { $in: hotelIds } }),
    notifications: await del('notifications', { userId: { $in: userIds } }),
    users: await del('users', { _id: { $in: userIds } }),
  };
  await manifestCol.deleteOne({ _id: 'manifest' });
  // Audit-log entries are history and are kept (row LOG1 needs earlier admin actions).
  console.log('Wiped evaluation data:', Object.entries(counts).filter(([, n]) => n).map(([k, n]) => `${k} ${n}`).join(', ') || 'nothing to remove');
}

// ---------------------------------------------------------------- re-apply time-sensitive rows
async function reapply(only) {
  const manifest = await manifestCol.findOne({ _id: 'manifest' });
  if (!manifest) throw new Error('No evaluation seed found: run the seed first');
  const password = evalPassword();
  const want = (k) => !only || only.includes(k);
  const done = [];
  if (want('lock')) {
    // U4: five consecutive failed logins lock the account for 15 minutes (ACC-S03).
    const email = manifest.accounts.U4;
    await db.collection('users').updateOne({ email }, { $set: { failedLoginAttempts: 0, lockUntil: null } });
    for (let i = 0; i < 5; i++) await new Client('U4').call('POST', '/auth/login', { email, password: 'Wrong-password-' + i }, { expect: [401, 403, 423, 429] });
    const u = await db.collection('users').findOne({ email });
    if (!(u.lockUntil > new Date())) throw new Error('U4 was not locked after 5 failed logins');
    done.push(`U4 locked until ${u.lockUntil.toISOString()}`);
  }
  if (want('hold')) {
    // HOLD-F5: a Pending Payment hold on F5 (expires after 10 minutes).
    const u7 = new Client('U7'); await u7.login(manifest.accounts.U7, password);
    const hold = await u7.call('POST', '/flight-bookings/hold', { legs: [{ flightId: manifest.flights.F5, cabinClass: 'economy', seatCount: 1 }], passengers: [passenger('Salma', 'Hegazy', 'H7700112', '1993-02-11')] });
    done.push(`HOLD-F5 ${idOf(hold)} (U7) expires ${hold.holdExpiresAt}`);
  }
  if (want('session')) {
    // S1: U2's last authenticated request is backdated past the 30-minute idle limit (ACC-S06).
    // Sign U2 in (in the browser) before running this; the next request from that session is rejected.
    const r = await db.collection('users').updateOne({ email: manifest.accounts.U2, sessionId: { $ne: null } }, { $set: { lastActivityAt: new Date(Date.now() - 31 * 60000) } });
    done.push(r.modifiedCount ? 'S1 U2 session idle for 31 minutes' : 'S1 skipped: U2 has no active session - sign U2 in first, then re-run with --only session');
  }
  if (want('fx')) {
    // FX1: today's FXRatesAPI snapshot cached in the database (the cache is per UTC day).
    // The backend keeps one session per account, so this signs in the extra traveler T01 (never one of the
    // evaluator's browser accounts) and converts a 1 USD entry on T01's own private "FX check" itinerary.
    const t01 = new Client('T01'); await t01.login(manifest.accounts.T01, password);
    let fxId = manifest.ids.FXCHK;
    if (!fxId || !(await db.collection('itineraries').findOne({ _id: oid(fxId) }))) {
      const it = await t01.call('POST', '/itineraries', { title: 'FX check', countryCodes: ['EG'], startDate: new Date(Date.now() + 90 * DAY_MS).toISOString().slice(0, 10) });
      const state = await t01.call('POST', `/itineraries/${idOf(it)}/days`, { cityId: 'cairo', notes: 'FX check' });
      const dayId = (state.days ?? (await t01.call('GET', `/itineraries/${idOf(it)}`)).days)[0]._id;
      await t01.call('POST', `/itineraries/${idOf(it)}/days/${dayId}/budgets`, { category: 'food', description: 'FX check', amount: 1, currency: 'USD' });
      fxId = idOf(it);
      await manifestCol.updateOne({ _id: 'manifest' }, { $set: { 'ids.FXCHK': fxId } });
    }
    const summary = await t01.call('GET', `/itineraries/${fxId}/budget-summary?currency=EGP`);
    done.push(`FX1 rates cached: rate date ${summary.exchangeRate?.rateDate}, fetched ${summary.exchangeRate?.fetchedAt} (USD = ${summary.rates?.USD} EGP)`);
  }
  console.log('Re-applied:\n- ' + done.join('\n- '));
}

const passenger = (firstName, lastName, passportNumber, dateOfBirth, nationality = 'Egyptian') => ({ firstName, lastName, passportNumber, nationality, dateOfBirth });

// ---------------------------------------------------------------- seed
async function seed() {
  if (!existsSync(FILES + 'valid.jpg')) throw new Error('Test files missing: run `node scripts/evaluation-files.mjs` first');
  if (await manifestCol.findOne({ _id: 'manifest' })) throw new Error('An evaluation seed already exists: use `reset` (wipe + seed) instead');
  const password = evalPassword();
  const report = [];
  const note = (line) => { report.push(line); console.log(line); };

  // REF / CFG: official reference data must already be imported.
  const airports = Object.fromEntries((await db.collection('airports').find({}).toArray()).map((a) => [a.code, a]));
  const cities = new Set((await db.collection('cities').find({}).toArray()).map((c) => c.cityId));
  const missing = [['airport', 'CAI'], ['airport', 'DXB'], ['airport', 'LHR'], ['airport', 'HND'], ['airport', 'RUH'], ['airport', 'FRA'], ['airport', OTHER_AIRPORT], ['airport', SECOND_AIRPORT], ['city', 'cairo'], ['city', SECOND_CITY]]
    .filter(([kind, code]) => (kind === 'airport' ? !airports[code] : !cities.has(code)));
  if (missing.length) {
    throw new Error(`The official reference datasets are missing ${missing.map(([k, c]) => `${k} ${c}`).join(', ')}. ` +
      'Import the official Countries/Cities/Airports/Attractions files with `npm run seed` (no invented cities or airports). ' +
      'If the second Egyptian city has another id, set EVAL_SECOND_CITY / EVAL_SECOND_AIRPORT.');
  }
  const secondCityName = (await db.collection('cities').findOne({ cityId: SECOND_CITY })).name;
  const cityCountry = Object.fromEntries((await db.collection('cities').find({}).toArray()).map((c) => [c.cityId, c.countryCode]));
  // Names for the second city's rows. They stay neutral when a stand-in city is used (EVAL_SECOND_CITY),
  // so no seeded record claims to be in Luxor while it is not.
  const isLuxor = SECOND_CITY === 'luxor';
  const second = isLuxor
    ? { hotel: 'Karnak View Hotel', blurb: 'close to the temples', address: 'Corniche El Nil', sights: ['Karnak Temple', 'Valley of the Kings'], evening: 'Karnak sound and light show', ride: 'West Bank by bicycle' }
    : { hotel: secondCityName + ' Riverside Hotel', blurb: 'close to the old town', address: 'Main Street 1', sights: [secondCityName + ' old town walk', secondCityName + ' museum visit'], evening: secondCityName + ' evening walk', ride: secondCityName + ' by bicycle' };
  if (!isLuxor) console.log(`NOTE: ${secondCityName} (${SECOND_AIRPORT}) stands in for Luxor (LXR) in rows F1, F2, H4, I1, I2 and I4.`);
  const tz = (code) => airports[code].timeZone;
  const ap = (code) => String(airports[code]._id);

  const manifest = { _id: 'manifest', date: dPlus(0), createdAt: new Date(), airlines: [], hotels: [], accounts: {}, flights: {}, liveProviderNames: ['Ibis Wings Eval', 'Aswan Breeze Hotel Eval'] };
  await manifestCol.insertOne(manifest);
  const saveManifest = () => manifestCol.replaceOne({ _id: 'manifest' }, manifest);

  // A1: the seeded admin (row A1) performs every admin action, which also fills the audit log (LOG1).
  const admin = new Client('A1');
  await admin.login(process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD);

  // Providers
  const freeCode = async (preferred) => {
    for (const code of preferred) if (!(await db.collection('airlines').findOne({ code }))) return code;
    throw new Error('No free airline code among ' + preferred.join(', '));
  };
  const AL1 = await admin.call('POST', '/airlines', { name: 'Lotus Airways', code: await freeCode(['LO', 'LTA', 'LW']) });
  const AL2 = await admin.call('POST', '/airlines', { name: 'Sahara Wings', code: await freeCode(['SW', 'SWA', 'SH']) });
  const AL4 = await admin.call('POST', '/airlines', { name: 'Papyrus Air', code: await freeCode(['PY', 'PYA', 'PP']) });
  const H1 = await admin.call('POST', '/hotels', { name: 'Garden City Nile Hotel', description: 'A riverside hotel in Garden City with Nile views, a rooftop pool and a short walk to Tahrir Square.', cityId: 'cairo', address: '9 Corniche El Nil, Garden City', starRating: 5, checkInTime: '14:00', checkOutTime: '12:00', amenities: ['wifi', 'pool', 'breakfast', 'gym', 'airport shuttle'] });
  const H2 = await admin.call('POST', '/hotels', { name: 'Zamalek Courtyard Inn', description: 'A quiet guesthouse on Zamalek island.', cityId: 'cairo', address: '14 Brazil Street, Zamalek', starRating: 3, checkInTime: '14:00', checkOutTime: '12:00', amenities: ['wifi', 'breakfast'] });
  const H4 = await admin.call('POST', '/hotels', { name: second.hotel, description: `A family-run hotel in ${secondCityName} ${second.blurb}.`, cityId: SECOND_CITY, address: second.address, starRating: 4, checkInTime: '14:00', checkOutTime: '12:00', amenities: ['wifi', 'breakfast', 'garden'] });
  manifest.airlines.push(idOf(AL1), idOf(AL2), idOf(AL4));
  manifest.hotels.push(idOf(H1), idOf(H2), idOf(H4));
  await saveManifest();

  // Accounts
  const email = (key) => `${key.toLowerCase()}@${DOMAIN}`;
  const people = {
    U1: 'Laila Mansour', U2: 'Youssef Adel', U3: 'Tarek Fawzy', U4: 'Nour Hamdy', U5: 'Mona Saleh', U6: 'Karim Nabil', U7: 'Salma Hegazy',
    T01: 'Ahmed Samir', T02: 'Dina Kamal', T03: 'Omar Farouk', T04: 'Rania Adel', T05: 'Hassan Tawfik', T06: 'Mariam Gaber', T07: 'Sherif Lotfy', T08: 'Yasmin Ezzat', T09: 'Amr Ragab',
  };
  const clients = {};
  for (const [key, name] of Object.entries(people)) {
    const c = new Client(key);
    await c.call('POST', '/auth/register', { name, email: email(key), password, acceptedTerms: true });
    await c.login(email(key), password);
    await c.call('PATCH', '/users/me', { preferredCurrency: 'EGP' });
    clients[key] = c;
    manifest.accounts[key] = email(key);
  }
  const moderators = [['M1', 'Hany Shawky', 'airline_moderator', 'assignedAirline', AL1], ['M2', 'Eman Fathy', 'airline_moderator', 'assignedAirline', AL2], ['M3', 'Ola Mostafa', 'hotel_moderator', 'assignedHotel', H1], ['M4', 'Waleed Hosny', 'hotel_moderator', 'assignedHotel', H2], ['M5', 'Nadia Selim', 'airline_moderator', 'assignedAirline', AL4], ['M6', 'Bassem Ali', 'hotel_moderator', 'assignedHotel', H4]];
  for (const [key, name, role, field, provider] of moderators) {
    const temporary = 'Temp' + randomBytes(4).toString('hex') + '9';
    await admin.call('POST', '/admin/moderators', { name, email: email(key), password: temporary, role, [field]: idOf(provider) });
    const c = new Client(key);
    await c.login(email(key), temporary);
    await c.call('PATCH', '/auth/change-password', { currentPassword: temporary, newPassword: password });
    await c.login(email(key), password);
    clients[key] = c;
    manifest.accounts[key] = email(key);
  }
  await saveManifest();
  const { U1, U2, U5, U6, U7, M1, M2, M3, M4, M5, M6 } = clients;
  note('Accounts created: A1 (existing admin), U1-U7, M1-M5, M6 (optional H4 moderator) and 9 extra travelers T01-T09 for reviews, posts and likes.');

  // AL1/AL2/AL4 policies; AL1 logo
  const airlinePolicies = async (mod, airline) => {
    await mod.call('PUT', `/airlines/${idOf(airline)}/baggage-policy`, { carryOnAllowanceKg: 7, checkedBaggageAllowanceKg: 23, extraBagPrice: 200, maxExtraBagsPerPassenger: 2 });
    await mod.call('PUT', `/airlines/${idOf(airline)}/cancellation-policy`, { rules: [{ hoursBeforeDeparture: 7 * 24, refundPercentage: 100 }, { hoursBeforeDeparture: 3 * 24, refundPercentage: 50 }, { hoursBeforeDeparture: 24, refundPercentage: 20 }], refundPercentageAfterDeparture: 0 });
  };
  await airlinePolicies(M1, AL1); await airlinePolicies(M2, AL2); await airlinePolicies(M5, AL4);
  await M1.call('PUT', `/airlines/${idOf(AL1)}/logo`, fileForm('file', 'airline-logo.png'));

  // Flights. Times are local wall-clock times at the origin airport.
  const economy = (capacity, price) => ({ class: 'economy', capacity, price, freeBaggageCount: 1, maxWeightKgPerBag: 23 });
  const business = (capacity, price) => ({ class: 'business', capacity, price, freeBaggageCount: 2, maxWeightKgPerBag: 32 });
  let seq = 100;
  const flight = async (key, mod, airline, from, to, date, time, minutes, cabins) => {
    const departureTime = localIso(date, time, tz(from));
    const f = await mod.call('POST', '/flights', { flightNumber: airline.code + String(++seq), airlineId: idOf(airline), originAirportId: ap(from), destinationAirportId: ap(to), departureTime, arrivalTime: addMinutes(departureTime, minutes), cabins });
    manifest.flights[key] = idOf(f);
    return f;
  };
  const F1 = await flight('F1', M1, AL1, 'CAI', SECOND_AIRPORT, dPlus(5), '08:00', 65, [economy(30, 1000), business(8, 2000)]);
  const F2 = await flight('F2', M1, AL1, SECOND_AIRPORT, 'CAI', dPlus(9), '18:00', 65, [economy(30, 1000), business(8, 2000)]);
  const F3 = await flight('F3', M1, AL1, 'CAI', 'RUH', dPlus(12), '11:00', 150, [economy(1, 2500)]);
  const F4 = await flight('F4', M1, AL1, 'CAI', OTHER_AIRPORT, dPlus(5), '10:00', 270, [economy(30, 1000), business(8, 3000)]);
  const F5 = await flight('F5', M1, AL1, 'CAI', 'FRA', dPlus(14), '09:30', 270, [economy(30, 4000)]);
  const F6 = await flight('F6', M1, AL1, 'CAI', OTHER_AIRPORT, dPlus(3), '07:00', 270, [economy(30, 1000)]);
  const F7 = await flight('F7', M1, AL1, 'CAI', 'HND', dPlus(20), '23:15', 735, [economy(30, 9000)]);
  const F8 = await flight('F8', M2, AL2, 'RUH', 'CAI', dPlus(10), '13:00', 150, [economy(30, 2200)]);
  const F9 = await flight('F9', M5, AL4, 'CAI', 'LHR', dPlus(7), '12:00', 330, [economy(30, 5000)]);
  const F10 = await flight('F10', M2, AL2, 'DXB', 'CAI', dPlus(5), '09:00', 215, [economy(30, 1100)]);
  const F11 = await flight('F11', M2, AL2, 'CAI', 'DXB', dPlus(8), '16:00', 230, [economy(30, 1100)]);
  const F12 = await flight('F12', M1, AL1, 'CAI', OTHER_AIRPORT, dPlus(6), '10:00', 270, [economy(30, 1000), business(8, 3000)]);
  await saveManifest();

  // Hotels: policies, photos, rooms
  const hotelPolicies = (mod, hotel) => mod.call('PUT', `/hotels/${idOf(hotel)}/policies`, { checkInTime: '14:00', checkOutTime: '12:00', cancellationRules: [{ hoursBeforeCheckIn: 7 * 24, refundPercentage: 100 }, { hoursBeforeCheckIn: 3 * 24, refundPercentage: 50 }, { hoursBeforeCheckIn: 24, refundPercentage: 20 }] });
  await hotelPolicies(M3, H1); await hotelPolicies(M4, H2); await hotelPolicies(M6, H4);
  for (const photo of ['photo-1.jpg', 'photo-3.jpg', 'photo-6.jpg']) await M3.call('POST', `/hotels/${idOf(H1)}/images`, fileForm('file', photo));
  const room = (mod, hotel, roomName, roomType, beds, capacity, pricePerNight) => mod.call('POST', `/hotels/${idOf(hotel)}/rooms`, { roomName, roomType, beds, capacity, pricePerNight, amenities: ['wifi', 'air conditioning'] });
  const R = {};
  for (const [key, name, type, beds, price] of [['R1', 'Room 101', 'Deluxe Double', 1, 1000], ['R2', 'Room 102', 'Nile View Double', 1, 1500], ['R3', 'Room 103', 'Superior Twin', 2, 1200], ['R4', 'Room 104', 'Deluxe Double', 1, 1100], ['R5', 'Room 105', 'Standard Double', 1, 950], ['R6', 'Room 106', 'Junior Suite', 1, 2000], ['R7', 'Room 107', 'Junior Suite', 1, 2000], ['R8', 'Room 108', 'Standard Twin', 2, 900]]) {
    R[key] = await room(M3, H1, name, type, beds, 2, price);
  }
  const H2rooms = [await room(M4, H2, 'Courtyard 1', 'Double', 1, 2, 800), await room(M4, H2, 'Courtyard 2', 'Twin', 2, 2, 800)];
  const H4rooms = [await room(M6, H4, 'Temple View 1', 'Double', 1, 2, 1300), await room(M6, H4, 'Temple View 2', 'Twin', 2, 2, 1300)];
  await M3.call('POST', `/hotels/${idOf(H1)}/rooms/${idOf(R.R5)}/availability`, { date: dPlus(5), endDate: dPlus(8), isBlocked: true });
  manifest.rooms = Object.fromEntries(Object.entries(R).map(([k, r]) => [k, idOf(r)]));
  await saveManifest();

  // Flight bookings (real Stripe test payments)
  const flightHold = (client, flightId, p, cabinClass = 'economy') => client.call('POST', '/flight-bookings/hold', { legs: [{ flightId: idOf(flightId), cabinClass, seatCount: 1 }], passengers: [p] });
  const pU1 = passenger('Laila', 'Mansour', 'A2400118', '1994-06-02');
  const pU2 = passenger('Youssef', 'Adel', 'A3100457', '1990-11-23');
  const FB1 = await flightHold(U1, F4, pU1); await pay(U1, 'flight', idOf(FB1));
  const FB2 = await flightHold(U1, F1, pU1); await pay(U1, 'flight', idOf(FB2));
  const quote2 = await U1.call('GET', `/flight-bookings/${idOf(FB2)}/refund-quote`);
  await U1.call('POST', `/flight-bookings/${idOf(FB2)}/cancel-confirmed`, { confirm: true, expectedRefundAmount: Number(quote2.refundAmount ?? quote2.amount ?? 0) });
  const FB3 = await flightHold(U2, F4, pU2); await pay(U2, 'flight', idOf(FB3));
  const FB4 = await flightHold(U6, F9, passenger('Karim', 'Nabil', 'A5521873', '1988-01-30')); await pay(U6, 'flight', idOf(FB4));
  const FB5 = await flightHold(U2, F5, pU2); await pay(U2, 'flight', idOf(FB5));
  const FB6 = await flightHold(U1, F6, pU1); await pay(U1, 'flight', idOf(FB6));
  // F6 departed in the past; the backend's departure sweep marks it Departed (and FB6 as past).
  const f6Departure = new Date(localIso(pastDay(4), '07:00', tz('CAI')));
  await db.collection('flights').updateOne({ _id: oid(idOf(F6)) }, { $set: { departureTime: f6Departure, arrivalTime: new Date(f6Departure.getTime() + 270 * 60000), departureLocalDate: pastDay(4), status: 'departed' } });
  // FB7: U2's hold with a PaymentIntent that expired (older than 10 minutes); the backend releases the
  // seats and cancels the PaymentIntent in Stripe.
  const FB7 = await flightHold(U2, F12, pU2);
  await U2.call('POST', `/bookings/flight/${idOf(FB7)}/accept-policies`);
  const pay7 = await U2.call('POST', '/payments', { bookingId: idOf(FB7), bookingType: 'flight' });
  await db.collection('flightbookings').updateOne({ _id: oid(idOf(FB7)) }, { $set: { holdExpiresAt: new Date(Date.now() - 11 * 60000), createdAt: new Date(Date.now() - 21 * 60000) } });
  await U2.call('GET', '/flight-bookings');

  // Hotel bookings
  const hotelHold = (client, rooms, checkIn, checkOut, adults = 2) => client.call('POST', '/hotel-bookings', { hotelId: idOf(H1), roomIds: rooms.map(idOf), checkIn, checkOut, roomGuests: rooms.map((r) => ({ roomId: idOf(r), adults, childrenAges: [] })), policyAccepted: true });
  const HB2 = await hotelHold(U1, [R.R1], dPlus(20), dPlus(22)); await pay(U1, 'hotel', idOf(HB2));
  const HB4 = await hotelHold(U2, [R.R8], dPlus(5), dPlus(6)); await pay(U2, 'hotel', idOf(HB4));
  const HB5 = await hotelHold(U2, [R.R4], dPlus(6), dPlus(7)); await pay(U2, 'hotel', idOf(HB5));
  const HB6 = await hotelHold(U1, [R.R2], dPlus(12), dPlus(13)); await pay(U1, 'hotel', idOf(HB6));
  await U1.call('POST', `/hotel-bookings/${idOf(HB6)}/cancel`, {});
  // Completed stays: booked and paid for future nights, then moved before D (the API cannot book the past).
  const completedStay = async (client, roomDoc, slot, nightsAgo) => {
    const b = await hotelHold(client, [roomDoc], dPlus(200 + slot * 3), dPlus(201 + slot * 3));
    await pay(client, 'hotel', idOf(b));
    await db.collection('hotelbookings').updateOne({ _id: oid(idOf(b)) }, { $set: { checkIn: new Date(pastDay(nightsAgo + 1) + 'T00:00:00Z'), checkOut: new Date(pastDay(nightsAgo) + 'T00:00:00Z') } });
    await client.call('GET', `/hotel-bookings/${idOf(b)}`);
    if (!(await waitForStatus('hotel', idOf(b), 'completed', 5000))) throw new Error('Stay did not become Completed');
    return b;
  };
  const HB1 = await completedStay(U1, R.R7, 0, 3);
  const HB3 = await hotelHold(U7, [R.R3], dPlus(25), dPlus(26));
  await U7.call('POST', `/bookings/hotel/${idOf(HB3)}/accept-policies`);
  await U7.call('POST', '/payments', { bookingId: idOf(HB3), bookingType: 'hotel' });
  await db.collection('hotelbookings').updateOne({ _id: oid(idOf(HB3)) }, { $set: { holdExpiresAt: new Date(Date.now() - 11 * 60000), createdAt: new Date(Date.now() - 22 * 60000) } });
  await U7.call('GET', '/hotel-bookings');

  // RV1: 11 reviews on H1 from Completed stays by different users on different dates (one by U5).
  const reviewers = [['U2', 5, 'Spotless room and the Nile view at sunrise was unforgettable.'], ['U5', 4, 'Great location in Garden City; breakfast could have more variety.'], ['U6', 5, 'Friendly staff who arranged our airport transfer at 3am.'], ['U7', 3, 'Comfortable bed but the street noise was noticeable.'], ['T01', 4, 'Rooftop pool is lovely in the evening.'], ['T02', 5, 'Best hotel stay of our Egypt trip.'], ['T03', 2, 'Check-in took almost an hour.'], ['T04', 4, 'Clean, quiet and close to the metro.'], ['T05', 5, 'The concierge booked a felucca ride for us.'], ['T06', 3, 'Good value, small bathroom.'], ['T07', 4, 'Would stay again for the view alone.']];
  const reviewRooms = [R.R2, R.R3];
  const reviews = {};
  for (const [i, [key, rating, comment]] of reviewers.entries()) {
    const stay = await completedStay(clients[key], reviewRooms[i % 2], i + 1, 8 + i * 4);
    reviews[key] = await clients[key].call('POST', `/hotel-bookings/${idOf(stay)}/review`, { rating, comment });
  }
  note(`RV1: ${reviewers.length} reviews on H1 from completed stays.`);

  // NOT1: schedule change on F4 notifies U1 (FB1) and U2 (FB3); keeps F4 on D+5.
  const f4 = await db.collection('flights').findOne({ _id: oid(idOf(F4)) });
  await M1.call('PATCH', `/flights/${idOf(F4)}`, { departureTime: new Date(f4.departureTime.getTime() + 30 * 60000).toISOString(), arrivalTime: new Date(f4.arrivalTime.getTime() + 30 * 60000).toISOString() });

  // Blog
  const post = async (client, body, images = []) => {
    const p = await client.call('POST', '/posts', body);
    for (const image of images) await client.call('POST', `/posts/${idOf(p)}/images`, fileForm('image', image));
    return p;
  };
  const P1 = await post(U1, { title: 'Notes for my Aswan trip', content: 'Draft: which felucca operators are worth it and how early to leave for Abu Simbel.', tags: ['aswan', 'planning'], status: 'draft' }, ['photo-4.jpg']);
  const P2 = await post(U1, { title: 'Five days along the Nile', content: 'From the Egyptian Museum in Cairo to sunrise over Karnak: what we booked, what we skipped and what it cost.', tags: ['egypt', 'nile'], status: 'published' }, ['valid.jpg', 'valid.png']);
  const P3 = await post(U2, { title: 'Street food walk in downtown Cairo', content: 'Koshary, ful and fiteer: a two-hour walk with the best stops we found.', tags: ['cairo', 'food'], status: 'published' });
  await U2.call('POST', `/posts/${idOf(P2)}/like`);
  const C1 = await U2.call('POST', `/posts/${idOf(P2)}/comments`, { content: 'Saving this for our trip in March, thank you!' });
  await U5.call('POST', `/posts/${idOf(P2)}/comments`, { content: 'How many days would you recommend for Luxor?' });
  const C2 = await clients.T09.call('POST', `/posts/${idOf(P2)}/comments`, { content: 'Message me for cheap tours, best prices guaranteed!!!' });
  // P4-P14: Luxor search set, 11 different authors, distinct scores except P13 = P14 (different dates).
  const luxorAuthors = ['T01', 'T02', 'T03', 'T04', 'T05', 'T06', 'T07', 'T08', 'T09', 'U6', 'U7'];
  const scores = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 1];
  const pool = ['U1', 'U2', 'U5', 'U6', 'U7', 'T01', 'T02', 'T03', 'T04', 'T05', 'T06', 'T07', 'T08', 'T09'];
  const luxorTitles = ['Karnak at sunrise', 'Hot-air balloon over the West Bank', 'Valley of the Kings without the crowds', 'Luxor Temple after dark', 'Cycling the West Bank', 'A felucca ride at sunset', 'Hatshepsut temple guide', 'Luxor souq bargaining tips', 'Where to eat on the Corniche', 'Dendera day trip', 'Luxor museum in an hour'];
  const P = {};
  for (const [i, author] of luxorAuthors.entries()) {
    const key = 'P' + (i + 4);
    P[key] = await post(clients[author], { title: `${luxorTitles[i]} - Luxor`, content: `Our Luxor tip: ${luxorTitles[i].toLowerCase()}. Go early, carry water and agree prices before you start.`, tags: ['luxor', 'egypt'], status: 'published' });
    // C3 (row MOD1) is added to P6 below, so P6 gets one like fewer to keep every score distinct.
    const likers = pool.filter((k) => k !== author).slice(0, scores[i] - (key === 'P6' ? 1 : 0));
    for (const liker of likers) await clients[liker].call('POST', `/posts/${idOf(P[key])}/like`);
    // Publication dates step back a day per post so P13 and P14 differ.
    const when = new Date(Date.now() - (i + 1) * DAY_MS);
    await db.collection('posts').updateOne({ _id: oid(idOf(P[key])) }, { $set: { createdAt: when, publishedAt: when } });
  }
  const C3 = await clients.T04.call('POST', `/posts/${idOf(P.P6)}/comments`, { content: 'We did this last year - worth every pound.' });
  const P15 = await post(U5, { title: 'A weekend in Alexandria', content: 'Seafood at the harbour and a walk along the Corniche to Qaitbay Citadel.', tags: ['alexandria'], status: 'published' });
  const P16 = await post(U6, { title: 'Packing for the desert', content: 'Layers, a scarf and more water than you think.', tags: ['desert', 'packing'], status: 'published' });

  // Itineraries
  const itinerary = async (client, title, startDate, cityIds, visibility = 'private') => {
    const countryCodes = [...new Set(cityIds.map((c) => cityCountry[c]))];
    const it = await client.call('POST', '/itineraries', { title, countryCodes, startDate });
    let state = it;
    for (const [i, cityId] of cityIds.entries()) state = await client.call('POST', `/itineraries/${idOf(it)}/days`, { cityId, notes: `Day ${i + 1} in ${cityId === 'cairo' ? 'Cairo' : secondCityName}` });
    if (visibility !== 'private') await client.call('PATCH', `/itineraries/${idOf(it)}`, { visibility });
    return { id: idOf(it), days: (state.days ?? (await client.call('GET', `/itineraries/${idOf(it)}`)).days) };
  };
  const activity = async (client, it, dayIndex, title, cost) => {
    const state = await client.call('POST', `/itineraries/${it.id}/days/${it.days[dayIndex]._id}/activities`, { title, description: title, time: '10:00', ...(cost ? { cost } : {}) });
    const day = (state.days ?? []).find((d) => d._id === it.days[dayIndex]._id);
    return day?.activities?.find((a) => a.title === title);
  };
  const budget = (client, it, dayIndex, category, amount, description, currency = 'EGP') => client.call('POST', `/itineraries/${it.id}/days/${it.days[dayIndex]._id}/budgets`, { category, description, amount, currency });
  const transport = (client, it, from, to, amount, description, currency = 'EGP') => client.call('POST', `/itineraries/${it.id}/transport-costs`, { fromDayId: it.days[from]._id, toDayId: it.days[to]._id, mode: 'flight', amount, currency, description });

  const I1 = await itinerary(U1, `Cairo and ${secondCityName} in four days`, dPlus(5), ['cairo', 'cairo', SECOND_CITY, SECOND_CITY]);
  for (const [i, t] of ['Egyptian Museum', 'Khan el-Khalili and Al-Azhar Park', ...second.sights].entries()) await activity(U1, I1, i, t);
  const I2 = await itinerary(U1, 'Along the Nile: Cairo to ' + secondCityName, dPlus(30), ['cairo', 'cairo', 'cairo', SECOND_CITY, SECOND_CITY], 'public');
  for (const [i, t, photo] of [[0, 'Giza Pyramids at opening time', 'photo-2.jpg'], [1, 'Coptic Cairo walk', 'photo-6.jpg'], [3, second.evening, 'photo-2.jpg'], [4, second.ride, 'photo-5.jpg']]) {
    const a = await activity(U1, I2, i, t, { amount: 300, currency: 'EGP' });
    if (a) await U1.call('POST', `/activities/${a._id}/images`, fileForm('file', photo));
  }
  await budget(U1, I2, 0, 'food', 400, 'Dinner in Zamalek');
  await budget(U1, I2, 3, 'accommodation', 1800, 'Nile-side guesthouse');
  await transport(U1, I2, 2, 3, 1600, `Flight Cairo to ${secondCityName}`);
  const I3 = await itinerary(U1, 'Sixty days across Egypt', dPlus(40), Array.from({ length: 60 }, (_, i) => (i < 30 ? 'cairo' : SECOND_CITY)), 'public');
  const I3c = await U2.call('POST', `/itineraries/${I3.id}/clone`);
  const I4 = await itinerary(U1, 'Budget check: Cairo and ' + secondCityName, dPlus(50), ['cairo', SECOND_CITY]);
  await budget(U1, I4, 0, 'food', 500, 'Meals');
  await budget(U1, I4, 0, 'accommodation', 2000, 'Hotel night');
  await budget(U1, I4, 0, 'local_transport', 300, 'Taxis');
  await activity(U1, I4, 1, 'Temple entry tickets', { amount: 700, currency: 'EGP' });
  await transport(U1, I4, 0, 1, 1000, `Train Cairo to ${secondCityName}`);
  const I5 = await itinerary(U1, 'Mixed currencies weekend', dPlus(60), ['cairo']);
  await budget(U1, I5, 0, 'food', 1000, 'Meals');
  await activity(U1, I5, 0, 'Private Nile cruise', { amount: 50, currency: 'USD' });
  const I6 = await itinerary(U5, 'Alexandria and Cairo', dPlus(70), ['cairo', 'cairo'], 'public');
  const I7 = await itinerary(U2, 'Cairo on a shoestring', dPlus(80), ['cairo', 'cairo', 'cairo'], 'public');
  // FX1: today's rates are fetched from FXRatesAPI and cached when the budget is first converted.
  const fx = await U1.call('GET', `/itineraries/${I5.id}/budget-summary?currency=EGP`);

  // Reports REP1-REP4 by different users; P6 and C3 stay unreported (MOD1).
  await U7.call('POST', '/reports', { targetType: 'post', targetId: idOf(P.P5), reason: 'spam', description: 'This looks like an advert for a tour company.' });
  await clients.T01.call('POST', '/reports', { targetType: 'comment', targetId: idOf(C2), reason: 'spam', description: 'Unsolicited tour advertising in the comments.' });
  await clients.T08.call('POST', '/reports', { targetType: 'review', targetId: idOf(reviews.T03), reason: 'inappropriate_content', description: 'The review attacks a named staff member.' });
  await clients.T09.call('POST', '/reports', { targetType: 'itinerary', targetId: I7.id, reason: 'other', description: 'The itinerary copies my blog text word for word.' });

  // U3 suspended by the admin (also an audit-log entry).
  const u3 = await db.collection('users').findOne({ email: manifest.accounts.U3 });
  await admin.call('PATCH', `/admin/accounts/${u3._id}/suspend`);

  manifest.ids = {
    FB1: idOf(FB1), FB2: idOf(FB2), FB3: idOf(FB3), FB4: idOf(FB4), FB5: idOf(FB5), FB6: idOf(FB6), FB7: idOf(FB7),
    HB1: idOf(HB1), HB2: idOf(HB2), HB3: idOf(HB3), HB4: idOf(HB4), HB5: idOf(HB5), HB6: idOf(HB6),
    P1: idOf(P1), P2: idOf(P2), P3: idOf(P3), ...Object.fromEntries(Object.entries(P).map(([k, v]) => [k, idOf(v)])), P15: idOf(P15), P16: idOf(P16),
    C1: idOf(C1), C2: idOf(C2), C3: idOf(C3), I1: I1.id, I2: I2.id, I3: I3.id, I3c: idOf(I3c), I4: I4.id, I5: I5.id, I6: I6.id, I7: I7.id,
    AL1: idOf(AL1), AL2: idOf(AL2), AL4: idOf(AL4), H1: idOf(H1), H2: idOf(H2), H4: idOf(H4), H2rooms: H2rooms.map(idOf), H4rooms: H4rooms.map(idOf),
  };
  await saveManifest();

  // Let the backend's expiry sweep cancel FB7/HB3 PaymentIntents (it runs periodically).
  for (let i = 0; i < 40; i++) {
    const open = await db.collection('payments').countDocuments({ bookingId: { $in: [oid(idOf(FB7)), oid(idOf(HB3))] }, status: { $nin: ['cancelled', 'canceled', 'failed'] } });
    const fb7 = await db.collection('flightbookings').findOne({ _id: oid(idOf(FB7)) });
    const hb3 = await db.collection('hotelbookings').findOne({ _id: oid(idOf(HB3)) });
    if (!open && fb7.status === 'expired' && hb3.status === 'expired') break;
    if (i === 39) note(`WARNING: FB7 ${fb7.status} / HB3 ${hb3.status}; ${open} PaymentIntent(s) not cancelled yet - check again before the slot.`);
    await sleep(3000);
  }

  // Report + credentials (git-ignored folder)
  mkdirSync(OUT, { recursive: true });
  const fx7 = (await db.collection('flights').findOne({ _id: oid(idOf(F7)) }));
  const lines = [
    `# Evaluation seed report`,
    ``,
    `- Evaluation date D: **${dPlus(0)}** · database \`${dbName}\` · seeded ${new Date().toISOString()}`,
    `- Platform currency: EGP. Stripe: test mode; every Confirmed booking was paid with a real test PaymentIntent.`,
    `- Re-apply right before the slot: \`npm run eval:reapply -- --confirm-db ${dbName}\` (U4 lock, HOLD-F5, S1).`,
    ``,
    `## Rows`,
    `| Row | Data |`, `|---|---|`,
    `| AL1 | Lotus Airways (${AL1.code}) · M1 · logo · tiers 7d 100% / 3d 50% / 1d 20% · extra bag 200, max 2 |`,
    `| AL2 | Sahara Wings (${AL2.code}) · M2 · F8, F10, F11 |`,
    `| AL4 | Papyrus Air (${AL4.code}) · M5 · F9 |`,
    ...Object.entries({ F1, F2, F3, F4, F5, F6, F7, F8, F9, F10, F11, F12 }).map(([k, f]) => `| ${k} | ${f.flightNumber} · ${manifest.flights[k]} |`),
    `| F7 times | departs ${localIso(dPlus(20), '23:15', tz('CAI'))} local (Africa/Cairo) = ${fx7.departureTime.toISOString()} UTC; arrives ${fx7.arrivalTime.toISOString()} UTC (${tz('HND')}) |`,
    `| EMPTY | CAI → JFK on ${dPlus(5)}: no flights |`,
    `| BON-CHG | F12 is the alternative for FB1/FB3 (CAI → ${OTHER_AIRPORT}, economy, ${dPlus(6)}) |`,
    `| H1 / H2 / H4 | ${manifest.ids.H1} / ${manifest.ids.H2} / ${manifest.ids.H4} (${secondCityName}) |`,
    ...Object.entries(manifest.rooms).map(([k, id]) => `| ${k} | ${id} |`),
    ...Object.entries(manifest.ids).filter(([k]) => /^(FB|HB|P|C|I)\d|^I3c$/.test(k)).map(([k, id]) => `| ${k} | ${id} |`),
    `| FX1 | rates cached ${JSON.stringify(fx.rateDate ?? fx.rates?.date ?? fx.exchangeRateDate ?? 'today')} |`,
    `| FXF | set \`FXRATES_API_URL=http://127.0.0.1:9/latest\` in backend/.env and restart; cached rates are used |`,
    `| NEW-MOD | email new-moderator@${DOMAIN}, temporary password \`NewMod2026x\` |`,
    `| ACC-S01 registration | email new-traveler@${DOMAIN} |`,
    `| AL3 / H3 | airline "Ibis Wings Eval" code IW, logo evaluation/test-files/airline-logo.png; hotel "Aswan Breeze Hotel Eval", address Corniche Road, photos photo-1..6.jpg |`,
    `| IMG | evaluation/test-files: valid.jpg, valid.png, doc.pdf, big.jpg (> 5 MB), photo-1..6.jpg, airline-logo.png |`,
  ];
  writeFileSync(OUT + 'seed-report.md', lines.join('\n') + '\n' + report.map((r) => `\n- ${r}`).join(''));
  const roles = { U1: 'Traveler - main', U2: 'Traveler - second', U3: 'Suspended traveler', U4: 'Locked traveler (re-apply)', U5: 'Disposable traveler', U6: 'Traveler for suspension', U7: 'Traveler for admin reset', M1: 'Airline moderator (AL1)', M2: 'Airline moderator (AL2)', M3: 'Hotel moderator (H1)', M4: 'Hotel moderator (H2)', M5: 'Airline moderator (AL4)', M6: 'Hotel moderator (H4, optional)' };
  writeFileSync(credentialsFile, [
    `# Evaluation accounts (${dbName}, D = ${dPlus(0)})`,
    ``,
    `Password for every seeded account: \`${password}\``,
    ``,
    `| Row | Role | Email |`, `|---|---|---|`,
    `| A1 | Admin | ${process.env.ADMIN_EMAIL} (password: ADMIN_PASSWORD from backend/.env) |`,
    ...Object.entries(roles).map(([k, r]) => `| ${k} | ${r} | ${manifest.accounts[k]} |`),
    ...Object.keys(people).filter((k) => k.startsWith('T')).map((k) => `| ${k} | Extra traveler (reviews, posts, likes) | ${manifest.accounts[k]} |`),
    `| NEW-MOD | Created live by the evaluator | new-moderator@${DOMAIN} · temporary password NewMod2026x |`,
    `| ACC-S01 | Registered live | new-traveler@${DOMAIN} |`,
  ].join('\n') + '\n');
  console.log(`\nEvaluation seed complete for D = ${dPlus(0)}. Report: evaluation/seed-report.md · accounts: evaluation/credentials.md`);
}

// ---------------------------------------------------------------- verify (read-only)
// Checks every Seed List row against the database (and Stripe, read-only). Writes nothing.
async function verify() {
  const manifest = await manifestCol.findOne({ _id: 'manifest' });
  if (!manifest) throw new Error('No evaluation seed found in ' + dbName);
  const Dm = new Date(manifest.date + 'T00:00:00Z').getTime();
  const dp = (n) => new Date(Dm + n * DAY_MS).toISOString().slice(0, 10);
  const ids = manifest.ids;
  const rows = [];
  const check = (row, ok, detail, warnOnly = false) => rows.push({ row, status: ok ? 'OK' : warnOnly ? 'RE-APPLY' : 'FAIL', detail });
  const col = (n) => db.collection(n);
  const one = (n, id) => col(n).findOne({ _id: oid(id) });
  const users = Object.fromEntries(await Promise.all(Object.entries(manifest.accounts).map(async ([k, e]) => [k, await col('users').findOne({ email: e })])));
  const uid = (k) => String(users[k]?._id);
  const airports = Object.fromEntries((await col('airports').find({}).toArray()).map((a) => [String(a._id), a]));
  const code = (id) => airports[String(id)]?.code;
  const localDate = (f, field = 'departureTime') => new Intl.DateTimeFormat('en-CA', { timeZone: airports[String(f.originAirportId)].timeZone }).format(f[field]);
  const cabin = (f, c) => f.cabins.find((x) => x.class === c);
  const stripeOk = /^(sk|rk)_test_/.test(process.env.STRIPE_SECRET_KEY ?? '');

  // REF / CFG
  const counts = Object.fromEntries(await Promise.all(['countries', 'cities', 'airports', 'attractions', 'currencies'].map(async (c) => [c, await col(c).countDocuments()])));
  check('REF', counts.countries === 8 && counts.cities === 9 && counts.airports === 9 && counts.attractions === 8 && Object.values(airports).some((a) => a.code === 'LXR' && a.cityId === 'luxor') && Object.values(airports).every((a) => a.timeZone), JSON.stringify(counts));
  check('CFG', stripeOk && !!process.env.STRIPE_WEBHOOK_SECRET, 'Stripe test key and webhook secret in backend/.env; platform currency EGP');

  // Accounts
  const admin = await col('users').findOne({ email: process.env.ADMIN_EMAIL?.toLowerCase() });
  check('A1', admin?.role === 'admin' && admin?.status === 'active', process.env.ADMIN_EMAIL);
  const upcoming = async (k) => (await col('flightbookings').countDocuments({ userId: users[k]._id, status: 'confirmed' })) + (await col('hotelbookings').countDocuments({ ownerId: users[k]._id, status: 'confirmed', checkIn: { $gte: new Date() } }));
  check('U1', users.U1?.status === 'active' && users.U1.preferredCurrency === 'EGP', `active, EGP, ${await upcoming('U1')} upcoming confirmed bookings`);
  check('U2', users.U2?.status === 'active', 'active');
  check('U3', users.U3?.status === 'suspended', users.U3?.status);
  check('U4', users.U4?.lockUntil > new Date(), users.U4?.lockUntil ? `locked until ${users.U4.lockUntil.toISOString()}` : 'not locked', true);
  check('U5', users.U5?.status === 'active' && (await upcoming('U5')) === 0, `active, ${await upcoming('U5')} upcoming bookings`);
  for (const k of ['U6', 'U7']) check(k, users[k]?.status === 'active', users[k]?.status);
  for (const [k, field, provider] of [['M1', 'assignedAirline', 'AL1'], ['M2', 'assignedAirline', 'AL2'], ['M3', 'assignedHotel', 'H1'], ['M4', 'assignedHotel', 'H2'], ['M5', 'assignedAirline', 'AL4']]) {
    check(k, String(users[k]?.[field]) === ids[provider] && users[k]?.status === 'active' && !users[k]?.mustChangePassword, `${users[k]?.role} -> ${provider}`);
  }
  const unused = await col('users').countDocuments({ email: { $in: [`new-moderator@${DOMAIN}`, `new-traveler@${DOMAIN}`] } });
  check('NEW-MOD', unused === 0, unused ? 'new-moderator/new-traveler email already used: run wipe or delete it' : 'emails unused');
  const nUsers = await col('users').countDocuments();
  check('ACC-LIST', nUsers >= 11, `${nUsers} accounts`);
  const idle = users.U2?.sessionId && users.U2?.lastActivityAt < new Date(Date.now() - 30 * 60000);
  check('S1', !!idle, idle ? `U2 idle since ${users.U2.lastActivityAt.toISOString()}` : 'U2 has no idle session', true);

  // Airlines
  const al = Object.fromEntries(await Promise.all(['AL1', 'AL2', 'AL4'].map(async (k) => [k, await one('airlines', ids[k])])));
  const tiers = (a) => (a?.cancellationPolicy?.rules ?? []).map((r) => `${r.hoursBeforeDeparture / 24}d=${r.refundPercentage}%`).join(' ');
  check('AL1', al.AL1?.isActive && !!al.AL1.logo && tiers(al.AL1) === '7d=100% 3d=50% 1d=20%' && al.AL1.baggagePolicy?.extraBagPrice === 200 && al.AL1.baggagePolicy?.maxExtraBagsPerPassenger === 2, `${al.AL1?.name}: ${tiers(al.AL1)}, extra bag ${al.AL1?.baggagePolicy?.extraBagPrice}, max ${al.AL1?.baggagePolicy?.maxExtraBagsPerPassenger}`);
  check('AL2', !!al.AL2?.isActive, al.AL2?.name);
  check('AL4', !!al.AL4?.isActive, al.AL4?.name);
  const live = await col('airlines').countDocuments({ name: { $in: manifest.liveProviderNames } }) + await col('hotels').countDocuments({ name: { $in: manifest.liveProviderNames } });
  check('AL3 / H3', live === 0, live ? 'live provider names already used' : 'names unused');

  // Flights
  const F = Object.fromEntries(await Promise.all(Object.entries(manifest.flights).map(async ([k, id]) => [k, await one('flights', id)])));
  const route = (f) => `${code(f.originAirportId)}->${code(f.destinationAirportId)} ${localDate(f)} ${f.status}`;
  const e1 = cabin(F.F1, 'economy');
  check('F1', String(F.F1.airlineId) === ids.AL1 && code(F.F1.originAirportId) === 'CAI' && localDate(F.F1) === dp(5) && e1.price === 1000 && e1.freeBaggageCount === 1 && e1.maxWeightKgPerBag === 23 && cabin(F.F1, 'business')?.price === 2000 && e1.availableSeats >= 10, `${route(F.F1)}, economy ${e1.price} (${e1.availableSeats} free), business ${cabin(F.F1, 'business')?.price}`);
  check('F2', code(F.F2.destinationAirportId) === 'CAI' && code(F.F2.originAirportId) === code(F.F1.destinationAirportId) && localDate(F.F2) === dp(9) && cabin(F.F2, 'economy').price === 1000 && cabin(F.F2, 'business')?.price === 2000, route(F.F2));
  check('F3', F.F3.status === 'scheduled' && cabin(F.F3, 'economy').availableSeats === 1, `${route(F.F3)}, ${cabin(F.F3, 'economy').availableSeats} economy seat`);
  check('F4', localDate(F.F4) === dp(5) && code(F.F4.destinationAirportId) !== code(F.F1.destinationAirportId), route(F.F4));
  check('F5', F.F5.status === 'scheduled' && F.F5.departureTime > new Date(), route(F.F5));
  check('F6', F.F6.status === 'departed' && F.F6.departureTime < new Date(), route(F.F6));
  const z = [airports[String(F.F7.originAirportId)].timeZone, airports[String(F.F7.destinationAirportId)].timeZone];
  check('F7', z[0] !== z[1] && F.F7.departureTime > new Date(), `${route(F.F7)} ${z.join(' -> ')}; UTC ${F.F7.departureTime.toISOString()} -> ${F.F7.arrivalTime.toISOString()}`);
  check('F8', String(F.F8.airlineId) === ids.AL2, route(F.F8));
  check('F9', String(F.F9.airlineId) === ids.AL4 && F.F9.status === 'scheduled', route(F.F9));
  check('F10 / F11', code(F.F10.destinationAirportId) === 'CAI' && code(F.F10.originAirportId) !== 'CAI' && localDate(F.F10) === dp(5) && code(F.F11.originAirportId) === 'CAI' && code(F.F11.destinationAirportId) === code(F.F10.originAirportId) && localDate(F.F11) === dp(8), `${route(F.F10)} / ${route(F.F11)}`);
  const emptyCount = await col('flights').countDocuments({ originAirportId: Object.values(airports).find((a) => a.code === 'CAI')._id, destinationAirportId: Object.values(airports).find((a) => a.code === 'JFK')._id, departureLocalDate: dp(5) });
  check('EMPTY', emptyCount === 0, `CAI -> JFK on ${dp(5)}: ${emptyCount} flights`);

  // Payments helper: real Stripe test PaymentIntent behind every Confirmed booking
  const intent = async (booking) => {
    const p = booking?.paymentId && (await one('payments', booking.paymentId));
    if (!p?.providerPaymentIntentId?.startsWith('pi_')) return { ok: false, text: 'no PaymentIntent' };
    if (!stripeOk) return { ok: p.status === 'succeeded', text: `${p.providerPaymentIntentId} (db ${p.status})` };
    const pi = await stripe('/v1/payment_intents/' + p.providerPaymentIntentId);
    return { ok: pi.status === 'succeeded' && pi.livemode === false && pi.amount === Math.round(p.amount * 100) && pi.currency === 'egp', status: pi.status, text: `${pi.id} ${pi.status} ${pi.amount / 100} ${pi.currency.toUpperCase()}` };
  };
  const fb = Object.fromEntries(await Promise.all(['FB1', 'FB2', 'FB3', 'FB4', 'FB5', 'FB6', 'FB7'].map(async (k) => [k, await one('flightbookings', ids[k])])));
  const fbCheck = async (k, owner, flight, status, extra = true, extraText = '') => {
    const b = fb[k];
    const pay = status === 'confirmed' ? await intent(b) : { ok: true, text: '' };
    check(k, String(b?.userId) === uid(owner) && String(b?.legs[0].flightId) === manifest.flights[flight] && b?.status === status && pay.ok && extra, `${owner} ${flight} ${b?.status} total ${b?.totalPrice} ${b?.currency} ${pay.text} ${extraText}`.trim());
  };
  await fbCheck('FB1', 'U1', 'F4', 'confirmed');
  await fbCheck('FB2', 'U1', 'F1', 'cancelled');
  await fbCheck('FB3', 'U2', 'F4', 'confirmed', fb.FB3?.totalPrice === 1000 && fb.FB3.passengers.length === 1 && fb.FB3.legs.length === 1);
  await fbCheck('FB4', 'U6', 'F9', 'confirmed');
  await fbCheck('FB5', 'U2', 'F5', 'confirmed');
  await fbCheck('FB6', 'U1', 'F6', fb.FB6?.status === 'completed' ? 'completed' : 'confirmed', F.F6.status === 'departed', '(flight departed)');
  const pi7 = fb.FB7?.paymentId && stripeOk ? await stripe('/v1/payment_intents/' + (await one('payments', fb.FB7.paymentId)).providerPaymentIntentId) : null;
  await fbCheck('FB7', 'U2', 'F12', 'expired', !stripeOk || pi7?.status === 'canceled', `PaymentIntent ${pi7?.status ?? '?'}`);
  const hold = await col('flightbookings').findOne({ 'legs.flightId': oid(manifest.flights.F5), status: 'held', holdExpiresAt: { $gt: new Date() } });
  check('HOLD-F5', !!hold, hold ? `hold ${hold._id} expires ${hold.holdExpiresAt.toISOString()}` : 'no live hold on F5', true);

  // Hotels
  const H = Object.fromEntries(await Promise.all(['H1', 'H2', 'H4'].map(async (k) => [k, await one('hotels', ids[k])])));
  const htiers = (h) => (h?.policies?.cancellationRules ?? []).map((r) => `${r.hoursBeforeCheckIn / 24}d=${r.refundPercentage}%`).join(' ');
  const reviewsH1 = await col('reviews').find({ hotelId: H.H1._id }).toArray();
  check('H1', H.H1.cityId === 'cairo' && String(users.M3.assignedHotel) === ids.H1 && H.H1.images.length >= 3 && H.H1.amenities.length > 0 && H.H1.starRating && H.H1.checkInTime === '14:00' && H.H1.checkOutTime === '12:00' && htiers(H.H1) === '7d=100% 3d=50% 1d=20%', `${H.H1.name}, ${H.H1.images.length} photos, ${H.H1.starRating}*, ${htiers(H.H1)}`);
  const h2Rooms = await col('rooms').find({ hotelId: H.H2._id }).toArray();
  check('H2', H.H2.cityId === 'cairo' && (await col('reviews').countDocuments({ hotelId: H.H2._id })) === 0 && h2Rooms.length >= 2 && h2Rooms.every((r) => r.capacity === 2 && r.pricePerNight === 800), `${H.H2.name}, ${h2Rooms.length} rooms at 800, no reviews`);
  const SECOND = H.H4.cityId;
  check('H4', SECOND !== 'cairo' && (await col('rooms').countDocuments({ hotelId: H.H4._id })) > 0, `${H.H4.name} (${SECOND})${SECOND === 'luxor' ? '' : '; stands in for Luxor, which is not in the official datasets'}`);
  const roomsById = manifest.rooms;
  const room = async (k) => one('rooms', roomsById[k]);
  const overlaps = async (k, from, to) => col('hotelbookings').countDocuments({ 'rooms.roomId': oid(roomsById[k]), status: { $in: ['held', 'confirmed'] }, checkIn: { $lt: new Date(to + 'T00:00:00Z') }, checkOut: { $gt: new Date(from + 'T00:00:00Z') } });
  for (const [k, price] of [['R1', 1000], ['R2', 1500], ['R3', 1200]]) {
    const r = await room(k); const busy = await overlaps(k, dp(5), dp(8));
    check(k, r.capacity === 2 && r.pricePerNight === price && busy === 0, `${r.roomName} ${r.pricePerNight}/night, ${busy} bookings D+5..D+8`);
  }
  const hb = Object.fromEntries(await Promise.all(['HB1', 'HB2', 'HB3', 'HB4', 'HB5', 'HB6'].map(async (k) => [k, await one('hotelbookings', ids[k])])));
  const hbText = (b) => `${b?.status} ${b?.checkIn?.toISOString().slice(0, 10)}..${b?.checkOut?.toISOString().slice(0, 10)} total ${b?.quotedTotal}`;
  const inRoom = (b, k) => b?.rooms.some((r) => String(r.roomId) === roomsById[k]);
  check('R4', (await room('R4')).capacity === 2 && inRoom(hb.HB5, 'R4'), 'HB5 on R4');
  const blocked = await col('roomavailabilities').countDocuments({ roomId: oid(roomsById.R5), isBlocked: true, date: { $gte: new Date(dp(5) + 'T00:00:00Z'), $lte: new Date(dp(8) + 'T00:00:00Z') } });
  check('R5', blocked >= 3, `${blocked} blocked days in D+5..D+8`);
  const r6Bookings = await col('hotelbookings').countDocuments({ 'rooms.roomId': oid(roomsById.R6) });
  check('R6', (await room('R6')).pricePerNight === 2000 && r6Bookings === 0, `${r6Bookings} reservations (deletable)`);
  check('R7', (await room('R7')).pricePerNight === 2000 && inRoom(hb.HB1, 'R7'), 'past reservation HB1');
  check('R8', (await room('R8')).pricePerNight === 900 && inRoom(hb.HB4, 'R8'), 'reserved by HB4');
  const hbCheck = async (k, owner, status, extra, room) => {
    const b = hb[k]; const pay = status === 'confirmed' ? await intent(b) : { ok: true, text: '' };
    check(k, String(b?.ownerId) === uid(owner) && b?.status === status && (!room || inRoom(b, room)) && pay.ok && extra, `${owner} ${hbText(b)} ${pay.text}`.trim());
  };
  const h1Review = (b) => reviewsH1.some((r) => String(r.bookingId) === String(b?._id));
  await hbCheck('HB1', 'U1', 'completed', hb.HB1?.checkOut.getTime() < Dm && !h1Review(hb.HB1), 'R7');
  await hbCheck('HB2', 'U1', 'confirmed', hb.HB2?.checkIn.toISOString().slice(0, 10) === dp(20) && hb.HB2.checkOut.toISOString().slice(0, 10) === dp(22), 'R1');
  await hbCheck('HB3', 'U7', 'expired', true);
  await hbCheck('HB4', 'U2', 'confirmed', hb.HB4?.quotedTotal === 900 && hb.HB4.checkIn.toISOString().slice(0, 10) === dp(5) && hb.HB4.checkOut.toISOString().slice(0, 10) === dp(6), 'R8');
  await hbCheck('HB5', 'U2', 'confirmed', hb.HB5?.checkIn.toISOString().slice(0, 10) === dp(6) && hb.HB5.checkOut.toISOString().slice(0, 10) === dp(7), 'R4');
  await hbCheck('HB6', 'U1', 'cancelled', true);
  const reviewers = new Set(reviewsH1.map((r) => String(r.authorId)));
  check('RV1', reviewsH1.length >= 11 && reviewers.size >= 11 && reviewers.has(uid('U5')), `${reviewsH1.length} reviews on H1 by ${reviewers.size} users, U5 included: ${reviewers.has(uid('U5'))}`);
  const refunds = await col('refunds').find({ status: 'succeeded', providerRefundId: /^re_/ }).toArray();
  check('STR', refunds.length >= 1, `${refunds.length} earlier Stripe test refunds (${refunds.map((r) => r.providerRefundId).slice(0, 3).join(', ')})`);

  // Itineraries
  const it = Object.fromEntries(await Promise.all(['I1', 'I2', 'I3', 'I3c', 'I4', 'I5', 'I6', 'I7'].map(async (k) => [k, await one('itineraries', ids[k])])));
  const sumIt = (i) => { const out = {}; const add = (c, a) => { out[c] = (out[c] ?? 0) + Number(String(a?.$numberDecimal ?? a)); };
    for (const d of i.days) for (const b of d.budgets ?? []) add(b.currency, b.amount);
    for (const t of i.transportCosts ?? []) add(t.currency, t.amount);
    return out; };
  check('I1', String(it.I1.ownerId) === uid('U1') && it.I1.visibility === 'private' && it.I1.startDate === dp(5) && it.I1.days.map((d) => d.cityId).join() === `cairo,cairo,${SECOND},${SECOND}` && it.I1.days.every((d) => d.notes && d.activities.length), `${it.I1.title}: ${it.I1.days.map((d) => d.cityId).join(', ')}`);
  check('I2', String(it.I2.ownerId) === uid('U1') && it.I2.visibility === 'public' && /nile/i.test(it.I2.title) && it.I2.days.length === 5 && it.I2.days.some((d) => d.activities.some((a) => a.images?.length)) && (it.I2.transportCosts ?? []).length > 0, `${it.I2.title}, ${it.I2.days.length} days`);
  check('I3 / I3c', it.I3.days.length === 60 && it.I3.visibility === 'public' && String(it.I3c.ownerId) === uid('U2') && String(it.I3c.clonedFrom) === ids.I3, `${it.I3.days.length} days; clone by U2`);
  const s4 = sumIt(it.I4);
  check('I4', it.I4.visibility === 'private' && Object.keys(s4).join() === 'EGP' && s4.EGP === 4500, `total ${JSON.stringify(s4)}`);
  const s5 = sumIt(it.I5);
  check('I5', s5.EGP === 1000 && s5.USD === 50, JSON.stringify(s5));
  check('I6 / I7', String(it.I6.ownerId) === uid('U5') && it.I6.visibility === 'public' && String(it.I7.ownerId) === uid('U2') && it.I7.visibility === 'public', 'I6 U5 public, I7 U2 public');
  const fx = await col('exchangeratecache').findOne({ base: 'USD' });
  const fxToday = fx?.fetchedAt >= new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z');
  check('FX1', !!fx?.rates?.EGP && fxToday, fx ? `rate date ${fx.rateDate.toISOString()}, fetched ${fx.fetchedAt.toISOString()}` : 'no cached rates', true);
  check('FXF', true, 'FXRATES_API_URL=http://127.0.0.1:9/latest in backend/.env, then restart');

  // Blog
  const posts = Object.fromEntries(await Promise.all(Object.keys(ids).filter((k) => /^P\d+$/.test(k)).map(async (k) => [k, await one('posts', ids[k])])));
  const likes = async (p) => col('likes').countDocuments({ postId: p._id });
  const comments = async (p) => col('comments').countDocuments({ postId: p._id });
  check('P1', posts.P1.status === 'draft' && posts.P1.tags.length === 2 && posts.P1.images.length === 1 && String(posts.P1.authorId) === uid('U1'), `draft, tags ${posts.P1.tags}, ${posts.P1.images.length} image`);
  const c1 = await one('comments', ids.C1); const l1 = await col('likes').findOne({ postId: posts.P2._id, userId: users.U2._id });
  check('P2', posts.P2.status === 'published' && posts.P2.tags.join() === 'egypt,nile' && posts.P2.images.length === 2, `published, tags ${posts.P2.tags}, ${posts.P2.images.length} images`);
  check('C1 / L1', String(c1?.authorId) === uid('U2') && String(c1?.postId) === ids.P2 && !!l1, 'U2 comment and like on P2');
  check('P3', posts.P3.status === 'published' && String(posts.P3.authorId) === uid('U2'), 'U2 published');
  const set = []; for (let i = 4; i <= 14; i++) { const p = posts['P' + i]; set.push({ k: 'P' + i, author: String(p.authorId), ok: p.status === 'published' && /luxor/i.test(p.title + p.content) && p.tags.includes('luxor'), score: (await likes(p)) + (await comments(p)), at: p.publishedAt ?? p.createdAt }); }
  const scores = set.map((s) => s.score);
  const distinct = new Set(scores.slice(0, 9)).size === 9 && !scores.slice(0, 9).includes(scores[9]);
  check('P4-P14', set.every((s) => s.ok) && new Set(set.map((s) => s.author)).size === 11 && distinct && scores[9] === scores[10] && +set[9].at !== +set[10].at, `scores ${set.map((s) => `${s.k}=${s.score}`).join(' ')}`);
  const c2 = await one('comments', ids.C2); const c3 = await one('comments', ids.C3);
  const reports = await col('reports').find({ status: 'pending' }).toArray();
  const rep = (type, target) => reports.find((r) => r.targetType === type && String(r.targetId) === String(target));
  const rv = reviewsH1.find((r) => rep('review', r._id));
  const reps = [rep('post', ids.P5), rep('comment', ids.C2), rv && rep('review', rv._id), rep('itinerary', ids.I7)];
  check('REP1-REP4', reps.every(Boolean) && new Set(reps.map((r) => String(r.reporterId))).size === 4 && String(c2?.postId) === ids.P2, reps.map((r, i) => `${['P5', 'C2', 'review', 'I7'][i]}:${r ? 'open' : 'missing'}`).join(' '));
  check('MOD1', !reports.some((r) => [ids.P6, ids.C3].includes(String(r.targetId))) && posts.P6.status === 'published' && !c3?.isHidden, 'P6 and C3 not reported');
  const u5Comment = await col('comments').countDocuments({ postId: posts.P2._id, authorId: users.U5._id });
  check('U5 items', posts.P15.status === 'published' && String(posts.P15.authorId) === uid('U5') && u5Comment > 0 && reviewers.has(uid('U5')), 'P15, I6, comment on P2, review in RV1');
  check('U6 items', (await col('posts').countDocuments({ authorId: users.U6._id, status: 'published' })) > 0 && fb.FB4.status === 'confirmed', 'FB4 and published posts');
  const logs = await col('auditlogs').countDocuments();
  check('LOG1', logs >= 3, `${logs} audit-log entries`);
  const notes = await col('notifications').find({ userId: users.U1._id, isRead: false }).toArray();
  const types = new Set(notes.map((n) => n.type));
  check('NOT1', types.has('booking_confirmed') && (types.has('booking_cancelled') || types.has('refund_processed')) && types.has('flight_changed'), `${notes.length} unread: ${[...types].join(', ')}`);
  check('BON-CHG', manifest.flights.F12 && F.F12.status === 'scheduled' && code(F.F12.destinationAirportId) === code(F.F4.destinationAirportId), `F12 ${route(F.F12)} alternative for FB1/FB3`);

  const width = Math.max(...rows.map((r) => r.row.length));
  for (const r of rows) console.log(`${r.status.padEnd(8)} ${r.row.padEnd(width)}  ${r.detail}`);
  const fails = rows.filter((r) => r.status === 'FAIL');
  const reapply = rows.filter((r) => r.status === 'RE-APPLY');
  console.log(`\n${rows.length - fails.length - reapply.length} OK, ${reapply.length} to re-apply right before the slot (npm run eval:reapply), ${fails.length} FAIL`);
  if (fails.length) process.exitCode = 1;
}

try {
  if (command === 'verify') await verify();
  if (command === 'wipe') await wipe();
  if (command === 'reset') { await wipe(); await seed(); }
  if (command === 'seed') await seed();
  if (command === 'reapply') await reapply(arg('only')?.split(','));
} finally {
  await db.close();
}
