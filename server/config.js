import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const envFile = join(ROOT, '.env');
if (existsSync(envFile) && !process.env.SKIP_DOTENV) process.loadEnvFile(envFile);

export const DATA_DIR = process.env.DATA_DIR || join(ROOT, 'data');
mkdirSync(DATA_DIR, { recursive: true });

export const PORT = Number(process.env.PORT || 3000);
export const HOST = process.env.HOST || '127.0.0.1';
export const APP_PASSWORD = process.env.APP_PASSWORD || '';
export const IS_LOCAL = ['127.0.0.1', 'localhost', '::1'].includes(HOST);

// Base URLs can be overridden so that automated tests can use a local stub server.
export const URLS = {
  gemini: process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com',
  tavily: process.env.TAVILY_BASE_URL || 'https://api.tavily.com',
  openalex: process.env.OPENALEX_BASE_URL || 'https://api.openalex.org',
  crossref: process.env.CROSSREF_BASE_URL || 'https://api.crossref.org',
  semanticscholar: process.env.S2_BASE_URL || 'https://api.semanticscholar.org',
};
