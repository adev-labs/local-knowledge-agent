import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitIntoSections } from '../src/rag/sections.js';
import { mergeSmallChunks, splitIntoChunks, splitWithModel, verbatimChunks } from '../src/rag/chunking.js';
import { slugify } from '../src/rag/text.js';

test('markdown headings become nested sections', () => {
  const sections = splitIntoSections('Intro line.\n\n# Returns\nThirty days.\n\n## Helmets\nSeal must be intact.\n\n# Delivery\nTwo days.');
  assert.deepEqual(
    sections.map((s) => [s.id, s.title, s.parentId]),
    [
      ['introduction', 'Introduction', null],
      ['returns', 'Returns', null],
      ['helmets', 'Helmets', 'returns'],
      ['delivery', 'Delivery', null],
    ],
  );
  assert.equal(sections[2].text, 'Seal must be intact.');
});

test('numbered and capitalised headings are detected in any script', () => {
  const sections = splitIntoSections('1. Allgemeine Bedingungen\nText eins.\n\n1.1 Größe\nText zwei.\n\nΓΕΝΙΚΟΙ ΟΡΟΙ\nΚείμενο τρία.');
  assert.deepEqual(
    sections.map((s) => [s.title, s.parentId]),
    [
      ['Allgemeine Bedingungen', null],
      ['Größe', sections[0].id],
      ['ΓΕΝΙΚΟΙ ΟΡΟΙ', null],
    ],
  );
  assert.equal(slugify('Größe'), 'große');
});

test('sentences and list items are not mistaken for headings', () => {
  const sections = splitIntoSections('1. Bring the receipt.\n2. Keep the box.\n- NOT A HEADING\nAll done.');
  assert.equal(sections.length, 1);
});

test('headings inside code fences are ignored and duplicate ids get a suffix', () => {
  const sections = splitIntoSections('# Setup\n```\n# not a heading\n```\n\n# Setup\nAgain.');
  assert.deepEqual(sections.map((s) => s.id), ['setup', 'setup_2']);
  assert.match(sections[0].text, /# not a heading/);
});

test('chunks respect the size limit and keep all text', () => {
  const paragraph = 'Sentence number one is here. '.repeat(30).trim();
  const text = Array.from({ length: 6 }, () => paragraph).join('\n\n');
  const chunks = splitIntoChunks(text, 1200);
  assert.ok(chunks.every((c) => c.length <= 1200));
  assert.equal(chunks.join(' ').replace(/\s+/g, ''), text.replace(/\s+/g, ''));
});

test('a single huge line is hard split', () => {
  const chunks = splitIntoChunks('x'.repeat(3000), 1200);
  assert.deepEqual(chunks.map((c) => c.length), [1200, 1200, 600]);
});

test('small chunks are merged with their neighbours', () => {
  assert.deepEqual(mergeSmallChunks(['a'.repeat(100), 'b'.repeat(100), 'c'.repeat(500)]), [
    `${'a'.repeat(100)}\n\n${'b'.repeat(100)}\n\n${'c'.repeat(500)}`,
  ]);
  assert.equal(mergeSmallChunks(['a'.repeat(1500), 'b'.repeat(1500)]).length, 2);
});

const SOURCE = 'Returns are accepted within 30 days.\n\nHelmets need an intact seal.\n\nDelivery takes two days.';

test('verbatim model output is accepted', () => {
  const reply = JSON.stringify({ chunks: ['Returns are accepted within 30 days.\n\nHelmets need an intact seal.', 'Delivery takes two days.'] });
  assert.equal(verbatimChunks(`\`\`\`json\n${reply}\n\`\`\``, SOURCE).length, 2);
});

test('rewritten, incomplete or invalid model output is rejected', () => {
  assert.equal(verbatimChunks(JSON.stringify({ chunks: ['Returns are accepted for a month.', 'Helmets need an intact seal.', 'Delivery takes two days.'] }), SOURCE), null);
  assert.equal(verbatimChunks(JSON.stringify({ chunks: ['Delivery takes two days.'] }), SOURCE), null);
  assert.equal(verbatimChunks('not json', SOURCE), null);
});

test('smart splitting falls back to the size-based splitter', async () => {
  const chunks = await splitWithModel(SOURCE, async () => '{"chunks": ["made up"]}');
  assert.deepEqual(chunks, [SOURCE]);
});

test('smart splitting stops on configuration errors', async () => {
  const error = Object.assign(new Error('bad key'), { code: 'AUTH' });
  await assert.rejects(splitWithModel(SOURCE, async () => { throw error; }), error);
});
