// Visits every frontend route as each role in Google Chrome and reports, per page:
// HTTP status, final URL, runtime/hydration errors, unexpected API failures (4xx/5xx), horizontal overflow,
// and saves a full-page screenshot. Needs UI_STATE from ui-fixture.mjs and the stack running.
import { readFileSync, mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';

const state = JSON.parse(readFileSync(process.env.UI_STATE, 'utf8'));
const SITE = state.site;
const OUT = process.env.UI_SHOTS ?? 'ui-shots';
mkdirSync(OUT, { recursive: true });
const widths = (process.env.UI_WIDTHS ?? '1280').split(',').map(Number);
const only = process.env.UI_ROLES?.split(',');

const routes = {
  guest: ['/', '/flights', `/flights?originAirportId=${state.airports.CAI}&destinationAirportId=${state.airports.DXB}&departureDate=${state.flights.outbound.departureTime.slice(0, 10)}&adults=1`, `/flights/${state.flights.outbound._id}`, '/hotels', `/hotels?destination=cairo`, `/hotels/${state.hotel._id}`, '/community', `/community/${state.postId}`, '/itineraries/explore', `/itineraries/explore/${state.itineraryId}`, '/login', '/register', '/forgot-password', '/reset-password', '/verify-email', '/account', '/itineraries', '/flights/bookings', '/reservations', '/my/posts'],
  traveler: ['/account', '/account/favorites', '/flights/bookings', `/flights/bookings/${state.flightBookingId}`, '/reservations', '/itineraries', `/itineraries/${state.itineraryId}`, '/my/posts', '/my/posts/new', `/my/posts/${state.draftId}/edit`, `/community/${state.postId}`, `/hotels/${state.hotel._id}`, '/admin', '/airline', '/hotel'],
  admin: ['/admin', '/account', `/community/${state.draftId}`],
  airlineMod: ['/airline', '/account', '/admin'],
  hotelMod: ['/hotel', '/account'],
};
const creds = { traveler: state.traveler.email, admin: state.admin.email, airlineMod: state.airlineMod.email, hotelMod: state.hotelMod.email };
const browser = await chromium.launch({ channel: 'chrome', headless: process.env.HEADED ? false : true });
const report = [];

for (const [role, paths] of Object.entries(routes)) {
  if (only && !only.includes(role)) continue;
  for (const width of widths) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    if (role !== 'guest') {
      await page.goto(SITE + '/login');
      await page.getByLabel(/email/i).fill(creds[role]);
      await page.getByLabel(/^password/i).fill(role === 'admin' ? process.env.ADMIN_PASSWORD : state.password);
      await page.locator('form button[type=submit]').click();
      await page.waitForURL((u) => !u.pathname.startsWith('/login'));
    }
    for (const path of paths) {
      const errors = [];
      const apiFailures = [];
      const onConsole = (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text().slice(0, 200)); };
      const onPageError = (e) => errors.push('pageerror: ' + e.message.slice(0, 200));
      const onResponse = (r) => {
        const u = r.url();
        if (!u.includes('/api/') || u.startsWith(SITE) || r.status() < 400) return;
        const expected = role === 'guest' && r.status() === 401;
        if (!expected) apiFailures.push(`${r.status()} ${r.request().method()} ${u.replace(/^.*?\/api/, '')}`);
      };
      page.on('console', onConsole); page.on('pageerror', onPageError); page.on('response', onResponse);
      let status = 0;
      try {
        const res = await page.goto(SITE + path, { waitUntil: 'networkidle', timeout: 30000 });
        status = res?.status() ?? 0;
        await page.waitForTimeout(800);
      } catch (e) { errors.push('navigation: ' + e.message.slice(0, 120)); }
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth).catch(() => 0);
      const heading = await page.locator('h1').first().innerText({ timeout: 2000 }).catch(() => '');
      const alerts = await page.locator('[role=alert], .field-error, .account-alert, .error').allInnerTexts().catch(() => []);
      const name = `${role}-${width}-${path.replace(/[^a-z0-9]+/gi, '_').slice(0, 60)}`;
      await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true }).catch(() => {});
      page.off('console', onConsole); page.off('pageerror', onPageError); page.off('response', onResponse);
      const finalPath = new URL(page.url()).pathname + new URL(page.url()).search;
      const row = { role, width, path, status, finalPath: finalPath === path ? '' : finalPath, heading: heading.slice(0, 50), overflow, errors, apiFailures, alerts: alerts.map((a) => a.slice(0, 100)).filter(Boolean) };
      report.push(row);
      const bad = errors.length || apiFailures.length || overflow > 1 || status >= 400;
      console.log(`${bad ? 'CHECK' : 'ok   '} ${role.padEnd(10)} ${width} ${path.slice(0, 70)}${row.finalPath ? ' -> ' + row.finalPath.slice(0, 50) : ''} | h1="${row.heading}"${overflow > 1 ? ' overflow=' + overflow : ''}${errors.length ? ' errors=' + JSON.stringify(errors) : ''}${apiFailures.length ? ' api=' + JSON.stringify(apiFailures) : ''}${row.alerts.length ? ' alerts=' + JSON.stringify(row.alerts) : ''}`);
    }
    await context.close();
  }
}
await browser.close();
