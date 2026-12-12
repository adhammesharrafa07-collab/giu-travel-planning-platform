// Generates the evaluation upload fixtures listed in the Seed List row IMG.
// Output: <repo>/evaluation/test-files. Usage: npm run eval:files
// Uses sharp so fixture generation does not depend on a locally installed browser.
import { randomFillSync } from 'node:crypto';
import { mkdirSync, writeFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const out = fileURLToPath(new URL('../../evaluation/test-files/', import.meta.url));
mkdirSync(out, { recursive: true });

/** Draw a simple travel landscape as SVG, then encode it as a real image. */
function scene(label, hue, width, height) {
  const other = (hue + 45) % 360;
  const escaped = label.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="hsl(${hue} 70% 78%)"/><stop offset="1" stop-color="hsl(${other} 60% 55%)"/></linearGradient></defs>
    <rect width="100%" height="100%" fill="url(#sky)"/><circle cx="${width * .75}" cy="${height * .3}" r="${Math.min(width,height) * .12}" fill="#ffeca8"/>
    <path d="M0 ${height} L${width * .3} ${height * .45} L${width * .6} ${height}Z" fill="hsl(${(hue + 180) % 360} 35% 35%)"/>
    <path d="M${width * .35} ${height} L${width * .62} ${height * .55} L${width * .9} ${height}Z" fill="hsl(${(hue + 200) % 360} 38% 30%)"/>
    <text x="${width * .05}" y="${height * .15}" fill="white" font-family="Arial,sans-serif" font-size="${Math.round(height / 12)}" font-weight="bold">${escaped}</text>
  </svg>`;
}

async function saveScene(name, label, hue, width, height, format) {
  const pipeline = sharp(Buffer.from(scene(label, hue, width, height)));
  const data = format === 'png'
    ? await pipeline.png().toBuffer()
    : await pipeline.jpeg({ quality: 90 }).toBuffer();
  writeFileSync(out + name, data);
}

await saveScene('valid.jpg', 'Valid JPG', 30, 1200, 800, 'jpeg');
await saveScene('valid.png', 'Valid PNG', 200, 1000, 700, 'png');
const photos = ['Nile sunset', 'Karnak columns', 'Cairo skyline', 'Felucca ride', 'Valley of the Kings', 'Old Cairo market'];
for (const [i, label] of photos.entries()) await saveScene(`photo-${i + 1}.jpg`, label, (i * 55) % 360, 1280, 853, 'jpeg');
await saveScene('airline-logo.png', 'AIR', 330, 512, 512, 'png');

// Random RGB pixels defeat compression, keeping this file safely over the 5 MB upload limit.
const width = 3000;
const height = 3000;
const pixels = randomFillSync(Buffer.alloc(width * height * 3));
const big = await sharp(pixels, { raw: { width, height, channels: 3 } }).jpeg({ quality: 100, chromaSubsampling: '4:4:4' }).toBuffer();
writeFileSync(out + 'big.jpg', big);
if (statSync(out + 'big.jpg').size <= 5 * 1024 * 1024) throw new Error('big.jpg must exceed 5 MB');

// A minimal one-page PDF: a document that image uploads must reject.
const objects = [
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 144] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
  null,
  '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
];
const pdfText = 'BT /F1 18 Tf 24 70 Td (Not an image) Tj ET';
objects[3] = `<< /Length ${pdfText.length} >>\nstream\n${pdfText}\nendstream`;
let pdf = '%PDF-1.4\n';
const offsets = [];
objects.forEach((body, i) => { offsets.push(pdf.length); pdf += `${i + 1} 0 obj\n${body}\nendobj\n`; });
const xref = pdf.length;
pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')}`;
pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
writeFileSync(out + 'doc.pdf', pdf);

console.log(`Test files written to ${out} (big.jpg ${(big.length / 1024 / 1024).toFixed(1)} MB)`);
