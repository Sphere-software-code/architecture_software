// Page layout and small form helpers. Plain server-rendered HTML, no build step.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { html, raw } from 'hono/html';

type Html = ReturnType<typeof html>;
export type { Html };

/** The built Tailwind stylesheet (npm run css); its hash busts the browser cache after a rebuild. */
export const APP_CSS = (() => { try { return readFileSync(new URL('./public/app.css', import.meta.url), 'utf8'); } catch { return ''; } })();
const CSS_VER = createHash('sha1').update(APP_CSS).digest('hex').slice(0, 8);

/** Opens the page's add form (dialog#add) from a [data-add] button or a #add link; closes menus on an outside click. */
const UI_JS = `{const d=document.getElementById('add');
const open=()=>{if(!d)return;if(d.showModal){if(!d.open)d.showModal()}else d.open=true};
if(d){if(d.hasAttribute('data-open')||location.hash==='#add')open();
d.addEventListener('click',e=>{if(e.target===d)d.close()});
d.addEventListener('close',()=>{if(location.hash==='#add')history.replaceState(null,'',location.pathname+location.search)});}
addEventListener('hashchange',()=>{if(location.hash==='#add')open()});
for(const b of document.querySelectorAll('[data-add]'))b.addEventListener('click',open);
document.addEventListener('click',e=>{for(const m of document.querySelectorAll('details[data-menu][open]'))if(!m.contains(e.target))m.open=false});}`;

const ICONS: Record<string, string> = { projects: '<path d="M3 7.5A2.5 2.5 0 0 1 5.5 5h3.2l2 2h7.8A2.5 2.5 0 0 1 21 9.5v8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z"/>', people: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.8c2 .7 3.2 2.4 3.6 5.2"/>', vendors: '<path d="M4 10v10h16V10"/><path d="M3 4h18l-1.5 6h-15z"/><path d="M9.5 20v-5.5h5V20"/>' };
const icon = (k: string) => raw(`<svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[k]}</svg>`);
const LOGO = raw('<svg class="size-4" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 20h18M5 20V9l7-5 7 5v11"/><path d="M9.5 20v-6h5v6"/></svg>');

export function page(title: string, active: string, body: Html | string): Html {
  const nav = [['/projects', 'Projects', 'projects'], ['/people', 'People', 'people'], ['/vendors', 'Vendors', 'vendors']];
  return html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · Architecture software</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap">
<link rel="stylesheet" href="/app.css?v=${CSS_VER}"></head>
<body class="min-h-screen font-sans md:flex md:bg-[linear-gradient(to_right,var(--color-stone-900)_13rem,var(--color-stone-100)_13rem)]">
<aside class="sticky top-0 z-40 flex items-center gap-1 bg-stone-900 px-3 py-2 md:h-screen md:w-52 md:shrink-0 md:flex-col md:items-stretch md:gap-0.5 md:px-3 md:py-4">
<a href="/projects" class="mr-2 flex items-center gap-2 px-1 font-semibold leading-tight text-white hover:no-underline md:mr-0 md:mb-5">
<span class="grid size-8 shrink-0 place-items-center rounded-lg bg-brand-600">${LOGO}</span><span class="hidden text-[13px] md:inline">Architecture<br>software</span></a>
${nav.map(([href, label, key]) => html`<a href="${href}" ${key === active ? raw('aria-current="page"') : ''} class="${key === active ? 'bg-stone-800 text-white md:shadow-[inset_3px_0_0_var(--color-brand-500)]' : 'text-stone-400 hover:bg-stone-800/60 hover:text-white'} flex items-center gap-2.5 rounded-md px-2.5 py-2 text-[13px] font-medium hover:no-underline">${icon(key)}${label}</a>`)}
<span class="mt-auto hidden px-1 text-xs text-stone-500 md:block">Studio only · private</span>
</aside>
<main class="min-w-0 flex-1 px-3 py-4 sm:px-6 sm:py-5"><div class="mx-auto max-w-[1300px]">${body}</div></main>
<script>${raw(UI_JS)}</script></body></html>`;
}

/** A primary button that opens the page's add form, and the form itself in a pop-up. */
export const addButton = (label: string) => html`<button type="button" data-add>+ ${label}</button>`;
export function addDialog(title: string, content: Html | string, open = false): Html {
  return html`<dialog id="add" class="dlg" aria-label="${title}" ${open ? raw('data-open') : ''}>
<div class="dlg-head"><b class="text-base">${title}</b><form method="dialog"><button class="light" type="submit">Close</button></form></div>
<div class="dlg-body">${content}</div></dialog>`;
}

/** A row under the tabs: a short line on the left, buttons on the right. */
export const toolbar = (left: Html | string, right?: Html | string) => html`<div class="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2"><div class="min-w-0 flex-1 text-[13px] text-stone-500">${left}</div>${right ?? ''}</div>`;

/** Two-letter initials for a person's avatar. */
export const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('');

/** Project name and the menu of its sections, shown at the top of every project screen. */
const TABS: [string, string][] = [['', 'Overview'], ['team', 'Team'], ['stages', 'Stages'], ['visits', 'Site visits'], ['rooms', 'Rooms'],
  ['problems', 'Problems'], ['tasks', 'Tasks'], ['vendors', 'Vendors'], ['drawings', 'Drawings']];
const TAB_JS = `{const nav=document.currentScript.previousElementSibling,path=location.pathname;let best=null,len=-1;
for(const a of nav.querySelectorAll('a')){const h=a.getAttribute('href'),m=a.dataset.also;
const hit=a.dataset.tab===''?path===h:(path===h||path.startsWith(h+'/')||(m&&path.startsWith(m)));
if(hit&&h.length>len){best=a;len=h.length}}if(best){best.classList.add('on');best.setAttribute('aria-current','page')}}`;

export function projectBar(p: Record<string, any>, extra?: Html | string): Html {
  const base = `/projects/${encodeURIComponent(p.code)}`;
  const adds: [string, string, string][] = [
    ['tasks#add', 'Task', 'a step in the order of work'], ['visits#add', 'Site visit', 'then record rooms, sizes, problems'],
    ['drawings#add', 'Drawing', 'with its first revision'], ['team#add', 'Team member', 'someone from the studio'],
  ];
  return html`<div class="pbar mb-4"><div class="flex flex-wrap items-center gap-x-2 gap-y-2">
<a href="/projects" class="text-[13px] text-stone-500 hover:text-brand-700">Projects</a><span class="text-stone-300">/</span>
<a href="${base}" class="text-lg font-semibold text-stone-900 hover:no-underline">${p.name}</a><span class="code">${p.code}</span>
<details class="relative ml-auto" data-menu><summary class="btn list-none [&::-webkit-details-marker]:hidden">+ Add</summary>
<div class="menu">${adds.map(([href, label, note]) => html`<a href="${base}/${href}">${label}<small>${note}</small></a>`)}</div></details></div>
<nav class="ptabs mt-2" aria-label="Project sections">${TABS.map(([k, l]) => html`<a href="${k ? `${base}/${k}` : base}" data-tab="${k}"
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
