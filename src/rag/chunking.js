import { squash } from './text.js';

export const CHUNK_SIZE = 1200;
const LLM_BLOCK = 8000;
const SENTENCE_END = /(?<=[.!?\u3002\uff01\uff1f])\s+/u;

function hardSplit(text, size) {
  const parts = [];
  for (let i = 0; i < text.length; i += size) parts.push(text.slice(i, i + size));
  return parts;
}

function pieces(paragraph, size) {
  if (paragraph.length <= size) return [paragraph];
  return paragraph
    .split('\n')
    .flatMap((line) => (line.length <= size ? [line] : line.split(SENTENCE_END)))
    .flatMap((part) => (part.length > size ? hardSplit(part, size) : [part]))
    .filter((part) => part.trim());
}

export function splitIntoChunks(text, size = CHUNK_SIZE) {
  const chunks = [];
  let current = '';
  for (const paragraph of (text ?? '').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)) {
    const glue = paragraph.length > size ? '\n' : '\n\n';
    for (const piece of pieces(paragraph, size)) {
      const candidate = current ? `${current}${glue}${piece}` : piece;
      if (candidate.length > size && current) {
        chunks.push(current);
        current = piece;
      } else {
        current = candidate;
      }
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

export function mergeSmallChunks(chunks, min = 300, max = 2000) {
  const merged = [];
  for (const chunk of chunks) {
    const last = merged.at(-1);
    if (last !== undefined && (last.length < min || chunk.length < min) && last.length + chunk.length + 2 <= max) {
      merged[merged.length - 1] = `${last}\n\n${chunk}`;
    } else {
      merged.push(chunk);
    }
  }
  return merged;
}

function blocks(text) {
  const out = [];
  let current = '';
  for (const paragraph of text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)) {
    if (current && current.length + paragraph.length + 2 > LLM_BLOCK) {
      out.push(current);
      current = paragraph;
    } else {
      current = current ? `${current}\n\n${paragraph}` : paragraph;
    }
  }
  if (current) out.push(current);
  return out.flatMap((b) => (b.length > LLM_BLOCK ? splitIntoChunks(b, LLM_BLOCK) : [b]));
}

const CHUNKER_PROMPT = `You prepare text for a retrieval system. Split the text you receive into self-contained segments.

Each segment must:
1. Cover one complete topic: keep a rule together with its conditions and exceptions.
2. Be between 400 and 2000 characters, unless the whole text is shorter.
3. Never break a list, a table or closely related paragraphs.
4. Be copied verbatim from the text: do not rephrase, shorten or add anything.

Reply with JSON only: {"chunks": ["first segment", "second segment"]}`;

// The model must return exact copies of the source; anything else falls back to the size-based splitter.
export function verbatimChunks(reply, source) {
  let parsed;
  try {
    parsed = JSON.parse(reply.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''));
  } catch {
    return null;
  }
  const chunks = Array.isArray(parsed?.chunks) ? parsed.chunks.filter((c) => typeof c === 'string' && c.trim()) : [];
  if (!chunks.length || chunks.length > 40) return null;
  const haystack = squash(source);
  const covered = chunks.reduce((sum, c) => sum + squash(c).length, 0);
  if (chunks.some((c) => !haystack.includes(squash(c))) || covered < haystack.length * 0.9) return null;
  return chunks.map((c) => c.trim());
}

export async function splitWithModel(text, complete) {
  const raw = [];
  for (const block of blocks(text)) {
    let chunks = null;
    try {
      chunks = verbatimChunks(await complete(CHUNKER_PROMPT, block), block);
    } catch (err) {
      if (err.code === 'AUTH' || err.code === 'NO_MODEL' || err.code === 'OFFLINE') throw err;
    }
    raw.push(...(chunks ?? splitIntoChunks(block)));
  }
  return mergeSmallChunks(raw.flatMap((c) => (c.length > 2000 ? splitIntoChunks(c) : [c])));
}
