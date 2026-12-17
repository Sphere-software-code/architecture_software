// Projects: the studio's (or your) projects as cards, with totals and a status filter, and "New project" for the owner.
// The pattern every screen follows: a loader reads /api/<the page's address>; changes go through useAct + post.
import { useState } from 'react';
import { Link, useLoaderData, useNavigate, useSearchParams, type LoaderFunctionArgs, type ShouldRevalidateFunctionArgs } from 'react-router';
import { projectStatusText } from '../../../web/shared.ts';
import { load, post } from '../api.ts';
import { AddButton, Choice, Dialog, ErrorBox, Field, Flash, Head, Icon, Label, Segments, StageLine, TextArea, Title, capital, fmtDate, formValues, useAct, useAddDialog, words } from '../ui.tsx';

type Card = {
  code: string; name: string; status: string; project_type: string | null; city: string | null; client: string | null; target_handover_date: string | null;
  stage_marks: string; stage_now: string | null; stage_now_no: number | null; stages_done: number; stages_total: number;
  done: number; pending: number; late: number; open_problems: number;
};
type Data = {
  projects: Card[]; allProjects: boolean; canCreate: boolean;
  form: { clients: { id: number; name: string }[]; types: string[]; statuses: string[] } | null;
};

export const projectsLoader = ({ request }: LoaderFunctionArgs) => load<Data>('/projects', request);
/** The status filter only changes the URL: no need to ask the server again. */
export const projectsRevalidate = ({ currentUrl, nextUrl, formMethod, defaultShouldRevalidate }: ShouldRevalidateFunctionArgs) =>
  formMethod || currentUrl.pathname !== nextUrl.pathname ? defaultShouldRevalidate : false;

const Stat = ({ n, text, tone = '' }: { n: number; text: string; tone?: string }) =>
  <div className="px-3.5 py-3"><div className={`display text-[24px] tabular-nums ${n && tone ? tone : ''}`}>{n}</div><div className="mt-0.5 text-[12.5px] leading-tight text-muted">{text}</div></div>;

export function Projects() {
  const { projects: all, allProjects, canCreate, form } = useLoaderData<typeof projectsLoader>();
  const [q] = useSearchParams();
  const [adding, setAdding] = useAddDialog(canCreate && !all.length);
  const statuses = [...new Set(all.map((r) => r.status))];
  const show = statuses.includes(q.get('status') ?? '') ? q.get('status')! : '';
  // The search box: any word of the name, code, client or city (no need to ask the server, the list is all here).
  const [find, setFind] = useState('');
  const terms = find.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (r: Card) => { const hay = [r.name, r.code, r.client, r.city].filter(Boolean).join(' ').toLowerCase(); return terms.every((w) => hay.includes(w)); };
  const rows = (show ? all.filter((r) => r.status === show) : all).filter(matches);
  const sum = (k: 'done' | 'pending' | 'late' | 'open_problems') => all.reduce((t, r) => t + r[k], 0);
  const today = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short' }).format(new Date());
  const pill = (key: string, text: string, n: number) => <Link key={key || 'all'} to={key ? `/projects?status=${key}` : '/projects'}
    className={`${key === show ? 'border-fg bg-fg font-medium text-surface' : 'border-line-strong bg-surface text-fg hover:border-fg'} inline-flex min-h-[34px] items-center rounded-full border px-[13px] text-[13px] whitespace-nowrap no-underline`}>
    {text}<span className="ml-1.5 opacity-70">{n}</span></Link>;

  return <>
    <Title>Projects</Title>
    <Head title="Projects">{canCreate ? <AddButton label="New project" onClick={() => setAdding(true)} /> : null}</Head>
    <Flash />
    {all.length ? <>
      <Label text={allProjects ? 'All projects' : 'Your projects'} n={today} />
      <div className="sheet mb-7 grid grid-cols-2 divide-line max-sm:divide-y sm:grid-cols-4 sm:divide-x">
        <Stat n={sum('done')} text="Tasks done" /><Stat n={sum('pending')} text="Pending" /><Stat n={sum('late')} text="Overdue" tone="text-late" /><Stat n={sum('open_problems')} text="Open problems" tone="text-wait" />
      </div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><Label text="Project list" />
        <div className="flex flex-wrap gap-1.5">{pill('', 'All', all.length)}{statuses.length > 1 ? statuses.map((st) => pill(st, projectStatusText(st), all.filter((r) => r.status === st).length)) : null}</div></div>
      <input type="search" value={find} onChange={(e) => setFind(e.currentTarget.value)} placeholder="Search by name, code, client or city" aria-label="Search projects" className="mb-4 w-full max-w-md" />
      {rows.length ? <div className="grid gap-4 md:grid-cols-2">{rows.map((r) => <ProjectCard key={r.code} r={r} />)}</div>
        : <div className="sheet px-4 py-3.5 text-[14px] text-muted">No projects match “{find.trim()}”{show ? ` among ${projectStatusText(show)} projects` : ''}. <button type="button" className="light ml-1" onClick={() => setFind('')}>Clear search</button></div>}
    </> : <div className="sheet p-10 text-center"><p className="display text-[20px]">{allProjects ? 'No projects yet' : 'You are not on any project team yet'}</p>
      <p className="text-muted">{allProjects ? 'Create your first project to start planning it.' : "A project lead can add you from the project's Team tab."}</p>
      {canCreate ? <AddButton label="New project" onClick={() => setAdding(true)} /> : null}</div>}
    {canCreate && form ? <Dialog title="New project" open={adding} onClose={() => setAdding(false)}><NewProject form={form} /></Dialog> : null}
  </>;
}

function ProjectCard({ r }: { r: Card }) {
  const side = r.target_handover_date ? `Handover ${fmtDate(r.target_handover_date)}` : r.status !== 'active' ? projectStatusText(r.status) : '';
  return <Link to={`/projects/${encodeURIComponent(r.code)}`} className="sheet flex flex-col text-fg no-underline transition hover:border-line-strong hover:shadow-[0_4px_14px_rgba(18,24,38,.08)]">
    <div className="px-4 pt-4 pb-3.5">
      <div className="flex items-start justify-between gap-3"><div className="display min-w-0 text-[20px]">{r.name}</div><Icon name="chevron" size={18} className="mt-1 text-muted" /></div>
      <div className="mt-1 truncate text-[14px] text-muted">{[r.client, capital(r.city), words(r.project_type)].filter(Boolean).join(' · ') || r.code}</div>
      <Segments marks={r.stage_marks} className="mt-3.5" />
      <div className="mt-2 flex items-baseline justify-between gap-3 text-[14px]"><span className="min-w-0 truncate"><StageLine p={r} /></span>
        {side ? <span className="shrink-0 text-[13px] text-muted">{side}</span> : null}</div>
    </div>
    <div className="mt-auto grid grid-cols-4 divide-x divide-line border-t border-line">
      <Stat n={r.done} text="Done" /><Stat n={r.pending} text="Pending" /><Stat n={r.late} text="Overdue" tone="text-late" /><Stat n={r.open_problems} text="Open problems" tone="text-wait" /></div>
  </Link>;
}

function NewProject({ form }: { form: NonNullable<Data['form']> }) {
  const act = useAct();
  const navigate = useNavigate();
  return <form className="grid card" onSubmit={async (e) => {
    e.preventDefault();
    const out = await act.run(() => post<{ code: string }>('/projects', formValues(e.currentTarget)));
    if (out) navigate(`/projects/${encodeURIComponent(out.code)}?ok=${encodeURIComponent('Project added.')}`);
  }}>
    <ErrorBox msg={act.error} />
    <Field name="code" label="Project code (short, unique)" required placeholder="SPH-1" autoFocus />
    <Field name="name" label="Project name" required placeholder="Sharma residence, Bandra" />
    <Choice name="client_id" label="Client" options={form.clients.map((c) => [String(c.id), c.name] as [string, string])} blank="None" />
    <Field name="new_client" label="Or add a new client" placeholder="Client name" />
    <Choice name="project_type" label="Type" options={form.types} value="residential" />
    <Choice name="status" label="Status" options={form.statuses.map((st) => [st, projectStatusText(st)] as [string, string])} value="active" />
    <Field name="city" label="City" />
    <Field name="site_address" label="Site address" />
    <Field name="carpet_area_sqft" label="Carpet area (sq ft)" type="number" step="0.01" />
    <Field name="budget_amount" label="Budget (₹)" type="number" step="0.01" />
    <Field name="start_date" label="Start date" type="date" />
    <Field name="target_handover_date" label="Target handover" type="date" />
    <TextArea name="notes" label="Notes" />
    <div><button disabled={act.busy}>{act.busy ? 'Adding…' : 'Add project'}</button></div>
  </form>;
}
