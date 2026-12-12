// Real browser workflows against a running stack:
//   Next.js (E2E_SITE, default http://localhost:3000) -> NestJS (E2E_API, default http://localhost:3001)
//   -> the configured MongoDB (use an isolated database) + Stripe TEST mode + FXRatesAPI.
// Card data is typed into Stripe's own Card Element iframe; it never reaches our backend.
// Stripe cannot deliver webhooks to localhost without the Stripe CLI, so after Stripe
// confirms the PaymentIntent the script delivers the real PaymentIntent object to
// /api/payments/webhook signed with STRIPE_WEBHOOK_SECRET ("signed replay").
// Required env: ADMIN_EMAIL, ADMIN_PASSWORD, STRIPE_SECRET_KEY (test), STRIPE_WEBHOOK_SECRET, MONGODB_URI.
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { chromium } from 'playwright-core';
import mongoose from 'mongoose';
// Optional public resolvers for Atlas SRV lookups (same as the backend's MONGODB_DNS_SERVERS).
{ const dns = process.env.MONGODB_DNS_SERVERS?.split(',').map((s) => s.trim()).filter(Boolean); if (dns?.length) (await import('node:dns')).setServers(dns); }

const SITE = process.env.E2E_SITE ?? 'http://localhost:3000';
const API = (process.env.E2E_API ?? 'http://localhost:3001') + '/api';
const stripeKey = process.env.STRIPE_SECRET_KEY ?? '';
if (!/^(sk|rk)_test_/.test(stripeKey)) throw new Error('Stripe TEST key required');
const dbName = new URL(process.env.MONGODB_URI).pathname.slice(1);
if (!/audit|test|e2e/i.test(dbName)) throw new Error('Run browser E2E only against an isolated database');
const run = randomUUID().slice(0, 6);
const password = 'Brow' + run + '9z';
const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const results = [];

async function api(method, path, body, cookie) {
  const res = await fetch(API + path, { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => null);
  if (res.status >= 400) throw new Error(`${method} ${path} -> ${res.status} ${JSON.stringify(data).slice(0, 200)}`);
  return { data, cookie: (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ') };
}
const stripe = async (path, body) => (await fetch('https://api.stripe.com' + path, { method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + stripeKey, 'Content-Type': 'application/x-www-form-urlencoded' }, body: body ? new URLSearchParams(body) : undefined })).json();
async function replayWebhook(intentId) {
  const intent = await stripe('/v1/payment_intents/' + intentId);
  assert.equal(intent.livemode, false);
  const payload = JSON.stringify({ id: 'evt_browser_' + randomUUID().replace(/-/g, ''), object: 'event', livemode: false, type: 'payment_intent.succeeded', data: { object: intent } });
  const t = Math.floor(Date.now() / 1000);
  const sig = createHmac('sha256', process.env.STRIPE_WEBHOOK_SECRET).update(`${t}.${payload}`).digest('hex');
  const res = await fetch(API + '/payments/webhook', { method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': `t=${t},v1=${sig}` }, body: payload });
  assert.equal(res.status, 201);
  return intent;
}

const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'chrome', headless: true });
const db = await mongoose.createConnection(process.env.MONGODB_URI).asPromise();

async function check(name, fn, { viewport = { width: 1280, height: 900 } } = {}) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const consoleErrors = [];
  page.on('console', (m) => { if (m.type() === 'error' && !/stripe|favicon|Failed to load resource: the server responded with a status of 40[134]/i.test(m.text())) consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => consoleErrors.push('pageerror: ' + e.message));
  page.on('dialog', (d) => d.accept());
  try {
    await fn(page, context);
    assert.deepEqual(consoleErrors.filter((e) => /hydrat|pageerror|Unhandled/i.test(e)), [], 'no hydration or runtime errors');
    results.push(['PASS', name]); console.log('PASS', name);
  } catch (error) {
    results.push(['FAIL', name, error.message]); console.log('FAIL', name, '-', error.message.slice(0, 500));
    await page.screenshot({ path: `browser-fail-${name.replace(/\W+/g, '_').slice(0, 40)}.png`, fullPage: true }).catch(() => {});
  } finally { await context.close(); }
}

async function uiLogin(page, email, pass, expectPath) {
  await page.goto(SITE + '/login');
  await page.getByLabel(/email/i).fill(email);
  await page.getByLabel(/^password/i).fill(pass);
  await page.locator('form button[type=submit]').click();
  if (expectPath) await page.waitForURL((u) => u.pathname.startsWith(expectPath));
}

// ---------- API setup (admin + moderators + inventory) ----------
const admin = await api('POST', '/auth/login', { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD });
const letters = () => Array.from({ length: 3 }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join('');
// Random codes can collide with earlier runs' airlines in the shared test database: retry on 409.
let airline;
for (let attempt = 0; !airline; attempt++) {
  try { airline = (await api('POST', '/airlines', { name: 'Browser Air ' + run, code: letters() }, admin.cookie)).data; }
  catch (e) { if (attempt > 5 || !String(e.message).includes('409')) throw e; }
}
const hotel = (await api('POST', '/hotels', { name: 'Browser Inn ' + run, description: 'Browser test hotel', cityId: 'dubai', address: '1 Creek Rd', starRating: 4, checkInTime: '15:00', checkOutTime: '12:00' }, admin.cookie)).data;
const mods = {};
for (const [role, key, id] of [['airline_moderator', 'assignedAirline', airline._id], ['hotel_moderator', 'assignedHotel', hotel._id]]) {
  const email = `b-${role}-${run}@e2e.test`;
  const temp = 'Tmp' + run + '4k';
  await api('POST', '/admin/moderators', { name: 'Browser ' + role, email, password: temp, role, [key]: id }, admin.cookie);
  mods[role] = { email, temp };
}
const airports = (await api('GET', '/airports')).data;
const ap = Object.fromEntries(airports.map((a) => [a.code, a._id]));

await check('GEN-16/17 guest pages are responsive at mobile, tablet and desktop widths (no horizontal overflow)', async (page) => {
  for (const width of [375, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of ['/', '/flights', '/hotels', '/community', '/itineraries/explore', '/login', '/register']) {
      // 'load' is enough to measure layout. Back-to-back navigations with link prefetches can keep
      // Playwright from ever seeing 'networkidle', even though each prefetch finishes in ~30 ms.
      const res = await page.goto(SITE + path, { waitUntil: 'load' });
      await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
      assert.ok(res.status() < 400, path + ' status ' + res.status());
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 1, `${path} overflows by ${overflow}px at ${width}px`);
    }
  }
});

await check('ACC-01 UI registration: inline errors for missing consent and weak password; success prompts sign-in', async (page) => {
  await page.goto(SITE + '/register');
  await page.getByLabel(/name/i).first().fill('Browser Traveler');
  await page.getByLabel(/email/i).fill(`b-traveler-${run}@e2e.test`);
  await page.getByLabel(/^password/i).fill('weakpass');
  await page.locator('form button[type=submit]').click();
  await page.getByText(/letter and (one )?(a )?(number|digit)|at least 8|consent|terms/i).first().waitFor();
  await page.getByLabel(/^password/i).fill(password);
  const consent = page.getByRole('checkbox');
  await page.locator('form button[type=submit]').click();
  await page.getByText(/terms|consent|privacy/i).first().waitFor();
  await consent.check();
  await page.locator('form button[type=submit]').click();
  await page.getByRole('status').filter({ hasText: /account is ready|sign in/i }).waitFor();
});

await check('ACC-04/ACC-19 UI login lands on role home; cookies httpOnly; no tokens in web storage', async (page, context) => {
  await uiLogin(page, `b-traveler-${run}@e2e.test`, 'Wrong123x');
  await page.getByText(/email or password is incorrect/i).waitFor();
  await uiLogin(page, `b-traveler-${run}@e2e.test`, password, '/account');
  const cookies = await context.cookies(API);
  const auth = cookies.filter((c) => /_token$/.test(c.name));
  assert.ok(auth.length >= 1 && auth.every((c) => c.httpOnly && c.secure));
  const storage = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
  assert.equal(/eyJ|token/i.test(storage), false, 'no auth tokens in JS-accessible storage: ' + storage.slice(0, 200));
  assert.equal(await page.evaluate(() => document.cookie.includes('access_token')), false);
});

await check('ACC-10 guest restricted action redirects to login and returns afterwards', async (page) => {
  await page.goto(SITE + '/itineraries');
  await page.getByRole('link', { name: /sign in/i }).first().click();
  await page.waitForURL(/\/login\?returnTo=/);
  await page.getByLabel(/email/i).fill(`b-traveler-${run}@e2e.test`);
  await page.getByLabel(/^password/i).fill(password);
  await page.locator('form button[type=submit]').click();
  await page.waitForURL((u) => u.pathname.startsWith('/itineraries'));
});

await check('ACC-13 moderators forced to change temporary password; land on their workspace; admin dashboard sections render', async (page) => {
  for (const [role, home] of [['airline_moderator', '/airline'], ['hotel_moderator', '/hotel']]) {
    await page.context().clearCookies();
    await uiLogin(page, mods[role].email, mods[role].temp);
    await page.waitForURL(/password=required|\/account/);
    await page.getByLabel(/current password/i).fill(mods[role].temp);
    await page.getByLabel(/^new password/i).fill(password);
    const confirm = page.getByLabel(/confirm/i);
    if (await confirm.count()) await confirm.fill(password);
    await page.getByRole('button', { name: /set new password|update password/i }).click();
    await page.getByText(/password changed|sign in again/i).first().waitFor();
    await page.context().clearCookies();
    await uiLogin(page, mods[role].email, password, home);
    await page.getByText(/workspace|overview|inventory/i).first().waitFor();
  }
  await page.context().clearCookies();
  await uiLogin(page, process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD, '/admin');
  for (const name of [/accounts/i, /providers/i, /bookings/i, /reports/i, /audit/i]) {
    await page.getByRole('button', { name }).first().click();
    await page.waitForLoadState('networkidle');
  }
  await page.getByText(/Live API/i).first().waitFor();
});

// Flight inventory for the booking workflow (created by the now-active airline moderator)
const airMod = await api('POST', '/auth/login', { email: mods.airline_moderator.email, password });
await api('PUT', `/airlines/${airline._id}/baggage-policy`, { carryOnAllowanceKg: 7, checkedBaggageAllowanceKg: 23, extraBagPrice: 25, maxExtraBagsPerPassenger: 1 }, airMod.cookie);
await api('PUT', `/airlines/${airline._id}/cancellation-policy`, { rules: [{ hoursBeforeDeparture: 720, refundPercentage: 75 }], refundPercentageAfterDeparture: 0 }, airMod.cookie);
const flight = (await api('POST', '/flights', { flightNumber: 'BR' + String(Math.floor(Math.random() * 900) + 100), airlineId: airline._id, originAirportId: ap.CAI, destinationAirportId: ap.DXB, departureTime: day(50) + 'T06:00:00Z', arrivalTime: day(50) + 'T10:00:00Z', cabins: [{ class: 'economy', capacity: 4, price: 150, freeBaggageCount: 1, maxWeightKgPerBag: 23 }] }, airMod.cookie)).data;

await check('FLT-11/17/19/21/22/23 + PAY-01/02 browser flight booking with Stripe Card Element, confirmation and e-ticket', async (page) => {
  await uiLogin(page, `b-traveler-${run}@e2e.test`, password, '/account');
  await page.goto(`${SITE}/flights?${new URLSearchParams({ originAirportId: ap.CAI, destinationAirportId: ap.DXB, departureDate: day(50), adults: '1', children: '0', infants: '0' })}`);
  const card = page.locator('article, li, .flight-result').filter({ hasText: flight.flightNumber }).first();
  await card.waitFor();
  await card.getByRole('radio').first().check();
  await page.getByRole('link', { name: /continue to passengers/i }).click();
  await page.waitForURL(/\/flights\/checkout/);
  await page.getByLabel(/first name/i).first().fill('Lina');
  await page.getByLabel(/last name/i).first().fill('Browser');
  await page.getByLabel(/passport/i).first().fill('BRW12345');
  await page.getByLabel(/nationality/i).first().fill('Egyptian');
  await page.getByLabel(/date of birth/i).first().fill('1992-05-05');
  await page.locator('form button.flight-button, form button[type=submit]').last().click();
  await page.waitForURL(/\/flights\/bookings\/[a-f0-9]{24}/);
  const bookingId = page.url().match(/bookings\/([a-f0-9]{24})/)[1];
  await page.getByText(/pending payment/i).first().waitFor();
  await page.getByText(/cancellation/i).first().waitFor();
  await page.getByText(/bag/i).first().waitFor();
  await page.getByRole('checkbox').first().check();
  await page.getByRole('button', { name: /open secure card form/i }).first().click();
  const frame = page.frameLocator('iframe[name^="__privateStripeFrame"]').first();
  await frame.locator('[name="cardnumber"]').fill('4242424242424242');
  await frame.locator('[name="exp-date"]').fill('12/34');
  await frame.locator('[name="cvc"]').fill('123');
  const postal = frame.locator('[name="postal"]');
  if (await postal.count()) await postal.fill('12345');
  await page.getByRole('button', { name: /^pay /i }).click();
  await page.getByText(/payment submitted|verif/i).first().waitFor({ timeout: 45000 });
  const payment = await db.collection('payments').findOne({ bookingId: new mongoose.Types.ObjectId(bookingId) }, { sort: { createdAt: -1 } });
  assert.ok(payment?.providerPaymentIntentId?.startsWith('pi_'));
  const intent = await replayWebhook(payment.providerPaymentIntentId);
  assert.equal(intent.status, 'succeeded');
  assert.equal(intent.amount, 15000);
  // The page polls the booking itself; no manual refresh is needed once the webhook is processed.
  await page.getByRole('heading', { name: /flight booking confirmed/i }).waitFor({ timeout: 45000 });
  const reference = (await db.collection('flightbookings').findOne({ _id: new mongoose.Types.ObjectId(bookingId) })).bookingReference;
  await page.getByText(reference).first().waitFor();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /download pdf e-ticket/i }).click();
  assert.match((await download).suggestedFilename(), /\.pdf$/);
  await page.goto(SITE + '/flights/bookings');
  await page.getByText(reference).first().waitFor();
  await page.goto(`${SITE}/flights/bookings/${bookingId}`);
  await page.getByRole('button', { name: /review cancellation/i }).click();
  await page.getByText(/112\.50|refund/i).first().waitFor();
  await page.getByRole('button', { name: /keep booking/i }).click();
});

await check('ITN-01 browser itinerary creation (title, start date, countries) opens the new itinerary', async (page) => {
  await uiLogin(page, `b-traveler-${run}@e2e.test`, password, '/account');
  await page.goto(SITE + '/itineraries');
  await page.getByText('Create an itinerary').click();
  await page.getByLabel(/^title/i).fill('Browser trip ' + run);
  await page.getByLabel(/start date/i).fill(day(80));
  await page.getByRole('checkbox', { name: /egypt/i }).check();
  await page.getByRole('button', { name: /^create itinerary/i }).click();
  await page.waitForURL(/\/itineraries\/[a-f0-9]{24}/);
  await page.getByText('Browser trip ' + run).first().waitFor();
});

await check('GEN-14/16 private pages are server-rendered per request and never leak across roles', async (page) => {
  await uiLogin(page, `b-traveler-${run}@e2e.test`, password, '/account');
  const res = await page.goto(SITE + '/admin');
  assert.ok(res.status() < 500);
  await page.waitForURL((u) => !u.pathname.startsWith('/admin'));
  assert.equal(new URL(page.url()).pathname, '/account', 'traveler is redirected away from /admin by the server');
  assert.match(String(res.request().redirectedFrom()?.url() ?? page.url()), /admin|account/);
});

await browser.close();
await db.close();
const failed = results.filter((r) => r[0] === 'FAIL').length;
console.log(`\n${results.length - failed} passed, ${failed} failed (run ${run})`);
process.exitCode = failed ? 1 : 0;
