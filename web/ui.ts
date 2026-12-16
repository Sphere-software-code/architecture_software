// Page layout and small form helpers. Plain server-rendered HTML, no build step.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { html, raw } from 'hono/html';
import { accessOf, canEdit, current, type Tab } from './access.ts';
import { icon } from './icons.ts';

type Html = ReturnType<typeof html>;
export type { Html };

/** The built Tailwind stylesheet (npm run css); its hash busts the browser cache after a rebuild. */
export const APP_CSS = (() => { try { return readFileSync(new URL('./public/app.css', import.meta.url), 'utf8'); } catch { return ''; } })();
export const CSS_VER = createHash('sha1').update(APP_CSS).digest('hex').slice(0, 8);

/** The white bar along the top on a phone: also the colour of an installed app's status bar. */
export const BAR = '#FFFFFF';
/** What every page's <head> carries so the site can be installed as an app (web/pwa.ts serves these files). */
const PWA_HEAD = raw(`<link rel="manifest" href="/manifest.webmanifest"><meta name="theme-color" content="${BAR}">
<link rel="icon" type="image/png" href="/icons/icon-192.png"><link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">
<meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="Architecture">
<script>if('serviceWorker' in navigator)addEventListener('load',()=>navigator.serviceWorker.register('/sw.js').catch(()=>{}))</script>`);

/** Opens the page's add form (dialog#add) from a [data-add] button or a #add link; closes menus on an outside click. */
const UI_JS = `{const d=document.getElementById('add');
const open=()=>{if(!d)return;if(d.showModal){if(!d.open)d.showModal()}else d.open=true};
if(d){if(d.hasAttribute('data-open')||location.hash==='#add')open();
d.addEventListener('click',e=>{if(e.target===d)d.close()});
d.addEventListener('close',()=>{if(location.hash==='#add')history.replaceState(null,'',location.pathname+location.search)});}
addEventListener('hashchange',()=>{if(location.hash==='#add')open()});
for(const b of document.querySelectorAll('[data-add]'))b.addEventListener('click',open);
document.addEventListener('click',e=>{for(const m of document.querySelectorAll('details[data-menu][open]'))if(!m.contains(e.target))m.open=false});}`;

const NAV: [string, string, string][] = [['/today', 'Today', 'today'], ['/projects', 'Projects', 'projects'], ['/people', 'People', 'people'], ['/vendors', 'Vendors', 'vendors']];

/** Every signed-in page: the menu down the left side (a bar along the top on a phone), the page beside it. */
export function page(title: string, active: string, body: Html | string): Html {
  const c = current();
  const nav = NAV.filter(([, , key]) => key !== 'people' || (c ? c.access.people !== 'none' : true));
  const today = c?.counts?.today ?? 0;
  return html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · Architecture software</title>
<link rel="preload" href="/fonts/geist-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/app.css?v=${CSS_VER}">
${PWA_HEAD}</head>
<body class="min-h-screen font-sans lg:flex lg:items-start">
<aside class="sticky top-0 z-40 flex items-center gap-2 border-b border-line bg-surface px-3 py-2 lg:h-dvh lg:w-[252px] lg:shrink-0 lg:flex-col lg:items-stretch lg:gap-0 lg:border-r lg:border-b-0 lg:p-0">
<a href="/today" class="flex min-w-0 shrink-0 items-center gap-3 text-fg no-underline lg:px-5 lg:pt-[18px] lg:pb-4">
<span aria-hidden="true" class="display grid size-9 shrink-0 place-items-center rounded-lg bg-accent text-[13px] text-on-accent">AS</span>
<span class="hidden min-w-0 flex-col items-start gap-1 lg:flex"><span class="display text-[17px]">Architecture software</span><span class="tag">Studio only</span></span></a>
<nav aria-label="Menu" class="flex min-w-0 flex-1 gap-1 overflow-x-auto [scrollbar-width:none] lg:flex-none lg:flex-col lg:px-3 lg:pb-3">
${nav.map(([href, label, key]) => {
    const on = key === active;
    return html`<a href="${href}" ${on ? raw('aria-current="page"') : ''} class="${on ? 'bg-accent-soft font-semibold text-accent shadow-[inset_0_0_0_1.5px_var(--accent)]' : 'text-fg hover:bg-fill'} flex min-h-10 shrink-0 items-center gap-3 rounded-md px-3 text-[15px] no-underline lg:min-h-11">
${icon(key, 19, on, on ? '' : 'text-muted')}<span class="${key === 'today' ? '' : 'max-sm:hidden'} truncate lg:flex-1">${label}</span>
${key === 'today' && today ? html`<span class="grid h-5 min-w-5 place-items-center rounded-full bg-accent px-1.5 text-[11px] leading-none font-semibold text-on-accent tabular-nums">${today}<span class="sr-only"> to act on</span></span>` : ''}</a>`;
  })}</nav>
${c ? html`<div class="flex shrink-0 items-center gap-2 lg:mt-auto lg:border-t lg:border-line lg:p-3">
<a href="/signin" title="Switch to someone else" class="flex min-h-11 min-w-0 flex-1 items-center gap-2.5 rounded-md px-2 text-fg no-underline hover:bg-fill">
${avatar(c.me.full_name, 'sm')}<span class="hidden min-w-0 flex-1 lg:block"><span class="block truncate text-sm font-medium">${c.me.full_name}</span>
<span class="block truncate text-[13px] text-muted">${c.access.label}</span></span><span class="hidden text-muted lg:inline">${icon('switch', 16)}</span></a></div>` : ''}
</aside>
<main class="@container min-w-0 flex-1 px-4 py-6 lg:px-8 lg:py-8" ${c?.readOnly ? raw('data-ro') : ''}><div class="mx-auto max-w-[1180px]">${body}</div></main>
<script>${raw(UI_JS)}</script></body></html>`;
}

/** A page with no menu: the sign-in screen. */
export function bare(title: string, body: Html | string): Html {
  return html`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · Architecture software</title><link rel="stylesheet" href="/app.css?v=${CSS_VER}">
${PWA_HEAD}</head>
<body class="min-h-screen font-sans"><main class="mx-auto max-w-[880px] px-4 py-10">${body}</main></body></html>`;
}

/** Initials on a soft round chip. */
export const avatar = (name: string, size: 'sm' | 'md' = 'md') =>
  html`<span aria-hidden="true" class="${size === 'sm' ? 'size-8 text-[11px]' : 'size-10 text-[13px]'} grid shrink-0 place-items-center rounded-full bg-accent-soft font-semibold text-accent">${initials(name)}</span>`;

/** A section label: "READY TO START · 4". */
export const label = (text: string, n?: number | string | null) => html`<div class="label-mono mb-2.5">${text}${n != null ? ` · ${n}` : ''}</div>`;

/** A primary button that opens the page's add form, and the form itself in a pop-up. */
export const addButton = (label: string) => html`<button type="button" data-add>${icon('plus', 16)}${label}</button>`;
export function addDialog(title: string, content: Html | string, open = false): Html {
  return html`<dialog id="add" class="dlg" aria-label="${title}" ${open ? raw('data-open') : ''}>
<div class="dlg-head"><b class="display text-[19px]">${title}</b><form method="dialog"><button class="light" type="submit">Close</button></form></div>
<div class="dlg-body">${content}</div></dialog>`;
}

/** A row under the tabs: a short line on the left, buttons on the right. */
export const toolbar = (left: Html | string, right?: Html | string) => html`<div class="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2"><div class="min-w-0 flex-1 text-[14px] text-muted">${left}</div>${right ?? ''}</div>`;

/** Two-letter initials for a person's avatar. */
export const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('');

/** Project name and the menu of its sections, shown at the top of every project screen. */
/** The project's parts, in the order the user asked for (12-15). Each role sees the ones it has, in this order. */
const TABS: [Tab, string, string][] = [['', 'Overview', 'overview'], ['team', 'Team', 'team'], ['stages', 'Stages', 'stages'], ['visits', 'Site visits', 'visits'],
  ['rooms', 'Rooms', 'rooms'], ['problems', 'Problems', 'problems'], ['tasks', 'Tasks', 'tasks'], ['vendors', 'Vendors', 'vendors'], ['drawings', 'Drawings', 'drawings']];
const TAB_JS = `{const nav=document.currentScript.previousElementSibling,path=location.pathname;let best=null,len=-1;
for(const a of nav.querySelectorAll('a')){const h=a.getAttribute('href'),m=a.dataset.also;
const hit=a.dataset.tab===''?path===h:(path===h||path.startsWith(h+'/')||(m&&path.startsWith(m)));
if(hit&&h.length>len){best=a;len=h.length}}if(best){best.classList.add('on');best.setAttribute('aria-current','page')}}`;

/** Days from today to a date (negative when past). */
const daysTo = (d: Date | string) => Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86400000);
export const inDays = (d: Date | string) => { const n = daysTo(d); return n === 0 ? 'today' : n > 0 ? `in ${n} day${n === 1 ? '' : 's'}` : `${-n} day${n === -1 ? '' : 's'} ago`; };

/** One segment per stage: done, the one under way (half filled), skipped, still to come. */
export const segments = (marks: string | null | undefined, cls = '') => html`<div class="segs ${cls}" aria-hidden="true">${(marks ?? '').split(',').filter(Boolean)
  .map((m) => html`<span class="${m === 'done' ? 'done' : m === 'in_progress' ? 'now' : m === 'skipped' ? 'skipped' : ''}"></span>`)}</div>`;

/** The stage a project is in, as "02 Site survey", from findProject's stage columns. */
export const stageLine = (p: Record<string, any>) => p.stage_now
  ? html`<span class="font-mono text-[12px] text-muted">${String(p.stage_now_no).padStart(2, '0')}</span> <span class="font-medium">${p.stage_now}</span>`
  : html`<span class="text-muted">${Number(p.stages_done) ? `${p.stages_done} of ${p.stages_total} stages done` : 'No stage started'}</span>`;

/** Where a project stands with its client, in the order it usually moves. Same values as project.status in the database. */
export const PROJECT_STATUSES: [string, string, string, string][] = [
  ['enquiry', 'Enquiry', 'asked about work, not signed yet', 'tone-wait'],
  ['active', 'Client', 'signed: work is under way', 'tone-ok'],
  ['on_hold', 'On hold', 'paused for now', 'tone-plain'],
  ['completed', 'Completed', 'handed over', 'tone-info'],
  ['cancelled', 'Cancelled', 'did not go ahead', 'tone-late'],
];
export const projectStatusText = (status: string) => PROJECT_STATUSES.find(([k]) => k === status)?.[1] ?? status.replaceAll('_', ' ');

/** The project's status as a pill; for those who may edit the project it opens a menu that changes it in one click. */
function statusSwitch(p: Record<string, any>, base: string, canChange: boolean): Html {
  const tone = PROJECT_STATUSES.find(([k]) => k === p.status)?.[3] ?? 'tone-plain';
  const pill = html`<span class="pill ${tone}">${projectStatusText(p.status)}</span>`;
  if (!canChange) return pill;
  return html`<details class="relative" data-menu><summary class="btn light min-h-8 gap-1.5 px-2 list-none [&::-webkit-details-marker]:hidden" aria-label="Change status: now ${projectStatusText(p.status)}">${pill}${icon('chevron', 14, false, 'rotate-90 text-muted')}</summary>
<form method="post" action="${base}/edit/status" class="menu" data-keep>${PROJECT_STATUSES.map(([k, text, note]) => html`<button name="status" value="${k}" ${k === p.status ? raw('aria-current="true"') : ''}>${text}<small>${k === p.status ? 'current' : note}</small></button>`)}</form></details>`;
}

/** The top of every project page: back link, name, client and site, stage progress, then the sections bar. */
export function projectBar(p: Record<string, any>, extra?: Html | string): Html {
  const base = `/projects/${encodeURIComponent(p.code)}`;
  const c = current();
  const a = c?.access ?? accessOf('principal');
  const adds: [string, string, string, boolean][] = [
    ['tasks#add', 'Task', 'a step in the order of work', canEdit('tasks-add')], ['visits#add', 'Site visit', 'then record rooms, sizes, problems', canEdit('visits')],
    ['drawings#add', 'Drawing', 'with its first revision', canEdit('drawings')], ['team#add', 'Team member', 'someone from the studio', canEdit('team')],
  ];
  const can = adds.filter(([, , , ok]) => ok);
  const tabs = TABS.filter(([k]) => a.tabs.includes(k));
  // The number on each tab is how many of that thing the project has (problems: the ones still open).
  const counts: Record<string, string> = {
    team: String(Number(p.n_team ?? 0)), stages: `${Number(p.stages_done ?? 0)}/${Number(p.stages_total ?? 0)}`,
    visits: String(Number(p.n_visits ?? 0)), rooms: String(Number(p.n_rooms ?? 0)), problems: String(Number(p.open_problems ?? 0)),
    tasks: String(Number(p.n_tasks ?? 0)), vendors: String(Number(p.n_vendors ?? 0)), drawings: String(Number(p.n_drawings ?? 0)),
  };
  const what: Record<string, string> = { team: 'on the team', stages: 'stages done', visits: 'visits', rooms: 'rooms', problems: 'open', tasks: 'tasks', vendors: 'vendors', drawings: 'drawings' };
  const facts = [p.project_type, p.carpet_area_sqft ? `${Number(p.carpet_area_sqft).toLocaleString('en-IN')} sq ft` : '',
    a.money && p.budget_amount ? `₹${Number(p.budget_amount).toLocaleString('en-IN')}` : ''].filter(Boolean);
  return html`<div class="pbar mb-6">
<a href="/projects" class="inline-flex items-center gap-1.5 text-[14px] text-muted no-underline hover:text-fg">${icon('back', 16)}All projects</a>
<div class="mt-3 flex items-start justify-between gap-3"><div class="min-w-0"><div class="display text-[30px] lg:text-[34px]">${p.name}</div>
<div class="mt-1.5 text-[15px]">${[p.client_name, [p.site_address, p.city].filter(Boolean).join(', ')].filter(Boolean).join(' · ') || html`<span class="text-muted">No client or site yet</span>`}</div>
${facts.length ? html`<div class="mt-0.5 text-[13px] text-muted">${facts.join(' · ')}</div>` : ''}</div>
<div class="flex shrink-0 flex-wrap items-center justify-end gap-2"><span class="code">${p.code}</span>
${statusSwitch(p, base, a.editProject)}
${can.length ? html`<details class="relative" data-menu><summary class="btn list-none [&::-webkit-details-marker]:hidden">${icon('plus', 16)}Add</summary>
<div class="menu">${can.map(([href, label, note]) => html`<a href="${base}/${href}">${label}<small>${note}</small></a>`)}</div></details>` : ''}</div></div>
<div class="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[14px]">${segments(p.stage_marks, 'w-[150px]')}${stageLine(p)}
${p.target_handover_date ? html`<span class="text-muted">Handover ${fmtDate(p.target_handover_date)}, ${inDays(p.target_handover_date)}</span>` : ''}</div>
<div class="mt-5 @container"><nav class="ptabs" aria-label="Project sections">
${tabs.map(([k, l, ic]) => html`<a href="${k ? `${base}/${k}` : base}" data-tab="${k}" ${k === 'rooms' ? raw(`data-also="${base}/measurements"`) : ''}>
${icon(ic, 20)}<span class="flex max-w-full items-baseline gap-1.5"><span class="truncate">${l}</span>${k in counts ? html`<span class="count ${k === 'problems' && counts[k] !== '0' ? 'alert' : ''}" title="${counts[k]} ${what[k]}">${counts[k]}</span>` : ''}</span></a>`)}</nav><script>${raw(TAB_JS)}</script></div></div>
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

export function select(name: string, label: string, options: (string | [string, string])[], value: Val, opts: { blank?: string; required?: boolean; dropdown?: boolean } = {}): Html {
  const list: [string, string][] = options.map((o) => (Array.isArray(o) ? o : [o, o.replaceAll('_', ' ')]));
  if (opts.blank !== undefined) list.unshift(['', opts.blank]);
  const star = opts.required ? html` <span class="req">*</span>` : '';
  // Five choices or fewer: buttons to tap, all in view. More: a dropdown.
  if (list.length <= 5 && !opts.dropdown) {
    const chosen = list.some(([val]) => val === v(value)) ? v(value) : list[0]?.[0];
    return html`<div class="choice" role="radiogroup" aria-label="${label}"><span>${label}${star}</span><div>${list.map(([val, text]) => html`<label>
<input type="radio" name="${name}" value="${val}" ${val === chosen ? raw('checked') : ''}>${text}</label>`)}</div></div>`;
  }
  return html`<label><span class="lbl">${label}${star}</span><select name="${name}">
${list.map(([val, text]) => html`<option value="${val}" ${val === v(value) ? raw('selected') : ''}>${text}</option>`)}</select></label>`;
}

export function textarea(name: string, label: string, value: Val): Html {
  return html`<label><span class="lbl">${label}</span><textarea name="${name}">${v(value)}</textarea></label>`;
}

/** Postgres error → one readable sentence (the database's own messages are written for people). */
/** The limits in migration 005, for the message (Postgres doesn't say the number). */
const LENGTH_LIMITS: Record<string, string> = {
  project_name_length: '200', project_code_length: '30', client_name_length: '200', person_full_name_length: '120', vendor_name_length: '200',
  task_name_length: '200', task_description_length: '4000', task_template_name_length: '200', space_name_length: '100', drawing_number_length: '40',
  drawing_title_length: '200', observation_description_length: '2000', observation_action_length: '1000', observation_where_length: '300',
};
const CONSTRAINT_MESSAGES: Record<string, string> = {
  task_todo_site_visit_fk: 'A to-do was ticked off with this visit, so it stays. Untick that to-do on its task first.',
  task_todo_drawing_revision_fk: 'A to-do was ticked off with this revision, so it stays. Untick that to-do on its task first.',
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
  // Length limits (migration 005): "task_name_length" -> "The name is too long: keep it under 200 characters."
  const long = err.constraint ? /_(name|full_name|code|description|title|number|action|where)_length$/.exec(err.constraint) : null;
  if (long) {
    const what = { name: 'name', full_name: 'name', code: 'code', description: 'description', title: 'title', number: 'number', action: 'action needed', where: '"where exactly"' }[long[1]]!;
    const max = LENGTH_LIMITS[err.constraint!];
    return `The ${what} is too long${max ? `: keep it under ${max} characters` : ''}.`;
  }
  if (err.constraint === 'task_todo_text_check' || err.constraint === 'task_template_todo_text_check') return 'A to-do needs some words, and at most 300 characters.';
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
