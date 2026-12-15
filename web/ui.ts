// Page layout and small form helpers. Plain server-rendered HTML, no build step, no branding.
import { html, raw } from 'hono/html';

type Html = ReturnType<typeof html>;
export type { Html };

const CSS = `
*{box-sizing:border-box}
body{margin:0;font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#1d1d1f;background:#f6f6f4}
header{background:#fff;border-bottom:1px solid #e2e2de;padding:10px 20px;display:flex;gap:20px;align-items:baseline;flex-wrap:wrap}
header b{font-size:16px}
header a{color:#444;text-decoration:none}
header a.on{color:#000;font-weight:600}
main{max-width:1100px;margin:0 auto;padding:20px}
h1{font-size:22px;margin:4px 0 16px}
h2{font-size:17px;margin:28px 0 10px}
a{color:#1a56b0}
.muted{color:#6b6b6b}
.small{font-size:13px}
.card{background:#fff;border:1px solid #e2e2de;border-radius:8px;padding:16px 18px;margin-bottom:16px}
table{border-collapse:collapse;width:100%;background:#fff;border:1px solid #e2e2de;border-radius:8px;overflow:hidden}
th,td{text-align:left;padding:8px 10px;border-bottom:1px solid #eeeeea;vertical-align:top}
th{background:#fafaf8;font-weight:600;font-size:13px;color:#555}
tr:last-child td{border-bottom:0}
form.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:12px 16px;align-items:end}
label{display:flex;flex-direction:column;font-size:13px;color:#444;gap:4px}
input,select,textarea{font:inherit;padding:7px 9px;border:1px solid #c9c9c4;border-radius:6px;background:#fff;width:100%}
textarea{min-height:90px}
button,.btn{font:inherit;padding:8px 14px;border-radius:6px;border:1px solid #1d1d1f;background:#1d1d1f;color:#fff;cursor:pointer;text-decoration:none;display:inline-block}
.btn.light{background:#fff;color:#1d1d1f}
.err{background:#fdecea;border:1px solid #f3b8b1;color:#8a1c12;padding:10px 14px;border-radius:6px;margin-bottom:14px;white-space:pre-wrap}
.ok{background:#e8f5e9;border:1px solid #b5dcb8;color:#1d5e22;padding:10px 14px;border-radius:6px;margin-bottom:14px}
dl{display:grid;grid-template-columns:max-content 1fr;gap:6px 18px;margin:0}
dt{color:#666}
dd{margin:0}
.parts{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:12px}
.part{background:#fff;border:1px solid #e2e2de;border-radius:8px;padding:12px 14px}
.part .n{font-size:22px;font-weight:600}
a.part{color:inherit;text-decoration:none;display:block}
a.part:hover,a.tile:hover{border-color:#1d1d1f}
.now{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px;margin:14px 0 6px}
.tile{background:#fff;border:1px solid #e2e2de;border-radius:8px;padding:12px 14px;display:flex;flex-direction:column;gap:2px;color:inherit;text-decoration:none}
.tile b{font-size:22px;line-height:1.2}
.warn{color:#9a3412;font-weight:600}
.tag{font-size:12px;padding:1px 7px;border-radius:10px;background:#eee;color:#555}
.tag.next{background:#fff4d6;color:#7a5600}
.req{color:#b3261e}
.lbl{display:block}
input,select{min-height:38px}
button,.btn{min-height:38px}
:focus-visible{outline:3px solid #1a56b0;outline-offset:2px}
td select{min-width:8.5em}
.pbar{margin:-4px 0 18px}
.pname{font-size:18px;margin:2px 0 8px}
.pname a{color:inherit;text-decoration:none}
.ptabs{display:flex;gap:4px;overflow-x:auto;border-bottom:1px solid #e2e2de;scrollbar-width:thin}
.ptabs a{flex:none;padding:8px 12px;color:#444;text-decoration:none;border-bottom:3px solid transparent;margin-bottom:-1px;white-space:nowrap}
.ptabs a:hover{color:#000}
.ptabs a.on{color:#000;font-weight:600;border-bottom-color:#1d1d1f}
.crumb{margin:-8px 0 6px}
details>summary{cursor:pointer}
details.box{background:#fff;border:1px solid #e2e2de;border-radius:8px;padding:12px 18px;margin-bottom:16px}
details.box>summary{font-weight:600}
details.box[open]>summary{margin-bottom:12px}
@media(max-width:760px){
  main{padding:14px 12px}
  header{padding:10px 12px;gap:14px}
  table{display:block;overflow-x:auto}
  h1{font-size:20px}
  .parts,.now{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
  table{font-size:13px}
  th,td{min-width:5.5em;padding:7px 8px}
  header{font-size:14px}
}
@media(max-width:440px){
  header b{display:none}
  .part,.tile{padding:10px 12px}
}
`;

export function page(title: string, active: string, body: Html | string): Html {
  const nav = [['/projects', 'Projects', 'projects'], ['/people', 'People', 'people'], ['/vendors', 'Vendors', 'vendors']];
  return html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · Architecture software</title><style>${raw(CSS)}</style></head>
<body><header><b>Architecture software</b>
${nav.map(([href, label, key]) => html`<a href="${href}" class="${key === active ? 'on' : ''}">${label}</a>`)}
</header><main>${body}</main></body></html>`;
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
  return html`<div class="pbar"><div class="small"><a href="/projects">All projects</a></div>
<div class="pname"><a href="${base}"><b>${p.code}</b> · ${p.name}</a></div>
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
