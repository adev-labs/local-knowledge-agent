import fs from 'node:fs/promises';
import path from 'node:path';
import { ROOT } from '../config.js';
import { Router } from 'express';
import multer from 'multer';
import { ValidationError } from '../settings.js';
import { SUPPORTED_TYPES, extractText } from '../rag/extract.js';

export const MAX_FILE_SIZE = 20 * 1024 * 1024;

export function documentsRouter({ db, settings, ingestor }) {
  const router = Router();
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_FILE_SIZE, files: 20 },
    defParamCharset: 'utf8',
  });

  const outdated = () =>
    db.prepare("SELECT COUNT(*) AS n FROM documents WHERE status = 'ready' AND (embed_model IS NULL OR embed_model != ?)")
      .get(settings.embedModelKey()).n;

  router.get('/documents', (req, res) => {
    const current = settings.embedModelKey();
    const rows = db.prepare(`
      SELECT d.id, d.name, d.type, d.size, d.status, d.error, d.embed_model, d.created_at, COUNT(c.id) AS chunks
      FROM documents d LEFT JOIN chunks c ON c.document_id = d.id
      GROUP BY d.id ORDER BY d.id DESC
    `).all();
    res.json({
      documents: rows.map((d) => ({
        ...d,
        progress: ingestor.progress.get(d.id) ?? null,
        outdated: d.status === 'ready' && d.embed_model !== current,
      })),
      outdated: outdated(),
    });
  });

  router.post('/documents', upload.array('files'), async (req, res) => {
    const added = [];
    const failed = [];
    for (const file of req.files ?? []) {
      const name = path.basename(file.originalname).slice(0, 200);
      const type = path.extname(name).toLowerCase();
      try {
        if (!SUPPORTED_TYPES.includes(type)) throw new Error(`Unsupported file type. Supported: ${SUPPORTED_TYPES.join(', ')}`);
        const content = await extractText(file.buffer, type);
        added.push({ id: ingestor.add({ name, type, size: file.size, content }), name });
      } catch (err) {
        failed.push({ name, error: err.message });
      }
    }
    if (!added.length && !failed.length) throw new ValidationError('No files received');
    res.json({ added, failed });
  });

  router.post('/documents/text', (req, res) => {
    const content = typeof req.body?.content === 'string' ? req.body.content.replace(/\r\n?/g, '\n').trim() : '';
    if (!content) throw new ValidationError('The note is empty');
    let title = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 150) : '';
    if (!title) title = `Note: ${content.replace(/\s+/g, ' ').slice(0, 40)}${content.length > 40 ? '…' : ''}`;
    const id = ingestor.add({ name: title, type: '.txt', size: Buffer.byteLength(content), content });
    res.json({ added: [{ id, name: title }] });
  });

  router.post('/documents/example', async (req, res) => {
    const content = await fs.readFile(path.join(ROOT, 'examples', 'handbook.md'), 'utf8');
    const id = ingestor.add({ name: 'handbook.md', type: '.md', size: Buffer.byteLength(content), content: await extractText(Buffer.from(content), '.md') });
    res.json({ added: [{ id, name: 'handbook.md' }] });
  });

  router.post('/documents/reindex', (req, res) => {
    res.json({ queued: ingestor.reindexOutdated() });
  });

  router.post('/documents/:id/retry', (req, res) => {
    const id = Number(req.params.id);
    if (!ingestor.exists(id)) return res.status(404).json({ error: 'Document not found' });
    ingestor.enqueue(id, 'index');
    res.json({ ok: true });
  });

  router.get('/documents/:id/chunks', (req, res) => {
    const chunks = db
      .prepare('SELECT position, section_title AS section, text FROM chunks WHERE document_id = ? ORDER BY position')
      .all(Number(req.params.id));
    res.json({ chunks });
  });

  router.delete('/documents/:id', (req, res) => {
    if (!ingestor.remove(Number(req.params.id))) return res.status(404).json({ error: 'Document not found' });
    res.json({ ok: true });
  });

  return { router, outdated };
}
