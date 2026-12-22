import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractText } from '../src/rag/extract.js';

function makePdf(lines) {
  const stream = ['BT', '/F1 12 Tf', '72 720 Td', '14 TL', ...lines.map((l) => `(${l}) Tj T*`), 'ET'].join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let body = '%PDF-1.4\n';
  const offsets = objects.map((object, i) => {
    const offset = body.length;
    body += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  body += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

test('text is read from PDF files', async () => {
  const text = await extractText(makePdf(['Returns within 30 days.', 'Helmets need an intact seal.']), '.pdf');
  assert.match(text, /Returns within 30 days\./);
  assert.match(text, /Helmets need an intact seal\./);
});

test('HTML keeps headings and drops scripts and navigation', async () => {
  const html = '<html><body><nav>Menu</nav><h2>Delivery</h2><p>Two days.</p><script>alert(1)</script><ul><li>Free over $50</li></ul></body></html>';
  const text = await extractText(Buffer.from(html), '.html');
  assert.match(text, /^## Delivery\n\nTwo days\./);
  assert.match(text, /- Free over \$50/);
  assert.doesNotMatch(text, /Menu|alert/);
});

test('plain text is normalised', async () => {
  assert.equal(await extractText(Buffer.from('\uFEFFLine one\r\n\r\n\r\n\r\nLine two  \r\n'), '.txt'), 'Line one\n\nLine two');
});

test('UTF-16 text files are decoded', async () => {
  const le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Größe: 42', 'utf16le')]);
  const be = Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from('Größe: 42', 'utf16le').swap16()]);
  assert.equal(await extractText(le, '.txt'), 'Größe: 42');
  assert.equal(await extractText(be, '.txt'), 'Größe: 42');
});

test('empty and unsupported files are rejected', async () => {
  await assert.rejects(extractText(Buffer.from('  \n '), '.md'), /no text/);
  await assert.rejects(extractText(Buffer.from('x'), '.exe'), /Unsupported/);
  await assert.rejects(extractText(Buffer.from('not a pdf'), '.pdf'));
});
