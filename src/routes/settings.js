import { Router } from 'express';
import { DEFAULT_PROMPT, ValidationError, maskKey } from '../settings.js';
import { SUGGESTED_MODELS, isValidModelName } from '../ai/ollama.js';
import { isLocalUrl } from '../ai/ollama-process.js';
import { createGemini } from '../ai/gemini.js';

function sameModel(a, b) {
  return a.replace(/:latest$/, '') === b.replace(/:latest$/, '');
}

export function settingsRouter({ db, settings, ai, index, outdated, ollamaProcess }) {
  const router = Router();
  const pulls = new Map();

  const view = () => ({ settings: settings.publicView(), defaults: { system_prompt: DEFAULT_PROMPT }, outdated: outdated() });

  router.get('/settings', (req, res) => res.json(view()));

  router.put('/settings', (req, res) => {
    const before = settings.embedModelKey();
    settings.update(req.body);
    if (settings.embedModelKey() !== before) index.invalidate();
    res.json(view());
  });

  // Tells whether each model can work right now, so the panel can point at the missing step.
  async function readiness({ provider, model }, purpose, ollamaModels) {
    const state = { provider, model, ok: false, problem: null };
    if (!model) state.problem = `Choose ${purpose} model in Settings.`;
    else if (provider === 'gemini' && !settings.get('gemini_key')) state.problem = 'Add a Gemini API key in Settings.';
    else if (provider === 'ollama' && !(await ollamaModels)) state.problem = 'Ollama is not running.';
    else if (provider === 'ollama' && !(await ollamaModels).some((m) => sameModel(m.name, model))) state.problem = `${model} is not installed in Ollama.`;
    else state.ok = true;
    return state;
  }

  router.get('/status', async (req, res) => {
    const chat = settings.chatModel();
    const embed = settings.embedModel();
    const ollamaModels = chat.provider === 'ollama' || embed.provider === 'ollama' ? ai.ollama.listModels().catch(() => null) : Promise.resolve([]);
    const counts = db.prepare('SELECT status, COUNT(*) AS n FROM documents GROUP BY status').all();
    res.json({
      chat: await readiness(chat, 'an answer', ollamaModels),
      embed: await readiness(embed, 'a search', ollamaModels),
      documents: Object.fromEntries(counts.map((c) => [c.status, c.n])),
      outdated: outdated(),
    });
  });

  router.get('/gemini/models', async (req, res) => {
    res.json(await ai.gemini.listModels());
  });

  router.post('/gemini/check', async (req, res) => {
    const typed = typeof req.body?.key === 'string' ? req.body.key.trim() : '';
    const key = typed && typed !== maskKey(settings.values.gemini_key) ? typed : settings.get('gemini_key');
    const { chat, embed } = await createGemini(() => key).listModels();
    res.json({ chat: chat.length, embed: embed.length });
  });

  router.get('/ollama', async (req, res) => {
    const url = settings.get('ollama_url');
    let version = null;
    let models = [];
    try {
      version = await ai.ollama.version();
      models = await ai.ollama.listModels();
    } catch {
      version = null;
    }
    const installed = new Set(models.map((m) => m.name.replace(/:latest$/, '')));
    res.json({
      url,
      reachable: version !== null,
      version,
      local: isLocalUrl(url),
      binary: Boolean(ollamaProcess.find()),
      models,
      suggested: SUGGESTED_MODELS.map((m) => ({ ...m, installed: installed.has(m.name.replace(/:latest$/, '')) })),
      pulls: Object.fromEntries(pulls),
    });
  });

  router.post('/ollama/start', (req, res) => {
    if (!isLocalUrl(settings.get('ollama_url'))) throw new ValidationError('Ollama runs on another machine; start it there.');
    if (!ollamaProcess.start()) throw new ValidationError('Ollama is not installed. Get it from https://ollama.com/download');
    res.json({ ok: true });
  });

  router.post('/ollama/pull', (req, res) => {
    const model = typeof req.body?.model === 'string' ? req.body.model.trim() : '';
    if (!isValidModelName(model)) throw new ValidationError('Enter a model name such as qwen3:4b or hf.co/user/repo:Q4_K_M');
    if (pulls.get(model)?.state === 'running') return res.json({ ok: true });
    const state = { state: 'running', status: 'starting', completed: 0, total: 0, error: null };
    pulls.set(model, state);
    ai.ollama
      .pull(model, (p) => Object.assign(state, p))
      .then(() => Object.assign(state, { state: 'done', status: 'success' }))
      .catch((err) => Object.assign(state, { state: 'failed', error: err.message }))
      .finally(() => setTimeout(() => pulls.get(model) === state && pulls.delete(model), 60000));
    res.json({ ok: true });
  });

  router.delete('/ollama/models', async (req, res) => {
    const model = typeof req.body?.model === 'string' ? req.body.model : '';
    if (!isValidModelName(model)) throw new ValidationError('Invalid model name');
    await ai.ollama.remove(model);
    res.json({ ok: true });
  });

  return router;
}
