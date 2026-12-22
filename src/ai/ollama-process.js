import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

function candidates() {
  const exe = process.platform === 'win32' ? 'ollama.exe' : 'ollama';
  const fromPath = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean).map((dir) => path.join(dir, exe));
  const known = {
    win32: [path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'), 'Programs', 'Ollama', exe)],
    darwin: ['/Applications/Ollama.app/Contents/Resources/ollama', '/opt/homebrew/bin/ollama', '/usr/local/bin/ollama'],
    linux: ['/usr/local/bin/ollama', '/usr/bin/ollama'],
  }[process.platform] ?? [];
  return [...fromPath, ...known];
}

export function findOllama() {
  return candidates().find((file) => {
    try {
      return fs.statSync(file).isFile();
    } catch {
      return false;
    }
  }) ?? null;
}

export function isLocalUrl(url) {
  try {
    return LOCAL_HOSTS.has(new URL(url).hostname);
  } catch {
    return false;
  }
}

export function startOllama(binary = findOllama()) {
  if (!binary) return false;
  const child = spawn(binary, ['serve'], { detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', () => {});
  child.unref();
  return true;
}
