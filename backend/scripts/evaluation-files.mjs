// Generates the evaluation test files listed in the Seed List row IMG:
// valid.jpg, valid.png, doc.pdf, big.jpg (> 5 MB), six valid photos and an airline logo.
// Images are drawn on a canvas in Google Chrome (playwright-core), so they are real JPEG/PNG files.
// Output: <repo>/evaluation/test-files (git-ignored). Usage: node scripts/evaluation-files.mjs
import { mkdirSync, writeFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const out = fileURLToPath(new URL('../../evaluation/test-files/', import.meta.url));
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage();
await page.setContent('<canvas id="c"></canvas>');

/** Draws a simple travel-themed scene and returns the encoded image as base64. */
const draw = (opts) => page.evaluate(({ width, height, hue, label, type, quality, noise }) => {
  const c = document.getElementById('c');
  c.width = width; c.height = height;
  const g = c.getContext('2d');
  const sky = g.createLinearGradient(0, 0, 0, height);
  sky.addColorStop(0, `hsl(${hue}, 70%, 78%)`);
  sky.addColorStop(1, `hsl(${(hue + 40) % 360}, 60%, 55%)`);
  g.fillStyle = sky; g.fillRect(0, 0, width, height);
  g.fillStyle = 'rgba(255, 236, 170, 0.9)';
  g.beginPath(); g.arc(width * 0.75, height * 0.3, Math.min(width, height) * 0.12, 0, Math.PI * 2); g.fill();
  g.fillStyle = `hsl(${(hue + 180) % 360}, 35%, 35%)`;
  g.beginPath(); g.moveTo(0, height); g.lineTo(width * 0.3, height * 0.45); g.lineTo(width * 0.6, height); g.fill();
  g.beginPath(); g.moveTo(width * 0.35, height); g.lineTo(width * 0.62, height * 0.55); g.lineTo(width * 0.9, height); g.fill();
  if (noise) {
    // Random pixels defeat compression so the JPEG exceeds the 5 MB upload limit.
    const data = g.getImageData(0, 0, width, height);
    for (let i = 0; i < data.data.length; i += 4) {
      data.data[i] = Math.random() * 255; data.data[i + 1] = Math.random() * 255; data.data[i + 2] = Math.random() * 255;
    }
    g.putImageData(data, 0, 0);
  }
  g.fillStyle = 'rgba(255,255,255,0.92)';
  g.font = `bold ${Math.round(height / 12)}px sans-serif`;
  g.fillText(label, width * 0.05, height * 0.15);
  return c.toDataURL(type, quality).split(',')[1];
}, { quality: 0.9, noise: false, ...opts });

const save = (name, base64) => writeFileSync(out + name, Buffer.from(base64, 'base64'));

save('valid.jpg', await draw({ width: 1200, height: 800, hue: 30, label: 'Valid JPG', type: 'image/jpeg' }));
save('valid.png', await draw({ width: 1000, height: 700, hue: 200, label: 'Valid PNG', type: 'image/png' }));
const scenes = ['Nile sunset', 'Karnak columns', 'Cairo skyline', 'Felucca ride', 'Valley of the Kings', 'Old Cairo market'];
for (const [i, label] of scenes.entries()) {
  save(`photo-${i + 1}.jpg`, await draw({ width: 1280, height: 853, hue: (i * 55) % 360, label, type: 'image/jpeg' }));
}
save('airline-logo.png', await draw({ width: 512, height: 512, hue: 330, label: 'AIR', type: 'image/png' }));
save('big.jpg', await draw({ width: 2600, height: 2600, hue: 10, label: 'Too big', type: 'image/jpeg', quality: 1, noise: true }));
await browser.close();

// A minimal one-page PDF: a document that image uploads must reject.
const objects = [
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 144] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
  null,
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
];
const text = 'BT /F1 18 Tf 24 70 Td (Not an image) Tj ET';
objects[3] = `<< /Length ${text.length} >>\nstream\n${text}\nendstream`;
let pdf = '%PDF-1.4\n';
const offsets = [];
objects.forEach((body, i) => { offsets.push(pdf.length); pdf += `${i + 1} 0 obj\n${body}\nendobj\n`; });
const xref = pdf.length;
pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')}`;
pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
writeFileSync(out + 'doc.pdf', pdf);

const big = statSync(out + 'big.jpg').size;
if (big <= 5 * 1024 * 1024) throw new Error(`big.jpg is only ${big} bytes; it must exceed 5 MB`);
console.log(`Test files written to ${out} (big.jpg ${(big / 1024 / 1024).toFixed(1)} MB)`);
