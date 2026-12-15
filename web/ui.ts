// Page layout and small form helpers. Plain server-rendered HTML, no build step.
import { html, raw } from 'hono/html';

type Html = ReturnType<typeof html>;
export type { Html };

const CSS = `
:root{--bg:#f4f3f1;--surface:#fff;--ink:#1c1917;--ink2:#44403c;--muted:#78716c;--line:#e7e5e4;--line2:#d6d3d1;
--accent:#1d5c63;--accent-soft:#e6f0f0;--warn:#b45309;--bad:#b42318;--good:#15803d;--radius:12px;
--shadow:0 1px 2px rgba(28,25,23,.05),0 1px 3px rgba(28,25,23,.04);--shadow-up:0 4px 14px rgba(28,25,23,.08)}
*{box-sizing:border-box;min-width:0}
html{-webkit-text-size-adjust:100%}
body{margin:0;font:15px/1.55 Inter,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--ink);background:var(--bg);
font-feature-settings:"cv11","ss01";-webkit-font-smoothing:antialiased}
.app{display:grid;grid-template-columns:232px minmax(0,1fr);min-height:100vh;background:linear-gradient(to right,#1c1917 232px,transparent 232px)}
.side{background:#1c1917;color:#e7e5e4;padding:18px 12px;position:sticky;top:0;height:100vh;display:flex;flex-direction:column;gap:22px}
.brand{display:flex;align-items:center;gap:10px;color:#fff;text-decoration:none;padding:4px 8px;font-weight:600;line-height:1.2;font-size:14px}
.logo{width:32px;height:32px;border-radius:8px;background:var(--accent);display:grid;place-items:center;flex:none}
.logo svg{width:18px;height:18px}
.side nav{display:flex;flex-direction:column;gap:2px}
.side nav a{display:flex;align-items:center;gap:10px;padding:9px 10px;border-radius:8px;color:#d6d3d1;text-decoration:none;font-size:14px;font-weight:500}
.side nav a svg{width:18px;height:18px;flex:none;opacity:.8}
.side nav a:hover{background:#292524;color:#fff}
.side nav a.on{background:#2f2a27;color:#fff;box-shadow:inset 3px 0 0 #5eb8b2}
.side-foot{margin-top:auto;font-size:12px;color:#a8a29e;padding:0 10px}
main{width:100%;max-width:1240px;padding:28px 36px 60px}
h1{font-size:24px;line-height:1.2;font-weight:700;letter-spacing:-.01em;margin:4px 0 18px}
h2{font-size:16px;font-weight:650;margin:30px 0 12px}
h3{font-size:14px}
a{color:var(--accent);text-underline-offset:2px}
.muted{color:var(--muted)}
.small{font-size:13px}
.card{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:18px 20px;margin-bottom:16px;box-shadow:var(--shadow)}
table{border-collapse:separate;border-spacing:0;width:100%;background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);overflow:hidden;box-shadow:var(--shadow)}
th,td{text-align:left;padding:10px 12px;border-bottom:1px solid #f0efed;vertical-align:top}
th{background:#fafaf9;font-weight:600;font-size:12.5px;color:var(--muted);border-bottom:1px solid var(--line)}
tr:last-child td{border-bottom:0}
tbody tr:hover td,table tr:hover td{background:#fcfcfb}
td a{font-weight:500}
form.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:14px 18px;align-items:end}
label{display:flex;flex-direction:column;font-size:13px;color:var(--ink2);font-weight:500;gap:6px}
.lbl{display:block}
input,select,textarea{font:inherit;font-size:15px;font-weight:400;color:var(--ink);padding:8px 11px;border:1px solid var(--line2);border-radius:8px;background:#fff;width:100%;min-height:40px;transition:border-color .15s,box-shadow .15s}
input:hover,select:hover,textarea:hover{border-color:#a8a29e}
input:focus,select:focus,textarea:focus{outline:0;border-color:var(--accent);box-shadow:0 0 0 3px rgba(29,92,99,.15)}
input[type=checkbox]{width:auto;min-height:0;accent-color:var(--accent)}
textarea{min-height:96px;resize:vertical}
button,.btn{font:inherit;font-size:14px;font-weight:600;padding:9px 16px;min-height:40px;border-radius:8px;border:1px solid var(--ink);background:var(--ink);color:#fff;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;justify-content:center;gap:6px;white-space:nowrap;transition:background .15s,box-shadow .15s}
button:hover,.btn:hover{background:#000;box-shadow:var(--shadow-up)}
.btn.light,button.light{background:#fff;color:var(--ink);border-color:var(--line2)}
.btn.light:hover,button.light:hover{background:#fafaf9;border-color:#a8a29e}
td button,td .btn{padding:5px 11px;min-height:32px;font-size:13px}
:focus-visible{outline:3px solid rgba(29,92,99,.45);outline-offset:2px}
.err{background:#fef3f2;border:1px solid #fecdca;border-left:4px solid var(--bad);color:#7a271a;padding:11px 14px;border-radius:8px;margin-bottom:16px;white-space:pre-wrap}
.ok{background:#f0fdf4;border:1px solid #bbf7d0;border-left:4px solid var(--good);color:#14532d;padding:11px 14px;border-radius:8px;margin-bottom:16px}
dl{display:grid;grid-template-columns:max-content 1fr;gap:8px 22px;margin:0}
dt{color:var(--muted);font-size:14px}
dd{margin:0}
.parts{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:12px}
.part{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:16px 18px;box-shadow:var(--shadow)}
.part .n{font-size:26px;font-weight:700;letter-spacing:-.02em;margin-right:4px}
.part b{font-weight:600}
a.part{color:inherit;text-decoration:none;display:block;transition:box-shadow .15s,transform .15s,border-color .15s}
a.part:hover,a.tile:hover{border-color:var(--line2);box-shadow:var(--shadow-up);transform:translateY(-1px)}
.now{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px;margin:18px 0 8px}
.tile{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:16px 18px;display:flex;flex-direction:column;gap:3px;color:inherit;text-decoration:none;box-shadow:var(--shadow);transition:box-shadow .15s,transform .15s}
.tile>.small:first-child,.tile>a.small:first-child{text-transform:none;font-weight:600;color:var(--muted);text-decoration:none}
.tile b{font-size:26px;line-height:1.15;font-weight:700;letter-spacing:-.02em;margin-bottom:2px}
.tile .small a{color:var(--ink2);text-decoration:none}.tile .small a:hover{color:var(--accent);text-decoration:underline}
.warn{color:var(--warn);font-weight:600}
.tag{font-size:12px;font-weight:600;padding:2px 9px;border-radius:999px;background:#f5f5f4;color:var(--ink2);border:1px solid var(--line)}
.tag.next{background:#fffbeb;color:#92400e;border-color:#fde68a}
.req{color:var(--bad)}
td select{min-width:8.5em;min-height:34px;padding:5px 8px;font-size:14px}
.pbar{margin:0 0 22px}
.crumbs{font-size:13px;color:var(--muted);margin-bottom:6px}
.crumbs a{color:var(--muted);text-decoration:none}.crumbs a:hover{color:var(--accent)}
.pname{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:0 0 14px}
.pname a{color:inherit;text-decoration:none}
.pname .title{font-size:24px;font-weight:700;letter-spacing:-.015em;line-height:1.2}
.code{font-size:12px;font-weight:700;letter-spacing:.02em;padding:3px 8px;border-radius:6px;background:var(--accent-soft);color:var(--accent)}
.ptabs{display:flex;gap:2px;overflow-x:auto;border-bottom:1px solid var(--line);scrollbar-width:none}
.ptabs::-webkit-scrollbar{display:none}
.ptabs a{flex:none;padding:10px 14px;color:var(--muted);text-decoration:none;font-size:14px;font-weight:500;border-bottom:2px solid transparent;margin-bottom:-1px;white-space:nowrap;border-radius:6px 6px 0 0}
.ptabs a:hover{color:var(--ink);background:#eceae7}
.ptabs a.on{color:var(--ink);font-weight:600;border-bottom-color:var(--accent)}
.pbar+h1{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.crumb{margin:-12px 0 4px;color:var(--muted)}
.crumb a{color:var(--muted)}
details>summary{cursor:pointer}
details.box{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:0;margin-bottom:12px;box-shadow:var(--shadow)}
details.box>summary{font-weight:600;padding:14px 18px;list-style:none;display:flex;align-items:center;gap:10px}
details.box>summary::-webkit-details-marker{display:none}
details.box>summary::before{content:"";width:7px;height:7px;border-right:2px solid var(--muted);border-bottom:2px solid var(--muted);transform:rotate(-45deg);transition:transform .15s;flex:none}
details.box[open]>summary::before{transform:rotate(45deg)}
details.box>summary:hover{background:#fafaf9;border-radius:var(--radius)}
details.box>:not(summary){margin:0 18px 18px}
details.box .card{box-shadow:none}
details.box form.card{border:0;padding:0;margin:0 18px 18px;box-shadow:none;background:none}
.head{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:14px}
.head h1{margin:0}
@media(max-width:900px){
  .app{grid-template-columns:minmax(0,1fr);background:none}
  .side{position:static;height:auto;flex-direction:row;align-items:center;padding:10px 12px;gap:12px;overflow-x:auto}
  .side nav{flex-direction:row}
  .side nav a{padding:7px 10px}
  .side-foot,.brand .bt{display:none}
  main{padding:18px 14px 48px}
  table{display:block;overflow-x:auto;font-size:13px}
  th,td{min-width:5.5em;padding:8px 9px}
  h1{font-size:21px}
  .pname .title{font-size:20px}
  .parts,.now{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
  .part,.tile{padding:12px 13px}
  .part .n,.tile b{font-size:22px}
}
`;

const ICONS: Record<string, string> = { projects: '<path d="M3 7.5A2.5 2.5 0 0 1 5.5 5h3.2l2 2h7.8A2.5 2.5 0 0 1 21 9.5v8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z"/>', people: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.8c2 .7 3.2 2.4 3.6 5.2"/>', vendors: '<path d="M4 10v10h16V10"/><path d="M3 4h18l-1.5 6h-15z"/><path d="M9.5 20v-5.5h5V20"/>' };
const icon = (k: string) => raw(`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[k]}</svg>`);
const LOGO = raw('<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 20h18M5 20V9l7-5 7 5v11"/><path d="M9.5 20v-6h5v6"/></svg>');

export function page(title: string, active: string, body: Html | string): Html {
  const nav = [['/projects', 'Projects', 'projects'], ['/people', 'People', 'people'], ['/vendors', 'Vendors', 'vendors']];
  return html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · Architecture software</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap">
<style>${raw(CSS)}</style></head>
<body><div class="app"><aside class="side">
<a class="brand" href="/projects"><span class="logo">${LOGO}</span><span class="bt">Architecture<br>software</span></a>
<nav>${nav.map(([href, label, key]) => html`<a href="${href}" class="${key === active ? 'on' : ''}">${icon(key)}${label}</a>`)}</nav>
<div class="side-foot">Studio only · private</div>
</aside><main>${body}</main></div></body></html>`;
}

/** Project name and the menu of its sections, shown at the top of every project screen. */
const TABS: [string, string][] = [['', 'Overview'], ['team', 'Team'], ['stages', 'Stages'], ['visits', 'Site visits'], ['rooms', 'Rooms'],
  ['problems', 'Problems'], ['tasks', 'Tasks'], ['vendors', 'Vendors'], ['drawings', 'Drawings']];
const TAB_JS = `{const nav=document.currentScript.previousElementSibling,path=location.pathname;let best=null,len=-1;
for(const a of nav.querySelectorAll('a')){const h=a.getAttribute('href'),m=a.dataset.also;
const hit=a.dataset.tab===''?path===h:(path===h||path.startsWith(h+'/')||(m&&path.startsWith(m)));
if(hit&&h.length>len){best=a;len=h.length}}if(best){best.classList.add('on');best.setAttribute('aria-current','page')}}`;

export function projectBar(p: Record<string, any>, extra?: Html | string): Html {
  const base = `/projects/${encodeURIComponent(p.code)}`;
  return html`<div class="pbar"><div class="crumbs"><a href="/projects">Projects</a> / ${p.code}</div>
<div class="pname"><a href="${base}" class="title">${p.name}</a><span class="code">${p.code}</span></div>
<nav class="ptabs" aria-label="Project sections">${TABS.map(([k, l]) => html`<a href="${k ? `${base}/${k}` : base}" data-tab="${k}"
 ${k === 'rooms' ? raw(`data-also="${base}/measurements"`) : ''}>${l}</a>`)}</nav><script>${raw(TAB_JS)}</script></div>
${extra ? html`<p class="small crumb">${extra}</p>` : ''}`;
}

export const errorBox = (msg: string | null | undefined) => (msg ? html`<div class="err">${msg}</div>` : '');
export const okBox = (msg: string | null | undefined) => (msg ? html`<div class="ok">${msg}</div>` : '');

type Val = string | number | null | undefined;
const v = (x: Val) => (x == null ? '' : String(x));

export function input(name: string, label: string, value: Val, opts: { type?: string; required?: boolean; placeholder?: string; step?: string } = {}): Html {
  return html`<label><span class="lbl">${label}${opts.required ? html` <span class="req">*</span>` : ''}</span>
<input name="${name}" type="${opts.type ?? 'text'}" value="${v(value)}" ${opts.required ? raw('required') : ''}
 placeholder="${opts.placeholder ?? ''}" ${opts.step ? raw(`step="${opts.step}"`) : ''}></label>`;
}

export function select(name: string, label: string, options: (string | [string, string])[], value: Val, opts: { blank?: string; required?: boolean } = {}): Html {
  const opt = (o: string | [string, string]) => {
    const [val, text] = Array.isArray(o) ? o : [o, o.replaceAll('_', ' ')];
    return html`<option value="${val}" ${val === v(value) ? raw('selected') : ''}>${text}</option>`;
  };
  return html`<label><span class="lbl">${label}${opts.required ? html` <span class="req">*</span>` : ''}</span><select name="${name}">
${opts.blank !== undefined ? html`<option value="">${opts.blank}</option>` : ''}${options.map(opt)}</select></label>`;
}

export function textarea(name: string, label: string, value: Val): Html {
  return html`<label><span class="lbl">${label}</span><textarea name="${name}">${v(value)}</textarea></label>`;
}

/** Postgres error → one readable sentence (the database's own messages are written for people). */
const CONSTRAINT_MESSAGES: Record<string, string> = {
  project_code_key: 'A project with that code already exists. Pick another code.',
  project_check: 'The target handover date is before the start date.',
  project_carpet_area_sqft_check: 'Carpet area must be more than 0.',
  project_budget_amount_check: 'Budget cannot be negative.',
  project_code_check: 'Code cannot be blank.',
  project_name_check: 'Project name cannot be blank.',
  client_name_check: 'Client name cannot be blank.',
  person_email_uq: 'Someone else already has that email.',
  person_full_name_check: 'Name cannot be blank.',
  project_member_pkey: 'They are already on this team.',
  project_member_check: 'The left date is before the date they joined.',
  site_visit_purpose_check: 'Pick a purpose from the list.',
  task_check: 'The planned end is before the planned start.',
  task_check1: 'The actual end is before the actual start.',
  task_name_check: 'The task needs a name.',
  task_project_id_owner_person_id_fkey: 'The owner must be on the project team (add them on the Team page first).',
  task_dependency_check: 'A task cannot be its own prerequisite.',
  task_dependency_pkey: 'That is already a prerequisite of this task.',
  task_participant_project_id_person_id_fkey: 'Only people on the project team can be put on a task.',
  project_stage_check: 'A planned end is before its planned start.',
  project_stage_check1: 'An actual end is before its actual start.',
};

export function dbMessage(e: unknown): string {
  const err = e as { code?: string; message?: string; constraint?: string; detail?: string };
  if (err.constraint && CONSTRAINT_MESSAGES[err.constraint]) return CONSTRAINT_MESSAGES[err.constraint];
  // Messages raised by the database's own rules (order of work, vendor trades) are written for people.
  const hint = (e as { hint?: string }).hint;
  if (err.code === '23514' && !err.constraint && err.message) {
    const plain = (t: string) => t.replace(' (no vendor_trade row)', '').replace('in vendor_trade', "on the vendor's page");
    return hint ? `${plain(err.message)}. ${plain(hint)}` : plain(err.message);
  }
  if (err.code === '23505') return err.constraint ? `That already exists (${err.constraint}).` : (err.message ?? 'That already exists.');
  if (err.code === '23514' && err.constraint) return `A value is not allowed (${err.constraint}).`;
  if (err.code === '23502') {
    const col = (e as { column?: string }).column ?? 'a required field';
    return col === 'name' || col === 'full_name' ? 'A name is needed.' : `Fill in ${col.replaceAll('_', ' ')}.`;
  }
  if (err.code === '22007' || err.code === '22008') return 'A date is not valid.';
  if (err.code === '22P02') return 'A number is not valid.';
  return err.message ?? String(e);
}

/** A moment in India time, e.g. 15 Dec 2026, 2:05 pm. */
export const fmtTime = (d: Date) => d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });

export const fmtDate = (d: Date | string | null) =>
  d == null ? '' : typeof d === 'string' ? d : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
