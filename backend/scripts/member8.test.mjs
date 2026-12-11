import 'reflect-metadata';
import sharp from 'sharp';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import request from 'supertest';
import { Types } from 'mongoose';
import bcrypt from 'bcrypt';
import { getModelToken } from '@nestjs/mongoose';
import { createMember8Fixture } from './member8-fixture.mjs';
import { CloudinaryService } from '../dist/cloudinary/cloudinary.service.js';
import { ExchangeRateService } from '../dist/exchange-rates/exchange-rates.service.js';
import { ItinerariesService } from '../dist/itineraries/itineraries.service.js';
import { HotelsService } from '../dist/hotels/hotels.service.js';
import { FlightsService } from '../dist/flights/flights.service.js';
import { MailService } from '../dist/mail/mail.service.js';

const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: 'white' } }).png().toBuffer();
const mailbox = new Map();
const localMail = {
  isConfigured: () => true,
  sendVerification: async (email, url) => mailbox.set(email, new URL(url)),
  sendPasswordReset: async (email, url) => mailbox.set(email, new URL(url)),
};

let fixture,
  api,
  owner,
  other,
  admin,
  ownerId,
  trip,
  activityId,
  budgetId,
  transportId;
let uploadSequence = 0;
const observedOperations = new Map();
const deletedImages = [];
let fxMode = 'success';
const cloud = {
  uploadImage: async () => ({
    imageUrl: `https://res.cloudinary.com/member8-test/image/upload/image-${++uploadSequence}.png`,
    publicId: `member8-test/image-${uploadSequence}`,
  }),
  deleteImage: async (id) => {
    deletedImages.push(id);
  },
};
const exchange = {
  latest: async () => {
    if (fxMode === 'failure') throw new Error('Provider failure');
    return {
      base: 'USD',
      rates:
        fxMode === 'missing'
          ? { USD: 1 }
          : { USD: 1, EGP: 50, EUR: 0.9, AED: 3.67, JPY: 150 },
      rateDate: '2026-11-13T00:00:00.000Z',
      fetchedAt: '2026-11-13T00:00:00.000Z',
      source: 'FXRatesAPI',
    };
  },
};
const cookie = (response) =>
  response.headers['set-cookie'].map((value) => value.split(';')[0]).join('; ');
async function login(email) {
  await api
    .post('/api/auth/register')
    .send({
      name: 'Member Eight Test',
      email,
      password: 'Member8Test2026',
      acceptedTerms: true,
    })
    .expect(201);
  const response = await api
    .post('/api/auth/login')
    .send({ email, password: 'Member8Test2026' })
    .expect(200);
  return { cookie: cookie(response), id: response.body.user.id };
}
const send = (method, path, body, auth = owner) => {
  const call = api[method](path).set('Cookie', auth);
  return body === undefined ? call : call.send(body);
};
const patchTrip = async (body) => {
  trip = (await send('patch', `/api/itineraries/${trip._id}`, body).expect(200))
    .body;
};
const addDay = async (cityId) => {
  trip = (
    await send('post', `/api/itineraries/${trip._id}/days`, { cityId }).expect(
      201,
    )
  ).body;
};

before(
  async () => {
    fixture = await createMember8Fixture({
      recordResponse(method, path, status) {
        const key = method + ' ' + path.replace(/:([\w]+)/g, '{$1}').replace(/\/$/, '');
        if (!observedOperations.has(key)) observedOperations.set(key, new Set());
        observedOperations.get(key).add(status);
      },
      overrides: [
        [CloudinaryService, cloud],
        [MailService, localMail],
        [ExchangeRateService, exchange],
      ],
    });
    api = request(fixture.app.getHttpServer());
    const account = await login('member8-owner@example.test');
    owner = account.cookie;
    ownerId = account.id;
    other = (await login('member8-other@example.test')).cookie;
    const adminPassword = 'Member8Admin2026';
    await fixture.connection.collection('users').insertOne({
      _id: new Types.ObjectId(),
      name: 'Member Eight Admin',
      email: 'member8-admin@example.test',
      password: await bcrypt.hash(adminPassword, 12),
      role: 'admin',
      status: 'active',
      emailVerified: true,
      failedLoginAttempts: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    admin = cookie(await api.post('/api/auth/login').send({
      email: 'member8-admin@example.test', password: adminPassword,
    }).expect(200));
  },
  { timeout: 180_000 },
);
after(async () => {
  if (fixture && process.env.PRINT_SWAGGER_COVERAGE === '1') {
    const operations = {};
    for (const [path, methods] of Object.entries(fixture.document.paths)) {
      for (const method of Object.keys(methods)) {
        if (!['get', 'post', 'put', 'patch', 'delete'].includes(method)) continue;
        const key = method.toUpperCase() + ' ' + path.replace(/\/$/, '');
        operations[key] = [...(observedOperations.get(key) ?? [])].sort();
      }
    }
    console.log('SWAGGER_COVERAGE ' + JSON.stringify(operations));
  }
  if (fixture) await fixture.close();
});

test('Swagger contains mandatory and optional operations, validated DTOs and multipart upload', async () => {
  const spec = (await api.get('/api/docs-json').expect(200)).body;
  const operations = Object.values(spec.paths)
    .flatMap((path) => Object.values(path))
    .filter((operation) =>
      operation.tags?.some((tag) => tag.includes('Member 8')),
    );
  assert.ok(operations.length >= 27);
  assert.ok(spec.paths['/api/itineraries/{id}/bookings']?.post);
  assert.ok(spec.paths['/api/itineraries/{id}/bookings/{bookingType}/{bookingId}']?.delete);
  assert.ok(
    spec.paths['/api/itineraries/{id}/hotels'].get.summary.includes('ITN-25'),
  );
  assert.ok(
    spec.paths['/api/activities/{id}/images'].post.requestBody.content[
      'multipart/form-data'
    ],
  );
  assert.ok(spec.paths['/api/hotel-bookings/{bookingId}/payments/intent']?.post);
  assert.ok(spec.paths['/api/bookings/{type}/{id}/policies']?.get);
  assert.ok(spec.paths['/api/hotel-bookings/{id}/cancel']?.post);
  assert.ok(spec.paths['/api/flight-bookings/{bookingId}/confirmed-changes/quote']?.post);
  assert.ok(spec.paths['/api/flight-bookings/{bookingId}/confirmed-changes']?.post);
  assert.ok(spec.paths['/api/hotels/{id}/rooms/{roomId}']?.delete);
  for (const path of ['/api/itineraries', '/api/itineraries/public/search']) {
    const parameters = spec.paths[path].get.parameters;
    for (const name of ['page', 'limit']) {
      const parameter = parameters.find((item) => item.name === name);
      assert.equal(parameter?.schema?.type, 'number');
    }
  }
  assert.ok(
    spec.paths['/api/posts'].get.parameters.some((parameter) => parameter.name === 'q'),
    'public posts Swagger route must document keyword search',
  );
  for (const path of ['/api/flight-bookings', '/api/hotel-bookings']) {
    const parameters = spec.paths[path].get.parameters;
    for (const name of ['page', 'limit'])
      assert.ok(parameters.some((parameter) => parameter.name === name), `${path} must document ${name}`);
  }
  assert.ok(
    spec.components.schemas.CreateItineraryDto.required.includes('startDate'),
  );
  await api.get('/api/docs').expect(200);
});

test('ACC-05/06 lockout, reset, idle expiration and revoked refresh', async () => {
  const email = 'lockout@example.test';
  await login(email);
  const users = fixture.connection.collection('users');
  const attempt = password => api.post('/api/auth/login').send({ email, password });
  for (let i = 0; i < 4; i++) await attempt('Wrong123').expect(401);
  await attempt('Wrong123').expect(429);
  await attempt('Member8Test2026').expect(429);
  const locked = await users.findOne({ email });
  assert.ok(Math.abs(locked.lockUntil.getTime() - Date.now() - 900000) < 5000);
  await users.updateOne({ email }, { $set: { lockUntil: new Date(0) } });
  const auth = cookie(await attempt('Member8Test2026').expect(200));
  assert.equal((await users.findOne({ email })).failedLoginAttempts, 0);
  await users.updateOne({ email }, { $set: { lastActivityAt: new Date(Date.now() - 1800001) } });
  await send('get', '/api/auth/me', undefined, auth).expect(401);
  await send('post', '/api/auth/refresh', {}, auth).expect(401);
  const next = cookie(await attempt('Member8Test2026').expect(200));
  await send('post', '/api/auth/logout', {}, next).expect(200);
  await send('post', '/api/auth/refresh', {}, next).expect(401);
});

test('ITN-05 rejects day 61 without changing the first 60 days', async () => {
  const created = (await send('post', '/api/itineraries', {
    title: 'Length test', countryCodes: ['EG'], startDate: '2027-03-04',
  }).expect(201)).body;
  const path = '/api/itineraries/' + created._id;
  for (let i = 0; i < 60; i++) await send('post', path + '/days', { cityId: 'cairo' }).expect(201);
  await send('post', path + '/days', { cityId: 'cairo' }).expect(400);
  assert.equal((await send('get', path).expect(200)).body.days.length, 60);
  await send('delete', path).expect(200);
});

test('ACC-19 rejects cross-origin logout before revoking a session', async () => {
  await send('post', '/api/auth/logout').set('Origin', 'https://untrusted.invalid').expect(403);
  await send('post', '/api/auth/logout').set('Origin', 'null').expect(403);
  await send('get', '/api/auth/me').expect(200);
});

test('account verification, recovery, refresh, profile and administrator account lifecycle', async () => {
  await api.get('/api').expect(200);
  const email = 'account-lifecycle@example.test';
  const password = randomUUID() + 'A1';
  const previous = process.env.EMAIL_VERIFICATION_ENABLED;
  process.env.EMAIL_VERIFICATION_ENABLED = 'true';
  try {
    await api.post('/api/auth/register').send({ name: 'Lifecycle account', email, password, acceptedTerms: true }).expect(201);
  } finally {
    if (previous === undefined) delete process.env.EMAIL_VERIFICATION_ENABLED;
    else process.env.EMAIL_VERIFICATION_ENABLED = previous;
  }
  const verification = mailbox.get(email);
  assert.equal(verification.pathname, '/verify-email');
  const verificationToken = verification.searchParams.get('token');
  assert.ok(verificationToken);
  await api.get('/api/auth/verify-email').query({ token: verificationToken }).expect(200);
  await api.post('/api/auth/forgot-password').send({ email }).expect(200);
  const newPassword = randomUUID() + 'B2';
  await api.post('/api/auth/reset-password').send({ token: mailbox.get(email).searchParams.get('token'), newPassword }).expect(200);
  const signIn = () => api.post('/api/auth/login').send({ email, password: newPassword });
  const account = await signIn().expect(200);
  const auth = cookie(await send('post', '/api/auth/refresh', undefined, cookie(account)).expect(200));
  await send('get', '/api/auth/me', undefined, auth).expect(200);
  await send('get', '/api/users/me', undefined, auth).expect(200);
  const updated = await send('patch', '/api/users/me', { name: 'Updated lifecycle account', preferredCurrency: 'EUR' }, auth).expect(200);
  assert.equal(updated.body.preferredCurrency, 'EUR');
  await send('post', '/api/auth/logout', undefined, auth).expect(200);
  const asAdmin = (method, path, body) => send(method, '/api/admin/' + path, body, admin);
  await send('get', '/api/auth/admin-test', undefined, admin).expect(200);
  await asAdmin('get', 'analytics').expect(200);
  await asAdmin('get', 'accounts').expect(200);
  await asAdmin('get', 'bookings').expect(200);
  const adminHotel = (await asAdmin('post', 'hotels', {
    name: `Admin API fixture ${randomUUID()}`, description: 'Disposable admin route coverage', cityId: 'cairo',
    address: 'Fixture address', starRating: 3, checkInTime: '14:00', checkOutTime: '11:00',
  }).expect(201)).body;
  const providers = (await asAdmin('get', 'providers?type=hotel').expect(200)).body;
  assert.ok(providers.items.some(item => item._id === adminHotel._id));
  assert.ok((await asAdmin('get', 'reference/cities?search=Cairo').expect(200)).body.length > 0);
  assert.ok((await asAdmin('get', 'reference/countries?search=Egypt').expect(200)).body.length > 0);
  const id = account.body.user.id;
  await asAdmin('patch', 'accounts/' + id + '/suspend').expect(200);
  await asAdmin('patch', 'accounts/' + id + '/reactivate').expect(200);
  await signIn().expect(200);
  const temporary = randomUUID() + 'C3';
  await asAdmin('post', 'users/' + id + '/reset-password', { newPassword: temporary }).expect(200);
  await api.post('/api/auth/login').send({ email, password: temporary }).expect(200);
});

test('BON-01 reports provider booking counts and gross value within the requested date range', async () => {
  const airlineId = new Types.ObjectId();
  const hotelId = new Types.ObjectId();
  const flightId = new Types.ObjectId();
  const airlineName = 'BON-01 Isolated Airline';
  const hotelName = 'BON-01 Isolated Hotel';
  const flightBookingId = new Types.ObjectId();
  const hotelBookingId = new Types.ObjectId();
  await fixture.connection.collection('airlines').insertOne({ _id: airlineId, name: airlineName, code: 'B01', isActive: true });
  await fixture.connection.collection('hotels').insertOne({ _id: hotelId, name: hotelName, cityId: 'cairo', isActive: true });
  await fixture.connection.collection('flights').insertOne({ _id: flightId, airlineId, status: 'scheduled', departureTime: new Date('2026-06-02T08:00:00Z'), arrivalTime: new Date('2026-06-02T10:00:00Z') });
  await fixture.connection.collection('flightbookings').insertOne({
    _id: flightBookingId, userId: new Types.ObjectId(ownerId), status: 'confirmed', createdAt: new Date('2026-06-01T10:00:00Z'), currency: 'USD',
    passengers: [{ passengerType: 'adult' }], legs: [{ flightId, unitPrice: 200, baggageFee: 25 }],
  });
  await fixture.connection.collection('hotelbookings').insertOne({
    _id: hotelBookingId, ownerId: new Types.ObjectId(ownerId), hotelId, status: 'completed', createdAt: new Date('2026-06-15T10:00:00Z'),
    quotedTotal: 500, currency: 'EGP',
  });
  const result = (await send('get', '/api/admin/analytics/providers?from=2026-06-01&to=2026-06-30', undefined, admin).expect(200)).body;
  const airline = result.items.find((item) => item.providerId === String(airlineId));
  const hotel = result.items.find((item) => item.providerId === String(hotelId));
  assert.equal(airline.bookingCount, 1);
  assert.equal(airline.grossRevenueByCurrency.USD, 225);
  assert.equal(hotel.bookingCount, 1);
  assert.equal(hotel.grossRevenueByCurrency.EGP, 500);
  assert.equal(result.items.some((item) => item.name === airlineName && item.type === 'hotel'), false);
  await api.get('/api/admin/analytics/providers').expect(401);
  await send('get', '/api/admin/analytics/providers?from=2026-07-01&to=2026-06-30', undefined, admin).expect(400);
  const filtered = (await send('get', '/api/admin/analytics/providers?from=2026-06-01&to=2026-06-30&type=hotel', undefined, admin).expect(200)).body;
  assert.ok(filtered.items.every((item) => item.type === 'hotel'));
  await Promise.all([
    fixture.connection.collection('flightbookings').deleteOne({ _id: flightBookingId }),
    fixture.connection.collection('hotelbookings').deleteOne({ _id: hotelBookingId }),
    fixture.connection.collection('flights').deleteOne({ _id: flightId }),
    fixture.connection.collection('airlines').deleteOne({ _id: airlineId }),
    fixture.connection.collection('hotels').deleteOne({ _id: hotelId }),
  ]);
});

test('reports can be filtered, reviewed and resolved and notify the reporter', async () => {
  const post = (await send('post', '/api/posts', {
    title: 'Report lifecycle', content: 'An isolated report workflow.', tags: ['testing'], status: 'published',
  }).expect(201)).body;
  const report = (await send('post', '/api/reports', {
    reason: 'spam', description: 'Fixture report', targetType: 'post', targetId: post._id,
  }, other).expect(201)).body;
  for (const prefix of ['/api/reports', '/api/admin/reports']) {
    const page = (await send('get', prefix + '?status=pending', undefined, admin).expect(200)).body;
    assert.ok(page.items.some(row => row._id === report._id));
    await send('get', prefix + '/' + report._id, undefined, admin).expect(200);
  }
  await send('patch', '/api/reports/' + report._id + '/review', { status: 'under_review' }, admin).expect(200);
  const resolved = await send('patch', '/api/admin/reports/' + report._id, { action: 'hide' }, admin).expect(200);
  assert.equal(resolved.body.status, 'resolved');
  await api.get('/api/posts/' + post._id).expect(404);
  const path = '/api/admin/content/post/' + post._id;
  await send('patch', path, { isHidden: false }, admin).expect(200);
  await api.get('/api/posts/' + post._id).expect(200);
  await send('delete', path, undefined, admin).expect(200);
  await api.get('/api/posts/' + post._id).expect(404);
  const notices = (await send('get', '/api/notifications?unreadOnly=true', undefined, other).expect(200)).body;
  assert.ok(notices.unreadCount >= 2);
  assert.equal(notices.pagination.limit, 10);
  const notice = notices.notifications.find(row => row.meta?.reportId === report._id);
  assert.ok(notice);
  await send('patch', '/api/notifications/' + notice._id + '/read', undefined, other).expect(200);
  await send('patch', '/api/notifications/read-all', undefined, other).expect(200);
  assert.equal((await send('get', '/api/notifications', undefined, other).expect(200)).body.unreadCount, 0);
});

test('public post search matches title, tags and authors, ranked by interactions', async () => {
  const keyword = `OrbitSearch${Date.now()}`;
  const low = (await send('post', '/api/posts', {
    title: `${keyword} low engagement`,
    content: 'Published search result',
    tags: ['travel-search'],
    status: 'published',
  }).expect(201)).body;
  const high = (await send('post', '/api/posts', {
    title: `${keyword} high engagement`,
    content: 'Published search result with more engagement',
    tags: ['travel-search'],
    status: 'published',
  }).expect(201)).body;
  const tiedFirst = (await send('post', '/api/posts', {
    title: `${keyword} tie first`,
    content: 'Equal engagement result',
    status: 'published',
  }).expect(201)).body;
  await new Promise((resolve) => setTimeout(resolve, 10));
  const tiedSecond = (await send('post', '/api/posts', {
    title: `${keyword} tie second`,
    content: 'Equal engagement result',
    status: 'published',
  }).expect(201)).body;

  await send('post', `/api/posts/${high._id}/comments`, { content: 'Useful post' }, other).expect(201);
  await send('post', `/api/posts/${high._id}/like`).expect(201);
  await send('post', `/api/posts/${high._id}/like`, undefined, other).expect(201);
  assert.equal((await send('get', `/api/posts/${high._id}/like`, undefined, other).expect(200)).body.liked, true);

  const titleSearch = await api.get(`/api/posts?q=${keyword}`).expect(200);
  assert.deepEqual(titleSearch.body.items.map((post) => post._id), [high._id, tiedSecond._id, tiedFirst._id, low._id]);
  assert.equal(titleSearch.body.items[0].excerpt, 'Published search result with more engagement');
  assert.equal(titleSearch.body.items[0].content, undefined);
  const tagSearch = await api.get('/api/posts?q=travel-search').expect(200);
  assert.ok(tagSearch.body.items.some((post) => post._id === high._id));
  const authorSearch = await api.get('/api/posts?q=Member%20Eight%20Test').expect(200);
  assert.ok(authorSearch.body.items.some((post) => post._id === low._id));
  const noResults = await api.get(`/api/posts?q=DefinitelyAbsent${Date.now()}`).expect(200);
  assert.equal(noResults.body.pagination.total, 0);
  assert.deepEqual(noResults.body.items, []);
});

test('ACC-16 suspended authors stay visible while login and private requests are denied', async () => {
  const email = 'suspension@example.test';
  const account = await login(email);
  const name = 'Unique Suspended Author';
  await send('patch', '/api/users/me', { name }, account.cookie).expect(200);
  const post = (await send('post', '/api/posts', {
    title: 'A public journey', content: 'A story to keep online', status: 'published',
  }, account.cookie).expect(201)).body;
  const accountPath = '/api/admin/accounts/' + account.id;
  await send('patch', accountPath + '/suspend', {}, admin).expect(200);
  await send('get', '/api/auth/me', undefined, account.cookie).expect(401);
  await api.post('/api/auth/login').send({ email, password: 'Member8Test2026' }).expect(401);
  const search = await api.get('/api/posts').query({ q: name }).expect(200);
  assert.ok(search.body.items.some(item => item._id === post._id));
  await api.get('/api/authors/' + account.id).expect(200);
  await send('patch', accountPath + '/reactivate', {}, admin).expect(200);
  await api.post('/api/auth/login').send({ email, password: 'Member8Test2026' }).expect(200);
});

test('flight and hotel booking history exposes paginated groups over HTTP', async () => {
  const flightHistory = await send('get', '/api/flight-bookings?page=2&limit=5').expect(200);
  assert.deepEqual(flightHistory.body.bookings, []);
  assert.deepEqual(flightHistory.body.groups, { upcoming: [], past: [], cancelled: [], pending: [] });
  assert.deepEqual(flightHistory.body.pagination, { page: 2, limit: 5, total: 0, totalPages: 0 });

  const hotelHistory = await send('get', '/api/hotel-bookings?page=2&limit=5').expect(200);
  assert.deepEqual(hotelHistory.body.bookings, []);
  assert.deepEqual(hotelHistory.body.groups, { upcoming: [], past: [], cancelled: [] });
  assert.deepEqual(hotelHistory.body.pagination, { page: 2, limit: 5, total: 0, totalPages: 0 });
});

test('authentication, field validation and official reference validation', async () => {
  await api.get('/api/itineraries').expect(401);
  const base = { title: 'Trip', countryCode: 'EG', startDate: '2026-12-30' };
  for (const body of [
    { ...base, ownerId },
    { ...base, startDate: '2026-02-30' },
    { ...base, countryCode: 'ZZ' },
    { ...base, countryCodes: ['EG', 'ZZ'] },
    { ...base, title: '   ' },
    { ...base, title: null },
  ])
    await send('post', '/api/itineraries', body).expect(400);
  trip = (await send('post', '/api/itineraries', { ...base, countryCodes: ['EG', 'AE'] }).expect(201)).body;
  assert.equal(trip.visibility, 'private');
  assert.equal(trip.ownerId, ownerId);
  assert.deepEqual(trip.countryCodes, ['EG', 'AE']);
  await send('get', `/api/itineraries/${trip._id}`, undefined, other).expect(
    403,
  );
  await api.get(`/api/itineraries/public/${trip._id}`).expect(404);
  await send('get', '/api/itineraries/not-an-id').expect(400);
  assert.equal(
    (await send('get', '/api/itineraries').expect(200)).body.pagination.total,
    1,
  );
});

test('ITN-27 attaches only the owner’s confirmed hotel booking to matching itinerary days', async () => {
  const ownedTrip = (await send('post', '/api/itineraries', {
    title: 'Booking link test', countryCodes: ['EG'], startDate: '2027-03-04',
  }).expect(201)).body;
  const day = (await send('post', `/api/itineraries/${ownedTrip._id}/days`, { cityId: 'cairo' }).expect(201)).body.days[0];
  const bookingId = new Types.ObjectId();
  await fixture.connection.collection('hotelbookings').insertOne({
    _id: bookingId, ownerId: new Types.ObjectId(ownerId), hotelId: new Types.ObjectId(), rooms: [],
    checkIn: new Date('2027-03-04T00:00:00Z'), checkOut: new Date('2027-03-05T00:00:00Z'),
    guests: 1, quotedTotal: 275.5, currency: 'USD', policyAccepted: true,
    policyAcceptedAt: new Date(), holdExpiresAt: new Date('2027-03-04T00:00:00Z'), status: 'confirmed',
  });
  const attached = (await send('post', `/api/itineraries/${ownedTrip._id}/bookings`, {
    bookingType: 'hotel', bookingId: String(bookingId),
  }).expect(201)).body;
  assert.deepEqual(attached.bookings, [{ bookingType: 'hotel', bookingId: String(bookingId), dayIds: [day._id] }]);
  const foreignTrip = (await send('post', '/api/itineraries', {
    title: 'Foreign booking test', countryCodes: ['EG'], startDate: '2027-03-04',
  }, other).expect(201)).body;
  await send('post', `/api/itineraries/${foreignTrip._id}/bookings`, {
    bookingType: 'hotel', bookingId: String(bookingId),
  }, other).expect(404);
  const detached = (await send('delete', `/api/itineraries/${ownedTrip._id}/bookings/hotel/${bookingId}`).expect(200)).body;
  assert.deepEqual(detached.bookings, []);
});

test('days append, edit, reorder and start-date changes produce consistent calendar dates and city groups', async () => {
  await addDay('cairo');
  await addDay('cairo');
  await addDay('dubai');
  assert.deepEqual(
    trip.days.map((day) => day.date),
    ['2026-12-30', '2026-12-31', '2027-01-01'],
  );
  assert.deepEqual(
    trip.days.map((day) => day.order),
    [1, 2, 3],
  );
  assert.equal(trip.cityGroups.length, 2);
  await send('post', `/api/itineraries/${trip._id}/days`, {
    cityId: 'made-up',
  }).expect(400);
  await send('patch', `/api/itineraries/${trip._id}/days/${trip.days[0]._id}`, {
    notes: 'First day',
  }).expect(200);
  const dayIds = trip.days.map((day) => day._id);
  await send('patch', `/api/itineraries/${trip._id}/days/reorder`, {
    dayIds: [dayIds[0], dayIds[0], dayIds[2]],
  }).expect(400);
  await send('patch', `/api/itineraries/${trip._id}/days/reorder`, {
    dayIds: dayIds.slice(1),
  }).expect(400);
  trip = (
    await send('patch', `/api/itineraries/${trip._id}/days/reorder`, {
      dayIds: [...dayIds].reverse(),
    }).expect(200)
  ).body;
  assert.equal(trip.days[0]._id, dayIds[2]);
  assert.equal(trip.days[0].date, '2026-12-30');
  trip = (
    await send('patch', `/api/itineraries/${trip._id}/days/reorder`, {
      dayIds,
    }).expect(200)
  ).body;
  await patchTrip({ startDate: '2028-02-28' });
  assert.deepEqual(
    trip.days.map((day) => day.date),
    ['2028-02-28', '2028-02-29', '2028-03-01'],
  );
  await patchTrip({ startDate: '2026-12-30' });
});

test('activities validate attractions, enforce ownership and support edits', async () => {
  const path = `/api/itineraries/${trip._id}/days/${trip.days[0]._id}/activities`;
  await send('post', path, {
    title: 'Wrong city',
    attractionId: 'att-2',
  }).expect(400);
  trip = (
    await send('post', path, {
      title: 'Pyramids',
      attractionId: 'att-1',
      time: '09:30',
    }).expect(201)
  ).body;
  activityId = trip.days[0].activities[0]._id;
  await send(
    'patch',
    `/api/activities/${activityId}`,
    { title: 'No access' },
    other,
  ).expect(403);
  await send('patch', `/api/activities/${activityId}`, {
    time: '25:00',
  }).expect(400);
  trip = (
    await send('patch', `/api/activities/${activityId}`, {
      description: 'Visit with a guide',
      time: null,
    }).expect(200)
  ).body;
  assert.equal(trip.days[0].activities[0].time, null);
});

test('GEN-08 server uploads reject spoofed files and support retrieval and removal', async () => {
  const previous = process.env.IMAGE_STORAGE;
  process.env.IMAGE_STORAGE = 'server';
  try {
    const path = '/api/activities/' + activityId + '/images';
    const upload = (buffer, filename) => send('post', path).attach('file', buffer, filename);
    await upload(png, 'spoof.jpg').expect(400);
    await upload(png.subarray(0, 15), 'truncated.png').expect(400);
    const { body } = await upload(png, 'photo.png').expect(201);
    const image = body.days[0].activities[0].images[0];
    const url = new URL(image.imageUrl).pathname;
    const response = await api.get(url).expect('Content-Type', /image\/png/).expect(200);
    assert.deepEqual(response.body, png);
    await send('delete', path + '/' + image._id).expect(200);
    await api.get(url).expect(404);
  } finally {
    if (previous === undefined) delete process.env.IMAGE_STORAGE;
    else process.env.IMAGE_STORAGE = previous;
  }
});

test('activity images use real shared upload validation with a mocked Cloudinary boundary', async () => {
  const path = `/api/activities/${activityId}/images`;
  await send('post', path).expect(400);
  await api
    .post(path)
    .set('Cookie', owner)
    .attach('file', Buffer.from('bad'), {
      filename: 'bad.txt',
      contentType: 'text/plain',
    })
    .expect(400);
  await api
    .post(path)
    .set('Cookie', other)
    .attach('file', png, {
      filename: 'image.png',
      contentType: 'image/png',
    })
    .expect(403);
  trip = (
    await api
      .post(path)
      .set('Cookie', owner)
      .attach('file', png, {
        filename: 'image.png',
        contentType: 'image/png',
      })
      .expect(201)
  ).body;
  const image = trip.days[0].activities[0].images[0];
  assert.ok(image.imageUrl);
  assert.equal(image.publicId, undefined);
  await send('delete', `${path}/${new Types.ObjectId()}`).expect(404);
  trip = (await send('delete', `${path}/${image._id}`).expect(200)).body;
  assert.equal(trip.days[0].activities[0].images.length, 0);
  assert.equal(deletedImages.length, 1);
});

test('budget CRUD and decimal totals separate local transport from intercity transport', async () => {
  const path = `/api/itineraries/${trip._id}/days/${trip.days[0]._id}/budgets`;
  for (const body of [
    { category: 'unknown', description: 'x', amount: 1, currency: 'EGP' },
    { category: 'food', description: 'x', amount: -1, currency: 'EGP' },
    { category: 'food', description: 'x', amount: 1, currency: 'ZZZ' },
  ])
    await send('post', path, body).expect(400);
  trip = (
    await send('post', path, {
      category: 'food',
      description: 'Lunch',
      amount: 250,
      currency: 'EGP',
    }).expect(201)
  ).body;
  budgetId = trip.days[0].budgets[0]._id;
  await send(
    'patch',
    `/api/budgets/${budgetId}`,
    { amount: 300 },
    other,
  ).expect(403);
  await send('patch', `/api/budgets/${budgetId}`, { amount: 500 }).expect(200);
  trip = (
    await send('post', path, {
      category: 'local_transport',
      description: 'Metro',
      amount: 50,
      currency: 'EGP',
    }).expect(201)
  ).body;
  const transport = {
    fromDayId: trip.days[1]._id,
    toDayId: trip.days[2]._id,
    description: 'Intercity flight',
    amount: 20,
    currency: 'USD',
  };
  trip = (
    await send(
      'post',
      `/api/itineraries/${trip._id}/transport-costs`,
      transport,
    ).expect(201)
  ).body;
  transportId = trip.transportCosts[0]._id;
  await send(
    'patch',
    `/api/transport-costs/${transportId}`,
    { amount: 30 },
    other,
  ).expect(403);
  await send('patch', `/api/transport-costs/${transportId}`, {
    amount: 30,
  }).expect(200);
  const summary = (
    await send(
      'get',
      `/api/itineraries/${trip._id}/budget-summary?currency=USD`,
    ).expect(200)
  ).body;
  assert.equal(summary.dailyTotal, '11.00');
  assert.equal(summary.transportTotal, '30.00');
  assert.equal(summary.total, '41.00');
  assert.equal(summary.categories.local_transport, '1.00');
  assert.equal(summary.exchangeRate.source, 'FXRatesAPI');
  assert.equal(summary.rates.EGP, '0.02');
  await send(
    'get',
    `/api/itineraries/${trip._id}/budget-summary?currency=ZZZ`,
  ).expect(400);
  fxMode = 'missing';
  await send(
    'get',
    `/api/itineraries/${trip._id}/budget-summary?currency=USD`,
  ).expect(503);
  fxMode = 'success';
});

test('reorder cannot silently invalidate existing intercity routes; failed change is atomic', async () => {
  const before = (await send('get', `/api/itineraries/${trip._id}`).expect(200))
    .body;
  await send('patch', `/api/itineraries/${trip._id}/days/reorder`, {
    dayIds: before.days.map((day) => day._id).reverse(),
  }).expect(400);
  const after = (await send('get', `/api/itineraries/${trip._id}`).expect(200))
    .body;
  assert.deepEqual(after.days, before.days);
});

test('public visibility, filtered pagination and independent private cloning with attribution', async () => {
  await send('post', `/api/itineraries/${trip._id}/clone`, {}, other).expect(
    404,
  );
  await patchTrip({ visibility: 'public' });
  await api.get(`/api/itineraries/public/${trip._id}`).expect(200);
  const list = (
    await api
      .get(
        '/api/itineraries/public/search?q=Trip&countryCode=EG&cityId=cairo&page=1&limit=1',
      )
      .expect(200)
  ).body;
  assert.equal(list.pagination.total, 1);
  assert.equal(list.results.length, 1);
  await api.get('/api/users/me/favorites/itineraries').expect(401);
  await send('post', `/api/users/me/favorites/itineraries/${trip._id}`, {}, other).expect(201);
  const savedTrips = (await send('get', '/api/users/me/favorites/itineraries', undefined, other).expect(200)).body;
  assert.equal(savedTrips.items.length, 1);
  assert.equal(String(savedTrips.items[0]._id), trip._id);
  assert.equal(
    (await api.get('/api/itineraries/public/search?q=.*').expect(200)).body
      .results.length,
    0,
  );
  await api.post(`/api/itineraries/${trip._id}/clone`).expect(401);
  const clone = (
    await send('post', `/api/itineraries/${trip._id}/clone`, {}, other).expect(
      201,
    )
  ).body;
  assert.equal(clone.visibility, 'private');
  await send('post', `/api/users/me/favorites/itineraries/${clone._id}`, {}, other).expect(404);
  assert.equal(clone.clonedFrom, trip._id);
  assert.equal(clone.originalAuthorId, ownerId);
  assert.notEqual(clone.days[0]._id, trip.days[0]._id);
  assert.notEqual(clone.days[0].activities[0]._id, activityId);
  assert.notEqual(clone.days[0].budgets[0]._id, budgetId);
  assert.equal(clone.transportCosts[0].fromDayId, clone.days[1]._id);
  await send(
    'patch',
    `/api/budgets/${clone.days[0].budgets[0]._id}`,
    { amount: 999 },
    other,
  ).expect(200);
  assert.equal(
    (
      await send(
        'get',
        `/api/itineraries/${trip._id}/budget-summary?currency=USD`,
      ).expect(200)
    ).body.total,
    '41.00',
  );
  await send(
    'delete',
    `/api/users/me/favorites/itineraries/${trip._id}`,
    undefined,
    other,
  ).expect(200);
  assert.equal((await send('get', '/api/users/me/favorites/itineraries', undefined, other).expect(200)).body.items.length, 0);
  await send(
    'delete',
    `/api/itineraries/${clone._id}`,
    undefined,
    other,
  ).expect(200);
});

test('cloned image storage is independent and original removal does not delete clone media', async () => {
  trip = (
    await api
      .post(`/api/activities/${activityId}/images`)
      .set('Cookie', owner)
      .attach('file', png, {
        filename: 'image.png',
        contentType: 'image/png',
      })
      .expect(201)
  ).body;
  const originalImage = trip.days[0].activities[0].images[0];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(png, {
      headers: { 'content-type': 'image/png' },
    });
  let clone;
  try {
    clone = (
      await send(
        'post',
        `/api/itineraries/${trip._id}/clone`,
        {},
        other,
      ).expect(201)
    ).body;
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.notEqual(
    clone.days[0].activities[0].images[0].imageUrl,
    originalImage.imageUrl,
  );
  await send(
    'delete',
    `/api/activities/${activityId}/images/${originalImage._id}`,
  ).expect(200);
  const copy = (
    await send('get', `/api/itineraries/${clone._id}`, undefined, other).expect(
      200,
    )
  ).body;
  assert.equal(copy.days[0].activities[0].images.length, 1);
  await send(
    'delete',
    `/api/itineraries/${clone._id}`,
    undefined,
    other,
  ).expect(200);
});

test('blog drafts, ownership, tags, comments, likes, images and author page meet the public contract', async () => {
  const token = `Community${Date.now()}`;
  const draft = (await send('post', '/api/posts', {
    title: `${token} draft`,
    content: 'Draft content',
    tags: ['draft-tag'],
  }).expect(201)).body;
  assert.equal(draft.status, 'draft');
  assert.ok((await send('get', '/api/posts/mine').expect(200)).body.items.some((post) => post._id === draft._id));
  assert.equal((await api.get(`/api/posts?q=${token}`).expect(200)).body.pagination.total, 0);
  await send('patch', `/api/posts/${draft._id}`, { title: 'Other user edit' }, other).expect(403);
  await send('delete', `/api/posts/${draft._id}`, undefined, other).expect(403);
  await send('delete', `/api/posts/${draft._id}`).expect(200);

  const post = (await send('post', '/api/posts', {
    title: `${token} published`,
    content: 'Published content for the public post contract.',
    tags: ['CommunityTag'],
    itineraryId: trip._id,
    status: 'published',
  }).expect(201)).body;
  assert.equal(post.status, 'published');
  assert.equal(String(post.itineraryId), String(trip._id));
  const detachedPost = (await send('patch', `/api/posts/${post._id}`, { itineraryId: null }).expect(200)).body;
  assert.equal(detachedPost.itineraryId, null);
  const attachment = '/api/posts/' + post._id + '/itinerary';
  await send('patch', attachment, { itineraryId: trip._id }, other).expect(r => assert.ok([403, 404].includes(r.status)));
  await send('patch', attachment, {}).expect(400);
  await send('patch', attachment, { itineraryId: trip._id }).expect(200);
  assert.equal((await send('patch', attachment, { itineraryId: null }).expect(200)).body.itineraryId, null);
  const linkedPost = (await send('patch', `/api/posts/${post._id}`, { itineraryId: trip._id }).expect(200)).body;
  assert.equal(String(linkedPost.itineraryId), String(trip._id));
  const favoriteUrl = '/api/users/me/favorites/itineraries';
  const itineraryKey = { _id: new Types.ObjectId(trip._id) };
  const itineraries = fixture.connection.collection('itineraries');
  await send('post', favoriteUrl + '/' + trip._id, {}, other).expect(201);
  await itineraries.updateOne(itineraryKey, { $set: { isHidden: true } });
  try {
    await api.get('/api/itineraries/public/' + trip._id).expect(404);
    await send('post', favoriteUrl + '/' + trip._id, {}, other).expect(404);
    const favorites = (await send('get', favoriteUrl, undefined, other).expect(200)).body;
    assert.ok(!favorites.items.some(item => item._id === trip._id));
    const publicPost = (await api.get('/api/posts/' + post._id).expect(200)).body;
    assert.equal(publicPost.itineraryId, null);
    await send('patch', '/api/posts/' + post._id, { itineraryId: trip._id }).expect(400);
    await send('post', '/api/itineraries/' + trip._id + '/clone', {}, other).expect(404);
  } finally {
    await itineraries.updateOne(itineraryKey, { $set: { isHidden: false } });
    await send('delete', favoriteUrl + '/' + trip._id, undefined, other).expect(200);
  }
  const publicList = (await api.get('/api/posts?page=1&limit=10').expect(200)).body;
  const listedPost = publicList.items.find((item) => item._id === post._id);
  assert.ok(listedPost);
  assert.equal(listedPost.likeCount, 0);
  assert.equal(listedPost.commentCount, 0);
  await send('post', '/api/posts', {
    title: 'Too many tags', content: 'Content', tags: ['one', 'two', 'three', 'four', 'five', 'six'],
  }).expect(400);
  await send('post', '/api/posts', {
    title: 'Long tag', content: 'Content', tags: ['x'.repeat(31)],
  }).expect(400);
  await send('patch', `/api/posts/${post._id}`, { content: 'Unauthorized edit' }, other).expect(403);
  await send('patch', `/api/posts/${post._id}`, { title: `${token} edited`, tags: ['updatedtag'] }).expect(200);

  await send('post', `/api/posts/${post._id}/comments`, { content: '   ' }, other).expect(400);
  await send('post', `/api/posts/${post._id}/comments`, { content: 'x'.repeat(501) }, other).expect(400);
  const firstComment = (await send('post', `/api/posts/${post._id}/comments`, { content: 'First comment' }, other).expect(201)).body;
  await new Promise((resolve) => setTimeout(resolve, 10));
  const secondComment = (await send('post', `/api/posts/${post._id}/comments`, { content: 'Second comment' }).expect(201)).body;
  const comments = (await api.get(`/api/posts/${post._id}/comments`).expect(200)).body.items;
  assert.deepEqual(comments.map((comment) => comment._id), [firstComment._id, secondComment._id]);
  await send('patch', `/api/comments/${firstComment._id}`, { content: 'Forbidden edit' }).expect(403);
  await send('delete', `/api/comments/${firstComment._id}`).expect(403);
  await send('patch', `/api/comments/${firstComment._id}`, { content: 'Edited by owner' }, other).expect(200);
  await send('delete', `/api/comments/${secondComment._id}`).expect(200);

  await send('post', `/api/posts/${post._id}/like`, undefined, other).expect(201);
  await send('post', `/api/posts/${post._id}/like`, undefined, other).expect(201);
  let detail = (await api.get(`/api/posts/${post._id}`).expect(200)).body;
  assert.equal(detail.likeCount, 1);
  assert.equal(detail.commentCount, 1);
  await send('delete', `/api/posts/${post._id}/like`, undefined, other).expect(200);
  detail = (await api.get(`/api/posts/${post._id}`).expect(200)).body;
  assert.equal(detail.likeCount, 0);

  const tagged = (await api.get('/api/tags/updatedtag/posts').expect(200)).body.items;
  assert.ok(tagged.some((item) => item._id === post._id));
  const author = (await api.get(`/api/authors/${ownerId}`).expect(200)).body;
  assert.ok(author.posts.items.some((item) => item._id === post._id));
  assert.ok(author.publicItineraries.some((itinerary) => itinerary._id === trip._id));

  const uploaded = await send('post', `/api/posts/${post._id}/images`)
    .attach('image', png, { filename: 'post.png', contentType: 'image/png' })
    .expect(201);
  const imageId = uploaded.body.image._id;
  await send('delete', `/api/posts/${post._id}/images/${imageId}`).expect(200);
  await send('delete', `/api/posts/${post._id}`, undefined, other).expect(403);
  await send('delete', `/api/posts/${post._id}`).expect(200);
  await api.get(`/api/posts/${post._id}`).expect(404);
});

test('account deactivation revokes access and hides the user’s public content', async () => {
  const email = `member8-deactivate-${Date.now()}@example.test`;
  const account = await login(email);
  const authorId = new Types.ObjectId(account.id);
  const postId = new Types.ObjectId();
  const itineraryId = new Types.ObjectId();
  const now = new Date();
  await fixture.connection.collection('posts').insertOne({
    _id: postId,
    authorId,
    title: 'Deactivation post',
    content: 'This post must no longer be public after deactivation.',
    tags: [],
    status: 'published',
    images: [],
    isHidden: false,
    createdAt: now,
    updatedAt: now,
  });
  await fixture.connection.collection('itineraries').insertOne({
    _id: itineraryId,
    ownerId: authorId,
    title: 'Deactivation itinerary',
    countryCode: 'EG',
    countryCodes: ['EG'],
    visibility: 'public',
    days: [],
    createdAt: now,
    updatedAt: now,
  });
  await send('delete', '/api/users/me', { confirm: true }, account.cookie).expect(200);
  const [user, post, itinerary] = await Promise.all([
    fixture.connection.collection('users').findOne({ _id: authorId }),
    fixture.connection.collection('posts').findOne({ _id: postId }),
    fixture.connection.collection('itineraries').findOne({ _id: itineraryId }),
  ]);
  assert.equal(user.status, 'deactivated');
  assert.equal(user.name, 'Deleted user');
  assert.equal(post.isHidden, true);
  assert.equal(itinerary.visibility, 'private');
  await api.get(`/api/posts/${postId}`).expect(404);
  await api.get(`/api/itineraries/public/${itineraryId}`).expect(404);
  await api.post('/api/auth/login').send({ email, password: 'Member8Test2026' }).expect(401);
});

test('an upcoming confirmed hotel reservation blocks account deactivation', async () => {
  const email = `member8-stay-${Date.now()}@example.test`;
  const account = await login(email);
  const ownerId = new Types.ObjectId(account.id);
  await fixture.connection.collection('hotelbookings').insertOne({
    _id: new Types.ObjectId(),
    ownerId,
    hotelId: new Types.ObjectId(),
    checkIn: new Date('2030-01-01T00:00:00.000Z'),
    checkOut: new Date('2030-01-03T00:00:00.000Z'),
    status: 'confirmed',
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  await send('delete', '/api/users/me', { confirm: true }, account.cookie).expect(403);
  const user = await fixture.connection.collection('users').findOne({ _id: ownerId });
  assert.equal(user.status, 'active');
});

test('reports, refunds, and audit logs paginate with a consistent envelope', async () => {
  const now = new Date();
  const ownerObjectId = new Types.ObjectId(ownerId);
  await fixture.connection.collection('reports').insertMany(
    Array.from({ length: 11 }, (_, index) => ({
      reporterId: ownerObjectId,
      targetId: new Types.ObjectId(),
      targetType: 'post',
      reason: 'spam',
      description: `Report ${index}`,
      status: index % 2 ? 'resolved' : 'pending',
      createdAt: new Date(now.getTime() + index),
      updatedAt: new Date(now.getTime() + index),
    })),
  );
  await fixture.connection.collection('refunds').insertMany(
    Array.from({ length: 11 }, (_, index) => ({
      paymentId: new Types.ObjectId(),
      bookingId: new Types.ObjectId(),
      bookingType: 'flight',
      userId: ownerObjectId,
      amount: index + 1,
      currency: 'USD',
      status: 'succeeded',
      reason: `Refund ${index}`,
      createdAt: new Date(now.getTime() + index),
      updatedAt: new Date(now.getTime() + index),
    })),
  );
  await fixture.connection.collection('auditlogs').insertMany(
    Array.from({ length: 11 }, (_, index) => ({
      actorId: ownerObjectId,
      action: `action_${index}`,
      targetType: 'post',
      targetId: new Types.ObjectId(),
      details: {},
      createdAt: new Date(now.getTime() + index),
      updatedAt: new Date(now.getTime() + index),
    })),
  );
  for (const [path, auth] of [
    ['/api/admin/reports?page=2&limit=4', admin],
    ['/api/refunds?page=3&limit=4', owner],
    ['/api/admin/audit-logs?page=1&limit=5', admin],
  ]) {
    const response = await send('get', path, undefined, auth).expect(200);
    assert.equal(response.body.items.length, path.includes('audit') ? 5 : path.includes('reports') ? 4 : 3);
    assert.equal(response.body.pagination.page, path.includes('audit') ? 1 : path.includes('reports') ? 2 : 3);
    assert.equal(response.body.pagination.limit, path.includes('audit') ? 5 : 4);
    assert.ok(response.body.pagination.total >= 11);
  }
});

test('hotel availability and moderator reservations paginate with a consistent envelope', async () => {
  const hotelId = new Types.ObjectId();
  const roomIds = Array.from({ length: 11 }, () => new Types.ObjectId());
  const roomId = roomIds[0];
  const moderatorId = new Types.ObjectId();
  const password = 'Member8HotelModerator2026';
  const now = new Date();
  await fixture.connection.collection('users').insertOne({
    _id: moderatorId,
    name: 'Member Eight Hotel Moderator',
    email: 'member8-hotel-moderator@example.test',
    password: await bcrypt.hash(password, 12),
    role: 'hotel_moderator',
    status: 'active',
    emailVerified: true,
    assignedHotel: hotelId,
    failedLoginAttempts: 0,
    createdAt: now,
    updatedAt: now,
  });
  await fixture.connection.collection('hotels').insertOne({
    _id: hotelId,
    name: 'Pagination Hotel',
    description: 'Temporary verification hotel',
    cityId: 'cairo',
    address: 'Test address',
    starRating: 4,
    checkInTime: '14:00',
    checkOutTime: '11:00',
    moderatorId,
    isActive: true,
    createdAt: now,
    updatedAt: now,
  });
  await fixture.connection.collection('rooms').insertMany(
    roomIds.map((id, index) => ({
      _id: id,
      hotelId,
      roomName: `Pagination Room ${index}`,
      roomType: 'double',
      capacity: 2,
      beds: 1,
      pricePerNight: 100,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    })),
  );
  await fixture.connection.collection('roomavailabilities').insertMany(
    Array.from({ length: 11 }, (_, index) => ({
      roomId,
      date: new Date(Date.UTC(2027, 0, index + 1)),
      isAvailable: true,
      isBlocked: false,
      createdAt: now,
      updatedAt: now,
    })),
  );
  await fixture.connection.collection('hotelbookings').insertMany(
    Array.from({ length: 11 }, (_, index) => ({
      hotelId,
      ownerId: new Types.ObjectId(ownerId),
      checkIn: new Date(Date.UTC(2027, 1, index + 1)),
      checkOut: new Date(Date.UTC(2027, 1, index + 2)),
      status: 'confirmed',
      createdAt: now,
      updatedAt: now,
    })),
  );
  const moderator = cookie(await api.post('/api/auth/login').send({
    email: 'member8-hotel-moderator@example.test', password,
  }).expect(200));
  const availability = await api
    .get(`/api/hotels/${hotelId}/availability?page=3&limit=4`).expect(200);
  assert.equal(availability.body.items.length, 3);
  assert.deepEqual(availability.body.pagination, { page: 3, limit: 4, total: 11, totalPages: 3 });
  const reservations = await send(
    'get', `/api/hotels/${hotelId}/reservations?page=2&limit=4`, undefined, moderator,
  ).expect(200);
  assert.equal(reservations.body.items.length, 4);
  assert.deepEqual(reservations.body.pagination, { page: 2, limit: 4, total: 11, totalPages: 3 });
  const moderatorRooms = await send('get', `/api/hotels/${hotelId}/rooms?page=2&limit=4`, undefined, moderator).expect(200);
  assert.equal(moderatorRooms.body.items.length, 4);
  assert.ok((await send('get', `/api/hotels/${hotelId}/reference/cities`, undefined, moderator).expect(200)).body.length > 0);
  const availableRooms = await api
    .get(`/api/hotels/${hotelId}/rooms/available?checkIn=2027-01-20&checkOut=2027-01-21&page=2&limit=4`)
    .expect(200);
  assert.equal(availableRooms.body.availableRooms.length, 4);
  assert.equal(availableRooms.body.count, 11);
  assert.deepEqual(availableRooms.body.pagination, { page: 2, limit: 4, total: 11, totalPages: 3 });
  const favoriteIds = Array.from({ length: 11 }, () => new Types.ObjectId());
  await fixture.connection.collection('hotels').insertMany(
    favoriteIds.map((id, index) => ({
      _id: id,
      name: `Favorite Hotel ${String(index).padStart(2, '0')}`,
      description: 'Temporary favorite hotel',
      cityId: 'cairo',
      address: 'Test address',
      starRating: 3,
      checkInTime: '14:00',
      checkOutTime: '11:00',
      isActive: true,
      createdAt: now,
      updatedAt: now,
    })),
  );
  await fixture.connection.collection('users').updateOne(
    { _id: new Types.ObjectId(ownerId) }, { $set: { favoriteHotels: favoriteIds } },
  );
  const favorites = await send('get', '/api/users/me/favorites/hotels?page=2&limit=4').expect(200);
  assert.equal(favorites.body.items.length, 4);
  assert.deepEqual(favorites.body.pagination, { page: 2, limit: 4, total: 11, totalPages: 3 });
});


test('HTL-11/15/16/17/18/21: two-room availability, atomic holds, payment and refund', async () => {
  const asAdmin = (method, path, body) => send(method, path, body, admin);
  const hotel = (await asAdmin('post', '/api/hotels', {
    name: 'Inventory verification', description: 'Two-room test property', cityId: 'cairo',
    address: 'Test address', starRating: 3, checkInTime: '14:00', checkOutTime: '11:00',
  }).expect(201)).body;
  const base = '/api/hotels/' + hotel._id;
  const email = 'inventory-moderator@example.test';
  const temporary = randomUUID() + 'A1';
  const password = randomUUID() + 'B2';
  await asAdmin('post', '/api/admin/moderators', {
    name: 'Hotel inventory moderator', email, password: temporary, role: 'hotel_moderator', assignedHotel: hotel._id,
  }).expect(201);
  const signIn = async (value) => cookie(await api.post('/api/auth/login').send({ email, password: value }).expect(200));
  await send('patch', '/api/auth/change-password', { currentPassword: temporary, newPassword: password }, await signIn(temporary)).expect(200);
  const moderator = await signIn(password);
  const manage = (method, path, body) => send(method, base + path, body, moderator);
  await manage('patch', '', { description: 'Updated test property' }).expect(200);
  await api.get(base).expect(200);
  const favorites = '/api/users/me/favorites/hotels/' + hotel._id;
  assert.equal((await send('post', favorites).expect(201)).body.favorited, true);
  assert.equal((await send('delete', favorites).expect(200)).body.favorited, false);
  const upload = await manage('post', '/images').attach('file', png, { filename: 'hotel.png', contentType: 'image/png' }).expect(201);
  await manage('delete', '/images/' + upload.body.images[0]._id).expect(200);
  const spare = await manage('post', '/rooms', { roomName: 'Single', roomType: 'Single', beds: 1, capacity: 1, pricePerNight: 40 }).expect(201);
  await manage('patch', '/rooms/' + spare.body._id, { pricePerNight: 45 }).expect(200);
  await manage('delete', '/rooms/' + spare.body._id).expect(200);
  const provider = '/api/admin/providers/hotel/' + hotel._id;
  await asAdmin('patch', provider + '/deactivate').expect(200);
  await asAdmin('patch', provider + '/reactivate').expect(200);
  await manage('put', '/policies', { cancellationRules: [{ hoursBeforeCheckIn: 12, refundPercentage: 50 }] }).expect(400);
  await manage('put', '/policies', { cancellationRules: [{ hoursBeforeCheckIn: 0, refundPercentage: 50 }] }).expect(200);
  const roomIds = [];
  for (const [i, price] of [75, 95].entries()) {
    const room = await manage('post', '/rooms', { roomName: 'Twin ' + i, roomType: 'Twin', beds: 2, capacity: 2, pricePerNight: price }).expect(201);
    roomIds.push(room.body._id);
  }
  const date = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
  const stay = { checkIn: date(30), checkOut: date(32) };
  const query = new URLSearchParams(stay).toString();
  const available = async () => (await api.get(base + '/rooms/available?' + query).expect(200)).body;
  const search = async () => (await api.get('/api/hotels/search?' + query + '&destination=cairo&rooms=2&guests=4').expect(200)).body.results.some(row => row._id === hotel._id);
  const findHotel = async filters => {
    const response = await api.get('/api/hotels/search').query({
      ...stay, destination: 'cairo', rooms: 2, guests: 4, ...filters,
    }).expect(200);
    return response.body.results.find(row => row._id === hotel._id);
  };
  assert.equal(await findHotel({ minRating: 1 }), undefined);
  const reviews = fixture.connection.collection('reviews');
  const testRatings = await reviews.insertMany([5, 4, 1].map(rating => ({
    hotelId: new Types.ObjectId(hotel._id), bookingId: new Types.ObjectId(), rating, isHidden: rating === 1,
  })));
  try {
    const result = await findHotel({ minRating: 4.5, minPrice: 75, maxPrice: 75 });
    assert.equal(result.averageRating, 4.5);
    assert.equal(result.lowestPrice, 75);
    assert.equal(await findHotel({ minRating: 4.6 }), undefined);
    assert.equal(await findHotel({ minPrice: 76 }), undefined);
    assert.equal(await findHotel({ maxPrice: 74 }), undefined);
  } finally {
    await reviews.deleteMany({ _id: { $in: Object.values(testRatings.insertedIds) } });
  }
  const roomGuests = roomIds.map(roomId => ({ roomId, adults: 1, childrenAges: [7] }));
  const body = { hotelId: hotel._id, roomIds, roomGuests, ...stay, policyAccepted: true };
  const calendarPath = base + '/rooms/calendar?startDate=' + stay.checkIn + '&endDate=' + stay.checkOut;
  const calendar = async () => (await send('get', calendarPath, undefined, moderator).expect(200)).body.items;
  await api.get(calendarPath).expect(401);
  await send('get', calendarPath).expect(403);
  await send('get', base + '/rooms/calendar?startDate=' + stay.checkOut + '&endDate=' + stay.checkIn, undefined, moderator).expect(400);
  assert.equal((await calendar()).filter(slot => slot.status === 'available').length, 6);
  const roomPath = '/rooms/' + roomIds[0];
  const hold = (input = body, session = owner) => send('post', '/api/hotel-bookings', input, session);
  const firstNight = { start: date(30), end: date(30) };
  const secondNight = { start: date(31), end: date(31) };
  const setRanges = bookableRanges => manage('patch', roomPath, { bookableRanges });
  await setRanges([firstNight, firstNight]).expect(400);
  await setRanges([{ start: date(32), end: date(30) }]).expect(400);
  await setRanges([firstNight]).expect(200);
  assert.equal(await search(), false);
  assert.equal((await available()).count, 1);
  await hold().expect(409);
  await setRanges([secondNight, firstNight]).expect(200);
  assert.equal(await search(), true);
  await setRanges([]).expect(200);
  const range = { date: stay.checkIn, endDate: date(31) };
  const applied = await manage('post', roomPath + '/availability', { ...range, isBlocked: true }).expect(201);
  assert.equal(applied.body.days, 2);
  assert.equal((await calendar()).filter(slot => slot.status === 'blocked').length, 2);
  await manage('patch', roomPath + '/availability', { ...range, isBlocked: false }).expect(200);
  await manage('post', '/rooms/' + roomIds[0] + '/availability', { date: stay.checkIn, priceOverride: 85, isBlocked: true }).expect(201);
  await hold().expect(409);
  assert.equal((await available()).count, 1);
  assert.equal(await search(), false);
  await manage('patch', '/rooms/' + roomIds[0] + '/availability', { date: stay.checkIn, isBlocked: false }).expect(200);
  const quotes = (await available()).availableRooms;
  assert.deepEqual(quotes.map(room => room.totalStayPrice), [160, 190]);
  assert.equal(await search(), true);
  await hold({ ...body, checkIn: date(-2), checkOut: date(-1) }).expect(400);
  await hold({ ...body, roomGuests: roomGuests.map(guest => ({ ...guest, adults: 0 })) }).expect(400);
  await hold({ ...body, roomGuests: roomGuests.map(guest => ({ ...guest, childrenAges: [3, 4] })) }).expect(400);
  const attempts = await Promise.all([hold(), hold(body, other)]);
  assert.deepEqual(attempts.map(row => row.status).sort(), [201, 409]);
  const index = attempts.findIndex(row => row.status === 201);
  const guest = [owner, other][index];
  const booking = attempts[index].body;
  const locks = fixture.connection.collection('hotelroomnightlocks');
  const bookings = fixture.connection.collection('hotelbookings');
  const bookingKey = { bookingId: new Types.ObjectId(booking._id) };
  assert.equal(await bookings.countDocuments({ hotelId: new Types.ObjectId(hotel._id) }), 1);
  assert.equal(await locks.countDocuments(bookingKey), 4);
  assert.equal(booking.quotedTotal, 350);
  const heldSlots = (await calendar()).filter(slot => slot.status === 'booked');
  assert.equal(heldSlots.length, 4);
  assert.ok(heldSlots.every(slot => slot.reservationStatus === 'held' && slot.bookingReference === null));
  await setRanges([firstNight]).expect(409);
  await manage('patch', roomPath, { isActive: false }).expect(409);
  await manage('delete', roomPath).expect(409);
  await manage('post', roomPath + '/availability', { date: date(29), endDate: date(31), isBlocked: true }).expect(409);
  assert.equal(await fixture.connection.collection('roomavailabilities').countDocuments({
    roomId: new Types.ObjectId(roomIds[0]), date: new Date(date(29)) }), 0);
  assert.equal(booking.guests, 4);
  assert.ok(Math.abs(Date.parse(booking.holdExpiresAt) - Date.parse(booking.createdAt) - 600000) < 5000);
  assert.equal((await available()).count, 0);
  assert.equal(await search(), false);
  const adjacent = await api.get(base + '/rooms/available?checkIn=' + stay.checkOut + '&checkOut=' + date(33)).expect(200);
  assert.equal(adjacent.body.count, 2);

  // Advance only the fixture hold deadline and invoke the normal expiry path.
  const expiredAt = new Date(Date.now() - 1000);
  await bookings.updateOne({ _id: bookingKey.bookingId }, { $set: { holdExpiresAt: expiredAt } });
  await locks.updateMany(bookingKey, { $set: { holdExpiresAt: expiredAt } });
  const expired = await send('get', '/api/hotel-bookings/' + booking._id, undefined, guest).expect(200);
  assert.equal(expired.body.status, 'expired');
  assert.equal(await locks.countDocuments(bookingKey), 0);
  assert.equal((await available()).count, 2);

  const next = (await hold().expect(201)).body;
  const bookPath = '/api/hotel-bookings/' + next._id;
  const originalFetch = globalThis.fetch;
  const previousKey = process.env.STRIPE_SECRET_KEY;
  const previousWebhook = process.env.STRIPE_WEBHOOK_SECRET;
  const webhookKey = randomUUID();
  process.env.STRIPE_SECRET_KEY = 'sk_test_fixture';
  process.env.STRIPE_WEBHOOK_SECRET = webhookKey;
  const intentId = 'pi_' + randomUUID();
  const intent = { id: intentId, amount: 35000, currency: 'egp', metadata: { bookingId: next._id, bookingType: 'hotel' } };
  const calls = [];
  let stripeRefundStatus = 'succeeded';
  globalThis.fetch = async (url, init) => {
    const path = new URL(url).pathname;
    calls.push(path);
    assert.equal(new URL(url).origin, 'https://api.stripe.com');
    if (path === '/v1/payment_intents') {
      assert.equal(init.body.get('amount'), '35000');
      assert.equal(init.body.get('metadata[bookingId]'), next._id);
      return Response.json({ ...intent, status: 'requires_payment_method', client_secret: 'fixture-only' });
    }
    assert.equal(path, '/v1/refunds');
    assert.equal(init.body.get('amount'), '17500');
    return Response.json({ id: 're_' + randomUUID(), status: stripeRefundStatus });
  };
  try {
    const created = await send('post', bookPath + '/payments/intent', {}).expect(201);
    const paymentId = created.body.payment._id;
    const payload = JSON.stringify({ id: 'evt_' + randomUUID(), type: 'payment_intent.succeeded',
      data: { object: { ...intent, amount_received: intent.amount, status: 'succeeded' } } });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = createHmac('sha256', webhookKey).update(timestamp + '.' + payload).digest('hex');
    const deliver = () => api.post('/api/payments/webhook').set('stripe-signature', 't=' + timestamp + ',v1=' + signature)
      .type('application/json').send(payload).expect(201);
    const deliverWebhook = async event => {
      const body = JSON.stringify(event);
      const eventTimestamp = String(Math.floor(Date.now() / 1000));
      const eventSignature = createHmac('sha256', webhookKey).update(eventTimestamp + '.' + body).digest('hex');
      return api.post('/api/payments/webhook')
        .set('stripe-signature', 't=' + eventTimestamp + ',v1=' + eventSignature)
        .type('application/json').send(body).expect(201);
    };
    await deliver();
    assert.equal((await deliver()).body.duplicate, true);
    const saved = (await send('get', bookPath).expect(200)).body;
    assert.equal(saved.status, 'confirmed');
    assert.match(saved.bookingReference, /^HT-[A-F0-9]{10}$/);
    const bookedSlots = (await calendar()).filter(slot => slot.status === 'booked');
    assert.equal(bookedSlots.length, 4);
    assert.ok(bookedSlots.every(slot => slot.bookingReference === saved.bookingReference));
    const page = await send('get', calendarPath + '&page=2&limit=2', undefined, moderator).expect(200);
    assert.equal(page.body.pagination.total, 6);
    assert.equal(page.body.items.length, 2);
    await manage('patch', roomPath + '/availability', { date: stay.checkIn, isAvailable: false }).expect(409);
    assert.equal((await send('get', '/api/payments/' + paymentId).expect(200)).body.status, 'succeeded');
    const notice = await fixture.connection.collection('notifications').findOne({ 'meta.bookingId': next._id, 'meta.bookingReference': saved.bookingReference });
    assert.ok(notice);
    assert.equal((await available()).count, 0);
    await hold().expect(409);
    const history = (await send('get', '/api/hotel-bookings').expect(200)).body;
    assert.ok(history.groups.upcoming.some(row => row._id === next._id && row.hotelId.name === hotel.name));
    const quote = (await send('get', bookPath + '/refund-quote').expect(200)).body;
    assert.equal(quote.amount, 175);
    assert.equal(quote.currency.toUpperCase(), 'EGP');
    await bookings.updateOne({ _id: new Types.ObjectId(next._id) }, { $set: { checkIn: new Date(date(-1)) } });
    try {
      await send('get', bookPath + '/refund-quote').expect(409);
      await send('post', bookPath + '/cancel').expect(409);
    } finally {
      await bookings.updateOne({ _id: new Types.ObjectId(next._id) }, { $set: { checkIn: new Date(stay.checkIn) } });
    }
    stripeRefundStatus = 'pending';
    const cancelled = (await send('post', bookPath + '/cancel').expect(201)).body;
    assert.equal(cancelled.amount, 175);
    assert.equal(cancelled.status, 'processing');
    assert.equal((await send('get', bookPath).expect(200)).body.status, 'cancelled');
    assert.equal((await send('get', '/api/refunds/' + cancelled._id).expect(200)).body.amount, 175);
    assert.equal((await available()).count, 2);
    await deliverWebhook({ id: 'evt_' + randomUUID(), type: 'refund.updated', data: { object: {
      id: cancelled.providerRefundId, status: 'succeeded', metadata: { refundRecordId: cancelled._id },
    } } });
    assert.equal((await send('get', '/api/refunds/' + cancelled._id).expect(200)).body.status, 'succeeded');
    assert.equal((await send('get', '/api/payments/' + paymentId).expect(200)).body.status, 'partially_refunded');
    assert.equal((await send('get', bookPath).expect(200)).body.status, 'cancelled');
    assert.deepEqual(calls, ['/v1/payment_intents', '/v1/refunds']);
    await manage('delete', roomPath).expect(409);
    await manage('patch', roomPath, { isActive: false }).expect(200);
    assert.equal((await available()).count, 1);
    assert.equal((await calendar()).filter(slot => slot.status === 'blocked').length, 3);
    await manage('patch', roomPath, { isActive: true }).expect(200);
    assert.equal((await available()).count, 2);
    // A separate fixture represents a completed stay without waiting for checkout.
    const completed = await bookings.insertOne({
      ownerId: new Types.ObjectId(ownerId), hotelId: new Types.ObjectId(hotel._id),
      status: 'completed', checkIn: date(-3), checkOut: date(-1),
    });
    const reviewPath = '/api/hotel-bookings/' + completed.insertedId + '/review';
    const review = (await send('post', reviewPath, { rating: 4, comment: 'Enjoyed our stay' }).expect(201)).body;
    const edit = '/api/reviews/' + review._id;
    await send('patch', edit, { rating: 5 }).expect(200);
    await send('post', edit + '/reply', { text: 'Unauthorized' }).expect(403);
    await send('post', edit + '/reply', { text: 'Our first reply' }, moderator).expect(201);
    await send('patch', edit + '/reply', { text: 'Thank you for staying.' }, moderator).expect(200);
    const listing = (await api.get(base + '/reviews').expect(200)).body;
    assert.equal(listing.averageRating, 5);
    assert.equal(listing.ratingCount, 1);
    assert.equal(listing.data[0].authorName, 'Member Eight Test');
    assert.equal(listing.data[0].moderatorReply.text, 'Thank you for staying.');
    await send('delete', edit).expect(204);
    const empty = (await api.get(base + '/reviews').expect(200)).body;
    assert.equal(empty.averageRating, null);
    assert.equal(empty.ratingCount, 0);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousKey === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = previousKey;
    if (previousWebhook === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
    else process.env.STRIPE_WEBHOOK_SECRET = previousWebhook;
  }
});

test('airline scheduling, round-trip booking, payment retry, ticket and full-booking refund calculation', async () => {
  const asAdmin = (method, path, body) => send(method, path, body, admin);
  const airline = (await asAdmin('post', '/api/airlines', { name: 'Fixture airline', code: 'TST' }).expect(201)).body;
  const airlinePath = '/api/airlines/' + airline._id;
  const email = 'flight-moderator@example.test';
  const temp = randomUUID() + 'A1';
  const password = randomUUID() + 'B2';
  await asAdmin('post', '/api/admin/moderators', {
    name: 'Fixture flight moderator', email, password: temp, role: 'airline_moderator', assignedAirline: airline._id,
  }).expect(201);
  const signIn = async value => cookie(await api.post('/api/auth/login').send({ email, password: value }).expect(200));
  await send('patch', '/api/auth/change-password', { currentPassword: temp, newPassword: password }, await signIn(temp)).expect(200);
  const moderator = await signIn(password);
  const manage = (method, path, body) => send(method, path, body, moderator);
  await manage('patch', airlinePath, { name: 'Scheduled test airline' }).expect(200);
  await manage('put', airlinePath + '/logo').attach('file', png, { filename: 'logo.png', contentType: 'image/png' }).expect(200);
  await send('delete', airlinePath + '/logo').expect(403);
  assert.equal((await manage('delete', airlinePath + '/logo').expect(200)).body.logo, null);
  await manage('put', airlinePath + '/baggage-policy', {
    carryOnAllowanceKg: 8, checkedBaggageAllowanceKg: 23, extraBagPrice: 20, maxExtraBagsPerPassenger: 2,
  }).expect(200);
  for (const thresholds of [[12], [24, 24]]) {
    await manage('put', airlinePath + '/cancellation-policy', {
      rules: thresholds.map(hoursBeforeDeparture => ({ hoursBeforeDeparture, refundPercentage: 50 })),
      refundPercentageAfterDeparture: 0,
    }).expect(400);
  }
  await send('delete', airlinePath + '/logo').expect(403);
  assert.equal((await manage('delete', airlinePath + '/logo').expect(200)).body.logo, null);
  await manage('put', airlinePath + '/baggage-policy', {
    carryOnAllowanceKg: 8, checkedBaggageAllowanceKg: 23, extraBagPrice: 20, maxExtraBagsPerPassenger: 2, currency: 'EUR',
  }).expect(400);
  await manage('put', airlinePath + '/cancellation-policy', {
    rules: [{ hoursBeforeDeparture: 720, refundPercentage: 90 }, { hoursBeforeDeparture: 24, refundPercentage: 60 }],
    refundPercentageAfterDeparture: 0,
  }).expect(200);
  assert.equal((await api.get(airlinePath).expect(200)).body.baggagePolicy.extraBagPrice, 20);
  const airports = (await api.get('/api/airports').expect(200)).body;
  const [from, to] = ['CAI', 'DXB'].map(code => airports.find(row => row.code === code)._id);
  const day = n => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  const cabin = { class: 'economy', capacity: 10, price: 100, freeBaggageCount: 1, maxWeightKgPerBag: 23 };
  const schedule = (flightNumber, route, offset, price) => ({
    flightNumber, airlineId: airline._id, originAirportId: route[0], destinationAirportId: route[1],
    departureTime: day(offset) + 'T08:00:00Z', arrivalTime: day(offset) + 'T12:00:00Z', cabins: [{ ...cabin, price }],
  });
  const outbound = schedule('TS101', [from, to], 20, 100);
  for (const invalid of [{ capacity: 1.5 }, { price: 0 }]) {
    await manage('post', '/api/flights', { ...outbound, cabins: [{ ...cabin, ...invalid }] }).expect(400);
  }
  const createFlight = async dto => (await manage('post', '/api/flights', dto).expect(201)).body;
  const first = await createFlight(outbound);
  const last = await createFlight(schedule('TS102', [to, from], 40, 200));
  const spare = await createFlight(schedule('TS103', [from, to], 21, 120));
  const assignedFlights = await manage('get', `/api/flights/airline/${airline._id}`).expect(200);
  assert.equal(assignedFlights.body.items.length, 3);
  const reservedSeats = await send('get', `/api/flight-bookings/seats/${first._id}`, undefined, owner).expect(200);
  assert.equal(reservedSeats.body.flightId, first._id);
  assert.ok(Array.isArray(reservedSeats.body.reservedSeats));
  const fp = '/api/flights/' + first._id;
  await manage('patch', fp, { arrivalTime: day(20) + 'T12:15:00Z' }).expect(200);
  const added = (await manage('post', fp + '/cabins', { ...cabin, class: 'business', price: 300 }).expect(201)).body;
  const business = added.cabins.find(row => row.class === 'business');
  await manage('patch', fp + '/cabins/' + business._id, { price: 310 }).expect(200);
  await api.get(fp).expect(200);
  const results = (await api.get('/api/flights/search').query({
    originAirportId: from, destinationAirportId: to, departureDate: day(20), returnDate: day(40), cabinClass: 'economy',
  }).expect(200)).body;
  assert.ok(results.outbound.data.some(row => row._id === first._id));
  assert.ok(results.inbound.data.some(row => row._id === last._id));
  const bookingPath = '/api/flight-bookings';
  const leg = flightId => ({ flightId, cabinClass: 'economy', seatCount: 1 });
  const adult = { firstName: 'Sam', lastName: 'Traveler', passportNumber: 'TEST100', nationality: 'Egyptian', dateOfBirth: '2000-01-01', extraBagWeightsKg: [15] };
  const infant = { ...adult, firstName: 'Baby', passportNumber: 'TEST101', dateOfBirth: day(-100), extraBagWeightsKg: [] };
  const single = { legs: [leg(first._id)], passengers: [adult] };
  const held = (await send('post', bookingPath + '/hold', single).expect(201)).body;
  const seatsPath = bookingPath + '/' + held._id + '/seat';
  const selection = { flightId: first._id, passengerIndex: 0, seatNumber: '1A' };
  const assignment = { selectedSeats: [selection] };
  await send('patch', seatsPath, assignment, other).expect(404);
  await send('patch', seatsPath, { selectedSeats: [selection, selection] }).expect(400);
  const rival = (await send('post', bookingPath + '/hold', single, other).expect(201)).body;
  const rivalPath = bookingPath + '/' + rival._id;
  const races = await Promise.all([send('patch', seatsPath, assignment), send('patch', rivalPath + '/seat', assignment, other)]);
  assert.deepEqual(races.map(r => r.status).sort(), [200, 409]);
  await send('post', rivalPath + '/cancel', undefined, other).expect(201);
  await send('patch', rivalPath + '/seat', assignment, other).expect(409);
  const assigned = (await send('patch', seatsPath, assignment).expect(200)).body;
  assert.equal(assigned.selectedSeats[0].seatNumber, '1A');
  assert.equal(assigned.holdExpiresAt, held.holdExpiresAt);
  const switched = (await send('patch', bookingPath + '/' + held._id + '/change-flight', { legIndex: 0, flightId: spare._id }).expect(200)).body;
  assert.equal(switched.selectedSeats.length, 0);
  await send('patch', bookingPath + '/' + held._id + '/change-flight', { legIndex: 0, flightId: first._id }).expect(200);
  const changed = await send('post', bookingPath + '/' + held._id + '/change-flight', { legIndex: 0, flightId: spare._id }).expect(201);
  assert.equal(changed.body.totalPrice, 140);
  assert.equal(changed.body.policiesAcceptedAt, null);
  await send('post', bookingPath + '/' + held._id + '/cancel').expect(201);
  const scarce = await createFlight({ ...schedule('TS104', [from, to], 22, 100), cabins: [{ ...cabin, capacity: 1 }] });
  const attempts = await Promise.all([owner, other].map(auth =>
    send('post', bookingPath + '/hold', { ...single, legs: [leg(scarce._id)] }, auth)));
  assert.deepEqual(attempts.map(result => result.status).sort(), [201, 400]);
  const winner = attempts.findIndex(result => result.status === 201);
  assert.equal((await api.get('/api/flights/' + scarce._id).expect(200)).body.cabins[0].availableSeats, 0);
  await send('post', bookingPath + '/' + attempts[winner].body._id + '/cancel', undefined, [owner, other][winner]).expect(201);
  assert.equal((await api.get('/api/flights/' + scarce._id).expect(200)).body.cabins[0].availableSeats, 1);
  const intents = new Map();
  const refunds = [];
  let stripeRefundStatus = 'succeeded';
  let rejectStripeRefund = false;
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.STRIPE_SECRET_KEY;
  const originalWebhook = process.env.STRIPE_WEBHOOK_SECRET;
  const signingKey = randomUUID();
  process.env.STRIPE_WEBHOOK_SECRET = signingKey;
  async function deliverSuccess(payment, overrides = {}, expected = 201) {
    const intent = intents.get(payment.providerPaymentIntentId);
    const body = JSON.stringify({
      id: 'evt_' + randomUUID(), type: 'payment_intent.succeeded',
      data: { object: { ...intent, amount_received: intent.amount, ...overrides } },
    });
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = createHmac('sha256', signingKey).update(timestamp + '.' + body).digest('hex');
    await api.post('/api/payments/webhook').type('application/json')
      .set('stripe-signature', 't=' + timestamp + ',v1=' + signature).send(body).expect(expected);
  }
  process.env.STRIPE_SECRET_KEY = 'sk_test_fixture';
  globalThis.fetch = async (url, init) => {
    const { origin, pathname } = new URL(url);
    assert.equal(origin, 'https://api.stripe.com');
    const form = init.body;
    if (pathname === '/v1/refunds') {
      refunds.push(Number(form.get('amount')));
      if (rejectStripeRefund) return Response.json({ error: { message: 'Refund rejected by fixture' } }, { status: 400 });
      return Response.json({ id: 're_' + randomUUID(), status: stripeRefundStatus });
    }
    if (pathname === '/v1/payment_intents') {
      const intent = { id: 'pi_' + randomUUID(), client_secret: 'fixture-only', status: 'requires_payment_method',
        amount: Number(form.get('amount')), currency: form.get('currency'), metadata: {
          bookingId: form.get('metadata[bookingId]'), bookingType: form.get('metadata[bookingType]'),
          purpose: form.get('metadata[purpose]'), flightChangeId: form.get('metadata[flightChangeId]'),
        } };
      intents.set(intent.id, intent);
      return Response.json(intent);
    }
    const [, , collection, id, action] = pathname.split('/');
    assert.equal(collection, 'payment_intents');
    const intent = intents.get(id);
    assert.ok(intent);
    if (action === 'cancel') intent.status = 'canceled';
    return Response.json(intent);
  };
  try {
    const createPayable = async payload => {
      const booking = (await send('post', bookingPath, payload).expect(201)).body;
      const policies = '/api/bookings/flight/' + booking._id;
      await send('get', policies + '/policies').expect(200);
      await send('post', policies + '/accept-policies').expect(201);
      return booking;
    };
    const round = await createPayable({ legs: [leg(first._id), leg(last._id)], passengers: [adult, infant] });
    assert.equal(round.totalPrice, 370);
    await send('patch', bookingPath + '/' + round._id + '/seat', { selectedSeats: [{ ...selection, passengerIndex: 1 }] }).expect(400);
    const path = bookingPath + '/' + round._id;
    const initial = (await send('post', path + '/payments/intent', {}).expect(201)).body.payment;
    await send('post', path + '/payments/intent', { idempotencyKey: 'second-attempt-different-key' }).expect(409);
    assert.equal(intents.size, 1);
    const paymentPath = '/api/payments/';
    assert.equal((await send('post', paymentPath + initial._id + '/confirm').expect(201)).body.payment.status, 'failed');
    const afterFailure = (await send('get', path).expect(200)).body;
    assert.equal(afterFailure.status, 'held');
    assert.equal(afterFailure.holdExpiresAt, round.holdExpiresAt);
    const retry = (await send('post', paymentPath + initial._id + '/retry').expect(201)).body.payment;
    assert.equal(retry.providerPaymentIntentId, initial.providerPaymentIntentId);
    assert.equal((await send('get', path).expect(200)).body.holdExpiresAt, round.holdExpiresAt);
    intents.get(retry.providerPaymentIntentId).status = 'succeeded';
    await send('post', paymentPath + retry._id + '/confirm').expect(201);
    await deliverSuccess(retry, { amount_received: 1 }, 409);
    await deliverSuccess(retry, { currency: 'eur' }, 409);
    await deliverSuccess(retry, { status: 'processing' }, 409);
    assert.equal((await send('get', path).expect(200)).body.status, 'held');
    await deliverSuccess(retry);
    const confirmed = (await send('get', path).expect(200)).body;
    assert.equal(confirmed.status, 'confirmed');
    assert.ok(confirmed.bookingReference);
    const changeQuote = (await send('post', path + '/confirmed-changes/quote', { legIndex: 0, flightId: spare._id }).expect(201)).body;
    assert.equal(changeQuote.difference, 22);
    const change = (await send('post', path + '/confirmed-changes', {
      legIndex: 0, flightId: spare._id, idempotencyKey: 'flight-change-' + randomUUID(),
    }).expect(201)).body;
    assert.equal(change.payment.amount, 22);
    intents.get(change.payment.providerPaymentIntentId).status = 'succeeded';
    await send('post', paymentPath + change.payment._id + '/confirm').expect(201);
    await deliverSuccess(change.payment);
    const repriced = (await send('get', path).expect(200)).body;
    assert.equal(repriced.totalPrice, 392);
    assert.equal(repriced.legs[0].flightId._id, spare._id);
    const lowerQuote = (await send('post', path + '/confirmed-changes/quote', { legIndex: 0, flightId: first._id }).expect(201)).body;
    assert.equal(lowerQuote.difference, -22);
    const lower = (await send('post', path + '/confirmed-changes', {
      legIndex: 0, flightId: first._id, idempotencyKey: 'flight-change-' + randomUUID(),
    }).expect(201)).body;
    assert.equal(lower.refunds[0].amount, 22);
    const repricedBack = (await send('get', path).expect(200)).body;
    assert.equal(repricedBack.totalPrice, 370);
    assert.equal(repricedBack.legs[0].flightId._id, first._id);
    const ticket = await send('get', path + '/e-ticket').expect(200);
    assert.equal(ticket.body.subarray(0, 5).toString(), '%PDF-');
    await manage('get', fp + '/bookings').expect(200);
    assert.match((await manage('get', fp + '/passengers/export').expect(200)).text, /TEST101/);
    const quote = (await send('get', path + '/refund-quote').expect(200)).body;
    assert.equal(quote.amount, 222);
    await send('post', path + '/cancel-confirmed', { confirm: true, expectedRefundAmount: 222 }).expect(201);
    assert.equal((await send('get', path).expect(200)).body.status, 'cancelled');
    const separate = await createPayable(single);
    const generic = (await send('post', '/api/payments', { bookingType: 'flight', bookingId: separate._id }).expect(201)).body.payment;
    intents.get(generic.providerPaymentIntentId).status = 'succeeded';
    await send('post', paymentPath + generic._id + '/confirm').expect(201);
    await deliverSuccess(generic);
    const separateChange = (await send('post', bookingPath + '/' + separate._id + '/confirmed-changes', {
      legIndex: 0, flightId: spare._id, idempotencyKey: 'flight-change-' + randomUUID(),
    }).expect(201)).body;
    intents.get(separateChange.payment.providerPaymentIntentId).status = 'succeeded';
    await send('post', paymentPath + separateChange.payment._id + '/confirm').expect(201);
    await deliverSuccess(separateChange.payment);
    assert.equal((await send('get', bookingPath + '/' + separate._id).expect(200)).body.totalPrice, 140);
    stripeRefundStatus = 'pending';
    const pendingRefund = (await send('post', bookingPath + '/' + separate._id + '/refunds', { reason: 'Fixture cancellation' }).expect(201)).body;
    assert.equal(pendingRefund.status, 'processing');
    assert.equal(pendingRefund.amount, 84);
    assert.equal(pendingRefund.refunds.length, 2);
    assert.equal((await send('get', bookingPath + '/' + separate._id).expect(200)).body.status, 'cancelled');
    stripeRefundStatus = 'succeeded';
    assert.deepEqual(refunds, [2200, 22200, 2000, 6400]);
    const rejected = await createPayable(single);
    const rejectedPayment = (await send('post', '/api/payments', { bookingId: rejected._id }).expect(201)).body.payment;
    intents.get(rejectedPayment.providerPaymentIntentId).status = 'succeeded';
    await send('post', paymentPath + rejectedPayment._id + '/confirm').expect(201);
    await deliverSuccess(rejectedPayment);
    const rejectedPath = bookingPath + '/' + rejected._id;
    const rejectedQuote = (await send('get', rejectedPath + '/refund-quote').expect(200)).body;
    rejectStripeRefund = true;
    await send('post', rejectedPath + '/cancel-confirmed', {
      confirm: true, expectedRefundAmount: rejectedQuote.amount,
    }).expect(400);
    rejectStripeRefund = false;
    assert.equal((await send('get', rejectedPath).expect(200)).body.status, 'confirmed');
    const rejectedRefund = await fixture.connection.collection('refunds').findOne({ bookingId: new Types.ObjectId(rejected._id) });
    assert.equal(rejectedRefund.status, 'failed');
    await manage('put', airlinePath + '/cancellation-policy', {
      rules: [{ hoursBeforeDeparture: 0, refundPercentage: 0 }], refundPercentageAfterDeparture: 0,
    }).expect(200);
    const nonrefundable = await createPayable({ ...single,
      selectedSeats: [{ flightId: first._id, passengerIndex: 0, seatNumber: '4A' }] });
    const seat = { flightId: new Types.ObjectId(first._id), seatNumber: '4A' };
    const assignments = fixture.connection.collection('flightseatreservations');
    assert.equal(await assignments.countDocuments(seat), 1);
    const paid = (await send('post', '/api/payments', { bookingId: nonrefundable._id }).expect(201)).body.payment;
    intents.get(paid.providerPaymentIntentId).status = 'succeeded';
    await send('post', paymentPath + paid._id + '/confirm').expect(201);
    await deliverSuccess(paid);
    const nonrefundablePath = bookingPath + '/' + nonrefundable._id;
    assert.equal((await send('get', nonrefundablePath + '/refund-quote').expect(200)).body.amount, 0);
    const zero = (await send('post', nonrefundablePath + '/cancel-confirmed', { confirm: true, expectedRefundAmount: 0 }).expect(201)).body;
    assert.equal(zero.cancelled, true);
    assert.equal(await assignments.countDocuments(seat), 0);
    assert.equal((await send('get', nonrefundablePath).expect(200)).body.status, 'cancelled');
    assert.deepEqual(refunds, [2200, 22200, 2000, 6400, 7200]);
    const abandoned = await createPayable(single);
    const pending = (await send('post', '/api/payments', { bookingId: abandoned._id }).expect(201)).body.payment;
    await send('post', paymentPath + pending._id + '/cancel').expect(201);
    const released = (await send('get', bookingPath + '/' + abandoned._id).expect(200)).body;
    assert.equal(released.status, 'expired');
    assert.ok(Date.parse(released.holdExpiresAt) <= Date.now());
    await send('post', paymentPath + pending._id + '/retry').expect(409);
    await manage('post', '/api/flights/' + spare._id + '/cancel').expect(200);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalWebhook === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
    else process.env.STRIPE_WEBHOOK_SECRET = originalWebhook;
    if (originalKey === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = originalKey;
  }
});

test('ITN-25 derives consecutive hotel stay and forwards filters to actual HotelsService', async () => {
  const pdf = await send('get', '/api/itineraries/' + trip._id + '/pdf').expect(200);
  assert.equal(pdf.body.subarray(0, 5).toString(), '%PDF-');
  const service = fixture.app.get(HotelsService);
  const original = service.search.bind(service);
  let captured;
  service.search = async (query) => {
    captured = query;
    return original(query);
  };
  try {
    const response = await send(
      'get',
      `/api/itineraries/${trip._id}/hotels?dayId=${trip.days[1]._id}&guests=2&sortBy=price`,
    ).expect(200);
    assert.equal(captured.destination, 'cairo');
    assert.equal(captured.checkIn, '2026-12-30');
    assert.equal(captured.checkOut, '2027-01-01');
    assert.equal(captured.guests, 2);
    assert.equal(response.body.context.dayIds.length, 2);
    await send(
      'get',
      `/api/itineraries/${trip._id}/hotels?dayId=${trip.days[0]._id}&destination=dubai`,
    ).expect(400);
  } finally {
    service.search = original;
  }
});

test('ITN-26 searches from a chosen origin to the first day city with itinerary default dates', async () => {
  const service = fixture.app.get(FlightsService);
  const original = service.search.bind(service);
  let captured;
  service.search = async (query) => {
    captured = query;
    return original(query);
  };
  try {
    const airports = fixture.connection.collection('airports');
    const origin = await airports.findOne({ code: 'LHR' });
    const destination = await airports.findOne({ cityId: trip.days[0].cityId });
    const path = `/api/itineraries/${trip._id}/flights?originAirportId=${origin._id}`;
    const oneWay = (await send('get', path + '&adults=2').expect(200)).body;
    assert.equal(captured.originAirportId, String(origin._id));
    assert.equal(captured.destinationAirportId, String(destination._id));
    assert.equal(captured.departureDate, trip.days[0].date, 'outbound defaults to the start date');
    assert.equal(captured.returnDate, undefined);
    assert.equal(captured.adults, 2);
    assert.equal(oneWay.context.tripType, 'one-way');
    const round = (await send('get', path + '&tripType=round-trip').expect(200)).body;
    assert.equal(captured.returnDate, trip.days.at(-1).date, 'return defaults to the last day');
    assert.equal(round.context.returnDate, trip.days.at(-1).date);
    await send('get', path + '&tripType=round-trip&departureDate=2027-02-02&returnDate=2027-02-01').expect(400);
    await send('get', `/api/itineraries/${trip._id}/flights?originAirportId=${destination._id}`).expect(400);
    await send('get', `/api/itineraries/${trip._id}/flights`).expect(400);
    await send('get', path, undefined, other).expect(403);
  } finally {
    service.search = original;
  }
});

test('concurrent edits produce a conflict rather than lost updates', async () => {
  const service = fixture.app.get(ItinerariesService);
  const model = fixture.app.get(getModelToken('Itinerary'));
  const a = await model.findById(trip._id);
  const b = await model.findById(trip._id);
  a.title = 'First concurrent update';
  b.title = 'Second concurrent update';
  await service.save(a);
  await assert.rejects(service.save(b), (error) => error.getStatus() === 409);
  const after = await model.findById(trip._id);
  assert.equal(after.title, 'First concurrent update');
});

test('deleting budgets, transport, activities and days removes dependent data and recomputes totals', async () => {
  await send('delete', `/api/budgets/${budgetId}`, undefined, other).expect(
    403,
  );
  await send('delete', `/api/budgets/${budgetId}`).expect(200);
  await send('delete', `/api/transport-costs/${transportId}`).expect(200);
  await send('delete', `/api/activities/${activityId}`).expect(200);
  await send('get', `/api/activities/${activityId}`).expect(404);
  // Add a fresh route, then remove its endpoint day to prove cascading cleanup.
  await send('post', `/api/itineraries/${trip._id}/transport-costs`, {
    fromDayId: trip.days[0]._id,
    toDayId: trip.days[2]._id,
    description: 'route',
    amount: 5,
    currency: 'EGP',
  }).expect(201);
  const response = (
    await send(
      'delete',
      `/api/itineraries/${trip._id}/days/${trip.days[0]._id}`,
    ).expect(200)
  ).body;
  assert.equal(response.transportCosts.length, 0);
  assert.equal(response.days.length, 2);
  assert.deepEqual(
    response.days.map((day) => day.date),
    ['2026-12-30', '2026-12-31'],
  );
  assert.equal(
    (
      await send(
        'get',
        `/api/itineraries/${trip._id}/budget-summary?currency=EGP`,
      ).expect(200)
    ).body.total,
    '0.00',
  );
  await send('delete', `/api/itineraries/${trip._id}`, undefined, other).expect(
    403,
  );
  await send('delete', `/api/itineraries/${trip._id}`).expect(200);
  await send('get', `/api/itineraries/${trip._id}`).expect(404);
  assert.equal(
    (await api.get('/api/itineraries/public/search').expect(200)).body
      .pagination.total,
    0,
  );
});

test('Member 6 planner links activity costs, filters public trips by duration, and keeps copies independent', async () => {
  const created = (await send('post', '/api/itineraries', {
    title: 'Planner verification',
    countryCodes: ['EG', 'AE'],
    startDate: '2026-12-30',
  }).expect(201)).body;
  const root = '/api/itineraries/' + created._id;
  const first = (await send('post', root + '/days', { cityId: 'cairo' }).expect(201)).body;
  const second = (await send('post', root + '/days', { cityId: 'dubai' }).expect(201)).body;
  const activityRoute = root + '/days/' + first.days[0]._id + '/activities';
  await send('post', activityRoute, { title: 'Invalid', cost: { amount: -1, currency: 'EGP' } }).expect(400);
  const planned = (await send('post', activityRoute, {
    title: 'Museum',
    cost: { amount: 250, currency: 'EGP' },
  }).expect(201)).body;
  const activity = planned.days[0].activities[0];
  assert.equal(planned.days[0].budgets[0].activityId, activity._id);
  const activityPath = '/api/activities/' + activity._id;
  const renamed = (await send('patch', activityPath, { title: 'Museum visit' }).expect(200)).body;
  assert.equal(renamed.days[0].budgets[0].description, 'Museum visit');
  const summary = (await send('get', root + '/budget-summary?currency=EGP').expect(200)).body;
  assert.equal(summary.categories.activities, '250.00');
  assert.equal(summary.days[0].total, '250.00');
  const transport = (await send('post', root + '/transport-costs', {
    mode: 'Flight', description: 'Cairo to Dubai', amount: 20, currency: 'USD',
    fromDayId: second.days[0]._id, toDayId: second.days[1]._id,
  }).expect(201)).body;
  assert.equal(transport.transportCosts[0].mode, 'Flight');
  await send('patch', root, { visibility: 'public' }).expect(200);
  const publicPath = '/api/itineraries/public/';
  assert.equal((await api.get(publicPath + created._id).expect(200)).body.authorName, 'Member Eight Test');
  assert.equal((await api.get(publicPath + 'search?duration=2&sortBy=updatedAt').expect(200)).body.results[0]._id, created._id);
  for (const q of ['Egypt', 'Dubai', 'Planner']) {
    const found = await api.get(publicPath + 'search').query({ q, countryCode: 'EG', minDays: 2, maxDays: 2 }).expect(200);
    assert.ok(found.body.results.some(row => row._id === created._id));
  }
  await api.get(publicPath + 'search?minDays=3&maxDays=2').expect(400);
  const excluded = await api.get(publicPath + 'search?maxDays=1').expect(200);
  assert.ok(!excluded.body.results.some(row => row._id === created._id));
  assert.equal((await api.get(publicPath + 'search?duration=1').expect(200)).body.pagination.total, 0);
  const clone = (await send('post', root + '/clone', {}, other).expect(201)).body;
  assert.equal(clone.visibility, 'private');
  const copyActivity = clone.days[0].activities[0];
  assert.notEqual(copyActivity._id, activity._id);
  assert.equal(clone.days[0].budgets[0].activityId, copyActivity._id);
  const cleared = (await send('patch', '/api/activities/' + copyActivity._id, { cost: null }, other).expect(200)).body;
  assert.equal(cleared.days[0].budgets.length, 0);
  const original = (await send('get', root).expect(200)).body;
  assert.equal(original.days[0].budgets[0].amount, '250');
  const removed = (await send('delete', activityPath).expect(200)).body;
  assert.equal(removed.days[0].budgets.length, 0);
  await send('delete', '/api/itineraries/' + clone._id, undefined, other).expect(200);
  await send('delete', root).expect(200);
});
