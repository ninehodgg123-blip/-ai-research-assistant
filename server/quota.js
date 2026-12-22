// Local usage guard. Every external call goes through reserve(); when a limit is reached the call is refused.
// There is no fallback to another provider, so a paid service can never start by itself.
import { get, run, getSetting } from './db.js';
import { getKey } from './secrets.js';
import { AppError } from './errors.js';

const dayIn = (tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());
const PERIOD = {
  pacific: () => dayIn('America/Los_Angeles'),
  utc: () => dayIn('UTC'),
  month: () => dayIn('UTC').slice(0, 7),
};
// rpm = calls allowed in any 60 seconds.
export const PROVIDERS = {
  gemini: { label: 'Gemini API', period: 'pacific', limit: 200, rpm: 8, unit: 'requests' },
  openai_compatible: { label: 'OpenAI-compatible API', period: 'utc', limit: 50, rpm: 20, unit: 'requests' },
  tavily: { label: 'Tavily', period: 'month', limit: 1000, max: 1000, rpm: 60, unit: 'credits' },
  openalex: { label: 'OpenAlex', period: 'utc', limit: () => (getKey('openalex') ? 900 : 90), rpm: 120, unit: 'searches' },
  crossref: { label: 'Crossref', period: 'utc', limit: 1000, rpm: 60, unit: 'requests' },
  semanticscholar: { label: 'Semantic Scholar', period: 'utc', limit: 300, rpm: 40, unit: 'requests' },
};

export function limitOf(p) {
  const d = PROVIDERS[p];
  const base = typeof d.limit === 'function' ? d.limit() : d.limit;
  const custom = getSetting('limits', {})[p];
  const v = Number.isFinite(custom) ? custom : base;
  return d.max && getSetting('free_mode', true) ? Math.min(v, d.max) : v;
}
const periodOf = (p) => PERIOD[PROVIDERS[p].period]();
const row = (p) => get('SELECT used, blocked FROM usage WHERE provider=? AND period=?', p, periodOf(p)) || { used: 0, blocked: null };

export function usage(p) {
  const r = row(p), limit = limitOf(p);
  return { provider: p, label: PROVIDERS[p].label, unit: PROVIDERS[p].unit, resets: PROVIDERS[p].period, used: r.used, limit, blocked: r.blocked, remaining: r.blocked ? 0 : Math.max(0, limit - r.used) };
}
const add = (p, n) => run('INSERT INTO usage(provider,period,used) VALUES(?,?,?) ON CONFLICT(provider,period) DO UPDATE SET used=MAX(0,used+excluded.used)', p, periodOf(p), n);
export function block(p, why) {
  run('INSERT INTO usage(provider,period,used,blocked) VALUES(?,?,0,?) ON CONFLICT(provider,period) DO UPDATE SET blocked=excluded.blocked', p, periodOf(p), why);
}
export const unblock = (p) => run('UPDATE usage SET blocked=NULL WHERE provider=? AND period=?', p, periodOf(p));
export function syncUsed(p, used) { const r = row(p); if (used > r.used) add(p, used - r.used); }

export const quotaError = (p) => new AppError('quota', `${PROVIDERS[p].label}: quota reached`, { provider: p, resets: PROVIDERS[p].period });

const recent = {};
const PACED = process.env.DISABLE_PACING !== '1'; // only the automated tests turn this off
async function pace(p) {
  if (!PACED) return;
  const { rpm } = PROVIDERS[p], q = (recent[p] ||= []);
  for (;;) {
    const t = Date.now();
    while (q.length && t - q[0] > 60_000) q.shift();
    if (q.length < rpm) { q.push(t); return; }
    await new Promise((r) => setTimeout(r, 60_050 - (t - q[0])));
  }
}
/** Runs fn after charging the local counter. The charge is returned only if the request never got a response. */
export async function metered(p, units, fn) {
  if (usage(p).remaining < units) throw quotaError(p);
  add(p, units);
  try { await pace(p); return await fn(); } catch (e) { if (e.code === 'network') add(p, -units); throw e; }
}
