import { blobToVector } from '../db.js';
import { slugify, words } from './text.js';

const SECTION_MATCH_BONUS = 0.5;
const HEADING_WORDS_BONUS = 0.25;
const PHRASE_BONUS = 0.1;
const MIN_SCORE = 0.25;
const CANDIDATES = 30;
const MAX_SECTIONS = 5;

export function cosine(a, b) {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

// Semantic similarity plus bonuses for questions that name a section or repeat its wording.
export function scoreChunk(chunk, query) {
  let score = cosine(query.vector, chunk.vector);
  if (query.slug === chunk.sectionId || query.slug === chunk.parentSectionId) score += SECTION_MATCH_BONUS;
  if (query.words.length) {
    const heading = `${chunk.sectionTitle} ${chunk.sectionId}`.toLowerCase();
    const hits = query.words.filter((w) => heading.includes(w)).length;
    score += (hits / query.words.length) * HEADING_WORDS_BONUS;
  }
  if (query.phrase.length > 3 && chunk.text.toLowerCase().includes(query.phrase)) score += PHRASE_BONUS;
  return score;
}

// Takes chunks round-robin from the best sections, then restores document order inside each section.
export function selectChunks(scored, topK) {
  const sections = new Map();
  const candidates = scored.filter((chunk) => chunk.score > MIN_SCORE).sort((a, b) => b.score - a.score);
  for (const chunk of candidates.slice(0, CANDIDATES)) {
    const key = `${chunk.documentId}:${chunk.sectionId}`;
    if (!sections.has(key)) sections.set(key, { chunks: [] });
    sections.get(key).chunks.push(chunk);
  }
  const ranked = [...sections.values()].slice(0, MAX_SECTIONS);
  const picked = ranked.map(() => []);
  for (let round = 0, total = 0; total < topK; round++) {
    let added = false;
    ranked.forEach((section, i) => {
      if (total < topK && round < section.chunks.length) {
        picked[i].push(section.chunks[round]);
        total++;
        added = true;
      }
    });
    if (!added) break;
  }
  return picked.flatMap((chunks) => chunks.sort((a, b) => a.position - b.position));
}

export function formatContext(sources) {
  if (!sources.length) return 'No relevant information was found.';
  const groups = new Map();
  for (const s of sources) {
    const key = `${s.documentId}:${s.sectionId}`;
    if (!groups.has(key)) groups.set(key, { title: s.sectionTitle, document: s.documentName, texts: [] });
    groups.get(key).texts.push(s.text);
  }
  return [...groups.values()]
    .map((g) => `=== ${g.title} (${g.document}) ===\n${g.texts.join('\n\n')}`)
    .join('\n\n---\n\n');
}

export class VectorIndex {
  constructor(db, ai) {
    this.db = db;
    this.ai = ai;
    this.cache = null;
  }

  invalidate() {
    this.cache = null;
  }

  load(model) {
    if (this.cache?.model === model) return this.cache.chunks;
    const rows = this.db.prepare(`
      SELECT c.document_id, c.position, c.section_id, c.section_title, c.parent_section_id, c.text, c.vector, d.name
      FROM chunks c JOIN documents d ON d.id = c.document_id
      WHERE d.status = 'ready' AND d.embed_model = ? AND c.vector IS NOT NULL
    `).all(model);
    const chunks = rows.map((r) => ({
      documentId: r.document_id,
      documentName: r.name,
      position: r.position,
      sectionId: r.section_id,
      sectionTitle: r.section_title,
      parentSectionId: r.parent_section_id,
      text: r.text,
      vector: blobToVector(r.vector),
    }));
    this.cache = { model, chunks };
    return chunks;
  }

  async search(question, { topK = 6, signal } = {}) {
    const chunks = this.load(this.ai.embedModelKey());
    if (!chunks.length) return [];
    const [vector] = await this.ai.embed([question], { kind: 'query', signal });
    const query = { vector, slug: slugify(question), words: words(question), phrase: question.toLowerCase().trim() };
    const scored = chunks.map((chunk) => ({ ...chunk, score: scoreChunk(chunk, query) }));
    return selectChunks(scored, topK);
  }
}
