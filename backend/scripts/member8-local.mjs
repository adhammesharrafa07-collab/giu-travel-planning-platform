import { createMember8Fixture } from './member8-fixture.mjs';
const fixture = await createMember8Fixture();
await fixture.app.listen(Number(process.env.MEMBER8_PORT ?? 3008), '127.0.0.1');
console.log('Member 8 isolated local API: http://localhost:3008/api/docs');
console.log(
  'Temporary MongoDB; official references seeded. No team database or credentials used.',
);
console.log(
  'FXRatesAPI is real. Cloudinary requires your local credentials for real uploads.',
);
let closing = false;
for (const signal of ['SIGINT', 'SIGTERM'])
  process.on(signal, async () => {
    if (closing) return;
    closing = true;
    await fixture.close();
    process.exit(0);
  });
