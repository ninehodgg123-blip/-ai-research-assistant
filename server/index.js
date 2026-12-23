import { createServer } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { readFileSync } from 'node:fs';
import { APP_PASSWORD, HOST, IS_LOCAL, PORT, ROOT } from './config.js';
import { get, getSetting, setSetting } from './db.js';
import { AppError, fail } from './errors.js';
import { KEY_NAMES, keyStatus, setKey } from './secrets.js';
import { PROVIDERS, unblock, usage } from './quota.js';
import { PROVIDERS_AI, aiStatus, activeAI, DEFAULT_GEMINI_MODEL } from './providers/ai.js';
import { crossref, openalex, tavily } from './providers/search.js';
import { GEO, LEVELS, SOURCE_TYPES, STAGES, estimate } from './stages.js';
import { cancelRun, makePlan, resumeRun, startRun } from './research.js';
import * as P from './project.js';
import * as A from './advisor.js';
import * as X from './export.js';
import { exportAll, exportBackup, importAny } from './backup.js';
import { reportDocx, slidesPptx } from './office.js';

if (!IS_LOCAL && !APP_PASSWORD) { console.error('HOST is open to other machines, so APP_PASSWORD must be set. Not starting.'); process.exit(1); }
if (!IS_LOCAL && APP_PASSWORD.length < 12) { console.error('APP_PASSWORD must have at least 12 characters. Not starting.'); process.exit(1); }

const VERSION = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
const settings = () => ({
  version: VERSION,
  free_mode: getSetting('free_mode', true), ai: aiStatus(), gemini_model: getSetting('gemini_model', DEFAULT_GEMINI_MODEL), ai_provider: getSetting('ai_provider', 'gemini'),
  oc_base_url: getSetting('oc_base_url', ''), oc_model: getSetting('oc_model', ''), use_semanticscholar: getSetting('use_semanticscholar', false),
  keys: Object.fromEntries(KEY_NAMES.map((k) => [k, keyStatus(k)])), usage: Object.keys(PROVIDERS).map(usage), ephemeral: process.env.EPHEMERAL_DATA === '1',
  checks: getSetting('checks', {}),
});
function saveSettings(b) {
  if ('free_mode' in b) setSetting('free_mode', b.free_mode !== false);
  if ('ai_provider' in b) setSetting('ai_provider', PROVIDERS_AI[b.ai_provider] ? b.ai_provider : fail('invalid', 'Unknown provider'));
  if ('gemini_model' in b) setSetting('gemini_model', /^[\w.-]{3,80}$/.test(b.gemini_model) ? b.gemini_model : fail('invalid', 'Invalid model name'));
  if ('oc_base_url' in b) setSetting('oc_base_url', !b.oc_base_url || /^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(b.oc_base_url) ? String(b.oc_base_url) : fail('invalid', 'Use https, or http on this computer only'));
  if ('oc_model' in b) setSetting('oc_model', String(b.oc_model).slice(0, 100));
  if ('use_semanticscholar' in b) setSetting('use_semanticscholar', !!b.use_semanticscholar);
  if (b.limits) {
    const cur = getSetting('limits', {});
    for (const [k, v] of Object.entries(b.limits)) if (PROVIDERS[k]) { if (v === null || v === '') delete cur[k]; else if (Number.isInteger(Number(v)) && Number(v) >= 0) cur[k] = Number(v); }
    setSetting('limits', cur);
  }
  return settings();
}
async function testProvider(name) {
  if (name === 'gemini') { if (!keyStatus('gemini').set) fail('no_key', 'No key', { provider: 'gemini' }); 
    const { gemini } = PROVIDERS_AI, models = await gemini.listModels(); unblock('gemini');
    await gemini.call({ system: 'Reply with JSON only.', messages: [{ role: 'user', content: 'Connection test. Return {"ok": true}' }] }); // one real request: proves that the chosen model answers on this key
    return { models, model: gemini.model() };
  }
  if (name === 'tavily') { if (!tavily.ready()) fail('no_key', 'No key', { provider: 'tavily' }); return tavily.test(); }
  if (name === 'openalex') return openalex.test();
  if (name === 'crossref') return crossref.test();
  if (name === 'openai_compatible') { const s = aiStatus(); if (activeAI().id !== name) fail('invalid', 'Select this provider first'); if (s.locked) fail('free_mode', 'Free Mode is on'); return { ready: s.ready }; }
  fail('not_found', 'unknown provider');
}
/** Runs one test and remembers only its outcome (never the key or the raw reply). */
async function check(name) {
  const at = new Date().toISOString();
  let out;
  try { out = { ok: true, at, ...(await testProvider(name)) }; } catch (e) {
    if (!(e instanceof AppError)) throw e;
    if (e.code === 'not_found') throw e;
    out = { ok: false, at, error: { code: e.code, provider: e.provider || name, resets: e.resets } };
  }
  setSetting('checks', { ...getSetting('checks', {}), [name]: out });
  return out;
}
const runInfo = (id) => { const r = get('SELECT id, project_id, n, status, level, log, error FROM runs WHERE id=?', Number(id)) || fail('not_found', 'run not found'); return { ...r, log: JSON.parse(r.log), error: P.parseError(r.error) }; };

const routes = [
  ['GET', '/api/meta', () => ({ stages: STAGES, levels: Object.fromEntries(Object.entries(LEVELS).map(([k, v]) => [k, { ...v, estimate: estimate(k) }])), source_types: SOURCE_TYPES, geo: GEO })],
  ['GET', '/api/settings', settings], ['PUT', '/api/settings', (_, b) => saveSettings(b)],
  ['PUT', '/api/keys/:name', ({ name }, b) => { setKey(name, String(b.value || '').trim()); if (PROVIDERS[name]) unblock(name); const { [name]: _, ...rest } = getSetting('checks', {}); setSetting('checks', rest); return settings(); }],
  ['POST', '/api/test/:name', ({ name }) => check(name)],
  ['POST', '/api/test', async () => { await Promise.all(['gemini', 'tavily', 'openalex'].map(check)); return settings(); }],
  ['POST', '/api/import', (_, b) => ({ ids: importAny(b) })],
  ['GET', '/api/projects', P.listProjects], ['POST', '/api/projects', (_, b) => ({ id: P.createProject(b) })],
  ['GET', '/api/projects/:id', ({ id }) => P.overview(id)], ['PUT', '/api/projects/:id', ({ id }, b) => P.updateProject(id, b)], ['DELETE', '/api/projects/:id', ({ id }) => { P.deleteProject(id); return {}; }],
  ['GET', '/api/projects/:id/sources', ({ id }) => P.library(id)], ['GET', '/api/projects/:id/references', ({ id }) => X.refsHtml(id)],
  ['GET', '/api/projects/:id/stages/:n', ({ id, n }) => P.stageBundle(id, n)], ['PUT', '/api/projects/:id/stages/:n', ({ id, n }, b) => { P.updateStage(id, n, b); return {}; }],
  ['POST', '/api/projects/:id/stages/:n/topics', ({ id, n }) => A.suggestTopics(id, n)], ['POST', '/api/projects/:id/stages/:n/plan', ({ id, n }, b) => makePlan(id, n, b)],
  ['POST', '/api/projects/:id/stages/:n/run', ({ id, n }, b) => ({ id: startRun(id, n, b) })],
  ['POST', '/api/projects/:id/stages/:n/use-run', ({ id, n }, b) => { P.useRun(id, n, b.run); return {}; }], ['POST', '/api/projects/:id/brief-review', ({ id }) => A.reviewBrief(id)],
  ['POST', '/api/projects/:id/stages/:n/assess', ({ id, n }, b) => A.assessChoice(id, n, b.proposal)], ['POST', '/api/projects/:id/stages/:n/decisions', ({ id, n }, b) => { P.addDecision(id, n, b); return {}; }],
  ['POST', '/api/projects/:id/stages/:n/confirm', ({ id, n }, b) => P.confirmStage(id, n, b)], ['POST', '/api/projects/:id/stages/:n/impact', ({ id, n }) => A.impact(id, n)],
  ['POST', '/api/projects/:id/stages/:n/chat', async ({ id, n }, b) => ({ reply: await A.chat(id, n, b.text) })],
  ['POST', '/api/projects/:id/evaluate', ({ id }) => A.evaluate(id)],
  ['GET', '/api/runs/:id', ({ id }) => runInfo(id)], ['POST', '/api/runs/:id/resume', ({ id }) => { resumeRun(id); return {}; }], ['POST', '/api/runs/:id/cancel', ({ id }) => { cancelRun(id); return {}; }],
].map(([m, path, fn]) => ({ m, re: new RegExp(`^${path.replace(/:(\w+)/g, '(?<$1>[\\w-]+)')}$`), fn }));

const STATUS = { invalid: 400, bad_backup: 400, not_found: 404, no_key: 409, busy: 409, free_mode: 409, quota: 429, rate_limited: 429 };
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
const OFFICE = { docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' };
const hash = (s) => createHash('sha256').update(s).digest();

async function readBody(req, max) {
  const parts = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > max) fail('invalid', 'Request too large'); parts.push(c); }
  if (!size) return {};
  try { return JSON.parse(Buffer.concat(parts)); } catch { fail('invalid', 'Body is not JSON'); }
}
async function handle(req, res) {
  const url = new URL(req.url, 'http://x'), path = decodeURIComponent(url.pathname);
  res.setHeader('x-content-type-options', 'nosniff'); res.setHeader('referrer-policy', 'no-referrer');
  if (path === '/healthz') { res.writeHead(200).end('ok'); return; } // for the host's health check, says nothing about the app
  // On a local install, only answer to local host names (stops other web sites from reaching this server through DNS tricks).
  if (IS_LOCAL && !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host || '')) { res.writeHead(403).end(); return; }
  if (APP_PASSWORD) {
    const pass = Buffer.from((req.headers.authorization || '').replace(/^Basic /, ''), 'base64').toString().split(':').slice(1).join(':');
    if (!timingSafeEqual(hash(pass), hash(APP_PASSWORD))) {
      if (pass) await new Promise((r) => setTimeout(r, 800)); // slows password guessing
      res.writeHead(401, { 'www-authenticate': 'Basic realm="Research Workspace"' }).end(); return; }
  }
  const json = (code, body) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
  try {
    if (path.startsWith('/api/')) {
      if (req.method !== 'GET' && req.headers['x-app'] !== '1') return json(403, { error: { code: 'invalid', message: 'Missing x-app header' } });
      const ex = /^\/api\/projects\/(\d+)\/export\/(report\.md|report\.html|slides\.md|backup\.json|report\.docx|slides\.pptx)$/.exec(path);
      if (path === '/api/backup.json' && req.method === 'GET') { res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-disposition': `attachment; filename="backup-all-${new Date().toISOString().slice(0, 10)}.json"` }); return res.end(exportAll()); }
      if (ex && req.method === 'GET') {
        const body = { 'report.md': X.reportMd, 'report.html': X.reportHtml, 'slides.md': X.slidesMd, 'backup.json': exportBackup, 'report.docx': reportDocx, 'slides.pptx': slidesPptx }[ex[2]](ex[1]), html = ex[2].endsWith('html');
        res.writeHead(200, { 'content-type': `${html ? 'text/html; charset=utf-8' : OFFICE[ex[2].split('.')[1]] || (ex[2].endsWith('json') ? 'application/json; charset=utf-8' : 'text/markdown; charset=utf-8')}`, 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'", ...(html ? {} : { 'content-disposition': `attachment; filename="project-${ex[1]}-${ex[2]}"` }) });
        return res.end(body);
      }
      for (const r of routes) {
        const m = r.m === req.method && r.re.exec(path);
        if (m) return json(200, (await r.fn(m.groups || {}, req.method === 'GET' ? {} : await readBody(req, path === '/api/import' ? 60_000_000 : 1_000_000))) ?? {});
      }
      return json(404, { error: { code: 'not_found', message: 'No such route' } });
    }
    const file = normalize(path === '/' ? '/index.html' : path), pub = join(ROOT, 'public'), full = join(pub, file);
    if (!full.startsWith(pub)) return res.writeHead(404).end();
    const data = await readFile(full).catch(() => null);
    if (!data) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': TYPES[extname(full)] || 'application/octet-stream', 'cache-control': extname(full) === '.woff2' ? 'max-age=31536000' : 'no-cache', 'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" });
    res.end(data);
  } catch (e) {
    if (!(e instanceof AppError)) console.error(e);
    const known = e instanceof AppError;
    json(known ? STATUS[e.code] || 502 : 500, { error: { code: known ? e.code : 'internal', message: known ? e.message : 'Internal error', provider: e.provider, resets: e.resets } });
  }
}
export const server = createServer(handle).listen(PORT, HOST, () => console.log(`Research workspace: http://${IS_LOCAL ? 'localhost' : HOST}:${server.address().port}`));
// The local counter may be new (fresh install, host without a disk), so ask Tavily how many credits are already used.
if (tavily.ready()) tavily.test().catch(() => {});
