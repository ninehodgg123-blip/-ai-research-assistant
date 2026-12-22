// API keys live only on the server: environment variables first, then data/secrets.json (mode 0600, git-ignored).
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_DIR } from './config.js';

const FILE = join(DATA_DIR, 'secrets.json');
const ENV = { gemini: 'GEMINI_API_KEY', tavily: 'TAVILY_API_KEY', openalex: 'OPENALEX_API_KEY', semanticscholar: 'SEMANTIC_SCHOLAR_API_KEY', openai_compatible: 'OPENAI_COMPATIBLE_API_KEY' };
export const KEY_NAMES = Object.keys(ENV);
let stored = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : {};

export const getKey = (name) => process.env[ENV[name]] || stored[name] || '';
export function setKey(name, value) {
  if (!ENV[name]) throw new Error('unknown key');
  if (value) stored[name] = value; else delete stored[name];
  writeFileSync(FILE, JSON.stringify(stored), { mode: 0o600 });
  chmodSync(FILE, 0o600);
}
// The browser only ever learns whether a key exists, never any part of it.
export const keyStatus = (name) => ({ set: !!getKey(name), from: process.env[ENV[name]] ? 'env' : stored[name] ? 'app' : null });
