import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { statSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { request as raw } from 'node:http';
import { call, finish, forget, ok, root, stop, stub } from './setup.js';

after(stop);
const S = (n) => `/api/projects/1/stages/${n}`;
const research = async (n, level = 'standard') => { await ok('PUT', '/api/settings', { research_level: level }); return finish((await ok('POST', `${S(n)}/run`, {})).id); };
const afterPlan = async (id) => { while (!(await ok('GET', `/api/runs/${id}`)).log.some((x) => x.code === 'search')) await new Promise((r) => setTimeout(r, 2)); };
const planPrompt = () => stub.prompts.filter((x) => x.prompt.startsWith('Plan the evidence')).at(-1).prompt;

test('requests: foreign host and missing header are refused', async () => {
  assert.equal((await call('POST', '/api/projects', { name: 'x' }, {})).status, 403);
  const u = new URL(root);
  const code = await new Promise((r) => raw({ host: '127.0.0.1', port: u.port, path: '/api/settings', headers: { host: 'evil.test' } }, (x) => { x.resume(); r(x.statusCode); }).end());
  assert.equal(code, 403);
  assert.equal((await call('GET', '/..%2fserver%2fconfig.js')).status, 404);
});
test('without keys the state is reported honestly', async () => {
  const s = await ok('GET', '/api/settings'); assert.equal(s.ai.ready, false);
  await ok('POST', '/api/projects', { name: 'ทดสอบ', brief: { question: 'Solo Economy?', budget: '5000' }, lang: 'th' });
  const r = await call('POST', `${S(1)}/run`, {}); assert.equal(r.status, 409); assert.equal(r.json.error.code, 'no_key'); assert.equal(stub.calls.gemini, 0);
});
test('keys are stored on the server and never returned', async () => {
  for (const k of ['gemini', 'tavily']) await ok('PUT', `/api/keys/${k}`, { value: `SECRET-${k}-123` });
  const s = await call('GET', '/api/settings'); assert.ok(s.json.ai.ready); assert.ok(!s.text.includes('SECRET'));
  const f = join(process.env.DATA_DIR, 'secrets.json'); assert.equal(statSync(f).mode & 0o777, 0o600);
  assert.ok(!readFileSync(join(process.env.DATA_DIR, 'app.db')).includes('SECRET'));
});
test('research: search, read level, grades, citation checks, year filter', async () => {
  stub.limits = { countries: ['Thailand'], from_year: 2020, to_year: 'x', source_types: ['nonsense'] };
  const r = await research(1, 'standard'); stub.limits = undefined; assert.equal(r.status, 'done', JSON.stringify(r.error));
  const b = await ok('GET', S(1)); const f = b.result.topics[0].findings;
  assert.deepEqual(f.map((x) => x.kind), ['fact', 'unverified', 'unverified', 'fact', 'hypothesis']);
  assert.ok(f[3].flags.includes('number_check')); assert.ok(!b.result.summary.includes('S999')); assert.ok(!JSON.stringify(b.result.tables).includes('S999'));
  assert.ok(!b.sources.some((s) => s.title.includes('old')), 'out-of-range year must be dropped');
  assert.ok(b.sources.some((s) => s.excluded === 'irrelevant'));
  const paper = b.sources.find((s) => s.doi); assert.equal(paper.doi_status, 'verified'); assert.equal(paper.read_level, 'abstract'); assert.equal(paper.abstract, 'We tested packs');
  const page = b.sources.find((s) => s.type === 'government'); assert.equal(page.read_level, 'full'); assert.ok(page.assessment.grade);
  assert.equal(b.history.length, 4); assert.equal(b.versions.length, 1); assert.equal(stub.tavilyBodies[0].start_date, '2020-01-01'); assert.equal(stub.tavilyBodies[0].country, 'thailand');
  assert.ok(planPrompt().includes('only place where the user states wishes and limits')); assert.equal(b.settings.source_types.length, 7);
});
test('levels do different work', async () => {
  const before = { ...stub.calls }; await research(9, 'quick'); const quick = stub.calls.gemini - before.gemini;
  const mid = { ...stub.calls }; const r = await research(9, 'academic'); assert.equal(r.status, 'done', JSON.stringify(r.error));
  assert.ok(stub.calls.gemini - mid.gemini > quick); assert.ok(r.log.some((x) => x.code === 'full_text' && x.ok === 1));
  const b = await ok('GET', S(9)); assert.deepEqual(b.result.second_check, { supported: 1, partial: 0, unsupported: 1, unchecked: 0 });
  assert.equal(b.result.topics[0].findings[3].kind, 'unverified'); assert.ok(['full', 'partial'].includes(b.sources.find((s) => s.doi).read_level));
});
test('limits come from the brief, not from an earlier search or a form', async () => {
  forget(); stub.limits = { countries: ['Japan', 'Thailand'] }; await research(1, 'quick'); assert.deepEqual([(await ok('GET', S(1))).settings.geo, (await ok('GET', S(1))).settings.countries, (await ok('GET', S(1))).settings.from], ['compare', 'Japan, Thailand', null]);
  forget(); stub.limits = undefined; await research(1, 'quick'); assert.equal((await ok('GET', S(1))).settings.geo, 'thailand');
  for (const [m, p] of [['PUT', ''], ['POST', '/plan'], ['POST', '/topics'], ['POST', '/assess'], ['POST', '/decisions'], ['POST', '/confirm']]) assert.equal((await call(m, S(1) + p, {})).status, 404, `${m} ${p} is gone`);
  assert.equal((await call('PUT', '/api/settings', { research_level: 'huge' })).status, 400);
});
test('conversation: objection keeps the conclusion, a good point changes it, a gap offers a search', async () => {
  assert.equal((await ok('GET', S(1))).working.text, 'draft [S1]');
  let r = await ok('POST', `${S(1)}/chat`, { text: 'NO กลุ่ม A' }); assert.deepEqual([r.stance, r.conclusion, r.search], ['disagree', '', null]); assert.equal(r.reply, 'echo NO กลุ่ม A [S1]');
  let b = await ok('GET', S(1)); assert.equal(b.working.text, 'draft [S1]'); assert.equal(b.messages.at(-1).meta.stance, 'disagree');
  r = await ok('POST', `${S(1)}/chat`, { text: 'SET CONCLUSION-ONE' }); b = await ok('GET', S(1)); assert.equal(b.working.text, 'CONCLUSION-ONE'); assert.ok(stub.prompts.at(-1).system.includes('draft [S1]'));
  r = await ok('POST', `${S(1)}/chat`, { text: 'FIND ราคา' }); assert.deepEqual(r.search, { mode: 'compare', focus: 'ราคา' }); assert.ok(stub.prompts.at(-1).system.includes('CONCLUSION-ONE'));
});
test('next stage: accepted conclusions travel on; later changes flag what used them', async () => {
  assert.equal((await call('POST', `${S(2)}/accept`)).status, 400, 'nothing to accept yet');
  await research(2, 'quick'); assert.ok(planPrompt().includes('(none confirmed yet)'), 'not accepted, not passed on');
  await ok('POST', `${S(1)}/accept`); let o = await ok('GET', '/api/projects/1'); assert.equal(o.stages[0].status, 'confirmed'); assert.equal(o.decisions[0].choice, 'CONCLUSION-ONE'); assert.ok(o.decisions[0].reason.includes('SET CONCLUSION-ONE')); assert.equal(o.decisions[0].ai_stance, 'conditional');
  await research(2, 'quick'); const p = planPrompt(); assert.ok(p.includes('CONCLUSION-ONE') && p.includes('Solo Economy?'));
  await ok('POST', `${S(2)}/accept`); assert.deepEqual((await ok('POST', `${S(2)}/accept`)).flagged, []); assert.equal((await ok('GET', '/api/projects/1')).decisions.length, 2, 'pressing next twice records once');
  await ok('POST', `${S(1)}/chat`, { text: 'SET CHANGED' }); assert.equal((await ok('GET', '/api/projects/1')).stages[1].status, 'confirmed', 'talk alone changes nothing later');
  assert.deepEqual((await ok('POST', `${S(1)}/accept`)).flagged.map((x) => x.n), [2, 9]);
  let b = await ok('GET', S(2)); assert.equal(b.status, 'needs_review'); assert.ok(b.review[0].before.includes('CONCLUSION-ONE'));
  assert.equal((await ok('POST', `${S(2)}/accept`)).flagged.length, 0); b = await ok('GET', S(2)); assert.equal(b.status, 'confirmed'); assert.equal(b.review.length, 0);
  assert.ok((await ok('PUT', '/api/projects/1', { brief: { budget: '9000' } })).flagged.length >= 2);
});
test('a follow-up search knows the conversation and keeps the chosen direction', async () => {
  await ok('POST', `${S(1)}/chat`, { text: 'SET ทิศทาง ก' });
  const r = await finish((await ok('POST', `${S(1)}/run`, { mode: 'more', focus: 'ราคา' })).id); assert.equal(r.status, 'done', JSON.stringify(r.error));
  const w = stub.prompts.filter((x) => x.prompt.startsWith('Write the study')).at(-1).prompt; assert.ok(w.includes('<data name="current_conclusion">\nทิศทาง ก') && w.includes('User: SET ทิศทาง ก')); assert.ok(planPrompt().includes('User: SET ทิศทาง ก'));
  const b = await ok('GET', S(1)); assert.ok(b.working.text.startsWith('draft [S')); assert.equal(b.messages.length, 10); assert.equal(b.status, 'needs_review');
  await ok('POST', `${S(1)}/chat`, { text: 'SET CHANGED' }); await ok('POST', `${S(1)}/accept`);
});
test('evaluation and exports', async () => {
  const e = await ok('POST', '/api/projects/1/evaluate'); assert.deepEqual(e.items.map((i) => [i.field, i.verdict]), [['question', 'partial'], ['budget', 'cannot_tell']]);
  const md = (await call('GET', '/api/projects/1/export/report.md')).text; assert.ok(md.includes('CHANGED') && md.includes('Doe, J. M. (2023)') && !md.includes('undefined'));
  const html = (await call('GET', '/api/projects/1/export/report.html')).text; assert.ok(html.includes('<table>') && !html.includes('undefined'));
  assert.ok((await call('GET', '/api/projects/1/export/slides.md')).text.startsWith('---\nmarp: true'));
});
test('nothing found: says so, invents nothing', async () => {
  forget(); stub.mode = 'nothing'; const r = await research(3, 'quick'); stub.mode = 'ok'; assert.equal(r.status, 'done');
  const b = await ok('GET', S(3)); assert.equal(b.result.insufficient, true); assert.equal(b.result.topics, undefined); assert.ok(b.working.text.includes('ยังไม่พบหลักฐานเพียงพอ'));
});
test('Tavily limit stops Tavily only and the result says it is incomplete', async () => {
  forget(); const before = stub.calls.tavily; stub.mode = 'tavily-limit'; const r = await research(4, 'quick'); stub.mode = 'ok';
  assert.equal(stub.calls.tavily - before, 1); assert.equal(r.status, 'done'); assert.equal((await ok('GET', S(4))).result.coverage.stopped[0].provider, 'tavily');
  assert.equal((await ok('GET', '/api/settings')).usage.find((u) => u.provider === 'tavily').remaining, 0);
});
test('follow-up: keeps sources and judgements, reuses searches, old result stays available', async () => {
  await ok('PUT', '/api/keys/tavily', { value: 'k' }); await research(9, 'quick');
  const before = await ok('GET', S(9)), g = stub.calls.gemini, t = stub.calls.tavily;
  assert.equal((await call('POST', `${S(9)}/run`, { mode: 'deep', focus: ' ' })).status, 400);
  const { id } = await ok('POST', `${S(9)}/run`, { mode: 'deep', focus: 'ราคาบรรจุภัณฑ์' }); const r = await finish(id); assert.equal(r.status, 'done', JSON.stringify(r.error));
  const p = stub.prompts.filter((x) => x.prompt.startsWith('Plan the evidence')).at(-1).prompt; assert.ok(p.includes('go DEEPER into: "ราคาบรรจุภัณฑ์"') && p.includes('already_found'));
  const b = await ok('GET', S(9)); assert.deepEqual([b.result.focus.mode, b.result.focus.enough, b.result.focus.answer.includes('S999')], ['deep', false, false]);
  for (const s of before.sources.filter((x) => !x.excluded)) assert.ok(b.sources.some((x) => x.num === s.num), 'earlier sources stay');
  assert.ok(r.log.some((x) => x.code === 'assess_reused' && x.n > 0)); assert.ok(r.log.some((x) => x.code === 'search' && x.cached)); assert.equal(stub.calls.tavily, t); assert.ok(stub.calls.gemini - g <= 3);
  assert.equal(b.versions.length, before.versions.length + 1);
  await ok('POST', `${S(9)}/use-run`, { run: before.result.run_id }); assert.equal((await ok('GET', S(9))).result.run_id, before.result.run_id); await ok('POST', `${S(9)}/use-run`, { run: id });
  assert.equal((await call('POST', `${S(8)}/use-run`, { run: id })).status, 404); assert.equal((await call('POST', `${S(8)}/run`, { mode: 'more', focus: 'x' })).status, 400);
});
test('one click: plans by itself; Crossref takes over when OpenAlex fails; short overload is waited out', async () => {
  forget(); stub.mode = 'openalex-down';
  let r = await finish((await ok('POST', `${S(8)}/run`, {})).id); stub.mode = 'ok'; assert.equal(r.status, 'done', JSON.stringify(r.error)); assert.equal(r.log[0].code, 'plan');
  assert.ok(r.log.some((x) => x.code === 'search' && x.provider === 'crossref' && x.found === 1));
  stub.mode = 'overloaded'; stub.fails = 2; const d = await call('POST', `${S(8)}/chat`, { text: 'a' }); assert.equal(d.status, 200);
  stub.fails = 9; assert.equal((await call('POST', `${S(8)}/chat`, { text: 'a' })).json.error.code, 'ai_busy'); stub.mode = 'ok';
});
test('same question with nothing changed costs no AI call', async () => {
  await ok('POST', '/api/projects/1/evaluate'); const n = stub.calls.gemini; assert.ok((await ok('POST', '/api/projects/1/evaluate')).reused); assert.equal(stub.calls.gemini, n);
  assert.equal((await ok('POST', '/api/projects/1/brief-review')).issues[0].field, 'consumers');
});
test('AI quota: stops, keeps sources, resumes later', async () => {
  forget(); const { id } = await ok('POST', `${S(5)}/run`, {}); await afterPlan(id); stub.mode = 'gemini-daily'; let r = await finish(id); assert.equal(r.status, 'failed'); assert.equal(r.error.code, 'quota');
  const n = stub.calls.gemini; assert.equal((await call('POST', `${S(5)}/chat`, { text: 'x' })).status, 429); assert.equal(stub.calls.gemini, n, 'no call may leave after the quota is gone');
  stub.mode = 'ok'; await ok('PUT', '/api/keys/gemini', { value: 'k2' }); const oa = stub.calls.openalex;
  await ok('POST', `/api/runs/${id}/resume`); r = await finish(id); assert.equal(r.status, 'done'); assert.equal(stub.calls.openalex, oa);
});
test('own limit is enforced before any call; Free Mode caps Tavily and blocks paid AI', async () => {
  let s = await ok('PUT', '/api/settings', { limits: { gemini: 0, tavily: 5000 } }); assert.equal(s.usage.find((u) => u.provider === 'tavily').limit, 1000);
  const n = stub.calls.gemini; assert.equal((await call('POST', `${S(5)}/chat`, { text: 'x' })).status, 429); assert.equal(stub.calls.gemini, n);
  await ok('PUT', '/api/settings', { limits: { gemini: null } });
  await ok('PUT', '/api/keys/openai_compatible', { value: 'k' });
  s = await ok('PUT', '/api/settings', { ai_provider: 'openai_compatible', oc_base_url: 'https://api.example.com/v1', oc_model: 'm' }); assert.ok(s.ai.locked && !s.ai.ready);
  assert.equal((await call('POST', `${S(5)}/chat`, { text: 'x' })).json.error.code, 'free_mode');
  await ok('PUT', '/api/settings', { ai_provider: 'gemini' });
});
test('malformed AI output is an error, not a result', async () => {
  stub.mode = 'bad-json'; const r = await call('POST', `${S(6)}/chat`, { text: 'x' }); const q = await finish((await ok('POST', `${S(6)}/run`, {})).id); stub.mode = 'ok'; assert.equal(r.json.error.code, 'ai_format'); assert.equal(q.error.code, 'ai_format'); assert.equal((await ok('GET', S(6))).working, null);
});
test('connection test: real outcome per service, no key in any answer', async () => {
  for (const k of ['gemini', 'tavily', 'openalex']) await ok('PUT', `/api/keys/${k}`, { value: `SECRET-${k}` });
  let r = await call('POST', '/api/test'); assert.deepEqual(['gemini', 'tavily', 'openalex'].map((k) => r.json.checks[k].ok), [true, true, true]); assert.ok(!r.text.includes('SECRET'));
  assert.ok(r.json.usage.find((u) => u.provider === 'tavily').used >= 40);
  await ok('PUT', '/api/keys/openalex', { value: 'BAD' }); assert.equal((await ok('GET', '/api/settings')).checks.openalex, undefined, 'a new key clears the old status');
  await ok('PUT', '/api/keys/gemini', { value: 'BAD' }); await ok('PUT', '/api/keys/tavily', { value: '' });
  r = await call('POST', '/api/test'); assert.deepEqual(['gemini', 'tavily', 'openalex'].map((k) => r.json.checks[k].error.code), ['bad_key', 'no_key', 'bad_key']);
});
test('backup restores a whole project and refuses other files', async () => {
  const file = (await call('GET', '/api/projects/1/export/backup.json')); assert.ok(!file.text.includes('SECRET'));
  const { ids: [id] } = await ok('POST', '/api/import', file.json); assert.notEqual(id, 1);
  for (const n of [1, 9]) { const [a, b] = [await ok('GET', `/api/projects/1/stages/${n}`), await ok('GET', `/api/projects/${id}/stages/${n}`)]; for (const k of ['conclusion', 'status', 'messages', 'working']) assert.deepEqual(b[k].length ?? b[k], a[k].length ?? a[k]); assert.deepEqual(b.result.topics, a.result.topics); assert.deepEqual(b.sources.map((s) => [s.num, s.assessment]), a.sources.map((s) => [s.num, s.assessment])); }
  const before = (await ok('GET', '/api/projects')).length;
  for (const bad of [{}, { ...file.json, stages: [] }, { ...file.json, run_sources: [{ run_id: 9999, source_id: 1 }] }, { ...file.json, runs: [{ ...file.json.runs[0], log: '{' }] }]) assert.equal((await call('POST', '/api/import', bad)).json.error.code, 'bad_backup');
  assert.equal((await ok('GET', '/api/projects')).length, before);
});
test('Gemini models are counted separately', async () => {
  await ok('PUT', '/api/keys/gemini', { value: 'k' }); const u = async () => (await ok('GET', '/api/settings')).usage.find((x) => x.provider === 'gemini');
  assert.ok((await u()).used > 0); await ok('PUT', '/api/settings', { gemini_model: 'gemini-3.8-flash' }); assert.deepEqual([(await u()).used, (await u()).limit], [0, 20]); await ok('PUT', '/api/settings', { gemini_model: 'gemini-3.5-flash-lite' });
});
test('Word and PowerPoint files, and a backup of everything', async () => {
  for (const f of ['report.docx', 'slides.pptx']) { const r = await fetch(`${root}/api/projects/1/export/${f}`); const b = Buffer.from(await r.arrayBuffer()); assert.equal(b.subarray(0, 2).toString(), 'PK'); assert.match(r.headers.get('content-disposition'), /attachment/); if (process.env.OFFICE_OUT) (await import('node:fs')).writeFileSync(join(process.env.OFFICE_OUT, f), b); }
  const all = (await call('GET', '/api/backup.json')).json, n = all.projects.length; const { ids } = await ok('POST', '/api/import', all); assert.equal(ids.length, n);
  const count = (await ok('GET', '/api/projects')).length; assert.equal((await call('POST', '/api/import', { ...all, projects: [all.projects[0], {}] })).status, 400); assert.equal((await ok('GET', '/api/projects')).length, count, 'a bad file changes nothing');
});
test('a backup file from version 0.1 still opens', async () => {
  const old = JSON.parse(readFileSync(new URL('./fixtures/v0.1-backup.json', import.meta.url))); const { ids: [id] } = await ok('POST', '/api/import', old);
  const s = await ok('GET', `/api/projects/${id}/stages/1`); assert.equal(s.conclusion, 'ข้อสรุปเดิม 1 [S1]'); assert.ok(s.result.topics.length && s.assessments.length && s.messages.length === 2); assert.equal((await ok('GET', `/api/projects/${id}`)).decisions.length, 4);
});
test('delete removes the project', async () => { await ok('DELETE', '/api/projects/1'); assert.equal((await call('GET', '/api/projects/1')).status, 404); });
