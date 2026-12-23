// Opens a database written by version 0.2 and walks on from it.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.TEST_DATA_DIR = mkdtempSync(join(tmpdir(), 'rpa-up2-'));
copyFileSync(new URL('./fixtures/v0.2.db', import.meta.url), join(process.env.TEST_DATA_DIR, 'app.db'));
const { finish, ok, stop } = await import('./setup.js');
after(stop);

const check = async (id) => {
  const S = (n) => `/api/projects/${id}/stages/${n}`, one = await ok('GET', S(1)), two = await ok('GET', S(2)), p = await ok('GET', `/api/projects/${id}`);
  assert.equal(one.working.text, 'ข้อสรุปเดิม v0.2 [S1]'); assert.equal(one.next_scope, 'TEST ขอบเขต'); assert.equal(one.scope.topic, 'TEST เรื่องเดิม'); assert.equal(one.assessments.length, 1); assert.equal(one.messages.length, 2);
  assert.ok(two.result.topics.length && two.working.text.startsWith('draft [S')); assert.equal(p.brief.geography, 'TEST กรุงเทพฯ'); assert.equal(p.decisions.length, 2);
  assert.deepEqual((await ok('POST', `${S(1)}/accept`)).flagged, []); assert.equal((await ok('GET', S(1))).conclusion, one.conclusion, 'pressing next keeps what the user wrote');
  return S;
};
test('version 0.2 data survives, and work goes on from it', async () => {
  assert.ok(existsSync(join(process.env.TEST_DATA_DIR, 'backups', 'before-upgrade-v2-to-v3.db')));
  const S = await check(1); await ok('POST', `${S(2)}/accept`); assert.equal((await ok('GET', S(2))).status, 'confirmed');
  for (const k of ['gemini', 'tavily']) await ok('PUT', `/api/keys/${k}`, { value: 'x' });
  assert.equal((await finish((await ok('POST', `${S(3)}/run`, {})).id)).status, 'done');
});
test('a backup file from version 0.2 opens the same way', async () => { const { ids: [id] } = await ok('POST', '/api/import', JSON.parse(readFileSync(new URL('./fixtures/v0.2-backup.json', import.meta.url)))); await check(id); });
