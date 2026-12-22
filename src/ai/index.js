import { AiError } from './errors.js';
import { createGemini } from './gemini.js';
import { createOllama } from './ollama.js';

export function createAi(settings) {
  const providers = {
    gemini: createGemini(() => settings.get('gemini_key')),
    ollama: createOllama(() => settings.get('ollama_url')),
  };

  function pick({ provider, model }, purpose) {
    if (!model) {
      throw new AiError('NO_MODEL', `Choose ${purpose === 'chat' ? 'a chat' : 'an embedding'} model in Settings.`);
    }
    return { client: providers[provider], model };
  }

  return {
    gemini: providers.gemini,
    ollama: providers.ollama,

    chat({ system, messages, signal, temperature, json }) {
      const { client, model } = pick(settings.chatModel(), 'chat');
      return client.chat({ model, system, messages, signal, temperature, json });
    },

    embed(texts, { kind = 'document', signal } = {}) {
      const { client, model } = pick(settings.embedModel(), 'embed');
      return client.embed({ model, texts, kind, signal });
    },

    embedModelKey: () => settings.embedModelKey(),
  };
}

export async function complete(ai, options) {
  let text = '';
  for await (const token of ai.chat(options)) text += token;
  return text;
}
