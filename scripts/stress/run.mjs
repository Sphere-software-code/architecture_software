// Stress test for the website, against the TEST database only (it refuses any other). Steps, from the project folder:
//   psql "$TEST_DATABASE_URL" -f scripts/stress/seed.sql            (60 throwaway projects, 4,800 tasks, hostile names)
//   WEB_PORT=8182 node --env-file=.env web/server.ts --test &        (a copy of the site on the test database)
//   node --env-file=.env scripts/stress/run.mjs <that server's pid>
//   psql "$TEST_DATABASE_URL" -f scripts/stress/clean.sql           (empties the test database again)
// It changes data (that is the point), so run it a second time only after clean.sql and seed.sql.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const pg = require('pg');
const { ACCESS, checkProjectRequest, checkTopRequest, visibleProjectIds } = await import('../../web/access.ts');

if (!/_test/.test(process.env.TEST_DATABASE_URL ?? '')) throw new Error('refusing: TEST_DATABASE_URL is not the test database');
const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL, max: 4 });
const q = async (s, a = []) => (await pool.query(s, a)).rows;
const B = 'http://127.0.0.1:8182';
const bugs = [];
const bug = (what) => { bugs.push(what); console.log('  BUG:', what); };

async function req(method, path, { who, body, headers = {} } = {}) {
  const h = { ...headers };
  if (who !== undefined) h.cookie = `as_person=${encodeURIComponent(who)}`;
  let b;
  if (body) { b = new URLSearchParams(body); h['content-type'] = 'application/x-www-form-urlencoded'; }
  const t0 = performance.now();
  try {
    const r = await fetch(B + path, { method, headers: h, body: b, redirect: 'manual' });
    const text = await r.text();
    return { status: r.status, loc: decodeURIComponent(r.headers.get('location') ?? ''), ms: performance.now() - t0, text, path, method };
  } catch (e) { return { status: 0, loc: '', ms: performance.now() - t0, text: String(e), path, method }; }
}
async function many(items, conc, fn) {
  let i = 0; const out = new Array(items.length);
  await Promise.all(Array.from({ length: conc }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : 0; };
const tally = (rs) => rs.reduce((m, r) => ((m[r.status] = (m[r.status] ?? 0) + 1), m), {});
const snapshot = async () => (await q(`SELECT md5(concat_ws('|',
  (SELECT string_agg(concat_ws(',', id, task_no, name, status, owner_person_id, planned_start, planned_end), ';' ORDER BY id) FROM task),
  (SELECT string_agg(concat_ws(',', task_id, depends_on_task_id), ';' ORDER BY task_id, depends_on_task_id) FROM task_dependency),
  (SELECT string_agg(concat_ws(',', task_id, role, vendor_id, person_id), ';' ORDER BY id) FROM task_participant),
  (SELECT string_agg(concat_ws(',', project_id, person_id, project_role, left_on), ';' ORDER BY project_id, person_id) FROM project_member),
  (SELECT string_agg(concat_ws(',', project_id, stage_id, status, planned_start, planned_end, actual_start, actual_end, notes), ';' ORDER BY project_id, stage_id) FROM project_stage),
  (SELECT string_agg(concat_ws(',', id, status), ';' ORDER BY id) FROM observation),
  (SELECT string_agg(concat_ws(',', id, number, title), ';' ORDER BY id) FROM drawing),
  (SELECT string_agg(concat_ws(',', id, status), ';' ORDER BY id) FROM drawing_revision),
  (SELECT count(*) FROM site_visit), (SELECT count(*) FROM space), (SELECT count(*) FROM measurement),
  (SELECT string_agg(concat_ws(',', id, full_name, role, is_active), ';' ORDER BY id) FROM person),
  (SELECT string_agg(concat_ws(',', id, name), ';' ORDER BY id) FROM vendor), (SELECT count(*) FROM vendor_trade),
  (SELECT string_agg(concat_ws(',', id, code, name, status, budget_amount), ';' ORDER BY id) FROM project))) AS h`))[0].h;

const people = await q(`SELECT id, role, full_name FROM person WHERE is_active ORDER BY id`);
const byName = (n) => people.find((p) => p.full_name === n);
const projects = await q(`SELECT p.id, p.code,
   (SELECT min(id) FROM site_visit v WHERE v.project_id = p.id) AS visit, (SELECT min(id) FROM drawing d WHERE d.project_id = p.id) AS drawing,
   (SELECT min(id) FROM space s WHERE s.project_id = p.id) AS room FROM project p WHERE p.code LIKE 'ST-%' ORDER BY p.id`);
const serverPid = process.argv[2];
const rss = async () => { try { const fs = await import('node:fs'); return Math.round(Number(/VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${serverPid}/status`, 'utf8'))[1]) / 1024); } catch { return -1; } };

// ---------------------------------------------------------------- A. many people reading at once
console.log(`\nA. Reading: ${people.length} people, ${projects.length} projects. Server memory ${await rss()} MB`);
const visible = new Map();
for (const p of people) visible.set(p.id, await visibleProjectIds(pool, { id: Number(p.id), full_name: p.full_name, role: p.role }, ACCESS[p.role]));
const projPages = (pr) => ['', '/tasks', '/tasks?view=list', '/stages', '/team', '/visits', '/rooms', '/problems', '/problems?all=1', '/vendors', '/drawings',
  `/tasks/${1 + Math.floor(Math.random() * 80)}`, `/visits/${pr.visit}`, `/drawings/${pr.drawing}`, `/rooms/${pr.room}`, '/edit', '/measurements'];
const jobs = [];
for (let i = 0; i < 4000; i++) {
  const who = people[Math.floor(Math.random() * people.length)];
  if (Math.random() < 0.15) { jobs.push({ who, path: ['/today', '/projects', '/people', '/vendors', '/projects?status=active'][i % 5] }); continue; }
  const pr = projects[Math.floor(Math.random() * projects.length)];
  const pages = projPages(pr); const page = pages[Math.floor(Math.random() * pages.length)];
  jobs.push({ who, pr, page, path: `/projects/${pr.code}${page}` });
}
const t0 = performance.now();
const reads = await many(jobs, 30, (j) => req('GET', j.path, { who: j.who.id }).then((r) => ({ ...r, j })));
const secs = (performance.now() - t0) / 1000;
let wrongDoor = 0;
for (const r of reads) {
  const { who, pr, page } = r.j; const a = ACCESS[who.role];
  let want;
  if (pr) {
    const vis = visible.get(who.id); const sees = vis === null || vis.includes(Number(pr.id));
    const rest = page.split('?')[0].replace(/^\//, '');
    want = !sees ? 403 : (await checkProjectRequest(a, 'GET', rest, async () => false)).ok ? 200 : 403;
  } else want = checkTopRequest(a, 'GET', r.path.split('?')[0]).ok ? 200 : 403;
  if (r.status !== want) { wrongDoor++; if (wrongDoor <= 5) bug(`${who.role} ${who.full_name.slice(0, 20)} GET ${r.path}: got ${r.status}, rules say ${want}`); }
}
const byRoute = {};
for (const r of reads) { const k = r.j.pr ? `/projects/X${r.j.page.replace(/\/\d+$/, '/N')}` : r.path; (byRoute[k] ??= []).push(r.ms); }
console.log(`  ${reads.length} page loads, 30 at a time, in ${secs.toFixed(1)} s (${(reads.length / secs).toFixed(0)} a second). Answers:`, tally(reads));
console.log(`  time per page: median ${pct(reads.map((r) => r.ms), 0.5).toFixed(0)} ms, 95% under ${pct(reads.map((r) => r.ms), 0.95).toFixed(0)} ms, slowest ${Math.max(...reads.map((r) => r.ms)).toFixed(0)} ms`);
console.log('  slowest kinds of page (95%):', Object.entries(byRoute).map(([k, v]) => [k, pct(v, 0.95)]).sort((x, y) => y[1] - x[1]).slice(0, 5).map(([k, v]) => `${k} ${v.toFixed(0)}ms`).join(', '));
console.log(`  pages that broke (5xx or no answer): ${reads.filter((r) => r.status >= 500 || r.status === 0).length}; refused or allowed against the rules: ${wrongDoor}. Server memory ${await rss()} MB`);
reads.filter((r) => r.status >= 500 || r.status === 0).slice(0, 3).forEach((r) => bug(`GET ${r.path} -> ${r.status} ${r.text.slice(0, 120)}`));

// ---------------------------------------------------------------- B. double clicks and races
console.log('\nB. Same button pressed many times at once');
const owner = byName('principal 1');
const errOf = (r) => (/[?&]err=([^&]*)/.exec(r.loc) ?? [])[1];
const show = (rs) => { const t = {}; for (const r of rs) { const k = r.status >= 500 ? `${r.status}!` : errOf(r) ? `refused: ${errOf(r).slice(0, 70)}` : r.status === 302 ? 'ok' : String(r.status); t[k] = (t[k] ?? 0) + 1; } return t; };
const broke = (name, rs) => rs.filter((r) => r.status >= 500 || r.status === 0).forEach((r) => bug(`${name}: ${r.status} ${r.text.slice(0, 160)}`));

{ // B1 task done 25x
  const pr = projects[9]; const t22 = (await q(`SELECT id FROM task WHERE project_id = $1 AND task_no = 22`, [pr.id]))[0].id;
  const notesBefore = Number((await q(`SELECT count(*) FROM notification`))[0].count);
  const rs = await Promise.all(Array.from({ length: 25 }, () => req('POST', `/projects/${pr.code}/tasks/21/status`, { who: owner.id, body: { status: 'done', back: `/projects/${pr.code}/tasks` } })));
  const st = (await q(`SELECT status FROM task WHERE project_id = $1 AND task_no = 21`, [pr.id]))[0].status;
  const notes = Number((await q(`SELECT count(*) FROM notification`))[0].count) - notesBefore;
  console.log(`  B1 "Mark done" on task #21, 25 presses: task is now ${st}; alerts sent ${notes}; answers`, show(rs));
  broke('B1', rs); if (st !== 'done') bug('B1 task not done');
  if (notes > 1) bug(`B1 ${notes} "can start" alerts for one finished task (expected 1)`);
  void t22;
}
{ // B2 same vendor 25x
  const pr = projects[10]; const v = (await q(`SELECT id FROM vendor WHERE name = 'Stress vendor 7'`))[0].id;
  const rs = await Promise.all(Array.from({ length: 25 }, () => req('POST', `/projects/${pr.code}/vendors`, { who: owner.id, body: { task_no: '22', vendor_id: String(v), role: 'doer', back: `/projects/${pr.code}/vendors` } })));
  const n = Number((await q(`SELECT count(*) FROM task_participant tp JOIN task t ON t.id = tp.task_id WHERE t.project_id = $1 AND t.task_no = 22 AND tp.vendor_id = $2`, [pr.id, v]))[0].count);
  console.log(`  B2 same vendor on task #22, 25 presses: on the task ${n} time(s); answers`, show(rs)); broke('B2', rs); if (n !== 1) bug(`B2 vendor on the task ${n} times`);
}
{ // B3 25 new tasks at once
  const pr = projects[11];
  const rs = await Promise.all(Array.from({ length: 25 }, (_, i) => req('POST', `/projects/${pr.code}/tasks`, { who: owner.id, body: { name: `Race task ${i}`, waits_on: '80' } })));
  const nos = (await q(`SELECT task_no FROM task WHERE project_id = $1 AND name LIKE 'Race task %' ORDER BY task_no`, [pr.id])).map((r) => r.task_no);
  console.log(`  B3 25 new tasks added at once: ${nos.length} saved, numbers #${nos[0]} to #${nos.at(-1)}, all different: ${new Set(nos).size === nos.length}; answers`, show(rs));
  broke('B3', rs); if (nos.length !== 25) bug(`B3 only ${nos.length} of 25 tasks saved`);
}
{ // B4 same project code 15x
  const rs = await Promise.all(Array.from({ length: 15 }, () => req('POST', `/projects`, { who: owner.id, body: { code: 'RACE-1', name: 'Race project', project_type: 'residential', status: 'enquiry' } })));
  const n = Number((await q(`SELECT count(*) FROM project WHERE code = 'RACE-1'`))[0].count);
  console.log(`  B4 same new project 15 presses: ${n} made; answers`, show(rs)); broke('B4', rs); if (n !== 1) bug(`B4 ${n} projects named RACE-1`);
}
{ // B5 stage buttons pressed by two people at once
  const pr = projects[12]; const page = await req('GET', `/projects/${pr.code}/stages`, { who: owner.id });
  const form = Object.fromEntries([...page.text.matchAll(/<input[^>]*name="(s\d+_[a-z_]+)"[^>]*value="([^"]*)"/g)].map((m) => [m[1], m[2]]));
  const st = await q(`SELECT s.id, s.sort_order FROM stage s ORDER BY s.sort_order`);
  const s4 = st[3].id, s5 = st[4].id;
  const rs = await Promise.all(Array.from({ length: 20 }, (_, i) => req('POST', `/projects/${pr.code}/stages`, { who: owner.id, body: { ...form, move: i % 2 ? `${s4}:done` : `${s5}:in_progress` } })));
  const now = await q(`SELECT s.sort_order, ps.status FROM project_stage ps JOIN stage s ON s.id = ps.stage_id WHERE ps.project_id = $1 AND s.sort_order IN (1,4,5) ORDER BY 1`, [pr.id]);
  console.log(`  B5 "Mark done" on stage 4 and "Start" on stage 5, 20 presses mixed: ${now.map((r) => `${r.sort_order} ${r.status}`).join(', ')}; ${Object.keys(form).length} form fields; answers`, show(rs));
  broke('B5', rs);
}
{ // B6 same person added to the team 20x
  const pr = projects[13]; const p = byName('designer 6');
  const rs = await Promise.all(Array.from({ length: 20 }, () => req('POST', `/projects/${pr.code}/team`, { who: owner.id, body: { person_id: String(p.id), project_role: 'designer' } })));
  const n = Number((await q(`SELECT count(*) FROM project_member WHERE project_id = $1 AND person_id = $2`, [pr.id, p.id]))[0].count);
  console.log(`  B6 same person added to the team 20 presses: on the team ${n} time(s); answers`, show(rs)); broke('B6', rs); if (n !== 1) bug(`B6 member ${n} times`);
}
{ // B7 two revisions issued for construction at once
  const pr = projects[14]; const d = (await q(`SELECT d.id FROM drawing d JOIN drawing_revision r ON r.drawing_id = d.id WHERE d.project_id = $1 GROUP BY d.id HAVING bool_and(r.status = 'for_review') LIMIT 1`, [pr.id]))[0].id;
  const r2 = (await q(`INSERT INTO drawing_revision (project_id, drawing_id, revision_code, status) VALUES ($1, $2, 'R1', 'for_review') RETURNING id`, [pr.id, d]))[0].id;
  const revs = (await q(`SELECT id FROM drawing_revision WHERE drawing_id = $1`, [d])).map((r) => r.id);
  const rs = await Promise.all(Array.from({ length: 20 }, (_, i) => req('POST', `/projects/${pr.code}/drawings/${d}/revisions/${revs[i % 2]}/issue`, { who: owner.id, body: {} })));
  const n = Number((await q(`SELECT count(*) FROM drawing_revision WHERE drawing_id = $1 AND status = 'issued_for_construction'`, [d]))[0].count);
  console.log(`  B7 two revisions "issued for construction" at once, 20 presses: ${n} issued; answers`, show(rs)); broke('B7', rs); if (n !== 1) bug(`B7 ${n} revisions issued`);
  void r2;
}
{ // B8 problem resolved 20x, by the site supervisor
  const pr = projects[15]; const site = (await q(`SELECT person_id FROM project_member WHERE project_id = $1 AND project_role = 'site_supervisor'`, [pr.id]))[0].person_id;
  const o = (await q(`SELECT id FROM observation WHERE project_id = $1 AND status = 'open' LIMIT 1`, [pr.id]))[0].id;
  const rs = await Promise.all(Array.from({ length: 20 }, () => req('POST', `/projects/${pr.code}/problems/${o}/status`, { who: site, body: { status: 'resolved', back: `/projects/${pr.code}/problems` } })));
  const st = (await q(`SELECT status FROM observation WHERE id = $1`, [o]))[0].status;
  console.log(`  B8 "Resolved" on one problem 20 presses: now ${st}; answers`, show(rs)); broke('B8', rs);
}

// ---------------------------------------------------------------- C. everyone trying what they may not do
console.log('\nC. Each role trying changes it is not allowed');
const pr = projects[19];
const mem = Object.fromEntries((await q(`SELECT project_role, min(person_id) AS id FROM project_member WHERE project_id = $1 GROUP BY 1`, [pr.id])).map((r) => [r.project_role, r.id]));
const outsiderLead = (await q(`SELECT pe.id FROM person pe WHERE pe.role = 'project_lead' AND NOT EXISTS (SELECT 1 FROM project_member m WHERE m.project_id = $1 AND m.person_id = pe.id) LIMIT 1`, [pr.id]))[0].id;
const accounts = byName('accounts 1').id;
const anyVendor = (await q(`SELECT id FROM vendor LIMIT 1`))[0].id;
const otherPerson = byName('designer 6').id;
const notMine = async (who) => (await q(`SELECT task_no FROM task WHERE project_id = $1 AND status = 'planned' AND task_no % 10 = 1 AND owner_person_id IS DISTINCT FROM $2 LIMIT 1`, [pr.id, who]))[0]?.task_no ?? 31;
const obs = (await q(`SELECT id FROM observation WHERE project_id = $1 AND status = 'open' LIMIT 1`, [pr.id]))[0].id;
const rev = (await q(`SELECT id FROM drawing_revision WHERE project_id = $1 AND status = 'for_review' LIMIT 1`, [pr.id]))[0].id;
const stForm = Object.fromEntries([...(await req('GET', `/projects/${pr.code}/stages`, { who: owner.id })).text.matchAll(/<input[^>]*name="(s\d+_[a-z_]+)"[^>]*value="([^"]*)"/g)].map((m) => [m[1], m[2]]));
const P = `/projects/${pr.code}`;
const W = (no) => ({
  team: [`${P}/team`, { person_id: String(otherPerson), project_role: 'designer' }], teamRole: [`${P}/team/${mem.designer}/role`, { project_role: 'principal' }],
  teamLeave: [`${P}/team/${mem.designer}/leave`, { left_on: '2026-12-15' }],
  stages: [`${P}/stages`, { ...stForm, move: `${Object.keys(stForm)[0].match(/\d+/)[0]}:not_started` }],
  vendors: [`${P}/vendors`, { task_no: '3', vendor_id: String(anyVendor), role: 'doer' }], taskVendor: [`${P}/tasks/3/vendors`, { vendor_id: String(anyVendor), role: 'checker' }],
  addTask: [`${P}/tasks`, { name: 'Hack' }], template: [`${P}/tasks/from-template`, { template: '1' }],
  editTask: [`${P}/tasks/${no}/edit`, { name: 'Hacked' }], prereq: [`${P}/tasks/${no}/prereq`, { depends_on: '75' }],
  people: [`${P}/tasks/${no}/people`, { person_id: String(mem.designer), role: 'doer' }], status: [`${P}/tasks/${no}/status`, { status: 'confirmed' }],
  edit: [`${P}/edit`, { name: 'Hacked project', code: pr.code }], visit: [`${P}/visits`, { visit_date: '2026-12-15', purpose: 'progress' }],
  problem: [`${P}/problems/${obs}/status`, { status: 'resolved' }], drawing: [`${P}/drawings`, { number: 'H-1', title: 'Hack', discipline: 'interior', first_revision: 'R0' }],
  revIssue: [`${P}/drawings/${pr.drawing}/revisions/${rev}/issue`, {}], room: [`${P}/rooms/${pr.room}`, { name: 'Hacked room' }],
  addProblem: [`${P}/visits/${pr.visit}/add-problem`, { category: 'leak', severity: 'low', description: 'Hack' }],
  newPerson: ['/people', { full_name: 'Hacker', role: 'principal' }], personEdit: [`/people/${owner.id}`, { full_name: 'Hacked', role: 'accounts' }],
  newVendor: ['/vendors', { name: 'Hack vendor' }], newProject: ['/projects', { code: 'HACK-1', name: 'Hack', project_type: 'residential' }],
});
const refusedFor = {
  designer: ['team', 'teamRole', 'teamLeave', 'stages', 'vendors', 'taskVendor', 'addTask', 'template', 'editTask', 'prereq', 'people', 'status', 'edit', 'newPerson', 'personEdit', 'newVendor', 'newProject'],
  site_supervisor: ['team', 'teamRole', 'stages', 'vendors', 'taskVendor', 'addTask', 'template', 'editTask', 'prereq', 'people', 'status', 'edit', 'drawing', 'revIssue', 'newPerson', 'personEdit', 'newVendor', 'newProject'],
  accounts: ['team', 'teamRole', 'stages', 'addTask', 'template', 'editTask', 'prereq', 'people', 'status', 'edit', 'visit', 'problem', 'drawing', 'revIssue', 'room', 'addProblem', 'newPerson', 'personEdit', 'newProject'],
  project_lead: ['newPerson', 'personEdit', 'newProject'],
};
const before = await snapshot();
const tries = [];
for (const [role, who] of [['designer', mem.designer], ['site_supervisor', mem.site_supervisor], ['accounts', accounts], ['project_lead', mem.project_lead]]) {
  const w = W(await notMine(who));
  for (const k of refusedFor[role]) tries.push({ role, who, k, url: w[k][0], body: w[k][1] });
}
const wAll = W(31);
for (const [k, [url, body]] of Object.entries(wAll)) {
  if (url.startsWith(P)) tries.push({ role: 'lead not on this project', who: outsiderLead, k, url, body });
  tries.push({ role: 'nobody signed in', who: undefined, k, url, body });
  for (const bad of ['abc', '0', '-1', '99999999999', "1' OR '1'='1", '1;2', ' ', '9'.repeat(400)]) tries.push({ role: `bad cookie ${bad.slice(0, 12)}`, who: bad, k, url, body });
}
const cres = await many(tries, 10, (t) => req('POST', t.url, { who: t.who, body: t.body, headers: { referer: `${B}${P}` } }).then((r) => ({ ...r, t })));
const after = await snapshot();
const leaked = cres.filter((r) => !(r.status === 403 || (r.status === 302 && (errOf(r) || r.loc.endsWith('/signin')))));
console.log(`  ${cres.length} refused tries (4 roles, an outsider, nobody, 8 forged cookies). Answers:`, tally(cres), ` data changed: ${before !== after ? 'YES' : 'no'}`);
leaked.slice(0, 8).forEach((r) => bug(`${r.t.role} POST ${r.t.url} (${r.t.k}) was not refused: ${r.status} ${r.loc}`));
if (before !== after) bug('a refused try changed data');

// ---------------------------------------------------------------- D. bad input, by the owner (allowed everything)
console.log('\nD. Bad input from someone allowed to change things');
const Q = projects[20]; const QP = `/projects/${Q.code}`;
const d = [
  ['GET', '/projects/NOPE-404'], ['GET', `${QP}/tasks/0`], ['GET', `${QP}/tasks/99999999`], ['GET', `${QP}/tasks/99999999999999999999`],
  ['GET', `${QP}/drawings/99999999999999999999`], ['GET', `${QP}/visits/99999999999999999999`], ['GET', `${QP}/rooms/-1`], ['GET', '/projects/%27%22%3E%3Cx%3E'],
  ['GET', '/people/99999999999999999999'], ['GET', '/vendors/99999999999999999999'], ['GET', `${QP}/tasks?view=<script>`], ['GET', `/projects?status=%27%22`],
  ['POST', `${QP}/tasks/22/status`, { status: 'bogus' }], ['POST', `${QP}/tasks/99999999999999999999/status`, { status: 'done' }],
  ['POST', `${QP}/tasks`, { name: '' }], ['POST', `${QP}/tasks`, { name: 'x'.repeat(200000) }], ['POST', `${QP}/tasks`, { name: 'Bad date', planned_start: 'notadate' }],
  ['POST', `${QP}/tasks`, { name: 'Bad prereq', waits_on: 'abc' }], ['POST', `${QP}/tasks`, { name: 'Missing prereq', waits_on: '99999' }],
  ['POST', `${QP}/tasks`, { name: 'Huge prereq', waits_on: '99999999999999999999' }], ['POST', `${QP}/tasks`, { name: 'Bad stage', stage_id: 'abc', trade_id: '-5' }],
  ['POST', `${QP}/vendors`, { task_no: 'abc', vendor_id: 'abc', role: 'boss' }], ['POST', `${QP}/vendors`, { task_no: '99999999999999999999', vendor_id: '1', role: 'doer' }],
  ['POST', `${QP}/team`, { person_id: 'abc', project_role: 'designer' }], ['POST', `${QP}/team`, { person_id: '99999999999999999999', project_role: 'king' }],
  ['POST', `${QP}/team/abc/role`, { project_role: 'designer' }], ['POST', `${QP}/stages`, { s1_status: 'nonsense', s1_planned_start: 'garbage', move: 'x:y' }],
  ['POST', `${QP}/edit`, { name: 'Ok name', code: Q.code, budget_amount: 'lots', carpet_area_sqft: '-5', target_handover_date: '2026-02-31' }],
  ['POST', `${QP}/problems/abc/status`, { status: 'resolved' }], ['POST', `${QP}/problems/${(await q(`SELECT id FROM observation WHERE project_id=$1 LIMIT 1`, [Q.id]))[0].id}/status`, { status: 'exploded' }],
  ['POST', `${QP}/drawings`, { number: '', title: '', discipline: 'magic' }], ['POST', `${QP}/visits`, { visit_date: 'yesterday' }],
  ['POST', `${QP}/visits/${Q.visit}/paste`, { text: '\u0000\u0001'.repeat(1000) + 'Living 12x10' }], ['POST', `${QP}/visits/${Q.visit}/paste`, { text: 'Living 1e308 x 1e308\nKitchen -3 x abc' }],
  ['POST', '/projects', { code: 'ST-1', name: 'Duplicate code', project_type: 'residential' }], ['POST', '/projects', { code: '   ', name: '' }],
  ['POST', '/people', { full_name: 'x'.repeat(5000), role: 'emperor' }], ['POST', '/vendors', { name: '' }],
  ['POST', `${QP}/tasks/22/status`, { status: 'done', back: 'https://evil.example/steal' }], ['POST', `${QP}/tasks/22/status`, { status: 'done', back: '//evil.example' }],
];
const dres = [];
for (const [m, path, body] of d) dres.push(await req(m, path, { who: owner.id, body }));
const badRedirect = [];
const r1 = await req('POST', `${QP}/team`, { who: byName('designer 1').id, body: { person_id: '1' }, headers: { referer: 'https://evil.example/x' } });
const r2 = await req('POST', `${QP}/tasks/22/status`, { who: byName('designer 1').id, body: { status: 'done' }, headers: { referer: '//evil.example/x' } });
for (const r of [...dres, r1, r2]) if (/evil\.example/.test(r.loc)) badRedirect.push(r);
console.log(`  ${dres.length} bad requests. Answers:`, tally(dres));
dres.forEach((r, i) => { if (r.status >= 500 || r.status === 0) bug(`${d[i][0]} ${d[i][1].slice(0, 70)} ${JSON.stringify(d[i][2] ?? '').slice(0, 60)} -> ${r.status} ${r.text.replace(/\s+/g, ' ').slice(0, 140)}`); });
console.log(`  sends people to another website: ${badRedirect.length}`); badRedirect.forEach((r) => bug(`redirect to ${r.loc}`));
const huge = (await q(`SELECT max(length(name)) AS n FROM task WHERE project_id = $1`, [Q.id]))[0].n;
console.log(`  longest task name stored: ${huge} characters`);

// ---------------------------------------------------------------- E. hostile names shown as text, not run
console.log('\nE. Names with HTML in them');
const pages = ['/projects', '/projects/ST-2', '/projects/ST-1/team', '/projects/ST-1/problems?all=1', '/projects/ST-1/tasks', '/projects/ST-1/tasks?view=list', '/projects/ST-1/tasks/5',
  '/projects/ST-1/rooms', '/vendors', '/people', '/signin', '/today', '/projects/ST-1', '/projects/ST-3', '/projects/ST-1/vendors?show=all'];
let unsafe = 0;
for (const pth of pages) {
  const r = await req('GET', pth, { who: owner.id });
  const hits = ['<script>alert', '<img src=x onerror', '<b>bold?</b>', '<i>Balcony</i>'].filter((s) => r.text.includes(s));
  if (hits.length) { unsafe++; bug(`${pth} shows raw HTML: ${hits.join(', ')}`); }
  if (r.status !== 200) bug(`${pth} -> ${r.status}`);
}
console.log(`  ${pages.length} pages checked, pages that let the HTML through: ${unsafe}`);

console.log(`\nServer memory at the end ${await rss()} MB`);
console.log(bugs.length ? `\n${bugs.length} PROBLEM(S) FOUND` : '\nNO PROBLEMS FOUND');
await pool.end();
