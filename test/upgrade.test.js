// Opens a database written by version 0.1 with the current program.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.TEST_DATA_DIR = mkdtempSync(join(tmpdir(), 'rpa-up-'));
copyFileSync(new URL('./fixtures/v0.1.db', import.meta.url), join(process.env.TEST_DATA_DIR, 'app.db'));
const { ok, stop } = await import('./setup.js');
after(stop);

test('version 0.1 data survives the upgrade and a safety copy is made', async () => {
  const [p] = await ok('GET', '/api/projects'); assert.equal(p.name, 'TEST โปรเจ็กต์จาก v0.1');
  const o = await ok('GET', `/api/projects/${p.id}`); assert.equal(o.decisions.length, 4); assert.ok(o.evaluation); assert.equal(o.stages[0].status, 'confirmed'); assert.equal(o.stages[0].research.facts, 2);
  const s = await ok('GET', `/api/projects/${p.id}/stages/2`); assert.equal(s.conclusion, 'ข้อสรุปเดิม 2 [S1]'); assert.equal(s.versions[0].mode, 'new'); assert.ok(s.sources.length); assert.equal(s.working.text, 'ข้อสรุปเดิม 2 [S1]'); assert.ok(s.messages.every((m) => m.meta === null));
  const b = join(process.env.TEST_DATA_DIR, 'backups'); assert.ok(existsSync(join(b, 'before-upgrade-v1-to-v3.db'))); assert.equal(readdirSync(b).length, 2);
});
