// One-project backup file: every saved row, no API keys and no settings.
import { all, get, now, run as sql, tx } from './db.js';
import { fail } from './errors.js';

const FORMAT = 'research-workspace-backup';
// Column lists are fixed here, so a file can never choose which columns are written.
const TABLES = {
  stages: ['n', 'status', 'scope', 'settings', 'topics', 'plan', 'conclusion', 'next_scope', 'confirmed_at', 'review', 'active_run', 'draft'],
  runs: ['id', 'n', 'status', 'level', 'queries', 'log', 'result', 'error', 'created_at', 'finished_at', 'mode', 'focus', 'base_run'],
  sources: ['id', 'num', 'key', 'data', 'content', 'created_at'],
  searches: ['run_id', 'n', 'provider', 'query', 'lang', 'round', 'results', 'error', 'created_at'],
  assessments: ['n', 'proposal', 'result', 'created_at'],
  decisions: ['n', 'kind', 'choice', 'reason', 'ai_stance', 'ai_advice', 'created_at'],
  messages: ['n', 'role', 'content', 'created_at', 'meta'],
  evaluations: ['result', 'created_at'],
};
const JSON_COLS = ['scope', 'settings', 'topics', 'plan', 'review', 'queries', 'log', 'result', 'data', 'brief', 'assessment'];

// Columns added after the first version: older files lack them, so these values are filled in.
const DEFAULTS = { mode: 'new', focus: '', draft: '', meta: '' };

export const exportAll = () => `{"format":"${FORMAT}-all","version":1,"projects":[${all('SELECT id FROM projects ORDER BY id').map((p) => exportBackup(p.id)).join(',')}]}`;
export function exportBackup(pid) {
  const p = get('SELECT name, brief, lang, created_at, updated_at FROM projects WHERE id=?', Number(pid)) || fail('not_found', 'project not found');
  const out = { format: FORMAT, version: 1, exported_at: now(), project: p };
  for (const [t, cols] of Object.entries(TABLES)) out[t] = all(`SELECT ${cols.join(',')} FROM ${t} WHERE project_id=? ORDER BY rowid`, Number(pid));
  out.run_sources = all('SELECT rs.run_id, rs.source_id, rs.assessment, rs.excluded FROM run_sources rs JOIN runs r ON r.id=rs.run_id WHERE r.project_id=?', Number(pid));
  return JSON.stringify(out);
}

export function importAny(b) {
  if (b?.format !== `${FORMAT}-all`) return [importBackup(b)];
  if (!Array.isArray(b.projects) || !b.projects.length) fail('bad_backup', 'This is not a valid backup file');
  return tx(() => b.projects.map((p) => importBackup(p, (f) => f()))); // all or nothing
}
export function importBackup(b, inTx = tx) {
  const bad = () => fail('bad_backup', 'This is not a valid backup file');
  if (b?.format !== FORMAT || b.version !== 1 || !b.project?.name) bad();
  const row = (r, cols) => cols.map((c) => {
    const v = r?.[c] ?? DEFAULTS[c] ?? null;
    if (v !== null && !['string', 'number'].includes(typeof v)) bad();
    if (JSON_COLS.includes(c) && v !== null) { try { JSON.parse(v); } catch { bad(); } }
    return v;
  });
  for (const t of [...Object.keys(TABLES), 'run_sources']) if (!Array.isArray(b[t])) bad();
  if (b.stages.map((s) => s.n).sort().join() !== '1,2,3,4,5,6,7,8,9') bad();
  try {
    return inTx(() => {
      const pid = Number(sql('INSERT INTO projects(name,brief,lang,created_at,updated_at) VALUES(?,?,?,?,?)', ...row(b.project, ['name', 'brief', 'lang', 'created_at']), now()).lastInsertRowid);
      const ids = { runs: new Map(), sources: new Map() };
      for (const [t, cols] of Object.entries(TABLES)) {
        const keep = cols.filter((c) => c !== 'id');
        for (const r of b[t]) {
          const v = row(r, keep);
          if (t === 'searches') v[0] = ids.runs.get(r.run_id) ?? null;
          if (t === 'runs' && r.status === 'running') v[keep.indexOf('status')] = 'interrupted';
          const id = sql(`INSERT INTO ${t}(project_id,${keep.join(',')}) VALUES(?${',?'.repeat(keep.length)})`, pid, ...v).lastInsertRowid;
          ids[t]?.set(r.id, Number(id));
        }
      }
      for (const r of b.run_sources) {
        const run = ids.runs.get(r.run_id), src = ids.sources.get(r.source_id);
        if (!run || !src) bad();
        sql('INSERT INTO run_sources(run_id,source_id,assessment,excluded) VALUES(?,?,?,?)', run, src, ...row(r, ['assessment', 'excluded']));
      }
      for (const s of b.stages) if (s.active_run) sql('UPDATE stages SET active_run=? WHERE project_id=? AND n=?', ids.runs.get(s.active_run) ?? null, pid, s.n);
      for (const r of b.runs) if (r.base_run) sql('UPDATE runs SET base_run=? WHERE id=?', ids.runs.get(r.base_run) ?? null, ids.runs.get(r.id));
      return pid;
    });
  } catch (e) { if (e.code === 'bad_backup') throw e; bad(); }
}
