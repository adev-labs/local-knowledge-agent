import path from 'node:path';
import express from 'express';
import multer from 'multer';
import { ROOT } from './config.js';
import { ValidationError } from './settings.js';
import { AiError } from './ai/errors.js';
import { findOllama, startOllama } from './ai/ollama-process.js';
import { localOnly, securityHeaders } from './security.js';
import { documentsRouter } from './routes/documents.js';
import { settingsRouter } from './routes/settings.js';
import { chatRouter, widgetRouter } from './routes/chat.js';

const PUBLIC = path.join(ROOT, 'public');

function errorHandler(log) {
  return (err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err instanceof ValidationError) return res.status(400).json({ error: err.message });
    if (err instanceof AiError) return res.status(502).json({ error: err.message, code: err.code });
    if (err instanceof multer.MulterError) {
      const message = err.code === 'LIMIT_FILE_SIZE' ? 'Files are limited to 20 MB' : err.message;
      return res.status(413).json({ error: message });
    }
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'The request is too large' });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON' });
    log.error(err);
    res.status(500).json({ error: err.message });
  };
}

export function createApp({ db, settings, ai, index, ingestor, limiter, log = console, ollamaProcess = { find: findOllama, start: startOllama } }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback');

  const widgetHeaders = securityHeaders({ widget: true, frames: () => settings.get('widget_allowed_origins') });
  app.get('/widget.js', (req, res) => {
    res.set({ 'Cache-Control': 'no-cache', 'Access-Control-Allow-Origin': '*' });
    res.sendFile(path.join(PUBLIC, 'widget.js'));
  });
  app.use('/widget', widgetHeaders, express.static(path.join(PUBLIC, 'widget')));
  app.use('/api/widget', express.json({ limit: '64kb' }), widgetRouter({ db, ai, index, settings, limiter, log }));

  app.use(localOnly);
  app.use(securityHeaders());
  app.use(express.json({ limit: '2mb' }));

  const documents = documentsRouter({ db, settings, ingestor });
  app.use('/api', documents.router);
  app.use('/api', settingsRouter({ db, settings, ai, index, outdated: documents.outdated, ollamaProcess }));
  app.use('/api', chatRouter({ db, ai, index, settings }));
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
  app.use(express.static(path.join(PUBLIC, 'admin')));

  app.use(errorHandler(log));
  return app;
}
