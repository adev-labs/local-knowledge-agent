import { spawn } from 'node:child_process';
import { loadConfig } from './config.js';
import { openDb } from './db.js';
import { Settings } from './settings.js';
import { createAi } from './ai/index.js';
import { findOllama, isLocalUrl, startOllama } from './ai/ollama-process.js';
import { VectorIndex } from './rag/search.js';
import { Ingestor } from './rag/ingest.js';
import { createApp } from './app.js';

const MAX_PORT_TRIES = 20;

function openBrowser(url) {
  const [command, args] = {
    darwin: ['open', [url]],
    win32: ['cmd', ['/c', 'start', '', url]],
  }[process.platform] ?? ['xdg-open', [url]];
  const child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', () => {});
  child.unref();
}

function listen(app, host, port, triesLeft) {
  return new Promise((resolve, reject) => {
    const server = app.listen(port, host);
    server.once('listening', () => resolve(server));
    server.once('error', (err) => {
      // Windows reports ports reserved by Hyper-V as EACCES rather than EADDRINUSE.
      if ((err.code === 'EADDRINUSE' || err.code === 'EACCES') && triesLeft > 0) {
        console.warn(`Port ${port} is not available, trying ${port + 1}`);
        resolve(listen(app, host, port + 1, triesLeft - 1));
      } else {
        reject(err);
      }
    });
  });
}

async function startOllamaIfNeeded(settings, ai) {
  const uses = settings.chatModel().provider === 'ollama' || settings.embedModel().provider === 'ollama';
  if (!uses || !isLocalUrl(settings.get('ollama_url'))) return;
  try {
    await ai.ollama.version();
  } catch {
    if (startOllama(findOllama())) console.log('Starting Ollama in the background');
  }
}

const config = loadConfig();
const db = openDb(config.dataDir);
const settings = new Settings(db, { geminiKey: config.geminiKey });
const ai = createAi(settings);
const index = new VectorIndex(db, ai);
const ingestor = new Ingestor({ db, ai, settings, index });
const app = createApp({ db, settings, ai, index, ingestor });

ingestor.resume();
await startOllamaIfNeeded(settings, ai);

try {
  const server = await listen(app, config.host, config.port, MAX_PORT_TRIES);
  const { port } = server.address();
  const url = `http://localhost:${port}`;
  console.log(`Local Knowledge Agent is running at ${url}`);
  console.log(`Data folder: ${config.dataDir}`);
  if (config.host !== '127.0.0.1' && config.host !== 'localhost') {
    console.log(`Listening on ${config.host}: the website widget is reachable from the network, the control panel stays local.`);
  }
  if (config.openBrowser) openBrowser(url);

  const shutdown = () => {
    server.close();
    db.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
} catch (err) {
  console.error(`Could not start the server: ${err.message}`);
  process.exit(1);
}
