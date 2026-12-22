import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cosine, formatContext, scoreChunk, selectChunks } from '../src/rag/search.js';

const query = (extra = {}) => ({ vector: [1, 0], slug: 'q', words: [], phrase: '', ...extra });
const chunk = (extra = {}) => ({ vector: [1, 0], sectionId: 's', sectionTitle: 'S', parentSectionId: null, text: '', ...extra });

test('cosine similarity', () => {
  assert.equal(cosine([1, 0], [1, 0]), 1);
  assert.equal(cosine([1, 0], [0, 1]), 0);
  assert.equal(cosine([0, 0], [1, 0]), 0);
});

test('section names and wording in the question raise the score', () => {
  const base = scoreChunk(chunk(), query());
  assert.equal(base, 1);
  assert.equal(scoreChunk(chunk({ sectionId: 'returns' }), query({ slug: 'returns' })), 1.5);
  assert.equal(scoreChunk(chunk({ parentSectionId: 'returns' }), query({ slug: 'returns' })), 1.5);
  assert.equal(scoreChunk(chunk({ sectionTitle: 'Helmet returns' }), query({ words: ['helmet', 'price'] })), 1.125);
  assert.equal(scoreChunk(chunk({ text: 'The seal must be intact.' }), query({ phrase: 'seal must' })), 1.1);
});

test('selection mixes sections, keeps document order and drops weak matches', () => {
  const scored = [
    { documentId: 1, sectionId: 'a', position: 2, score: 0.9 },
    { documentId: 1, sectionId: 'a', position: 1, score: 0.8 },
    { documentId: 1, sectionId: 'a', position: 3, score: 0.7 },
    { documentId: 1, sectionId: 'b', position: 5, score: 0.6 },
    { documentId: 2, sectionId: 'a', position: 0, score: 0.1 },
  ];
  const picked = selectChunks(scored, 3);
  assert.deepEqual(picked.map((c) => `${c.sectionId}${c.position}`), ['a1', 'a2', 'b5']);
});

test('context groups passages by section', () => {
  const context = formatContext([
    { documentId: 1, sectionId: 'a', sectionTitle: 'Returns', documentName: 'faq.md', text: 'One.' },
    { documentId: 1, sectionId: 'a', sectionTitle: 'Returns', documentName: 'faq.md', text: 'Two.' },
  ]);
  assert.equal(context, '=== Returns (faq.md) ===\nOne.\n\nTwo.');
  assert.equal(formatContext([]), 'No relevant information was found.');
});
