import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import mongoose from 'mongoose';

const dataPath = fileURLToPath(new URL('../data/reference/Airports.csv', import.meta.url));
const cityNames = {
  cairo: 'Cairo',
  dubai: 'Dubai',
  london: 'London',
  new_york: 'New York',
  paris: 'Paris',
  tokyo: 'Tokyo',
  riyadh: 'Riyadh',
  frankfurt: 'Frankfurt',
};
const countryNames = {
  EG: 'Egypt',
  AE: 'United Arab Emirates',
  GB: 'United Kingdom',
  US: 'United States',
  FR: 'France',
  JP: 'Japan',
  SA: 'Saudi Arabia',
  DE: 'Germany',
};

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

  if (quoted) throw new Error('Airport CSV contains an unterminated quoted field.');
  if (row.length > 0 || value.length > 0) {
    row.push(value.trim());
    if (row.some((cell) => cell.length > 0)) rows.push(row);
  }
  return rows;
}

function buildAirports(rows) {
  if (rows.length < 2) throw new Error('Airport CSV has no data rows.');
  const headers = rows[0].map((header) => header.toLowerCase());
  const requiredHeaders = ['iata_code', 'name', 'city_id', 'country_code', 'time_zone'];
  for (const header of requiredHeaders) {
    if (!headers.includes(header)) throw new Error('Airport CSV is missing column: ' + header);
  }

  const airports = rows.slice(1).map((row, rowIndex) => {
    const record = Object.fromEntries(headers.map((header, index) => [header, row[index] ?? '']));
    const code = record.iata_code.trim().toUpperCase();
    const cityId = record.city_id.trim().toLowerCase();
    const countryCode = record.country_code.trim().toUpperCase();
    const timeZone = record.time_zone.trim();

    if (!/^[A-Z]{3}$/.test(code)) throw new Error('Invalid IATA code on CSV row ' + (rowIndex + 2) + '.');
    if (!record.name.trim() || !cityId || !countryCode || !timeZone) {
      throw new Error('Airport CSV row ' + (rowIndex + 2) + ' has a blank required field.');
    }
    if (!cityNames[cityId]) throw new Error('No display-name mapping for city ID: ' + cityId);
    if (!countryNames[countryCode]) throw new Error('No display-name mapping for country code: ' + countryCode);
    try {
      new Intl.DateTimeFormat('en', { timeZone }).format(new Date(0));
    } catch {
      throw new Error('Invalid IANA time zone on CSV row ' + (rowIndex + 2) + ': ' + timeZone);
    }

    return {
      code,
      name: record.name.trim(),
      cityId,
      countryCode,
      city: cityNames[cityId],
      country: countryNames[countryCode],
      timeZone,
    };
  });

  if (new Set(airports.map((airport) => airport.code)).size !== airports.length) {
    throw new Error('Airport CSV contains duplicate IATA codes.');
  }
  return airports;
}

const csv = await readFile(dataPath, 'utf8');
const airports = buildAirports(parseCsv(csv));

if (process.argv.includes('--dry-run')) {
  console.log('Validated ' + airports.length + ' reference airports from ' + path.basename(dataPath) + '.');
  console.table(airports.map(({ code, cityId, countryCode, timeZone }) => ({
    code, cityId, countryCode, timeZone,
  })));
} else {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI is required. Copy .env.example to backend/.env and configure it.');

  try {
    await mongoose.connect(uri);
    const collection = mongoose.connection.collection('airports');
    const operations = airports.map((airport) => ({
      updateOne: {
        filter: { code: airport.code },
        update: { $set: { ...airport, updatedAt: new Date() }, $setOnInsert: { createdAt: new Date() } },
        upsert: true,
      },
    }));
    const result = await collection.bulkWrite(operations, { ordered: true });
    console.log(
      'Airport seed complete: ' + result.upsertedCount + ' inserted, ' + result.modifiedCount + ' updated; no records deleted.',
    );
  } finally {
    await mongoose.disconnect();
  }
}
