import { GoogleGenAI } from '@google/genai';
import { AiError, geminiError, withRetry } from './errors.js';

const EMBED_BATCH = 100;

export function createGemini(getKey) {
  let cached = { key: null, client: null };

  function client() {
    const key = getKey();
    if (!key) throw new AiError('AUTH', 'Add a Gemini API key in Settings.');
    if (cached.key !== key) cached = { key, client: new GoogleGenAI({ apiKey: key }) };
    return cached.client;
  }

  async function embedBatch(model, texts, signal) {
    const response = await client().models.embedContent({
      model,
      contents: texts.map((text) => ({ parts: [{ text }] })),
      config: { abortSignal: signal },
    });
    return (response.embeddings ?? []).map((e) => e.values);
  }

  return {
    async *chat({ model, system, messages, signal, temperature = 0.3, json = false }) {
      let stream;
      try {
        stream = await client().models.generateContentStream({
          model,
          contents: messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
          config: {
            systemInstruction: system,
            temperature,
            abortSignal: signal,
            ...(json ? { responseMimeType: 'application/json' } : {}),
          },
        });
        for await (const chunk of stream) {
          if (chunk.text) yield chunk.text;
        }
      } catch (err) {
        throw geminiError(err);
      }
    },

    async embed({ model, texts, signal }) {
      const vectors = [];
      for (let i = 0; i < texts.length; i += EMBED_BATCH) {
        const batch = texts.slice(i, i + EMBED_BATCH);
        const result = await withRetry(async () => {
          try {
            let out = await embedBatch(model, batch, signal);
            if (out.length !== batch.length) {
              out = [];
              for (const text of batch) out.push(...(await embedBatch(model, [text], signal)));
            }
            return out;
          } catch (err) {
            throw geminiError(err);
          }
        }, { signal });
        vectors.push(...result);
      }
      return vectors;
    },

    async listModels() {
      const chat = [];
      const embed = [];
      try {
        const pager = await client().models.list({ config: { pageSize: 100 } });
        for await (const m of pager) {
          const id = (m.name ?? '').replace(/^models\//, '');
          const actions = m.supportedActions ?? [];
          const item = { id, name: m.displayName || id };
          if (actions.includes('embedContent')) embed.push(item);
          else if (actions.includes('generateContent') && /^gemini/.test(id)) chat.push(item);
        }
      } catch (err) {
        throw geminiError(err);
      }
      return { chat, embed };
    },
  };
}
