import http from 'node:http';
import { openDb } from '../src/db.js';
import { Settings } from '../src/settings.js';
import { VectorIndex } from '../src/rag/search.js';
import { Ingestor } from '../src/rag/ingest.js';
import { RateLimiter } from '../src/security.js';
import { createApp } from '../src/app.js';
import { words } from '../src/rag/text.js';

const DIMENSIONS = 64;

function hash(word) {
  let h = 2166136261;
  for (const c of word) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  return Math.abs(h) % DIMENSIONS;
}

export function fakeVector(text) {
  const vector = new Array(DIMENSIONS).fill(0);
  for (const w of words(text)) vector[hash(w)] += 1;
  return vector;
}

export function fakeAi({ reply = 'Fake answer.', chunker, fail } = {}) {
  const calls = { chat: [], embed: 0 };
  return {
    calls,
    async *chat(options) {
      calls.chat.push(options);
      if (fail) throw new Error(fail);
      const text = options.json && chunker ? chunker(options.messages.at(-1).content) : reply;
      for (const part of text.match(/.{1,5}/gs) ?? []) yield part;
    },
    async embed(texts) {
      calls.embed++;
      return texts.map(fakeVector);
    },
    embedModelKey: () => '',
  };
}

export const silentLog = { info() {}, warn() {}, error() {} };

export function setup({ ai = fakeAi(), limit = 20 } = {}) {
  const db = openDb(':memory:');
  const settings = new Settings(db);
  ai.embedModelKey = () => settings.embedModelKey();
  const index = new VectorIndex(db, ai);
  const ingestor = new Ingestor({ db, ai, settings, index, log: silentLog });
  const limiter = new RateLimiter({ limit, windowMs: 60000 });
  const ollamaProcess = { find: () => null, start: () => false };
  const app = createApp({ db, settings, ai, index, ingestor, limiter, log: silentLog, ollamaProcess });
  return { db, settings, ai, index, ingestor, app };
}

export async function listen(app) {
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address();
  return {
    port,
    close: () => new Promise((resolve) => server.close(resolve)),
    request: (options) => request({ port, ...options }),
  };
}

function request({ port, method = 'GET', path, headers = {}, body }) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method,
        path,
        headers: {
          host: `127.0.0.1:${port}`,
          ...(payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}),
          ...headers,
        },
      },
      (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (d) => (text += d));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
      },
    );
    req.on('error', reject);
    req.end(payload);
  });
}

export function events(text) {
  return text
    .split('\n\n')
    .filter((block) => block.startsWith('data: '))
    .map((block) => JSON.parse(block.slice(6)));
}
