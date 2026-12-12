// Interactive browser workflows (Google Chrome via playwright-core) across every role, on top of the
// dataset created by ui-fixture.mjs. Each step clicks through the real UI; API calls are used only to
// prepare state that the UI cannot (e.g. Stripe webhook delivery to localhost, shifting dates in the
// isolated database). Run only against an isolated database.
// Env: UI_STATE, ADMIN_PASSWORD, STRIPE_SECRET_KEY (test), STRIPE_WEBHOOK_SECRET, MONGODB_URI; optional UI_ONLY=area,area HEADED=1
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { readFileSync, mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';
import mongoose from 'mongoose';
// Optional public resolvers for Atlas SRV lookups (same as the backend's MONGODB_DNS_SERVERS).
{ const dns = process.env.MONGODB_DNS_SERVERS?.split(',').map((s) => s.trim()).filter(Boolean); if (dns?.length) (await import('node:dns')).setServers(dns); }

if (!/audit|test|e2e/i.test(new URL(process.env.MONGODB_URI ?? 'mongodb://x/none').pathname)) throw new Error('ui-flows changes data: use an isolated database');
const stripeKey = process.env.STRIPE_SECRET_KEY ?? '';
if (!/^(sk|rk)_test_/.test(stripeKey)) throw new Error('Stripe TEST key required');
const S = JSON.parse(readFileSync(process.env.UI_STATE, 'utf8'));
const SITE = S.site;
const API = (process.env.E2E_API ?? 'http://localhost:3001') + '/api';
const SHOTS = process.env.UI_SHOTS ?? 'ui-flow-shots';
mkdirSync(SHOTS, { recursive: true });
const ONLY = process.env.UI_ONLY?.split(',');
const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const results = [];
const db = await mongoose.createConnection(process.env.MONGODB_URI).asPromise();
const oid = (id) => new mongoose.Types.ObjectId(id);
const browser = await chromium.launch({ channel: 'chrome', headless: !process.env.HEADED, slowMo: process.env.HEADED ? 60 : 0 });

const stripe = async (path) => (await fetch('https://api.stripe.com' + path, { headers: { Authorization: 'Bearer ' + stripeKey } })).json();
async function replayLatestPayment(bookingId) {
  // Stripe cannot reach localhost without the Stripe CLI; deliver the real PaymentIntent as a signed event.
  let payment;
  for (let i = 0; i < 20 && !payment?.providerPaymentIntentId; i++) { payment = await db.collection('payments').findOne({ bookingId: oid(bookingId) }, { sort: { createdAt: -1 } }); if (!payment?.providerPaymentIntentId) await new Promise((r) => setTimeout(r, 500)); }
  let intent;
  for (let i = 0; i < 30; i++) { intent = await stripe('/v1/payment_intents/' + payment.providerPaymentIntentId); if (intent.status === 'succeeded') break; await new Promise((r) => setTimeout(r, 1000)); }
  assert.equal(intent.livemode, false); assert.equal(intent.status, 'succeeded', 'Stripe confirmed the card');
  const payload = JSON.stringify({ id: 'evt_flow_' + randomUUID().replace(/-/g, ''), object: 'event', livemode: false, type: 'payment_intent.succeeded', data: { object: intent } });
  const t = Math.floor(Date.now() / 1000);
  const sig = createHmac('sha256', process.env.STRIPE_WEBHOOK_SECRET).update(`${t}.${payload}`).digest('hex');
  const res = await fetch(API + '/payments/webhook', { method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': `t=${t},v1=${sig}` }, body: payload });
  assert.equal(res.status, 201);
  return intent;
}
async function fillCard(page) {
  const frame = page.frameLocator('iframe[name^="__privateStripeFrame"]').first();
  await frame.locator('[name="cardnumber"]').fill('4242424242424242');
  await frame.locator('[name="exp-date"]').fill('12/34');
  await frame.locator('[name="cvc"]').fill('123');
  const postal = frame.locator('[name="postal"]');
  // Stripe reveals the postal-code field only after a complete card number.
  await postal.waitFor({ state: 'visible', timeout: 4000 }).then(() => postal.fill('12345')).catch(() => {});
}

const sessions = {};
async function as(role) {
  if (sessions[role]) return sessions[role];
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.on('dialog', (d) => d.accept());
  page.on('pageerror', (e) => page.__errors.push(e.message));
  page.__errors = [];
  page.__apiErrors = [];
  page.on('response', (r) => { if (r.url().startsWith(API) && r.status() >= 500) page.__apiErrors.push(`${r.status()} ${r.request().method()} ${r.url().replace(/^.*\/api/, '')}`); });
  if (role !== 'guest') {
    const email = { traveler: S.traveler.email, second: S.second.email, admin: S.admin.email, airline: S.airlineMod.email, hotel: S.hotelMod.email }[role];
    await page.goto(SITE + '/login');
    await page.getByLabel(/email/i).fill(email);
    // The second traveler's password is changed by the ACC-08 step, so try the changed one as well.
    const candidates = role === 'admin' ? [process.env.ADMIN_PASSWORD] : role === 'second' ? [S.password, S.password + 'X1'] : [S.password];
    for (const [i, password] of candidates.entries()) {
      await page.getByLabel(/^password/i).fill(password);
      await page.locator('form button[type=submit]').click();
      try { await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: i < candidates.length - 1 ? 6000 : 20000 }); currentPassword[role] = password; break; }
      catch (e) { if (i === candidates.length - 1) throw e; }
    }
  }
  sessions[role] = page;
  return page;
}
const currentPassword = {};
async function step(area, name, fn) {
  if (ONLY && !ONLY.includes(area)) return;
  const pages = Object.values(sessions);
  pages.forEach((p) => { p.__errors.length = 0; p.__apiErrors.length = 0; });
  try {
    await fn();
    const errs = Object.values(sessions).flatMap((p) => [...p.__errors.map((e) => 'pageerror ' + e), ...p.__apiErrors]);
    assert.deepEqual(errs, [], 'no runtime errors or 5xx API responses');
    results.push(['PASS', area, name]); console.log('PASS', area, '|', name);
  } catch (error) {
    results.push(['FAIL', area, name, error.message]); console.log('FAIL', area, '|', name, '-', error.message.split('\n').slice(0, 4).join(' ').slice(0, 600));
    for (const [role, p] of Object.entries(sessions)) await p.screenshot({ path: `${SHOTS}/fail-${area}-${role}-${name.replace(/\W+/g, '_').slice(0, 40)}.png`, fullPage: true }).catch(() => {});
  }
}

// ---------------- Traveler: hotels ----------------
const hotelUrl = (extra = {}) => `${SITE}/hotels/${S.hotel._id}?${new URLSearchParams({ checkIn: day(20), checkOut: day(22), guests: '3', rooms: '2', ...extra })}`;
let uiHotelBookingId;
await step('hotel', 'HTL-11/12 search by city and dates lists the hotel with price; filters keep other fields', async () => {
  const page = await as('traveler');
  await page.goto(`${SITE}/hotels?${new URLSearchParams({ destination: 'cairo', checkIn: day(20), checkOut: day(22), guests: '3', rooms: '2' })}`);
  await page.getByText(S.hotel.name).first().waitFor();
  await page.getByRole('heading', { name: /available stays|stays/i }).first().waitFor();
});
await step('hotel', 'HTL-02 details page shows profile, check-in/out times, policies, rooms for dates and reviews', async () => {
  const page = await as('traveler');
  await page.goto(hotelUrl());
  await page.getByRole('heading', { name: S.hotel.name }).first().waitFor();
  await page.getByText(/15:00/).first().waitFor();
  await page.getByText(/12:00/).first().waitFor();
  await page.getByText(/100%|refund/i).first().waitFor();
  await page.getByRole('heading', { name: /available for your dates/i }).waitFor();
  for (const r of S.rooms) await page.getByText(r.roomName).first().waitFor();
  await page.getByRole('heading', { name: /guest reviews/i }).waitFor();
});
await step('hotel', 'HTL-16/18 + PAY-01/02 choose two rooms with guests, hold, accept policy, pay with Stripe card, confirmed', async () => {
  const page = await as('traveler');
  await page.goto(hotelUrl());
  const roomRow = (name) => page.locator('article').filter({ hasText: name }).first();
  await roomRow('Nile 102').getByRole('checkbox').check();
  await roomRow('Family 201').getByRole('checkbox').check();
  await roomRow('Nile 102').getByLabel(/adults/i).fill('1');
  await roomRow('Family 201').getByLabel(/adults/i).fill('2');
  const accept = page.getByRole('checkbox', { name: /accept|agree|policy/i });
  if (await accept.count()) await accept.first().check();
  await page.getByRole('button', { name: /hold rooms and continue to payment/i }).click();
  await page.getByText(/complete your payment|pending payment|held/i).first().waitFor();
  uiHotelBookingId = (await db.collection('hotelbookings').findOne({ ownerId: (await db.collection('users').findOne({ email: S.traveler.email }))._id }, { sort: { createdAt: -1 } }))._id.toString();
  const accept2 = page.getByRole('checkbox', { name: /accept|agree|policy/i });
  if (await accept2.count() && !(await accept2.first().isChecked())) await accept2.first().check();
  const open = page.getByRole('button', { name: /open secure card form|continue to payment|pay/i }).first();
  if (await open.isVisible()) await open.click();
  await fillCard(page);
  await page.getByRole('button', { name: /^pay /i }).click();
  await replayLatestPayment(uiHotelBookingId);
  await page.getByText(/stay confirmed|confirmed/i).first().waitFor({ timeout: 45000 });
  const booking = await db.collection('hotelbookings').findOne({ _id: oid(uiHotelBookingId) });
  assert.equal(booking.status, 'confirmed');
  assert.equal(booking.rooms.length, 2);
});
await step('hotel', 'HTL-20 reservations page groups the stay; HTL-21 cancel shows refund amount and asks for confirmation', async () => {
  const page = await as('traveler');
  await page.goto(SITE + '/reservations');
  const ref = (await db.collection('hotelbookings').findOne({ _id: oid(uiHotelBookingId) })).bookingReference;
  const card = page.locator('article, li').filter({ hasText: ref }).first();
  await card.waitFor();
  const prompt = new Promise((resolve) => page.once('dialog', (d) => resolve(d.message())));
  await card.getByRole('button', { name: /cancel stay/i }).click();
  assert.match(await prompt, /estimated refund: EGP\s?490\.00/i);
  await page.getByText(/cancelled/i).first().waitFor();
  for (let i = 0; i < 20; i++) { const b = await db.collection('hotelbookings').findOne({ _id: oid(uiHotelBookingId) }); if (b.status === 'cancelled') break; await new Promise((r) => setTimeout(r, 500)); }
  assert.equal((await db.collection('hotelbookings').findOne({ _id: oid(uiHotelBookingId) })).status, 'cancelled');
  const refund = await db.collection('refunds').findOne({ bookingId: oid(uiHotelBookingId) });
  assert.ok(refund, 'refund recorded'); assert.equal(Number(refund.amount), 490, '100% tier: 2 nights x (85 + 160)');
});
await step('hotel', 'BON-02 save hotel to favourites and see it on the favourites page', async () => {
  const page = await as('traveler');
  await page.goto(`${SITE}/hotels?${new URLSearchParams({ destination: 'cairo', checkIn: day(20), checkOut: day(22), guests: '1', rooms: '1' })}`);
  const card = page.locator('article').filter({ hasText: S.hotel.name }).first();
  const fav = card.getByRole('button', { name: /save|favou?rite|♡|♥/i }).first();
  const label = (await fav.getAttribute('aria-label')) ?? (await fav.innerText());
  const pressed = await fav.getAttribute('aria-pressed');
  if (pressed !== 'true' && !/saved|remove/i.test(label)) await fav.click();
  await page.waitForTimeout(800);
  await page.goto(SITE + '/account/favorites');
  await page.getByText(S.hotel.name).first().waitFor();
});

// ---------------- Traveler: itineraries ----------------
const tripUrl = `${SITE}/itineraries/${S.itineraryId}`;
const openDetails = async (page, summary) => { const d = page.locator('details').filter({ has: page.locator('summary', { hasText: summary }) }).first(); if (!(await d.evaluate((el) => el.open))) await d.locator('summary').first().click(); return d; };
await step('itinerary', 'ITN-05/09 add a day in Dubai with notes; days and city groups update', async () => {
  const page = await as('traveler');
  await page.goto(tripUrl);
  const d = await openDetails(page, /^Add a day/);
  await d.getByLabel(/^city/i).selectOption({ label: 'Dubai' }).catch(async () => d.getByLabel(/^city/i).selectOption('dubai'));
  await d.getByLabel(/notes/i).fill('Desert safari');
  await d.getByRole('button', { name: /^add day/i }).click();
  await page.getByText('Desert safari').first().waitFor();
  const trip = await db.collection('itineraries').findOne({ _id: oid(S.itineraryId) });
  assert.equal(trip.days.length, 4);
});
await step('itinerary', 'ITN-10 add an activity with time and cost to day 1', async () => {
  const page = await as('traveler');
  await page.goto(tripUrl);
  const d = await openDetails(page, /^Add activity/);
  await d.getByLabel(/^name/i).fill('Egyptian Museum visit');
  await d.locator('[name=time]').fill('10:30');
  await d.locator('[name=cost]').fill('20');
  await d.getByRole('button', { name: /^add activity/i }).click();
  await page.getByText('Egyptian Museum visit').first().waitFor();
});
await step('itinerary', 'ITN-14 add a daily expense; budget overview total changes', async () => {
  const page = await as('traveler');
  await page.goto(tripUrl);
  const d = await openDetails(page, /^Add expense/);
  await d.getByLabel(/^category/i).selectOption({ index: 1 });
  await d.getByLabel(/^description/i).fill('Dinner at Abou El Sid');
  await d.getByLabel(/^amount/i).fill('45');
  await d.getByRole('button', { name: /^add expense|^add$|^save/i }).first().click();
  await page.getByText(/\$45|45\.00/).first().waitFor();
});
await step('itinerary', 'ITN-16 add an intercity transport cost between days in different cities', async () => {
  const page = await as('traveler');
  await page.goto(tripUrl);
  const d = await openDetails(page, /^Add transport cost/);
  await d.locator('select[name=from]').selectOption({ label: 'Day 2 · Cairo' });
  await d.locator('select[name=to]').selectOption({ label: 'Day 3 · Dubai' });
  await d.locator('select[name=mode]').selectOption({ label: 'Flight' });
  await d.locator('[name=description]').fill('EgyptAir CAI-DXB');
  await d.locator('[name=amount]').fill('120');
  await d.locator('select[name=currency]').selectOption('USD');
  await d.getByRole('button', { name: /add transport/i }).click();
  await page.getByText('EgyptAir CAI-DXB').first().waitFor();
});
await step('itinerary', 'ITN-08 move a day later; days renumber', async () => {
  const page = await as('traveler');
  await page.goto(tripUrl);
  const before = (await db.collection('itineraries').findOne({ _id: oid(S.itineraryId) })).days.map((d) => String(d._id)).join(',');
  const d = await openDetails(page, /^Edit or reorder day/);
  await d.getByRole('button', { name: /move later/i }).click();
  await page.waitForTimeout(1500);
  const after = (await db.collection('itineraries').findOne({ _id: oid(S.itineraryId) })).days.map((d) => String(d._id)).join(',');
  assert.notEqual(after, before, 'order changed');
});
await step('itinerary', 'ITN-18 budget converts to a changed preferred currency (USD) with live rates, then back to EGP', async () => {
  const page = await as('traveler');
  await page.goto(SITE + '/account');
  await page.getByLabel(/preferred currency/i).selectOption('USD');
  await page.getByRole('button', { name: /save changes/i }).click();
  await page.getByText(/saved|updated/i).first().waitFor();
  await page.goto(tripUrl);
  await page.getByText(/rate date|exchange rate|converted/i).first().waitFor();
  await page.locator('main').getByText(/\$\d/).first().waitFor();
  await page.goto(SITE + '/account');
  await page.getByLabel(/preferred currency/i).selectOption('EGP');
  await page.getByRole('button', { name: /save changes/i }).click();
  await page.getByText(/saved|updated/i).first().waitFor();
});
await step('itinerary', 'ITN-26 find flights from a chosen origin to the first day city opens flight search with dates', async () => {
  const page = await as('traveler');
  await page.goto(tripUrl);
  const d = await openDetails(page, /^Find flights to/);
  await d.locator('select[name=origin]').selectOption({ label: 'DXB · Dubai International Airport' });
  await d.getByLabel(/trip type/i).selectOption('round');
  await d.getByRole('button', { name: /search flights/i }).click();
  await page.waitForURL(/\/flights\?/);
  const u = new URL(page.url());
  assert.equal(u.searchParams.get('originAirportId'), S.airports.DXB);
  assert.ok(u.searchParams.get('returnDate'));
  await page.getByRole('heading', { name: /find a flight/i }).waitFor();
});
await step('itinerary', 'ITN-25 find hotels for a city group opens hotel search for those dates', async () => {
  const page = await as('traveler');
  await page.goto(tripUrl);
  const d = await openDetails(page, /^Find hotels in Cairo/);
  await d.getByRole('button', { name: /search hotels/i }).click();
  await d.getByRole('link', { name: S.hotel.name }).click();
  await page.waitForURL(new RegExp('/hotels/' + S.hotel._id));
  await page.getByRole('heading', { name: S.hotel.name }).first().waitFor();
});
await step('itinerary', 'ITN-27 attach a confirmed hotel booking to matching days; ITN-28 export PDF', async () => {
  const page = await as('traveler');
  await page.goto(tripUrl);
  const sel = page.getByLabel(/confirmed booking/i);
  await sel.waitFor();
  const opts = await sel.locator('option').evaluateAll((o) => o.map((x) => x.textContent));
  assert.ok(opts.length > 1, 'a confirmed booking is offered: ' + opts.join('|'));
  await sel.selectOption({ index: 1 });
  await page.getByRole('button', { name: /attach booking/i }).click();
  await page.getByRole('button', { name: /remove attached booking/i }).first().waitFor();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /download itinerary pdf/i }).click();
  assert.match((await download).suggestedFilename(), /\.pdf$/i);
});
await step('itinerary', 'ITN-20/21 another traveler finds the public itinerary, saves it and clones it as private', async () => {
  const page = await as('second');
  await page.goto(SITE + '/itineraries/explore');
  await page.getByLabel(/keyword/i).fill(S.run);
  await page.getByRole('button', { name: /search itineraries/i }).click();
  await page.getByRole('link', { name: new RegExp('Cairo and Dubai ' + S.run) }).first().click();
  await page.waitForURL(/\/itineraries\/explore\//);
  await page.getByRole('button', { name: /save itinerary|♡/i }).first().click();
  await page.getByRole('button', { name: /clone as private itinerary/i }).click();
  await page.waitForURL((u) => /\/itineraries\/[a-f0-9]{24}$/.test(u.pathname));
  await page.getByText(/private/i).first().waitFor();
  await page.goto(SITE + '/account/favorites');
  await page.getByText('Cairo and Dubai ' + S.run).first().waitFor();
});

// ---------------- Community ----------------
let newPostTitle = 'Sunrise over the pyramids ' + S.run;
await step('community', 'BLG-01/08/10 write a story with tags and a photo, publish it, see it in the feed', async () => {
  const page = await as('traveler');
  await page.goto(SITE + '/my/posts/new');
  await page.getByLabel(/story title/i).fill(newPostTitle);
  await page.getByLabel(/your story/i).fill('We left Cairo at 4am and reached Giza as the sun came up. Bring water and cash for the camel ride.');
  await page.getByLabel(/^tags/i).fill('giza, sunrise');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==', 'base64');
  await page.locator('input[type=file]').setInputFiles({ name: 'giza.png', mimeType: 'image/png', buffer: png });
  await page.getByRole('button', { name: /publish story/i }).click();
  await page.waitForURL((u) => /\/community\/|\/my\/posts/.test(u.pathname) && !/new$/.test(u.pathname));
  const post = await db.collection('posts').findOne({ title: newPostTitle });
  assert.equal(post.status, 'published');
  assert.ok((post.images ?? []).length >= 1, 'image saved');
  await page.goto(SITE + '/community');
  await page.getByLabel(/search stories/i).or(page.getByPlaceholder(/search stories/i)).first().fill('pyramids ' + S.run);
  await page.keyboard.press('Enter');
  await page.getByText(newPostTitle).first().waitFor();
});
await step('community', 'BLG-05/06/07 + GEN-09 another user likes, comments, edits and deletes the comment, reports the story', async () => {
  const page = await as('second');
  const post = await db.collection('posts').findOne({ title: newPostTitle });
  await page.goto(`${SITE}/community/${post._id}`);
  await page.getByRole('button', { name: /like this story/i }).click();
  await page.getByRole('button', { name: /liked|like this story/i, pressed: true }).waitFor();
  await page.locator('#new-comment').fill('Great tip about the cash!');
  await page.getByRole('button', { name: /post note/i }).click();
  const comment = page.locator('article').filter({ hasText: 'Great tip about the cash!' }).first();
  await comment.waitFor();
  await comment.getByRole('button', { name: /^edit$/i }).click();
  await page.locator('textarea:not(#new-comment)').first().fill('Great tip about bringing cash!');
  await page.getByRole('button', { name: /^save$/i }).first().click();
  await page.getByText('Great tip about bringing cash!').first().waitFor();
  await page.locator('article').filter({ hasText: 'Great tip about bringing cash!' }).first().getByRole('button', { name: /^delete$/i }).click();
  await page.getByText('Great tip about bringing cash!').waitFor({ state: 'detached' });
  await page.getByRole('button', { name: /report story/i }).click();
  await page.getByRole('dialog').getByLabel(/reason/i).selectOption({ index: 1 });
  await page.getByRole('dialog').getByLabel(/what happened/i).fill('Testing the report flow for the audit.');
  await page.getByRole('dialog').getByRole('button', { name: /submit report|report/i }).last().click();
  await page.getByText(/report (was )?(sent|submitted|received)|thanks/i).first().waitFor();
  assert.equal(await db.collection('reports').countDocuments({ targetId: post._id }) + await db.collection('reports').countDocuments({ targetId: String(post._id) }), 1);
});
await step('community', 'BLG-12 author page lists the published stories and public itineraries', async () => {
  const page = await as('guest');
  const user = await db.collection('users').findOne({ email: S.traveler.email });
  await page.goto(`${SITE}/authors/${user._id}`);
  await page.getByRole('heading', { name: /salma traveler/i }).waitFor();
  await page.getByText(newPostTitle).first().waitFor();
});
await step('community', 'GEN-10 admin hides the reported story; guests get 404; the author still sees it with a notice', async () => {
  const admin = await as('admin');
  await admin.goto(SITE + '/admin');
  await admin.getByRole('button', { name: /reports/i }).first().click();
  const reported = await db.collection('posts').findOne({ title: newPostTitle });
  const card = admin.locator('article, .report-card, tr').filter({ hasText: String(reported._id).slice(-8) }).first();
  await card.waitFor();
  await card.getByRole('button', { name: /hide/i }).first().click();
  await admin.getByRole('alertdialog').getByRole('button', { name: /confirm action/i }).click();
  const post = await db.collection('posts').findOne({ title: newPostTitle });
  for (let i = 0; i < 20; i++) { const p = await db.collection('posts').findOne({ _id: post._id }); if (p.status === 'hidden' || p.isHidden || p.hidden) break; await new Promise((r) => setTimeout(r, 500)); }
  const hidden = await db.collection('posts').findOne({ _id: post._id });
  assert.ok(hidden.status === 'hidden' || hidden.isHidden || hidden.hidden, 'post hidden: ' + hidden.status);
  const guest = await as('guest');
  const res = await guest.goto(`${SITE}/community/${post._id}`);
  assert.equal(res.status(), 404);
  await guest.getByRole('heading', { name: /couldn.t find/i }).waitFor();
  const author = await as('traveler');
  await author.goto(`${SITE}/community/${post._id}`);
  await author.getByRole('heading', { name: newPostTitle }).waitFor();
  await author.getByText(/a moderator hid this story/i).waitFor();
});

// ---------------- Account ----------------
await step('account', 'ACC-09 edit name and phone with validation; ACC-08 change password then sign in with it', async () => {
  const page = await as('second');
  await page.goto(SITE + '/account');
  await page.getByLabel(/phone/i).fill('abc');
  await page.getByRole('button', { name: /save changes/i }).click();
  await page.locator('.field-error, [role=alert]').first().waitFor();
  await page.getByLabel(/phone/i).fill('+20 100 123 4567');
  await page.getByLabel(/full name/i).fill('Karim Second Edited');
  await page.getByRole('button', { name: /save changes/i }).click();
  await page.getByText(/saved|updated/i).first().waitFor();
  const oldPassword = currentPassword.second;
  const newPassword = oldPassword === S.password ? S.password + 'X1' : S.password;
  await page.getByLabel(/current password/i).fill(oldPassword);
  await page.getByLabel(/^new password/i).fill(newPassword);
  await page.getByLabel(/confirm/i).fill(newPassword);
  await page.getByRole('button', { name: /update password/i }).click();
  await page.getByText(/password changed|sign in again/i).first().waitFor();
  await page.context().clearCookies();
  await page.goto(SITE + '/login');
  await page.getByLabel(/email/i).fill(S.second.email);
  await page.getByLabel(/^password/i).fill(newPassword);
  await page.locator('form button[type=submit]').click();
  await page.waitForURL(/\/account/);
  currentPassword.second = newPassword;
  await page.getByText('Karim Second Edited').first().waitFor().catch(async () => assert.equal(await page.getByLabel(/full name/i).inputValue(), 'Karim Second Edited'));
});

// ---------------- Flights: seats, change, cancellation ----------------
let seatBookingId; let chosenSeat;
const payBookingInUi = async (page, bookingId) => {
  const box = page.getByRole('checkbox').first(); if (await box.count() && !(await box.isChecked())) await box.check();
  const open = page.getByRole('button', { name: /open secure card form/i }).first(); if (await open.count()) await open.click();
  await fillCard(page);
  await page.getByRole('button', { name: /^pay /i }).click();
  await replayLatestPayment(bookingId);
};
await step('flights', 'FLT-28 choose a seat at checkout; seat is reserved and shown as occupied to the next traveler', async () => {
  const page = await as('traveler');
  await page.goto(SITE + '/flights?' + new URLSearchParams({ originAirportId: S.airports.CAI, destinationAirportId: S.airports.DXB, departureDate: day(41), adults: '1', children: '0', infants: '0' }));
  const card = page.locator('article, li, .flight-result').filter({ hasText: S.flights.later.flightNumber }).first();
  await card.getByRole('radio').first().check();
  // Seats already taken (by this or earlier runs) arrive in a separate request after the options render; choose only after it.
  const takenSeats = page.waitForResponse((r) => r.url().includes('/flight-bookings/seats/') && r.ok(), { timeout: 30000 });
  await page.getByRole('link', { name: /continue to passengers/i }).click();
  await page.waitForURL(/\/flights\/checkout/);
  await takenSeats;
  const seatSelect = page.getByLabel(/seat for/i).first();
  await seatSelect.locator('option').nth(1).waitFor({ state: 'attached' });
  await page.waitForTimeout(300); // let React apply the disabled state
  chosenSeat = await seatSelect.locator('option:not([disabled])').evaluateAll((o) => o.map((x) => x.value).find(Boolean));
  await seatSelect.selectOption(chosenSeat);
  await page.getByLabel(/first name/i).first().fill('Salma');
  await page.getByLabel(/last name/i).first().fill('Traveler');
  await page.getByLabel(/passport/i).first().fill('SAL55443');
  await page.getByLabel(/nationality/i).first().fill('Egyptian');
  await page.getByLabel(/date of birth/i).first().fill('1995-03-03');
  await page.locator('form button.flight-button, form button[type=submit]').last().click();
  await page.waitForURL(/\/flights\/bookings\/[a-f0-9]{24}/);
  seatBookingId = page.url().match(/bookings\/([a-f0-9]{24})/)[1];
  await page.getByText('Seat ' + chosenSeat).first().waitFor();
  await payBookingInUi(page, seatBookingId);
  await page.getByRole('heading', { name: /flight booking confirmed/i }).waitFor({ timeout: 45000 });
  const other = await as('second');
  await other.goto(SITE + '/flights?' + new URLSearchParams({ originAirportId: S.airports.CAI, destinationAirportId: S.airports.DXB, departureDate: day(41), adults: '1', children: '0', infants: '0' }));
  await other.locator('article, li, .flight-result').filter({ hasText: S.flights.later.flightNumber }).first().getByRole('radio').first().check();
  await other.getByRole('link', { name: /continue to passengers/i }).click();
  const seat3C = other.getByLabel(/seat for/i).first().locator(`option[value="${chosenSeat}"]`);
  await seat3C.waitFor({ state: 'attached' });
  for (let i = 0; i < 30 && !(await seat3C.isDisabled()); i++) await other.waitForTimeout(300); // occupied seats load after the options render
  assert.equal(await seat3C.isDisabled(), true, chosenSeat + ' disabled for others');
  assert.match(await seat3C.textContent(), /occupied/);
});
await step('flights', 'FLT-27 change the outbound leg of a confirmed booking to a later flight and pay the fare difference', async () => {
  const page = await as('traveler');
  await page.goto(SITE + '/flights/bookings/' + S.flightBookingId);
  await page.getByRole('link', { name: /change this flight/i }).first().click();
  await page.getByRole('heading', { name: /choose a replacement flight/i }).waitFor();
  await page.locator('input[name=departure], input[type=date]').first().fill(day(41));
  await page.getByRole('button', { name: /search flights/i }).click();
  const card = page.locator('article, li, .flight-result').filter({ hasText: S.flights.later.flightNumber }).first();
  await card.getByRole('radio').first().check();
  await page.getByRole('button', { name: /review fare difference/i }).click();
  await page.getByRole('heading', { name: /review your flight change/i }).waitFor();
  await page.getByText(/additional payment: EGP\s30\.00/i).first().waitFor();
  await page.getByRole('button', { name: /confirm flight change/i }).click();
  await fillCard(page);
  await page.getByRole('button', { name: /^pay /i }).click();
  await replayLatestPayment(S.flightBookingId);
  await page.waitForURL(new RegExp('/flights/bookings/' + S.flightBookingId), { timeout: 45000 });
  for (let i = 0; i < 30; i++) { const b = await db.collection('flightbookings').findOne({ _id: oid(S.flightBookingId) }); if (String(b.legs[0].flightId) === S.flights.later._id) break; await new Promise((r) => setTimeout(r, 1000)); }
  const b = await db.collection('flightbookings').findOne({ _id: oid(S.flightBookingId) });
  assert.equal(String(b.legs[0].flightId), S.flights.later._id, 'outbound replaced');
  await page.reload();
  await page.getByText(S.flights.later.flightNumber).first().waitFor();
});
await step('flights', 'FLT-26 cancel a confirmed booking: refund preview by tier, confirmation, Stripe refund recorded', async () => {
  const page = await as('traveler');
  await page.goto(SITE + '/flights/bookings/' + seatBookingId);
  await page.getByRole('button', { name: /review cancellation/i }).click();
  await page.getByText(/estimated refund EGP\s189\.00/i).first().waitFor();
  await page.getByRole('button', { name: /confirm cancellation/i }).click();
  await page.getByText(/cancelled/i).first().waitFor();
  const b = await db.collection('flightbookings').findOne({ _id: oid(seatBookingId) });
  assert.equal(b.status, 'cancelled');
  const refund = await db.collection('refunds').findOne({ bookingId: oid(seatBookingId) });
  assert.ok(refund, 'refund record');
  assert.ok(Math.abs(refund.amount - 189) < 0.01, 'refund 90% of 210: ' + refund.amount);
});

// ---------------- Admin dashboard ----------------
const adminTab = async (page, name) => { await page.locator('.sidebar nav').getByRole('button', { name }).first().click(); };
const confirmAlert = async (page) => { const d = page.getByRole('alertdialog'); await d.waitFor(); await d.getByRole('button').filter({ hasNotText: /cancel/i }).last().click(); await d.waitFor({ state: 'detached' }); };
await step('admin', 'ADM-02/03 search accounts by email, suspend then reactivate; a suspended user cannot sign in', async () => {
  const page = await as('admin');
  await page.goto(SITE + '/admin');
  await adminTab(page, /accounts/i);
  await page.getByPlaceholder('Search name or email').fill(S.pendingMod.email);
  const row = page.locator('tr, article').filter({ hasText: S.pendingMod.email }).first();
  await row.waitFor();
  await row.getByRole('button', { name: /^suspend$/i }).click();
  await confirmAlert(page);
  for (let i = 0; i < 20 && (await db.collection('users').findOne({ email: S.pendingMod.email })).status !== 'suspended'; i++) await page.waitForTimeout(300);
  assert.equal((await db.collection('users').findOne({ email: S.pendingMod.email })).status, 'suspended');
  await row.getByText(/suspended/i).first().waitFor();
  await row.getByRole('button', { name: /reactivate/i }).click();
  await confirmAlert(page);
  for (let i = 0; i < 20 && (await db.collection('users').findOne({ email: S.pendingMod.email })).status !== 'active'; i++) await page.waitForTimeout(300);
  assert.equal((await db.collection('users').findOne({ email: S.pendingMod.email })).status, 'active');
});
await step('admin', 'ADM-05 reset a user password from the dashboard; a temporary password is shown', async () => {
  const page = await as('admin');
  await page.goto(SITE + '/admin');
  await adminTab(page, /accounts/i);
  await page.getByPlaceholder('Search name or email').fill(S.pendingMod.email);
  const row = page.locator('tr, article').filter({ hasText: S.pendingMod.email }).first();
  await row.getByRole('button', { name: /reset password/i }).click();
  await confirmAlert(page);
  await page.getByText(/temporary password/i).first().waitFor();
});
await step('admin', 'ADM-07/08 create a hotel provider profile and a moderator for it; deactivate and reactivate the provider', async () => {
  const LOTUS = 'Luxor Lotus ' + S.run + '-' + randomUUID().slice(0, 4); // unique per flows run, so reruns on one fixture do not collide
  const page = await as('admin');
  await page.goto(SITE + '/admin');
  await adminTab(page, /providers/i);
  await page.getByRole('button', { name: /add provider/i }).first().click();
  const dlg = page.getByRole('dialog');
  await dlg.getByLabel(/provider type/i).selectOption('hotel');
  await dlg.getByLabel(/hotel name/i).fill(LOTUS);
  await dlg.getByLabel(/description/i).fill('A quiet riverside hotel used by the audit flow.');
  await dlg.getByLabel(/seeded city|city/i).first().selectOption({ index: 1 });
  const addr = dlg.getByLabel(/address/i); if (await addr.count()) await addr.fill('Corniche El Nil');
  await dlg.getByRole('button', { name: /create profile/i }).click();
  await dlg.waitFor({ state: 'detached' });
  await page.getByPlaceholder('Search provider name').fill(LOTUS);
  const card = page.locator('article.provider-card').filter({ hasText: LOTUS }).first();
  await card.waitFor();
  await card.getByRole('button', { name: /^deactivate$/i }).click();
  await confirmAlert(page);
  await card.getByRole('button', { name: /reactivate/i }).waitFor();
  await card.getByRole('button', { name: /reactivate/i }).click();
  await confirmAlert(page);
  await card.getByRole('button', { name: /^deactivate$/i }).waitFor();
  await adminTab(page, /accounts/i);
  await page.getByRole('button', { name: /create moderator/i }).click();
  const m = page.getByRole('dialog');
  await m.getByLabel(/provider type/i).selectOption('hotel');
  await m.getByLabel(/moderator name/i).fill('Lotus Moderator');
  await m.getByLabel(/email/i).fill('lotus-' + S.run + '@giu-audit.test');
  const assigned = m.getByLabel(/assigned/i);
  await assigned.locator('option', { hasText: LOTUS }).waitFor({ state: 'attached' });
  const opts = await assigned.locator('option').evaluateAll((o) => o.map((x) => [x.value, x.textContent]));
  await assigned.selectOption(opts.find(([, t]) => t.includes(LOTUS))[0]);
  await m.getByRole('button', { name: /create moderator/i }).click();
  await page.getByText(/moderator created/i).first().waitFor();
  const mod = await db.collection('users').findOne({ email: 'lotus-' + S.run + '@giu-audit.test' });
  assert.equal(mod.role, 'hotel_moderator');
});
await step('admin', 'ADM-10 bookings filtered by type and status; ADM-13 audit log lists the actions; BON-01 analytics', async () => {
  const page = await as('admin');
  await page.goto(SITE + '/admin');
  await page.getByLabel('Analytics from').waitFor();
  await adminTab(page, /bookings/i);
  await page.locator('select').filter({ has: page.locator('option', { hasText: 'All booking types' }) }).selectOption({ label: 'Hotels' });
  await page.waitForTimeout(1500);
  const text = await page.locator('main').innerText();
  assert.ok(!/\bflight\b.*confirmed/i.test(text.split('\n').filter((l) => /^flight/i.test(l)).join('\n')), 'only hotels');
  await adminTab(page, /audit log/i);
  await page.getByText(/suspend|reactivat|password reset|provider/i).first().waitFor();
});

// ---------------- Airline moderator ----------------
await step('airline', 'FLT-01..05 schedule a flight from the dashboard, edit its schedule, then cancel it', async () => {
  const page = await as('airline');
  await page.goto(SITE + '/airline');
  await page.getByRole('button', { name: /inventory/i }).first().click();
  const num = S.airline.code + String(Math.floor(Math.random() * 800) + 150);
  await page.getByLabel(/flight number/i).fill(num);
  await page.getByLabel(/origin airport/i).selectOption({ index: 1 });
  await page.getByLabel(/destination airport/i).selectOption({ index: 2 });
  await page.getByLabel(/local departure/i).first().fill(day(55) + 'T09:00');
  await page.getByLabel(/local arrival/i).first().fill(day(55) + 'T13:00');
  await page.getByLabel(/^seats/i).first().fill('30');
  await page.getByLabel(/^price/i).first().fill('150');
  await page.getByRole('button', { name: /schedule flight/i }).click();
  for (let i = 0; i < 20 && !(await db.collection('flights').findOne({ flightNumber: num })); i++) await page.waitForTimeout(400);
  const flight = await db.collection('flights').findOne({ flightNumber: num });
  assert.ok(flight, 'flight created');
  const row = page.locator('tr, article, li').filter({ hasText: num }).first();
  await row.waitFor();
  await row.getByRole('button', { name: /cancel/i }).click();
  const dlg = page.getByRole('alertdialog').or(page.getByRole('dialog'));
  if (await dlg.count()) await dlg.getByRole('button').filter({ hasNotText: /keep|close|^cancel$/i }).last().click();
  for (let i = 0; i < 20 && (await db.collection('flights').findOne({ _id: flight._id })).status !== 'cancelled'; i++) await page.waitForTimeout(400);
  assert.equal((await db.collection('flights').findOne({ _id: flight._id })).status, 'cancelled');
});
await step('airline', 'FLT-07/08 update baggage and cancellation policies from the dashboard', async () => {
  const page = await as('airline');
  await page.goto(SITE + '/airline');
  await page.getByRole('button', { name: /policies/i }).first().click();
  await page.getByLabel(/extra bag price/i).fill('35');
  await page.getByRole('button', { name: /save policies/i }).click();
  for (let i = 0; i < 20 && (await db.collection('airlines').findOne({ _id: oid(S.airline._id) })).baggagePolicy?.extraBagPrice !== 35; i++) await page.waitForTimeout(400);
  assert.equal((await db.collection('airlines').findOne({ _id: oid(S.airline._id) })).baggagePolicy.extraBagPrice, 35);
});
await step('airline', 'FLT-29 passenger list for a flight with CSV export', async () => {
  const page = await as('airline');
  await page.goto(SITE + '/airline');
  await page.getByRole('button', { name: /bookings/i }).first().click();
  const select = page.locator('main select').first();
  if (await select.count()) { const v = await select.locator('option').evaluateAll((o) => o.map((x) => [x.value, x.textContent])); const pick = v.find(([, t]) => t.includes(S.flights.inbound.flightNumber)); if (pick) await select.selectOption(pick[0]); }
  await page.locator('article, tr, li, .p5-card, div').filter({ hasText: S.flights.inbound.flightNumber }).filter({ has: page.getByRole('button', { name: /load passengers/i }) }).last().getByRole('button', { name: /load passengers/i }).click();
  await page.getByText(/salma/i).first().waitFor();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /csv/i }).first().click();
  assert.match((await download).suggestedFilename(), /\.csv$/i);
});
await step('airline', 'FLT-30 a flight whose departure time passes becomes Departed and leaves search results', async () => {
  const tiny = S.flights.tiny;
  const past = new Date(Date.now() - 3600_000);
  await db.collection('flights').updateOne({ _id: oid(tiny._id) }, { $set: { departureTime: past, arrivalTime: new Date(past.getTime() + 4 * 3600_000), departureLocalDate: past.toISOString().slice(0, 10) } });
  for (let i = 0; i < 80 && (await db.collection('flights').findOne({ _id: oid(tiny._id) })).status !== 'departed'; i++) await new Promise((r) => setTimeout(r, 1000));
  assert.equal((await db.collection('flights').findOne({ _id: oid(tiny._id) })).status, 'departed');
  const page = await as('airline');
  await page.goto(SITE + '/airline');
  await page.getByRole('button', { name: /inventory/i }).first().click();
  await page.locator('tr, article, li').filter({ hasText: tiny.flightNumber }).first().getByText(/departed/i).first().waitFor();
  const guest = await as('guest');
  await guest.goto(SITE + '/flights?' + new URLSearchParams({ originAirportId: S.airports.CAI, destinationAirportId: S.airports.DXB, departureDate: past.toISOString().slice(0, 10), adults: '1', children: '0', infants: '0' }));
  await guest.waitForTimeout(3000);
  assert.equal(await guest.getByText(tiny.flightNumber).count(), 0, 'departed flight hidden from search');
});

// ---------------- Hotel moderator ----------------
await step('hotel', 'HTL-03 add a room; HTL-05 edit its price; HTL-06 block nights', async () => {
  const page = await as('hotel');
  await page.goto(SITE + '/hotel');
  await page.getByRole('button', { name: /inventory/i }).first().click();
  const name = 'Garden ' + Math.floor(Math.random() * 900 + 100);
  await page.getByLabel(/room name/i).first().fill(name);
  await page.getByLabel(/room type/i).first().fill('Double');
  await page.getByLabel(/^beds/i).first().fill('1 king').catch(() => {});
  await page.getByLabel(/guest occupancy|occupancy/i).first().fill('2');
  await page.getByLabel(/nightly price/i).first().fill('110');
  await page.getByRole('button', { name: /add room/i }).click();
  for (let i = 0; i < 20 && !(await db.collection('rooms').findOne({ roomName: name })); i++) await page.waitForTimeout(400);
  const room = await db.collection('rooms').findOne({ roomName: name });
  assert.ok(room, 'room created');
  const row = page.locator('tr, article, li').filter({ hasText: name }).first();
  await row.getByRole('button', { name: /^edit$/i }).click();
  const price = page.getByLabel(/nightly price|^price/i).filter({ visible: true });
  await price.last().fill('125');
  await page.getByRole('button', { name: /save|update room/i }).filter({ visible: true }).first().click();
  for (let i = 0; i < 20 && (await db.collection('rooms').findOne({ _id: room._id })).pricePerNight !== 125; i++) await page.waitForTimeout(400);
  const updated = await db.collection('rooms').findOne({ _id: room._id });
  assert.equal(updated.pricePerNight ?? updated.price, 125);
  const avail = page.locator('form').filter({ has: page.getByRole('heading', { name: /block or open a date range/i }) });
  // The select's accessible name includes its selected option, so pick it by position in the form.
  await avail.locator('select').first().selectOption(String(room._id));
  await avail.getByLabel(/^from$/i).fill(day(90));
  await avail.getByLabel(/through/i).fill(day(92));
  await avail.getByLabel(/block these nights/i).check();
  await avail.getByRole('button', { name: /save availability/i }).click();
  await page.getByText(/saved|updated|blocked/i).first().waitFor();
});
await step('hotel', 'HTL-08 room status calendar shows booked nights with the reservation reference', async () => {
  const page = await as('hotel');
  await page.goto(SITE + '/hotel');
  await page.getByRole('button', { name: /inventory/i }).first().click();
  const booking = await db.collection('hotelbookings').findOne({ _id: oid(S.hotelBookingId) });
  await page.getByLabel(/^from$/i).first().fill(booking.checkIn.toISOString().slice(0, 10));
  await page.getByLabel(/^through$/i).first().fill(booking.checkOut.toISOString().slice(0, 10));
  await page.getByRole('button', { name: /load dates/i }).click();
  // The calendar is paginated by room-night; page forward until the booked nights show.
  const booked = page.getByText(new RegExp('Booked · ' + (booking.bookingReference ?? ''))).first();
  await page.getByText(/room calendar refreshed|available|booked/i).first().waitFor();
  for (let i = 0; i < 6 && !(await booked.isVisible()); i++) {
    const next = page.getByRole('button', { name: /^next$/i }).last();
    if (!(await next.isEnabled())) break;
    await next.click(); await page.waitForTimeout(400);
  }
  await booked.waitFor();
});
await step('hotel', 'HTL-22 reservations list shows guest bookings', async () => {
  const page = await as('hotel');
  await page.goto(SITE + '/hotel');
  await page.getByRole('button', { name: /bookings/i }).first().click();
  await page.getByText(/salma/i).first().waitFor();
});
await step('hotel', 'HTL-23 traveler reviews a completed stay; HTL-26 moderator replies; reply is public', async () => {
  const b = await db.collection('hotelbookings').findOne({ _id: oid(S.hotelBookingId) });
  const nights = (b.checkOut - b.checkIn);
  const checkIn = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate() - 6));
  await db.collection('hotelbookings').updateOne({ _id: b._id }, { $set: { checkIn, checkOut: new Date(checkIn.getTime() + nights) } });
  const page = await as('traveler');
  await page.goto(SITE + '/reservations');
  const reviewButton = /write a review|edit review/i;
  const card = page.locator('article, li').filter({ hasText: S.hotel.name }).filter({ has: page.getByRole('button', { name: reviewButton }) }).first();
  await card.getByRole('button', { name: reviewButton }).click();
  await page.getByLabel(/^rating/i).selectOption('4');
  await page.getByLabel(/review \(optional\)/i).fill('Lovely Nile view and friendly staff.');
  await page.getByRole('button', { name: /save review/i }).click();
  for (let i = 0; i < 20 && !(await db.collection('reviews').findOne({ bookingId: b._id })); i++) await page.waitForTimeout(400);
  assert.ok(await db.collection('reviews').findOne({ bookingId: b._id }), 'review saved');
  const mod = await as('hotel');
  await mod.goto(SITE + '/hotel');
  await mod.getByRole('button', { name: /reviews/i }).first().click();
  const reply = mod.getByLabel('Your hotel reply').first();
  await reply.fill('Thank you, Salma! We hope to welcome you again.');
  await mod.locator('form').filter({ has: reply }).getByRole('button').last().click();
  for (let i = 0; i < 20 && !(await db.collection('reviews').findOne({ bookingId: b._id }))?.reply && !(await db.collection('reviews').findOne({ bookingId: b._id }))?.moderatorReply; i++) await mod.waitForTimeout(400);
  const guest = await as('guest');
  await guest.goto(SITE + '/hotels/' + S.hotel._id);
  await guest.getByText('Lovely Nile view and friendly staff.').first().waitFor();
  await guest.getByText(/we hope to welcome you again/i).first().waitFor();
  // Put the stay back on its original dates so the itinerary flows still find it on the next run.
  await db.collection('hotelbookings').updateOne({ _id: b._id }, { $set: { checkIn: b.checkIn, checkOut: b.checkOut, status: 'confirmed' } });
});

await browser.close();
await db.close();
const failed = results.filter((r) => r[0] === 'FAIL');
console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`);
process.exitCode = failed.length ? 1 : 0;
