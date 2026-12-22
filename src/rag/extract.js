import * as cheerio from 'cheerio';
import mammoth from 'mammoth';

export const SUPPORTED_TYPES = ['.pdf', '.docx', '.html', '.htm', '.txt', '.md'];

function decode(buffer) {
  if (buffer[0] === 0xff && buffer[1] === 0xfe) return buffer.subarray(2).toString('utf16le');
  if (buffer[0] === 0xfe && buffer[1] === 0xff) return Buffer.from(buffer.subarray(2, buffer.length - (buffer.length % 2))).swap16().toString('utf16le');
  return buffer.toString('utf8');
}

function normalize(text) {
  return text
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function htmlToText(html) {
  const $ = cheerio.load(html);
  $('script, style, noscript, iframe, svg, nav, header, footer').remove();
  $('h1, h2, h3, h4, h5, h6').each((_, el) => {
    const level = Number(el.tagName.slice(1));
    $(el).replaceWith(`\n\n${'#'.repeat(level)} ${$(el).text().trim()}\n\n`);
  });
  $('br').replaceWith('\n');
  $('li').each((_, el) => {
    $(el).prepend('- ').append('\n');
  });
  $('p, div, tr, table, section, article, blockquote, pre').append('\n\n');
  $('td, th').append(' | ');
  return $('body').length ? $('body').text() : $.root().text();
}

// A vertical gap well above the line height starts a new paragraph, which the chunker relies on.
function pageText(items) {
  let text = '';
  let lastY = null;
  let lineHeight = 0;
  for (const item of items) {
    if (item.str === undefined) continue;
    const y = item.transform[5];
    if (lastY !== null && item.str && text.endsWith('\n') && lineHeight && lastY - y > lineHeight * 1.8) text += '\n';
    text += item.str + (item.hasEOL ? '\n' : '');
    if (item.str) {
      if (lastY !== null && lastY - y > 0 && (!lineHeight || lastY - y < lineHeight)) lineHeight = lastY - y;
      lastY = y;
    }
  }
  return text;
}

async function pdfToText(buffer) {
  // pdf.js creates a DOMMatrix on load; text extraction never renders, so a stub is enough where no canvas package is available.
  globalThis.DOMMatrix ??= class DOMMatrix {};
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const pdf = await getDocument({ data: new Uint8Array(buffer), isEvalSupported: false, verbosity: 0 }).promise;
  try {
    const pages = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const { items } = await page.getTextContent();
      pages.push(pageText(items));
      page.cleanup();
    }
    return pages.join('\n\n');
  } finally {
    await pdf.destroy();
  }
}

export async function extractText(buffer, type) {
  let text;
  switch (type) {
    case '.pdf':
      text = await pdfToText(buffer);
      break;
    case '.docx':
      text = (await mammoth.extractRawText({ buffer })).value;
      break;
    case '.html':
    case '.htm':
      text = htmlToText(decode(buffer));
      break;
    case '.txt':
    case '.md':
      text = decode(buffer);
      break;
    default:
      throw new Error(`Unsupported file type: ${type || 'unknown'}. Supported: ${SUPPORTED_TYPES.join(', ')}`);
  }
  text = normalize(text);
  if (!text) throw new Error('The file contains no text. Scanned PDFs need OCR first.');
  return text;
}
