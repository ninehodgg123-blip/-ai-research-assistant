import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { server, stub } from './stub.js';

await new Promise((r) => server.listen(0, 'localhost', r));
const base = `http://localhost:${server.address().port}`;
delete process.env.HTTPS_PROXY; delete process.env.NODE_USE_ENV_PROXY;
Object.assign(process.env, { SKIP_DOTENV: '1', DISABLE_PACING: '1', DATA_DIR: process.env.TEST_DATA_DIR || mkdtempSync(join(tmpdir(), 'rpa-')), PORT: process.env.TEST_PORT || '0', HOST: '127.0.0.1', APP_PASSWORD: '', GEMINI_BASE_URL: base, TAVILY_BASE_URL: base, OPENALEX_BASE_URL: base, CROSSREF_BASE_URL: base, S2_BASE_URL: base, GEMINI_API_KEY: '', TAVILY_API_KEY: '', OPENALEX_API_KEY: '' });
const app = await import('../server/index.js');
if (!app.server.listening) await new Promise((r) => app.server.once('listening', r));
export const root = `http://localhost:${app.server.address().port}`;
export { stub };
export async function call(method, path, body, headers = { 'x-app': '1' }) {
  const r = await fetch(root + path, { method, headers: { 'content-type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch { /* text */ }
  return { status: r.status, json, text };
}
export const ok = async (...a) => { const r = await call(...a); if (r.status !== 200) throw new Error(`${a[0]} ${a[1]}: ${r.status} ${r.text}`); return r.json; };
export async function finish(id) { for (;;) { const r = await ok('GET', `/api/runs/${id}`); if (r.status !== 'running') return r; await new Promise((x) => setTimeout(x, 30)); } }
export const stop = () => { app.server.close(); app.server.closeAllConnections(); server.close(); server.closeAllConnections(); };
const db = await import('../server/db.js');
/** Empties the saved copies of searches, so that the next run really calls the services. */
export const forget = () => db.run('DELETE FROM api_cache');
