import { complete } from '../ai/index.js';
import { transaction, vectorToBlob } from '../db.js';
import { splitIntoSections } from './sections.js';
import { splitIntoChunks, splitWithModel } from './chunking.js';

const EMBED_STEP = 32;

export function embeddingText(documentName, sectionTitle, text) {
  return `${documentName} / ${sectionTitle}\n${text}`;
}

// Processes documents one at a time: split, embed, store. Progress is kept in memory for the UI.
export class Ingestor {
  constructor({ db, ai, settings, index, log = console }) {
    this.db = db;
    this.ai = ai;
    this.settings = settings;
    this.index = index;
    this.log = log;
    this.queue = [];
    this.progress = new Map();
    this.running = null;
  }

  add({ name, type, size, content }) {
    const { lastInsertRowid } = this.db
      .prepare("INSERT INTO documents (name, type, size, content, status) VALUES (?, ?, ?, ?, 'queued')")
      .run(name, type, size, content);
    const id = Number(lastInsertRowid);
    this.enqueue(id, 'index');
    return id;
  }

  enqueue(id, job) {
    if (this.queue.some((item) => item.id === id)) return;
    this.queue.push({ id, job });
    this.db.prepare("UPDATE documents SET status = 'queued', error = NULL WHERE id = ?").run(id);
    this.progress.set(id, 'Waiting');
    this.running ??= this.drain().finally(() => {
      this.running = null;
    });
  }

  resume() {
    const rows = this.db.prepare("SELECT id FROM documents WHERE status IN ('queued', 'processing') ORDER BY id").all();
    for (const row of rows) this.enqueue(row.id, 'index');
  }

  reindexOutdated() {
    const rows = this.db
      .prepare("SELECT id FROM documents WHERE status = 'ready' AND (embed_model IS NULL OR embed_model != ?) ORDER BY id")
      .all(this.settings.embedModelKey());
    for (const row of rows) this.enqueue(row.id, 'embed');
    return rows.length;
  }

  remove(id) {
    this.queue = this.queue.filter((item) => item.id !== id);
    this.progress.delete(id);
    const { changes } = this.db.prepare('DELETE FROM documents WHERE id = ?').run(id);
    this.index.invalidate();
    return changes > 0;
  }

  async idle() {
    while (this.running) await this.running;
  }

  async drain() {
    while (this.queue.length) {
      const { id, job } = this.queue.shift();
      try {
        if (job === 'embed') await this.embedExisting(id);
        else await this.indexDocument(id);
      } catch (err) {
        this.log.error(`Document ${id}: ${err.message}`);
        this.db.prepare("UPDATE documents SET status = 'failed', error = ? WHERE id = ?").run(err.message, id);
      } finally {
        this.progress.delete(id);
        this.index.invalidate();
      }
    }
  }

  exists(id) {
    return Boolean(this.db.prepare('SELECT 1 FROM documents WHERE id = ?').get(id));
  }

  async chunk(id, content) {
    const useModel = this.settings.get('chunking') === 'smart';
    const sections = splitIntoSections(content);
    const chunks = [];
    for (const [i, section] of sections.entries()) {
      if (useModel) this.progress.set(id, `Splitting section ${i + 1} of ${sections.length}`);
      const texts = useModel
        ? await splitWithModel(section.text, (system, text) =>
            complete(this.ai, { system, messages: [{ role: 'user', content: text }], temperature: 0.1, json: true }))
        : splitIntoChunks(section.text);
      for (const text of texts) chunks.push({ ...section, text });
    }
    return chunks;
  }

  async embedAll(id, name, chunks) {
    const vectors = [];
    for (let i = 0; i < chunks.length; i += EMBED_STEP) {
      if (!this.exists(id)) return null;
      this.progress.set(id, `Embedding ${Math.min(i + EMBED_STEP, chunks.length)} of ${chunks.length}`);
      const batch = chunks.slice(i, i + EMBED_STEP).map((c) => embeddingText(name, c.title ?? c.section_title, c.text));
      vectors.push(...(await this.ai.embed(batch)));
    }
    return vectors;
  }

  async indexDocument(id) {
    const doc = this.db.prepare('SELECT name, content FROM documents WHERE id = ?').get(id);
    if (!doc) return;
    this.db.prepare("UPDATE documents SET status = 'processing' WHERE id = ?").run(id);
    this.progress.set(id, 'Splitting');
    const model = this.settings.embedModelKey();
    const chunks = await this.chunk(id, doc.content);
    if (!chunks.length) throw new Error('No text left after splitting.');
    const vectors = await this.embedAll(id, doc.name, chunks);
    if (!vectors) return;
    const insert = this.db.prepare(`
      INSERT INTO chunks (document_id, position, section_id, section_title, parent_section_id, text, vector)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    transaction(this.db, () => {
      this.db.prepare('DELETE FROM chunks WHERE document_id = ?').run(id);
      chunks.forEach((c, i) => insert.run(id, i, c.id, c.title, c.parentId, c.text, vectorToBlob(vectors[i])));
      this.db.prepare("UPDATE documents SET status = 'ready', error = NULL, embed_model = ? WHERE id = ?").run(model, id);
    });
    this.log.info(`Indexed "${doc.name}": ${chunks.length} chunks`);
  }

  async embedExisting(id) {
    const doc = this.db.prepare('SELECT name FROM documents WHERE id = ?').get(id);
    if (!doc) return;
    const chunks = this.db.prepare('SELECT id, section_title, text FROM chunks WHERE document_id = ? ORDER BY position').all(id);
    if (!chunks.length) return this.indexDocument(id);
    this.db.prepare("UPDATE documents SET status = 'processing' WHERE id = ?").run(id);
    const model = this.settings.embedModelKey();
    const vectors = await this.embedAll(id, doc.name, chunks);
    if (!vectors) return;
    const update = this.db.prepare('UPDATE chunks SET vector = ? WHERE id = ?');
    transaction(this.db, () => {
      chunks.forEach((c, i) => update.run(vectorToBlob(vectors[i]), c.id));
      this.db.prepare("UPDATE documents SET status = 'ready', error = NULL, embed_model = ? WHERE id = ?").run(model, id);
    });
    this.log.info(`Re-embedded "${doc.name}": ${chunks.length} chunks`);
  }
}
