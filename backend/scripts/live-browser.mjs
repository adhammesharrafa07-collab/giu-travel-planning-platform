import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chromium } from 'playwright-core';
import bcrypt from 'bcrypt';
import request from 'supertest';
import { createMember8Fixture } from './member8-fixture.mjs';

const site = 'http://localhost:3010';
const api = 'http://localhost:3011';
process.env.FRONTEND_URL = site;
process.env.PUBLIC_API_URL = api;
process.env.IMAGE_STORAGE = 'server';
const fixture = await createMember8Fixture();
const db = fixture.connection;
const password = randomUUID() + 'T1';
const email = role => role + '@browser.example.test';
const client = request(fixture.app.getHttpServer());
let browser, server;
let failures = 0;

async function check(name, run) {
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  page.on('dialog', dialog => dialog.accept());
  page.on('response', response => {
    if (response.url().startsWith(api) && response.request().method() !== 'OPTIONS' &&
        ![200, 201, 204, 401].includes(response.status())) {
      console.log(response.status(), new URL(response.url()).pathname);
    }
  });
  try {
    await run(page);
    console.log('PASS', name);
  } catch (error) {
    failures++;
    console.log('FAIL', name, page.url(), error.message.slice(0, 300),
      (await page.locator('body').innerText()).slice(-360));
  } finally {
    await page.context().close();
  }
}

async function login(page, role) {
  await page.goto(site + '/login', { waitUntil: 'networkidle' });
  await page.locator('input[type=email]').fill(email(role));
  await page.locator('input[type=password]').fill(password);
  await page.locator('form button[type=submit]').click();
  await page.waitForURL(site + '/' + (role === 'traveler' ? 'account' : role));
  const cookies = (await page.context().cookies(api + '/api/auth/me')).filter(c => c.name.endsWith('_token'));
  assert.equal(cookies.length, 2);
  assert.ok(cookies.every(c => c.httpOnly && c.secure && c.sameSite === 'Lax'));
}

try {
  await fixture.app.listen(3011, '127.0.0.1');
  server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', '3010'], {
    cwd: new URL('../../frontend/', import.meta.url), windowsHide: true,
    stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, NODE_ENV: 'production', BACKEND_API_ORIGIN: api + '/api' },
  });
  await Promise.race([new Promise(resolve => server.stdout.on('data', chunk => {
    if (chunk.toString().includes('Ready')) resolve();
  })), once(server, 'exit').then(() => { throw new Error('Frontend stopped before startup'); })]);
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'chrome', headless: true });
  const users = db.collection('users');
  const user = { name: 'Browser Admin', email: email('admin'), role: 'admin', password: await bcrypt.hash(password, 12),
    status: 'active', emailVerified: true, createdAt: new Date(), updatedAt: new Date() };
  await users.insertOne({ ...user });
  const admin = await client.post('/api/auth/login').send({ email: user.email, password }).expect(200);
  const cookie = admin.headers['set-cookie'].map(c => c.split(';')[0]).join('; ');
  const create = async (path, data) => (await client.post('/api/' + path).set('Cookie', cookie).send(data).expect(201)).body;
  const airline = await create('airlines', { name: 'Browser Air', code: 'BRA' });
  const hotel = await create('hotels', { name: 'Browser House', description: 'Browser test property', cityId: 'cairo',
    address: 'Cairo test address', starRating: 3, checkInTime: '14:00', checkOutTime: '11:00' });
  for (const role of ['airline', 'hotel']) {
    const assignment = role === 'airline' ? { assignedAirline: airline._id } : { assignedHotel: hotel._id };
    await create('admin/moderators', { name: role + ' moderator', email: email(role), role: role + '_moderator', password, ...assignment });
    await users.updateOne({ email: email(role) }, { $set: { mustChangePassword: false } });
  }

  await check('Guest routes and responsive widths', async page => {
    for (const path of ['/', '/flights', '/hotels', '/community', '/itineraries/explore']) {
      const response = await page.goto(site + path, { waitUntil: 'networkidle' });
      assert.ok(response.ok(), path);
      for (const width of [375, 768, 1366]) {
        await page.setViewportSize({ width, height: 900 });
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), path + ' ' + width);
      }
    }
  });
  await check('ACC-01 registration and consent', async page => {
    await page.goto(site + '/register', { waitUntil: 'networkidle' });
    await page.locator('input[autocomplete=name]').fill('Traveler Test');
    await page.locator('input[type=email]').fill(email('traveler'));
    await page.locator('input[type=password]').fill(password);
    await page.locator('form button[type=submit]').click();
    await page.locator('.consent-error').waitFor();
    await page.locator('input[type=checkbox]').check();
    await page.locator('form button[type=submit]').click();
    await page.locator('.account-success').waitFor();
    const saved = await users.findOne({ email: email('traveler') });
    assert.ok(saved.termsAcceptedAt && await bcrypt.compare(password, saved.password));
  });
  await check('ACC-09 profile persists and logout revokes cookies', async page => {
    await login(page, 'traveler');
    const name = page.locator('input[autocomplete=name]');
    await name.fill('Traveler Updated');
    await page.getByText('Save changes', { exact: true }).click();
    await page.locator('.account-success').waitFor();
    await page.reload();
    await name.waitFor();
    assert.equal(await name.inputValue(), 'Traveler Updated');
    await page.getByText('Sign out', { exact: true }).click();
    await page.waitForURL(/login|\/$/);
    assert.equal((await users.findOne({ email: email('traveler') })).sessionId, null);
  });
  await check('ITN-01 itinerary creation', async page => {
    await login(page, 'traveler');
    await page.goto(site + '/itineraries');
    await page.getByText('Create an itinerary', { exact: true }).click();
    await page.locator('[name=title]').fill('Browser trip');
    await page.locator('[name=start]').fill('2027-12-10');
    await page.locator('[name=countries][value=EG]').check();
    await page.getByRole('button', { name: 'Create itinerary' }).click();
    await page.waitForURL(/itineraries\/[a-f0-9]{24}/);
    await page.reload();
    await page.getByText('Browser trip', { exact: true }).first().waitFor();
    assert.ok(await db.collection('itineraries').findOne({ title: 'Browser trip', visibility: 'private' }));
  });
  await check('BLG-01 publish post', async page => {
    await login(page, 'traveler');
    await page.goto(site + '/my/posts/new');
    await page.locator('.editor-layout input').first().fill('Browser story');
    await page.locator('.story-editor-textarea').fill('A trip through Cairo with friends.');
    await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/api/posts') && r.status() === 201),
      page.locator('.editor-layout .button-dark').click(),
    ]);
    assert.ok(await db.collection('posts').findOne({ title: 'Browser story' }));
  });
  await check('Public cache follows edits, hiding and republication', async page => {
    const posts = db.collection('posts');
    const post = await posts.findOne({ title: 'Browser story' });
    const url = site + '/community/' + post._id;
    const author = site + '/authors/' + post.authorId;
    try {
      for (const path of [url, author]) {
        for (let n = 0; n < 2; n++) {
          const response = await page.request.get(path);
          assert.equal(response.status(), 200);
          assert.ok((await response.text()).includes('Browser story'));
          console.log('cache', n, response.headers()['x-nextjs-cache']);
        }
      }
      await posts.updateOne({ _id: post._id }, { $set: { title: 'Revised public story' } });
      assert.ok((await (await page.request.get(url)).text()).includes('Revised public story'));
      await posts.updateOne({ _id: post._id }, { $set: { isHidden: true } });
      assert.equal((await page.request.get(url)).status(), 404);
      assert.ok(!(await (await page.request.get(author)).text()).includes('Revised public story'));
    } finally {
      await posts.updateOne({ _id: post._id }, { $set: { title: post.title, isHidden: false } });
    }
    assert.equal((await page.request.get(url)).status(), 200);
  });
  await check('BLG-05/06/07 comment editing, deletion and like toggling', async page => {
    await login(page, 'traveler');
    const post = await db.collection('posts').findOne({ title: 'Browser story' });
    const response = await page.goto(site + '/community/' + post._id, { waitUntil: 'networkidle' });
    assert.equal(response.status(), 200);
    assert.ok((await response.text()).includes('Like this story'), 'Server response must render the story before hydration');
    const reaction = page.locator('.reaction-button');
    await reaction.click();
    await page.locator('.reaction-button[aria-pressed=true]').waitFor();
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('.reaction-button[aria-pressed=true]').click();
    await page.locator('.reaction-button[aria-pressed=false]').waitFor();
    await page.locator('#new-comment').fill('Original note');
    await page.getByRole('button', { name: 'Post note' }).click();
    await page.locator('.comment-actions').getByText('Edit').click();
    await page.locator('.comment-edit').fill('Revised note');
    await page.locator('.comment-actions').getByText('Save').click();
    await page.getByText('Revised note').waitFor();
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('.comment-actions').getByText('Delete').click();
    await page.getByText('Revised note').waitFor({ state: 'hidden' });
    assert.equal(await db.collection('comments').countDocuments({ postId: post._id }), 0);
  });
  await check('ACC-10 guest returns to the comment form with their draft', async page => {
    const post = await db.collection('posts').findOne({ title: 'Browser story' });
    await page.goto(site + '/community/' + post._id, { waitUntil: 'networkidle' });
    await page.locator('#new-comment').fill('Guest draft');
    await page.locator('.comment-compose a').click();
    await page.waitForURL(/login/);
    await page.locator('input[type=email]').fill(email('traveler'));
    await page.locator('input[type=password]').fill(password);
    await page.locator('form button[type=submit]').click();
    await page.waitForURL(/community\//);
    await page.waitForFunction(() => document.querySelector('#new-comment')?.value === 'Guest draft');
  });
  await check('FLT-01 admin creates airline', async page => {
    await login(page, 'admin');
    await page.locator('.nav-item').filter({ hasText: 'Providers' }).click();
    await page.getByRole('button', { name: /Add provider/ }).click();
    await page.getByPlaceholder('e.g. EgyptAir').fill('New Browser Air');
    await page.locator('input[maxlength="3"]').fill('NBR');
    await page.getByRole('button', { name: 'Create profile' }).click();
    await page.getByText('New Browser Air', { exact: true }).first().waitFor();
    assert.ok(await db.collection('airlines').findOne({ code: 'NBR' }));
  });
  for (const role of ['airline', 'hotel']) {
    await check(role + ' moderator updates provider', async page => {
      await login(page, role);
      await page.locator('nav button').filter({ hasText: 'Profile' }).first().click();
      const name = 'Updated ' + role;
      await page.locator('form.p5-form input').first().fill(name);
      await page.getByRole('button', { name: /Save profile/ }).click();
      await page.getByText(/profile saved/i).first().waitFor();
      await page.reload();
      await page.getByText(name, { exact: true }).first().waitFor();
      assert.ok(await db.collection(role + 's').findOne({ name }));
    });
  }
  await check('FLT-03 schedule flight with local airport times', async page => {
    await login(page, 'airline');
    await page.locator('nav button').filter({ hasText: 'Inventory' }).click();
    await page.getByPlaceholder('NP204').fill('BRA204');
    const form = page.locator('form').filter({ has: page.getByPlaceholder('NP204') });
    const airports = db.collection('airports');
    for (const [index, code] of ['CAI', 'DXB'].entries()) {
      const airport = await airports.findOne({ code });
      await form.locator('select').nth(index).selectOption(String(airport._id));
    }
    await form.locator('input[type=datetime-local]').first().fill('2027-12-10T10:00');
    await form.locator('input[type=datetime-local]').last().fill('2027-12-10T16:00');
    await form.getByRole('button', { name: /Schedule flight/ }).click();
    await page.getByText(/Flight scheduled/).first().waitFor();
    const record = await db.collection('flights').findOne({ flightNumber: 'BRA204' });
    assert.equal(record.departureTime.toISOString(), '2027-12-10T08:00:00.000Z');
    assert.equal(record.arrivalTime.toISOString(), '2027-12-10T12:00:00.000Z');
  });
  await check('HTL-03/05/06 add, edit, block, reopen and delete a room', async page => {
    await login(page, 'hotel');
    const openInventory = () => page.locator('nav button').filter({ hasText: 'Inventory' }).click();
    await openInventory();
    await page.getByPlaceholder('Room 101').fill('Room 204');
    await page.getByPlaceholder('Deluxe Double').fill('Double');
    await page.getByRole('button', { name: /Add room/ }).click();
    await page.getByText(/Room added to inventory/).waitFor();
    await page.reload();
    await openInventory();
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.locator('[aria-label="Nightly price"]').fill('137');
    await page.getByText('Save room', { exact: true }).click();
    await page.getByText(/Room details updated/).waitFor();
    const rooms = db.collection('rooms');
    const room = await rooms.findOne({ roomName: 'Room 204' });
    assert.equal(room.pricePerNight, 137);
    const form = page.locator('.p5-block-form');
    await form.locator('input[type=date]').first().fill('2027-12-12');
    await form.locator('input[type=date]').last().fill('2027-12-14');
    for (const blocked of [true, false]) {
      await form.locator('input[type=checkbox]').setChecked(blocked);
      await form.getByText('Save availability').click();
      await page.getByText(blocked ? /Selected dates blocked/ : /Selected dates opened/).waitFor();
      assert.equal(await db.collection('roomavailabilities').countDocuments({ roomId: room._id, isBlocked: blocked }), 3);
    }
    await page.getByRole('button', { name: 'Deactivate', exact: true }).click();
    await page.getByText(/Room deactivated/).waitFor();
    assert.equal((await rooms.findOne({ _id: room._id })).isActive, false);
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByText(/Room deleted/).waitFor();
    assert.equal(await rooms.countDocuments({ _id: room._id }), 0);
  });
  if (process.env.RESPONSIVE_DIR) {
    const post = await db.collection('posts').findOne({ title: 'Browser story' });
    const trip = await db.collection('itineraries').findOne({ title: 'Browser trip' });
    const flight = await db.collection('flights').findOne({ flightNumber: 'BRA204' });
    await db.collection('itineraries').updateOne({ _id: trip._id }, { $set: { visibility: 'public' } });
    const paths = {
      guest: ['/', '/login', '/register', '/forgot-password', '/reset-password', '/verify-email', '/community', '/community/' + post._id,
        '/authors/' + post.authorId, '/flights', '/flights/' + flight._id, '/hotels', '/hotels/' + hotel._id,
        '/itineraries/explore', '/itineraries/explore/' + trip._id],
      traveler: ['/account', '/account/favorites', '/my/posts', '/my/posts/new', '/my/posts/' + post._id + '/edit',
        '/itineraries', '/itineraries/' + trip._id, '/flights/bookings', '/flights/bookings/' + flight._id, '/flights/checkout', '/reservations'],
      airline: ['/airline'], hotel: ['/hotel'], admin: ['/admin'],
    };
    for (const [role, routes] of Object.entries(paths)) await check('GEN-16 ' + role, async page => {
      if (role !== 'guest') await login(page, role);
      const problems = [];
      for (const [index, path] of routes.entries()) {
        const response = await page.goto(site + path, { waitUntil: 'domcontentloaded', timeout: 25000 });
        await page.waitForTimeout(650);
        if (response.status() !== 200) problems.push([path, response.status()]);
        for (const width of [320, 375, 390, 430, 768, 1024, 1280, 1440, 1920]) {
          await page.setViewportSize({ width, height: width < 500 ? 740 : 900 });
          await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
          const metrics = await page.evaluate(() => {
            const inputs = [...document.querySelectorAll('input:not([type=hidden]),select,textarea,button,a[href]')]
              .filter(e => e.clientWidth && !e.disabled && e.getBoundingClientRect().left >= 0);
            const control = inputs.find(e => e.matches('input,select,textarea')) ?? inputs[0];
            control?.focus({ preventScroll: true });
            return [document.documentElement.scrollWidth - innerWidth, document.activeElement === control,
              inputs.filter(e => e.getBoundingClientRect().right > innerWidth + 2 && !e.closest('table')).map(e => e.className || e.tagName).slice(0, 3)];
          });
          if (metrics[0] > 1 || metrics[2].length) console.log('LAYOUT', path, width, JSON.stringify(metrics));
          if (metrics[0] > 1) problems.push([path, width, metrics[0]]);
          await page.keyboard.press('Tab');
          await page.evaluate(() => window.scrollTo(0, 0));
          await page.screenshot({ path: process.env.RESPONSIVE_DIR + '/' + role + index + '-' + width + '.jpg', quality: 60, animations: 'disabled' });
        }
        console.log('screen', role, index, path, new URL(page.url()).pathname);
      }
      assert.deepEqual(problems, []);
    });
  }
} finally {
  await browser?.close();
  server?.kill();
  await fixture.close();
}
if (failures) process.exitCode = 1;
