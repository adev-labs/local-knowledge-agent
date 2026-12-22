import crypto from 'node:crypto';
import { Router } from 'express';
import { MAX_MESSAGE, answer, cleanHistory, openStream } from '../chat.js';
import { RateLimiter } from '../security.js';

function readMessage(body) {
  const message = typeof body?.message === 'string' ? body.message.trim() : '';
  if (!message) return { error: 'The message is empty' };
  if (message.length > MAX_MESSAGE) return { error: `Messages are limited to ${MAX_MESSAGE} characters` };
  return { message, history: cleanHistory(body.history) };
}

const VISITOR_ERROR = 'The assistant is unavailable right now. Please try again later.';

async function stream(req, res, run, log) {
  const out = openStream(req, res);
  try {
    await run(out);
    out.emit({ type: 'done' });
  } catch (err) {
    if (out.signal.aborted) return;
    if (log) {
      log.error(`Widget answer failed: ${err.message}`);
      out.emit({ type: 'error', code: 'UNAVAILABLE', message: VISITOR_ERROR });
    } else {
      out.emit({ type: 'error', code: err.code ?? 'ERROR', message: err.message });
    }
  } finally {
    out.end();
  }
}

export function chatRouter({ db, ai, index, settings }) {
  const router = Router();

  router.post('/chat', async (req, res) => {
    const input = readMessage(req.body);
    if (input.error) return res.status(400).json({ error: input.error });
    const mode = req.body.mode === 'free' ? 'free' : 'knowledge';
    await stream(req, res, (out) => answer({ ai, index, settings, ...input, mode, signal: out.signal, emit: out.emit, showSources: true }));
  });

  router.get('/logs', (req, res) => {
    const logs = db.prepare('SELECT id, session_id, message, response, sources, created_at FROM chat_logs ORDER BY id DESC LIMIT 1000').all();
    res.json({ logs: logs.map((l) => ({ ...l, sources: JSON.parse(l.sources) })) });
  });

  router.delete('/logs', (req, res) => {
    db.prepare('DELETE FROM chat_logs').run();
    res.json({ ok: true });
  });

  return router;
}

export function widgetRouter({ db, ai, index, settings, limiter = new RateLimiter({ limit: 20, windowMs: 60000 }), log = console }) {
  const router = Router();

  router.get('/config', (req, res) => {
    res.set('Access-Control-Allow-Origin', '*');
    res.json({
      title: settings.get('widget_title'),
      greeting: settings.get('widget_greeting'),
      color: settings.get('widget_color'),
      textColor: settings.get('widget_text_color'),
      position: settings.get('widget_position'),
      suggestions: settings.get('widget_suggestions').split('\n').filter(Boolean),
    });
  });

  router.post('/chat', async (req, res) => {
    if (!limiter.allow(req.ip)) return res.status(429).json({ error: 'Too many messages. Please wait a minute.' });
    const input = readMessage(req.body);
    if (input.error) return res.status(400).json({ error: input.error });
    const session = typeof req.body.session === 'string' && /^[\w-]{8,64}$/.test(req.body.session) ? req.body.session : crypto.randomUUID();
    await stream(req, res, async (out) => {
      const { text, sources } = await answer({ ai, index, settings, ...input, signal: out.signal, emit: out.emit });
      const logged = sources.map((s) => ({ document: s.documentName, section: s.sectionTitle, score: Number(s.score.toFixed(3)) }));
      db.prepare('INSERT INTO chat_logs (session_id, message, response, sources) VALUES (?, ?, ?, ?)')
        .run(session, input.message, text, JSON.stringify(logged));
      out.emit({ type: 'session', session });
    }, log);
  });

  return router;
}
