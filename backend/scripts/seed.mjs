import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import mongoose from 'mongoose';
import bcrypt from 'bcrypt';

const referenceDir = fileURLToPath(new URL('../data/reference/', import.meta.url));

const supportedCurrencies = [
  { code: 'USD', name: 'US Dollar', symbol: '$' },
  { code: 'EUR', name: 'Euro', symbol: '€' },
  { code: 'GBP', name: 'British Pound', symbol: '£' },
  { code: 'EGP', name: 'Egyptian Pound', symbol: 'E£' },
  { code: 'AED', name: 'UAE Dirham', symbol: 'AED' },
  { code: 'SAR', name: 'Saudi Riyal', symbol: 'SAR' },
  { code: 'JPY', name: 'Japanese Yen', symbol: '¥' },
];

// Every currency used by the official Countries.csv must have display metadata here.
function ensureCountryCurrenciesSupported(countries) {
  const known = new Set(supportedCurrencies.map((currency) => currency.code));
  const missing = [...new Set(countries.map((country) => country.currency.toUpperCase()))].filter((code) => !known.has(code));
  if (missing.length) throw new Error(`Countries.csv uses currencies without metadata in seed.mjs: ${missing.join(', ')}`);
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let value = '';
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        value += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        value += char;
      }
    } else if (char === '"' && value.length === 0) {
      quoted = true;
    } else if (char === ',') {
      row.push(value.trim());
      value = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      row.push(value.trim());
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
      value = '';
    } else {
      value += char;
    }
  }

  if (quoted) throw new Error('CSV contains an unterminated quoted field.');
  if (row.length > 0 || value.length > 0) {
    row.push(value.trim());
    if (row.some((cell) => cell.length > 0)) rows.push(row);
  }

  const headers = rows.shift()?.map((header, index) =>
    (index === 0 ? header.replace(/^\uFEFF/, '') : header).trim().toLowerCase(),
  );
  if (!headers?.length) throw new Error('CSV has no header row.');

  return rows.map((cells, rowIndex) => {
    if (cells.length !== headers.length) {
      throw new Error(`CSV row ${rowIndex + 2} has ${cells.length} cells; expected ${headers.length}.`);
    }
    return Object.fromEntries(headers.map((header, index) => [header, cells[index]]));
  });
}

async function readCsv(filename, requiredColumns) {
  const csv = await readFile(path.join(referenceDir, filename), 'utf8');
  const records = parseCsv(csv);
  if (!records.length) throw new Error(`${filename} has no data rows.`);
  for (const column of requiredColumns) {
    if (!(column in records[0])) throw new Error(`${filename} is missing column ${column}.`);
  }
  return records;
}

// The official datasets spell some city references differently from the city's own ID
// (Airports.csv: LXR -> "Luxor", Cities.csv: "luxor"). Resolve them to the official city ID, ignoring case.
function resolveCityReferences(cities, ...lists) {
  const byLower = new Map(cities.map((city) => [city.city_id.toLowerCase(), city.city_id]));
  for (const list of lists) for (const record of list) record.city_id = byLower.get(record.city_id.toLowerCase()) ?? record.city_id;
}

function ensureUnique(records, key, label) {
  const values = records.map((record) => record[key]);
  if (values.some((value) => !value) || new Set(values).size !== values.length) {
    throw new Error(`${label} contains a blank or duplicate ${key}.`);
  }
}

async function seedCollection(collectionName, records, idField) {
  const collection = mongoose.connection.collection(collectionName);
  const now = new Date();
  const operations = records.map((record) => ({
    updateOne: {
      filter: { _id: record[idField] },
      update: {
        $set: { ...record, _id: record[idField], updatedAt: now },
        $setOnInsert: { createdAt: now },
      },
      upsert: true,
    },
  }));
  return collection.bulkWrite(operations, { ordered: true });
}

async function seedAirports(records) {
  const collection = mongoose.connection.collection('airports');
  const now = new Date();
  const operations = records.map((record) => ({
    updateOne: {
      filter: { code: record.code },
      update: {
        $set: { ...record, updatedAt: now },
        $setOnInsert: { createdAt: now },
      },
      upsert: true,
    },
  }));
  return collection.bulkWrite(operations, { ordered: true });
}

async function seedReferenceData() {
  ensureUnique(supportedCurrencies, 'code', 'Currencies');
  const countries = await readCsv('Countries.csv', ['code', 'name', 'currency']);
  const cities = await readCsv('Cities.csv', ['city_id', 'name', 'country_code']);
  const airports = await readCsv('Airports.csv', ['iata_code', 'name', 'city_id', 'country_code', 'time_zone']);
  const attractions = await readCsv('Attractions.csv', ['attraction_id', 'name', 'city_id']);
  resolveCityReferences(cities, airports, attractions);

  ensureUnique(countries, 'code', 'Countries');
  ensureCountryCurrenciesSupported(countries);
  ensureUnique(cities, 'city_id', 'Cities');
  ensureUnique(airports, 'iata_code', 'Airports');
  ensureUnique(attractions, 'attraction_id', 'Attractions');

  const countryCodes = new Set(countries.map((country) => country.code));
  const cityIds = new Set(cities.map((city) => city.city_id));
  for (const city of cities) {
    if (!countryCodes.has(city.country_code)) {
      throw new Error(`City ${city.city_id} references unknown country ${city.country_code}.`);
    }
  }
  for (const airport of airports) {
    if (!countryCodes.has(airport.country_code) || !cityIds.has(airport.city_id)) {
      throw new Error(`Airport ${airport.iata_code} references an unknown city or country.`);
    }
    try {
      new Intl.DateTimeFormat('en', { timeZone: airport.time_zone }).format(new Date(0));
    } catch {
      throw new Error(`Airport ${airport.iata_code} has an invalid IANA time zone.`);
    }
  }
  for (const attraction of attractions) {
    if (!cityIds.has(attraction.city_id)) {
      throw new Error(`Attraction ${attraction.attraction_id} references unknown city ${attraction.city_id}.`);
    }
  }

  const airportRecords = airports.map((record) => ({
    code: record.iata_code.toUpperCase(),
    name: record.name,
    cityId: record.city_id,
    countryCode: record.country_code.toUpperCase(),
    city: cities.find((city) => city.city_id === record.city_id).name,
    country: countries.find((country) => country.code === record.country_code).name,
    timeZone: record.time_zone,
  }));
  const attractionRecords = attractions.map((record) => ({
    name: record.name,
    cityId: record.city_id,
  }));

  const results = await Promise.all([
    seedCollection('countries', countries.map((record) => ({
      code: record.code.toUpperCase(),
      name: record.name,
      currency: record.currency.toUpperCase(),
    })), 'code'),
    seedCollection('cities', cities.map((record) => ({
      cityId: record.city_id,
      name: record.name,
      countryCode: record.country_code.toUpperCase(),
    })), 'cityId'),
    seedAirports(airportRecords),
    seedCollection('attractions', attractionRecords.map((record, index) => ({
      attractionId: attractions[index].attraction_id,
      ...record,
    })), 'attractionId'),
    seedCollection('currencies', supportedCurrencies, 'code'),
  ]);

  return { countries, cities, airports, attractions, currencies: supportedCurrencies, results };
}

async function seedAdmin() {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password) throw new Error('ADMIN_EMAIL and ADMIN_PASSWORD are required to seed the admin account.');
  if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    throw new Error('ADMIN_PASSWORD must be at least 8 characters and include a letter and a digit.');
  }

  const users = mongoose.connection.collection('users');
  const existing = await users.findOne({ email });
  if (existing) {
    if (existing.role !== 'admin') throw new Error(`ADMIN_EMAIL ${email} already belongs to a non-admin account.`);
    return false;
  }

  await users.insertOne({
    name: process.env.ADMIN_NAME?.trim() || 'Platform Admin',
    email,
    password: await bcrypt.hash(password, 12),
    role: 'admin',
    status: 'active',
    failedLoginAttempts: 0,
    lockUntil: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  return true;
}

if (process.argv.includes('--dry-run')) {
  const reference = await seedReferenceDataDryRun();
  console.log(`Validated ${reference.countries} countries, ${reference.cities} cities, ${reference.airports} airports, ${reference.attractions} attractions and ${reference.currencies} currencies.`);
} else {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI is required. Copy .env.example to backend/.env and configure it.');
  try {
    const dns = process.env.MONGODB_DNS_SERVERS?.split(',').map(s => s.trim()).filter(Boolean);
    if (dns?.length) (await import('node:dns')).setServers(dns);
    await mongoose.connect(uri);
    const reference = await seedReferenceData();
    const referenceOnly = process.argv.includes('--reference-only');
    const adminCreated = referenceOnly ? false : await seedAdmin();
    console.log(`Reference seed complete: ${reference.countries.length} countries, ${reference.cities.length} cities, ${reference.airports.length} airports, ${reference.attractions.length} attractions, ${reference.currencies.length} currencies; admin ${referenceOnly ? 'skipped' : adminCreated ? 'created' : 'already present'}.`);
  } finally {
    await mongoose.disconnect();
  }
}

async function seedReferenceDataDryRun() {
  ensureUnique(supportedCurrencies, 'code', 'Currencies');
  const countries = await readCsv('Countries.csv', ['code', 'name', 'currency']);
  const cities = await readCsv('Cities.csv', ['city_id', 'name', 'country_code']);
  const airports = await readCsv('Airports.csv', ['iata_code', 'name', 'city_id', 'country_code', 'time_zone']);
  const attractions = await readCsv('Attractions.csv', ['attraction_id', 'name', 'city_id']);
  resolveCityReferences(cities, airports, attractions);
  ensureUnique(countries, 'code', 'Countries');
  ensureCountryCurrenciesSupported(countries);
  ensureUnique(cities, 'city_id', 'Cities');
  ensureUnique(airports, 'iata_code', 'Airports');
  ensureUnique(attractions, 'attraction_id', 'Attractions');
  const countryCodes = new Set(countries.map((country) => country.code));
  const cityIds = new Set(cities.map((city) => city.city_id));
  for (const city of cities) {
    if (!countryCodes.has(city.country_code)) throw new Error(`City ${city.city_id} references unknown country ${city.country_code}.`);
  }
  for (const airport of airports) {
    if (!countryCodes.has(airport.country_code) || !cityIds.has(airport.city_id)) {
      throw new Error(`Airport ${airport.iata_code} references an unknown city or country.`);
    }
    try {
      new Intl.DateTimeFormat('en', { timeZone: airport.time_zone }).format(new Date(0));
    } catch {
      throw new Error(`Airport ${airport.iata_code} has an invalid IANA time zone.`);
    }
  }
  for (const attraction of attractions) {
    if (!cityIds.has(attraction.city_id)) throw new Error(`Attraction ${attraction.attraction_id} references unknown city ${attraction.city_id}.`);
  }
  return { countries: countries.length, cities: cities.length, airports: airports.length, attractions: attractions.length, currencies: supportedCurrencies.length };
}
