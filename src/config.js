import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function loadConfig(env = process.env) {
  const port = Number(env.PORT);
  return {
    host: env.HOST || '127.0.0.1',
    port: Number.isInteger(port) && port > 0 && port < 65536 ? port : 3000,
    dataDir: path.resolve(env.DATA_DIR || path.join(ROOT, 'data')),
    openBrowser: env.OPEN_BROWSER !== '0' && !env.CI,
    geminiKey: env.GEMINI_API_KEY || '',
  };
}
