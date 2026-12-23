// Runs the update script in a copy of an older install, against a local stand-in for GitHub.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const script = readFileSync(new URL('../scripts/update.js', import.meta.url));
const sha = (b) => createHash('sha1').update(`blob ${b.length}\0`).update(b).digest('hex');
const upstream = { 'package.json': '{"version":"9.9.9"}', 'server/index.js': 'new', 'server/added.js': 'added', 'public/app.js': 'same', '.env.example': 'example', '.env': 'STOLEN', 'data/app.db': 'EMPTY' };
let broken = false;
const github = createServer((req, res) => {
  if (req.url.includes('/commits/')) return res.end('{"sha":"abc"}');
  if (req.url.includes('/git/trees/')) return res.end(JSON.stringify({ tree: Object.entries(upstream).map(([path, v]) => ({ path, type: 'blob', sha: sha(Buffer.from(v)) })) }));
  const f = decodeURIComponent(req.url.split('/abc/')[1]); res.end(broken && f === 'server/index.js' ? 'cut' : upstream[f]);
});
const install = () => { const d = mkdtempSync(join(tmpdir(), 'rpa-old-')); for (const x of ['server', 'public', 'data']) mkdirSync(join(d, x)); for (const [f, v] of Object.entries({ 'package.json': '{"version":"0.1.0"}', 'server/index.js': 'old', 'server/gone.js': 'gone', 'public/app.js': 'same', '.env': 'GEMINI_API_KEY=mine', 'data/app.db': 'MY DATA', 'my-notes.txt': 'notes' })) writeFileSync(join(d, f), v); writeFileSync(join(d, 'update.mjs'), script); return d; };
const base = await new Promise((r) => github.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${github.address().port}`)));
const run = (d) => new Promise((r) => execFile(process.execPath, ['update.mjs'], { cwd: d, env: { PATH: process.env.PATH, UPDATE_API: base, UPDATE_RAW: base } }, (e, out, err) => r({ code: e?.code || 0, out: out + err })));
const read = (d, f) => readFileSync(join(d, f), 'utf8');
test.after(() => github.close());

test('update replaces the program and keeps keys, data and the user’s own files', async () => {
  const d = install(), r = await run(d); assert.equal(r.code, 0, r.out); assert.match(r.out, /0\.1\.0 → 9\.9\.9/);
  assert.equal(read(d, 'server/index.js'), 'new'); assert.equal(read(d, 'server/added.js'), 'added'); assert.ok(!existsSync(join(d, 'server/gone.js')));
  assert.equal(read(d, '.env'), 'GEMINI_API_KEY=mine'); assert.equal(read(d, 'data/app.db'), 'MY DATA'); assert.equal(read(d, 'my-notes.txt'), 'notes');
  const [k] = readdirSync(join(d, 'data/backups')); assert.equal(read(d, `data/backups/${k}/server/index.js`), 'old'); assert.equal(read(d, `data/backups/${k}/server/gone.js`), 'gone');
});
test('a damaged download changes nothing', async () => {
  broken = true; const d = install(), r = await run(d); assert.equal(r.code, 1); assert.equal(read(d, 'server/index.js'), 'old'); assert.equal(read(d, 'package.json'), '{"version":"0.1.0"}'); assert.ok(existsSync(join(d, 'server/gone.js')));
});
