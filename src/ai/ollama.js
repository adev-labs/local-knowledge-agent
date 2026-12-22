import { AiError, withRetry } from './errors.js';

const EMBED_BATCH = 32;
const MODEL_NAME = /^[\w.:/@+-]{1,200}$/;

export const SUGGESTED_MODELS = [
  { name: 'qwen3.5:9b', kind: 'chat', size: '6.6 GB', note: 'Strong multilingual answers' },
  { name: 'gemma4:e4b', kind: 'chat', size: '6.6 GB', note: 'Good quality on modest hardware' },
  { name: 'qwen3:4b', kind: 'chat', size: '2.5 GB', note: 'Fast, for laptops' },
  { name: 'llama3.2:3b', kind: 'chat', size: '2.0 GB', note: 'Smallest, English first' },
  { name: 'bge-m3', kind: 'embed', size: '1.2 GB', note: 'Multilingual, recommended' },
  { name: 'qwen3-embedding:0.6b', kind: 'embed', size: '0.6 GB', note: 'Multilingual, compact' },
  { name: 'embeddinggemma', kind: 'embed', size: '0.6 GB', note: 'Multilingual, compact' },
  { name: 'nomic-embed-text', kind: 'embed', size: '0.3 GB', note: 'English, smallest' },
];

// Several embedding models are trained with fixed query and document prefixes.
const PREFIXES = [
  [/e5/i, { query: 'query: ', document: 'passage: ' }],
  [/nomic-embed/i, { query: 'search_query: ', document: 'search_document: ' }],
  [/embeddinggemma/i, { query: 'task: search result | query: ', document: 'title: none | text: ' }],
  [/qwen3-embedding/i, { query: 'Instruct: Given a question, retrieve passages that answer it\nQuery: ', document: '' }],
  [/mxbai-embed/i, { query: 'Represent this sentence for searching relevant passages: ', document: '' }],
];

export function embeddingPrefix(model, kind) {
  const match = PREFIXES.find(([pattern]) => pattern.test(model));
  return match ? match[1][kind] : '';
}

export function isValidModelName(name) {
  return typeof name === 'string' && MODEL_NAME.test(name);
}

async function* ndjson(response) {
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const part of response.body) {
    buffer += decoder.decode(part, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      if (line.trim()) yield JSON.parse(line);
    }
  }
  if (buffer.trim()) yield JSON.parse(buffer);
}

export function createOllama(getUrl) {
  async function call(path, { body, method = 'POST', signal } = {}) {
    const base = getUrl();
    let response;
    try {
      response = await fetch(`${base}${path}`, {
        method,
        headers: body ? { 'content-type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
        signal,
      });
    } catch (err) {
      if (signal?.aborted) throw err;
      throw new AiError('OFFLINE', `Ollama is not reachable at ${base}. Start Ollama or check the address in Settings.`);
    }
    if (!response.ok) {
      const text = await response.text();
      let message = text;
      try {
        message = JSON.parse(text).error || text;
      } catch {
        message = text;
      }
      const code = response.status === 404 ? 'MODEL_NOT_FOUND' : response.status >= 500 ? 'OVERLOADED' : 'PROVIDER';
      throw new AiError(code, `Ollama: ${message || response.statusText}`);
    }
    return response;
  }

  return {
    async *chat({ model, system, messages, signal, temperature = 0.3, json = false }) {
      const response = await call('/api/chat', {
        signal,
        body: {
          model,
          messages: [{ role: 'system', content: system }, ...messages],
          stream: true,
          think: false,
          keep_alive: '30m',
          options: { temperature, num_ctx: 8192 },
          ...(json ? { format: 'json' } : {}),
        },
      });
      for await (const event of ndjson(response)) {
        if (event.error) throw new AiError('PROVIDER', `Ollama: ${event.error}`);
        if (event.message?.content) yield event.message.content;
      }
    },

    async embed({ model, texts, kind = 'document', signal }) {
      const prefix = embeddingPrefix(model, kind);
      const vectors = [];
      for (let i = 0; i < texts.length; i += EMBED_BATCH) {
        const input = texts.slice(i, i + EMBED_BATCH).map((t) => prefix + t);
        const data = await withRetry(async () => {
          const response = await call('/api/embed', { signal, body: { model, input, keep_alive: '30m' } });
          return response.json();
        }, { signal });
        if (!Array.isArray(data.embeddings) || data.embeddings.length !== input.length) {
          throw new AiError('PROVIDER', `Ollama model ${model} returned no embeddings. Is it an embedding model?`);
        }
        vectors.push(...data.embeddings);
      }
      return vectors;
    },

    async version() {
      const response = await call('/api/version', { method: 'GET', signal: AbortSignal.timeout(2000) });
      return (await response.json()).version;
    },

    async listModels() {
      const response = await call('/api/tags', { method: 'GET', signal: AbortSignal.timeout(5000) });
      const data = await response.json();
      return (data.models ?? []).map((m) => ({ name: m.name, size: m.size ?? 0 }));
    },

    async pull(model, onProgress, signal) {
      const response = await call('/api/pull', { signal, body: { model, stream: true } });
      for await (const event of ndjson(response)) {
        if (event.error) throw new AiError('PROVIDER', `Ollama: ${event.error}`);
        onProgress({ status: event.status ?? '', completed: event.completed ?? 0, total: event.total ?? 0 });
      }
    },

    async remove(model) {
      await call('/api/delete', { method: 'DELETE', body: { model } });
    },
  };
}
