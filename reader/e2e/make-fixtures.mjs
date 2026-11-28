// Builds the test documents (all fictional text): TXT, Markdown, DOCX and a 120-page PDF.
import { fileURLToPath } from 'node:url';
import { writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
mkdirSync(dir, { recursive: true });

writeFileSync(path.join(dir, 'sample.txt'), `THE LIGHTHOUSE

The keeper climbed the stairs at dusk. He counted every step. There were one hundred and twelve.

At the top, Dr. Ames waited with a lamp. "You are late," she said. He smiled and lit the wick.

CHAPTER TWO

The storm came in from the west. Waves broke over the rocks below. The light held steady all night.
`);

writeFileSync(path.join(dir, 'sample.md'), `# Field Notes

Some opening words for the notes. This is the second sentence.

## Section One

- Pack the blue bag
- Check the map twice

The trail starts at the old mill. It climbs for three miles.

## Section Two

The view from the top is wide. You can see the sea on a clear day.
`);

// Minimal valid .docx (Office Open XML) with a heading and two paragraphs.
const docxDir = path.join(dir, 'docx-src');
mkdirSync(path.join(docxDir, '_rels'), { recursive: true });
mkdirSync(path.join(docxDir, 'word', '_rels'), { recursive: true });
writeFileSync(path.join(docxDir, '[Content_Types].xml'), `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
writeFileSync(path.join(docxDir, '_rels', '.rels'), `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
writeFileSync(path.join(docxDir, 'word', '_rels', 'document.xml.rels'), `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`);
const p = (t, style) => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}<w:r><w:t xml:space="preserve">${t}</w:t></w:r></w:p>`;
writeFileSync(path.join(docxDir, 'word', 'document.xml'), `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${p('Quarterly Plan', 'Heading1')}${p('We will open two new routes this spring. Each route needs a driver.')}${p('Budget', 'Heading2')}${p('The budget stays flat. Fuel costs are the main risk.')}</w:body></w:document>`);
execFileSync('python3', ['-I', '-c', `
import zipfile, os, sys
src, out = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    for root, _, files in os.walk(src):
        for f in files:
            full = os.path.join(root, f)
            z.write(full, os.path.relpath(full, src))
`, docxDir, path.join(dir, 'sample.docx')]);

// 120-page PDF: a chapter heading every 10 pages, body text on every page, a page number at the bottom.
const objs = [];
const add = (s) => { objs.push(s); return objs.length; };
const catalog = add(null), pages = add(null), font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
const pageIds = [];
const esc = (s) => s.replace(/[()\\]/g, (c) => '\\' + c);
for (let n = 1; n <= 120; n++) {
  const lines = [];
  let y = 720;
  if (n % 10 === 1) { lines.push(`BT /F1 22 Tf 72 ${y} Td (${esc(`Chapter ${Math.ceil(n / 10)}`)}) Tj ET`); y -= 40; }
  for (let k = 0; k < 3; k++) {
    for (const t of [`This is page ${n}, paragraph ${k + 1}. The quick brown fox jumps over the lazy dog.`, `Every page has words so the reader can find them. Page ${n} ends here.`]) {
      lines.push(`BT /F1 11 Tf 72 ${y} Td (${esc(t)}) Tj ET`); y -= 15;
    }
    y -= 14;
  }
  lines.push(`BT /F1 9 Tf 300 40 Td (${n}) Tj ET`);
  const stream = lines.join('\n');
  const content = add(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
  pageIds.push(add(`<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${content} 0 R >>`));
}
objs[catalog - 1] = `<< /Type /Catalog /Pages ${pages} 0 R >>`;
objs[pages - 1] = `<< /Type /Pages /Kids [${pageIds.map((i) => `${i} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;
let pdf = '%PDF-1.4\n';
const offsets = [];
objs.forEach((o, i) => { offsets.push(Buffer.byteLength(pdf)); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
const xref = Buffer.byteLength(pdf);
pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
writeFileSync(path.join(dir, 'big.pdf'), pdf);

// 6 pages displayed in landscape (/Rotate 90) with text drawn rotated so it reads upright on screen.
// Display (x, y-up) maps to user space as x_user = 612 - y_display, y_user = x_display.
{
  const objs = [];
  const add = (s) => { objs.push(s); return objs.length; };
  const catalog = add(null), pages = add(null), font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const kids = [];
  const at = (size, dx, dy, t) => `BT /F1 ${size} Tf 0 1 -1 0 ${612 - dy} ${dx} Tm (${esc(t)}) Tj ET`;
  for (let n = 1; n <= 6; n++) {
    const lines = [
      at(9, 72, 590, 'Landscape Field Manual'),          // running header, top margin
      at(11, 72, 500, `Rotated page ${n} begins here.`),
      at(11, 72, 485, `It keeps reading in order on page ${n}.`),
      at(11, 72, 300, 'Keep this warning on every page.'), // repeated body text, mid-page
      at(9, 380, 20, `Page ${n}`),                         // footer, bottom margin
    ].join('\n');
    const content = add(`<< /Length ${Buffer.byteLength(lines)} >>\nstream\n${lines}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 612 792] /Rotate 90 /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${content} 0 R >>`));
  }
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pages} 0 R >>`;
  objs[pages - 1] = `<< /Type /Pages /Kids [${kids.map((i) => `${i} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  let out = '%PDF-1.4\n';
  const offs = [];
  objs.forEach((o, i) => { offs.push(Buffer.byteLength(out)); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = Buffer.byteLength(out);
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  writeFileSync(path.join(dir, 'rotated.pdf'), out);
}

// Fake microphone input: 1 s of tone (counts as speech), then 2.5 s of silence, looped by Chrome.
const rate = 16000, secs = 3.5, n = rate * secs, buf = Buffer.alloc(44 + n * 2);
buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVE', 8); buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
for (let i = 0; i < n; i++) buf.writeInt16LE(i < rate ? Math.round(Math.sin((2 * Math.PI * 300 * i) / rate) * 12000) : 0, 44 + i * 2);
writeFileSync(path.join(dir, 'speech.wav'), buf);
import { rmSync } from 'node:fs';
rmSync(docxDir, { recursive: true, force: true });
console.log('fixtures written to', dir);
