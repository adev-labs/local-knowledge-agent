export const DEFAULT_PROMPT = `You are a friendly support assistant for this organization. Answer the user's question using the reference materials below.

Rules:
1. Speak as a representative of the organization ("we", "our"). Be concise, accurate and polite.
2. Do not mention the reference materials, the knowledge base or "the context". Answer directly.
3. If the question is about the organization and the materials do not contain the answer, say that you do not have this information and offer help with something else. Never invent facts about the organization, and never claim that something is not offered unless the materials say so.
4. Greetings and small talk need no materials: reply naturally.
5. For questions that touch several topics, go through each relevant section, keep similar rules with different conditions apart, and list every exception that applies.
6. Answer in the language of the question.

Examples:
- Wrong: "According to the provided context, delivery costs $5."
- Right: "Delivery costs $5."
- Wrong: "We do not offer gift wrapping." (when the materials do not mention it)
- Right: "I don't have information about gift wrapping. Is there anything else I can help with?"

Reference materials:
{context}`;

export const FREE_PROMPT = 'You are a helpful assistant. Answer the question using your general knowledge. Answer in the language of the question.';

export const DEFAULTS = {
  chat_provider: 'gemini',
  embed_provider: 'gemini',
  gemini_key: '',
  gemini_chat_model: 'gemini-flash-latest',
  gemini_embed_model: 'gemini-embedding-2',
  ollama_url: 'http://127.0.0.1:11434',
  ollama_chat_model: '',
  ollama_embed_model: '',
  chunking: 'fast',
  search_passages: '6',
  system_prompt: DEFAULT_PROMPT,
  widget_title: 'Assistant',
  widget_greeting: 'Hi! How can I help you?',
  widget_color: '#6366f1',
  widget_text_color: '#ffffff',
  widget_position: 'right',
  widget_suggestions: '',
  widget_allowed_origins: '',
  widget_public_url: '',
};

const PROVIDERS = ['gemini', 'ollama'];
const MODEL_NAME = /^[\w.:/@+-]{1,200}$/;
const COLOR = /^#[0-9a-f]{6}$/i;

export class ValidationError extends Error {}

function httpUrl(value, what) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new ValidationError(`${what} must be a URL like http://127.0.0.1:11434`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new ValidationError(`${what} must start with http:// or https://`);
  }
  return url;
}

export function parseOrigins(value) {
  return value
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((item) => httpUrl(item, 'Each allowed site').origin);
}

const VALIDATORS = {
  chat_provider: (v) => {
    if (!PROVIDERS.includes(v)) throw new ValidationError('Unknown chat provider');
    return v;
  },
  embed_provider: (v) => {
    if (!PROVIDERS.includes(v)) throw new ValidationError('Unknown embedding provider');
    return v;
  },
  gemini_key: (v) => v.trim(),
  gemini_chat_model: model,
  gemini_embed_model: model,
  ollama_chat_model: model,
  ollama_embed_model: model,
  ollama_url: (v) => httpUrl(v.trim(), 'Ollama address').href.replace(/\/$/, ''),
  chunking: (v) => {
    if (v !== 'fast' && v !== 'smart') throw new ValidationError('Unknown chunking method');
    return v;
  },
  search_passages: (v) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 2 || n > 12) throw new ValidationError('Passages per answer must be between 2 and 12');
    return String(n);
  },
  system_prompt: (v) => {
    if (!v.trim()) throw new ValidationError('The system prompt cannot be empty');
    return limit(v, 20000, 'The system prompt');
  },
  widget_title: (v) => limit(v.trim(), 80, 'The widget title'),
  widget_greeting: (v) => limit(v.trim(), 500, 'The greeting'),
  widget_color: color,
  widget_text_color: color,
  widget_position: (v) => {
    if (v !== 'right' && v !== 'left') throw new ValidationError('The button goes on the right or the left');
    return v;
  },
  widget_suggestions: (v) => {
    const lines = v.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length > 4) throw new ValidationError('Up to four suggested questions');
    if (lines.some((l) => l.length > 100)) throw new ValidationError('Suggested questions are limited to 100 characters');
    return lines.join('\n');
  },
  widget_allowed_origins: (v) => parseOrigins(v).join(' '),
  widget_public_url: (v) => (v.trim() ? httpUrl(v.trim(), 'The public address').origin : ''),
};

function model(v) {
  const name = v.trim();
  if (name && !MODEL_NAME.test(name)) throw new ValidationError(`Invalid model name: ${name}`);
  return name;
}

function color(v) {
  if (!COLOR.test(v)) throw new ValidationError('Colors must look like #6366f1');
  return v.toLowerCase();
}

function limit(v, max, what) {
  if (v.length > max) throw new ValidationError(`${what} is longer than ${max} characters`);
  return v;
}

export function maskKey(key) {
  if (!key) return '';
  return key.length > 8 ? `${key.slice(0, 4)}…${key.slice(-4)}` : '••••';
}

export class Settings {
  constructor(db, { geminiKey = '' } = {}) {
    this.db = db;
    this.envKey = geminiKey;
    this.values = { ...DEFAULTS };
    for (const row of db.prepare('SELECT key, value FROM settings').all()) {
      if (row.key in DEFAULTS) this.values[row.key] = row.value;
    }
  }

  get(key) {
    if (key === 'gemini_key') return this.values.gemini_key || this.envKey;
    return this.values[key];
  }

  embedModelKey() {
    const provider = this.values.embed_provider;
    return `${provider}:${this.values[`${provider}_embed_model`]}`;
  }

  chatModel() {
    const provider = this.values.chat_provider;
    return { provider, model: this.values[`${provider}_chat_model`] };
  }

  embedModel() {
    const provider = this.values.embed_provider;
    return { provider, model: this.values[`${provider}_embed_model`] };
  }

  update(patch) {
    const next = {};
    for (const [key, raw] of Object.entries(patch ?? {})) {
      if (!(key in VALIDATORS)) continue;
      if (typeof raw !== 'string') throw new ValidationError(`${key} must be text`);
      if (key === 'gemini_key' && raw === maskKey(this.values.gemini_key) && raw) continue;
      next[key] = VALIDATORS[key](raw);
    }
    const upsert = this.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
    for (const [key, value] of Object.entries(next)) {
      upsert.run(key, value);
      this.values[key] = value;
    }
    return Object.keys(next);
  }

  publicView() {
    return {
      ...this.values,
      gemini_key: maskKey(this.values.gemini_key),
      gemini_key_from_env: !this.values.gemini_key && Boolean(this.envKey),
    };
  }
}
