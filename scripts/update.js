// Updates the program files to the newest version of a branch. Never touches .env or data/.
// Use: npm run update      (or: node update.js, when this file was downloaded on its own into the project folder)
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';

const REPO = 'ninehodgg123-blip/-ai-research-assistant', BRANCH = process.env.UPDATE_BRANCH || 'mvp';
const API = process.env.UPDATE_API || 'https://api.github.com', RAW = process.env.UPDATE_RAW || 'https://raw.githubusercontent.com';
const root = process.cwd();
const stop = (m) => { console.error(`\nยังไม่ได้อัปเดต: ${m}\nไฟล์เดิมยังอยู่ครบ`); process.exit(1); };
const PROTECTED = /^(\.env($|\.(?!example$))|data(\/|$)|\.git(\/|$)|node_modules(\/|$))/;

if (!existsSync(join(root, 'package.json')) || !existsSync(join(root, 'server', 'index.js'))) stop('ต้องสั่งในโฟลเดอร์ที่มี package.json ของเว็บนี้');
const version = () => JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const before = version();

if (existsSync(join(root, '.git'))) {
  try { execFileSync('git', ['pull', '--ff-only', 'origin', BRANCH], { stdio: 'inherit' }); } catch { stop('git pull ไม่สำเร็จ อ่านข้อความด้านบน'); }
} else {
  const get = async (url) => { let r; try { r = await fetch(url, { headers: { 'user-agent': 'research-product-assistant-update' } }); } catch { stop('ต่อ GitHub ไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองใหม่'); } if (!r.ok) stop(`GitHub ตอบ HTTP ${r.status}`); return r; };
  console.log(`กำลังดูรายการไฟล์ล่าสุด (${BRANCH})`);
  const head = (await (await get(`${API}/repos/${REPO}/commits/${BRANCH}`)).json()).sha;
  const tree = await (await get(`${API}/repos/${REPO}/git/trees/${head}?recursive=1`)).json();
  if (tree.truncated) stop('รายการไฟล์ไม่ครบ');
  const files = tree.tree.filter((f) => f.type === 'blob' && !PROTECTED.test(f.path));
  if (files.some((f) => f.path.split('/').includes('..') || f.path.startsWith('/'))) stop('รายการไฟล์ผิดปกติ');
  const sha = (b) => createHash('sha1').update(`blob ${b.length}\0`).update(b).digest('hex');
  const temp = join(root, '.update-temp');
  rmSync(temp, { recursive: true, force: true });
  const changed = files.filter((f) => { const p = join(root, f.path); return !existsSync(p) || sha(readFileSync(p)) !== f.sha; });
  // Everything is downloaded and checked first; the program is only replaced when all files are good.
  for (const f of changed) {
    const body = Buffer.from(await (await get(`${RAW}/${REPO}/${head}/${f.path.split('/').map(encodeURIComponent).join('/')}`)).arrayBuffer());
    if (sha(body) !== f.sha) stop(`ไฟล์ ${f.path} ดาวน์โหลดไม่สมบูรณ์`);
    mkdirSync(dirname(join(temp, f.path)), { recursive: true }); writeFileSync(join(temp, f.path), body);
  }
  const keep = join(root, 'data', 'backups', `program-${before}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  const saveOld = (path) => { const to = join(keep, path); mkdirSync(dirname(to), { recursive: true }); copyFileSync(join(root, path), to); };
  for (const f of changed) {
    if (existsSync(join(root, f.path))) saveOld(f.path);
    mkdirSync(dirname(join(root, f.path)), { recursive: true }); renameSync(join(temp, f.path), join(root, f.path));
  }
  // Program files that no longer exist upstream are moved to the safety copy.
  const want = new Set(files.map((f) => f.path));
  const walk = (d) => readdirSync(join(root, d)).flatMap((n) => { const p = `${d}/${n}`; return statSync(join(root, p.split('/').join(sep))).isDirectory() ? walk(p) : [p]; });
  for (const d of ['server', 'public']) for (const p of walk(d)) if (!want.has(p)) { saveOld(p); rmSync(join(root, p)); }
  rmSync(temp, { recursive: true, force: true });
  console.log(`เปลี่ยน ${changed.length} ไฟล์`);
}
console.log(`\nอัปเดตแล้ว: ${before} → ${version()}\nคีย์ใน .env และข้อมูลใน data ไม่ถูกแตะ\nถ้าเว็บเปิดอยู่ ให้กด Ctrl+C แล้วสั่ง npm start ใหม่`);
