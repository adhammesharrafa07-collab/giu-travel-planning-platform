import 'reflect-metadata';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { Types } from 'mongoose';
import { getModelToken } from '@nestjs/mongoose';
import { createMember8Fixture } from './member8-fixture.mjs';
import { CloudinaryService } from '../dist/cloudinary/cloudinary.service.js';
import { ExchangeRateService } from '../dist/exchange-rates/exchange-rates.service.js';
import { ItinerariesService } from '../dist/itineraries/itineraries.service.js';
import { HotelsService } from '../dist/hotels/hotels.service.js';
import { FlightsService } from '../dist/flights/flights.service.js';

let fixture,
  api,
  owner,
  other,
  ownerId,
  trip,
  activityId,
  budgetId,
  transportId;
let uploadSequence = 0;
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
      overrides: [
        [CloudinaryService, cloud],
        [ExchangeRateService, exchange],
      ],
    });
    api = request(fixture.app.getHttpServer());
    const account = await login('member8-owner@example.test');
    owner = account.cookie;
    ownerId = account.id;
    other = (await login('member8-other@example.test')).cookie;
  },
  { timeout: 180_000 },
);
after(async () => {
  if (fixture) await fixture.close();
});

test('Swagger contains all 26 mandatory operations, validated DTOs and multipart upload', async () => {
  const spec = (await api.get('/api/docs-json').expect(200)).body;
  const operations = Object.values(spec.paths)
    .flatMap((path) => Object.values(path))
    .filter((operation) =>
      operation.tags?.some((tag) => tag.includes('Member 8')),
    );
  assert.equal(operations.length, 26);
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
  assert.ok(spec.paths['/api/hotels/{id}/rooms/{roomId}']?.delete);
  for (const path of ['/api/itineraries', '/api/itineraries/public/search']) {
    const parameters = spec.paths[path].get.parameters;
    for (const name of ['page', 'limit']) {
      const parameter = parameters.find((item) => item.name === name);
      assert.equal(parameter?.schema?.type, 'number');
    }
  }
  assert.ok(
    spec.components.schemas.CreateItineraryDto.required.includes('startDate'),
  );
  await api.get('/api/docs').expect(200);
});

test('authentication, field validation and official reference validation', async () => {
  await api.get('/api/itineraries').expect(401);
  const base = { title: 'Trip', countryCode: 'EG', startDate: '2026-12-30' };
  for (const body of [
    { ...base, ownerId },
    { ...base, startDate: '2026-02-30' },
    { ...base, countryCode: 'ZZ' },
    { ...base, title: '   ' },
    { ...base, title: null },
  ])
    await send('post', '/api/itineraries', body).expect(400);
  trip = (await send('post', '/api/itineraries', base).expect(201)).body;
  assert.equal(trip.visibility, 'private');
  assert.equal(trip.ownerId, ownerId);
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
    .attach('file', Buffer.from('png'), {
      filename: 'image.png',
      contentType: 'image/png',
    })
    .expect(403);
  trip = (
    await api
      .post(path)
      .set('Cookie', owner)
      .attach('file', Buffer.from('png'), {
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
      .attach('file', Buffer.from('png'), {
        filename: 'image.png',
        contentType: 'image/png',
      })
      .expect(201)
  ).body;
  const originalImage = trip.days[0].activities[0].images[0];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(Buffer.from('png'), {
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

test('ITN-25 derives consecutive hotel stay and forwards filters to actual HotelsService', async () => {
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

test('ITN-26 resolves official airport IDs and forwards derived date to actual FlightsService', async () => {
  const service = fixture.app.get(FlightsService);
  const original = service.search.bind(service);
  let captured;
  service.search = async (query) => {
    captured = query;
    return original(query);
  };
  try {
    await send(
      'get',
      `/api/itineraries/${trip._id}/flights?fromDayId=${trip.days[1]._id}&toDayId=${trip.days[2]._id}&adults=2`,
    ).expect(200);
    assert.equal(captured.departureDate, '2027-01-01');
    assert.equal(captured.adults, 2);
    const origin = await fixture.connection
      .collection('airports')
      .findOne({ code: 'CAI' });
    const destination = await fixture.connection
      .collection('airports')
      .findOne({ code: 'DXB' });
    assert.equal(captured.originAirportId, String(origin._id));
    assert.equal(captured.destinationAirportId, String(destination._id));
    await send(
      'get',
      `/api/itineraries/${trip._id}/flights?fromDayId=${trip.days[0]._id}&toDayId=${trip.days[1]._id}`,
    ).expect(400);
    await send(
      'get',
      `/api/itineraries/${trip._id}/flights?fromDayId=${trip.days[1]._id}&toDayId=${trip.days[2]._id}`,
      undefined,
      other,
    ).expect(403);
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
