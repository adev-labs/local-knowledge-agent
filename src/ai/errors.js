export class AiError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export const RETRYABLE = new Set(['OVERLOADED', 'QUOTA', 'NETWORK']);

export function geminiError(err) {
  if (err instanceof AiError || err?.name === 'AbortError') return err;
  const status = Number(err?.status ?? err?.code);
  const text = String(err?.message ?? err);
  if (status === 401 || status === 403 || /API key/i.test(text)) {
    return new AiError('AUTH', 'Gemini rejected the API key. Check it in Settings.');
  }
  if (status === 404) return new AiError('MODEL_NOT_FOUND', 'Gemini does not know this model. Pick another one in Settings.');
  if (status === 429) return new AiError('QUOTA', 'Gemini rate limit or quota reached. Try again later.');
  if (status >= 500) return new AiError('OVERLOADED', 'Gemini is overloaded right now. Try again in a minute.');
  if (/fetch failed|ENOTFOUND|ECONNRESET|ETIMEDOUT/i.test(text)) return new AiError('NETWORK', 'Gemini is not reachable. Check the internet connection.');
  return new AiError('PROVIDER', text);
}

export async function withRetry(fn, { attempts = 3, signal, delayMs = 1000 } = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= attempts || !RETRYABLE.has(err.code) || signal?.aborted) throw err;
      await new Promise((resolve) => setTimeout(resolve, delayMs * attempt));
    }
  }
}
