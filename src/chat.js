import { FREE_PROMPT } from './settings.js';
import { formatContext } from './rag/search.js';

export const MAX_MESSAGE = 4000;
export const MAX_HISTORY = 12;

export function buildSystemPrompt(template, context) {
  if (template.includes('{context}')) return template.split('{context}').join(context);
  return `${template}\n\nReference materials:\n${context}`;
}

export function cleanHistory(history, maxLength = MAX_MESSAGE) {
  if (!Array.isArray(history)) return [];
  return history
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .slice(-MAX_HISTORY)
    .map((m) => ({ role: m.role, content: m.content.slice(0, maxLength) }));
}

// Follow-up questions such as "how long does it take?" are searched together with the previous question.
export function searchQuery(message, history) {
  const previous = history.findLast((m) => m.role === 'user')?.content;
  return previous ? `${previous}\n${message}` : message;
}

export function publicSource(s) {
  return { document: s.documentName, section: s.sectionTitle, text: s.text, score: Number(s.score.toFixed(3)) };
}

export async function answer({ ai, index, settings, message, history, mode = 'knowledge', signal, emit, showSources = false }) {
  let system = FREE_PROMPT;
  let sources = [];
  if (mode !== 'free') {
    emit({ type: 'status', text: 'Searching the knowledge base' });
    sources = await index.search(searchQuery(message, history), { signal, topK: Number(settings.get('search_passages')) });
    if (showSources) emit({ type: 'sources', sources: sources.map(publicSource) });
    system = buildSystemPrompt(settings.get('system_prompt'), formatContext(sources));
  }
  let text = '';
  for await (const token of ai.chat({ system, messages: [...history, { role: 'user', content: message }], signal })) {
    text += token;
    emit({ type: 'token', text: token });
  }
  return { text, sources };
}

export function openStream(req, res) {
  const controller = new AbortController();
  res.status(200).set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  const ping = setInterval(() => res.write(': ping\n\n'), 15000);
  res.on('close', () => {
    clearInterval(ping);
    controller.abort();
  });
  return {
    signal: controller.signal,
    emit(event) {
      if (!res.writableEnded) res.write(`data: ${JSON.stringify(event)}\n\n`);
    },
    end() {
      clearInterval(ping);
      if (!res.writableEnded) res.end();
    },
  };
}
