// Isolated local verification only. Never reads the team's database URI.
import 'reflect-metadata';
import { mkdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import { getConnectionToken } from '@nestjs/mongoose';

export async function createMember8Fixture({ logger = false, overrides, recordResponse } = {}) {
  const temporaryDir = fileURLToPath(
    new URL('../node_modules/.cache/member8-tmp/', import.meta.url),
  );
  await mkdir(temporaryDir, { recursive: true });
  process.env.TEMP = temporaryDir;
  process.env.TMP = temporaryDir;
  process.env.MONGOMS_DOWNLOAD_DIR = temporaryDir;
  const mongo = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  process.env.MONGODB_URI = mongo.getUri('member8_local_verification');
  process.env.JWT_SECRET =
    'local-isolated-member8-test-secret-do-not-use-in-production';
  process.env.NODE_ENV = 'test';
  const { AppModule } = await import('../dist/app.module.js');
  const { HttpExceptionFilter } =
    await import('../dist/common/filters/http-exception.filter.js');
  let app;
  try {
    if (overrides) {
      const { Test } = await import('@nestjs/testing');
      let builder = Test.createTestingModule({ imports: [AppModule] });
      for (const [token, value] of overrides)
        builder = builder.overrideProvider(token).useValue(value);
      const module = await builder.compile();
      app = module.createNestApplication({ logger, rawBody: true });
    } else app = await NestFactory.create(AppModule, { logger, rawBody: true });
    if (recordResponse) app.use((req, res, next) => {
      res.once('finish', () => {
        if (typeof req.route?.path === 'string') recordResponse(req.method, req.route.path, res.statusCode);
      });
      next();
    });
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
        forbidNonWhitelisted: true,
      }),
    );
    app.useGlobalFilters(new HttpExceptionFilter());
    app.use(cookieParser());
    // Match the real backend so the disposable API also supports a live-mode browser preview.
    app.enableCors({
      origin: process.env.FRONTEND_URL ?? 'http://localhost:3000',
      credentials: true,
    });
    const { checkOrigin } = await import('../dist/common/check-origin.js');
    app.use(checkOrigin);
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle('GIU API - isolated Member 8 verification')
        .setVersion('1.0')
        .addCookieAuth('access_token')
        .build(),
    );
    SwaggerModule.setup('api/docs', app, document);
    await app.init();
    const connection = app.get(getConnectionToken());
    const read = async (name) => {
      const lines = (
        await readFile(
          new URL(`../data/reference/${name}.csv`, import.meta.url),
          'utf8',
        )
      )
        .trim()
        .split(/\r?\n/);
      const headers = lines.shift().split(',');
      return lines.map((line) =>
        Object.fromEntries(
          line.split(',').map((value, index) => [headers[index], value]),
        ),
      );
    };
    const countries = await read('Countries');
    const cities = await read('Cities');
    const airports = await read('Airports');
    const attractions = await read('Attractions');
    await connection
      .collection('countries')
      .insertMany(
        countries.map((c) => ({
          _id: c.code,
          code: c.code,
          name: c.name,
          currency: c.currency,
        })),
      );
    await connection
      .collection('cities')
      .insertMany(
        cities.map((c) => ({
          _id: c.city_id,
          cityId: c.city_id,
          name: c.name,
          countryCode: c.country_code,
        })),
      );
    await connection
      .collection('attractions')
      .insertMany(
        attractions.map((a) => ({
          _id: a.attraction_id,
          attractionId: a.attraction_id,
          name: a.name,
          cityId: a.city_id,
        })),
      );
    await connection
      .collection('airports')
      .insertMany(
        airports.map((a) => {
          // Same rule as scripts/seed.mjs: Airports.csv may spell the city ID differently (LXR -> "Luxor").
          const city = cities.find((c) => c.city_id.toLowerCase() === a.city_id.toLowerCase());
          return {
          code: a.iata_code,
          name: a.name,
          cityId: city.city_id,
          countryCode: a.country_code,
          city: city.name,
          country: countries.find((c) => c.code === a.country_code).name,
          timeZone: a.time_zone,
          };
        }),
      );
    return {
      app,
      connection,
      document,
      close: async () => {
        await app.close();
        await mongo.stop();
      },
    };
  } catch (error) {
    if (app) await app.close();
    await mongo.stop();
    throw error;
  }
}
