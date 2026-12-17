// The kit every screen uses: who is signed in and what they may do, the project being looked at, formatting, and the
// small pieces of the look (same classes as the server-drawn pages had, styled by web/styles.css).
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { isRouteErrorResponse, useLocation, useRevalidator, useRouteError, useRouteLoaderData, useSearchParams } from 'react-router';
import { ICON_PATHS } from '../../web/icon-paths.ts';
import { PROJECT_STATUSES, canEditFor, canMoveTaskFor, canTickTodoFor, projectStatusText, type Access, type Tab } from '../../web/shared.ts';
import { ApiError } from './api.ts';

// ---------------------------------------------------------------- who is signed in (the root route's loader: /api/me)

export type MeData = { me: { id: number; full_name: string; role: string }; access: Access; today: number };
export const useMe = () => useRouteLoaderData('root') as MeData;

/** What the signed-in person may do: the same rules the server enforces (web/shared.ts). Use it to hide buttons. */
export function useCan() {
  const { me, access } = useMe();
  return {
    me, access,
    /** Change this project section ('tasks-add': add and edit any task; 'project': the project's own details). */
    edit: (s: Tab | 'tasks-add' | 'project') => canEditFor(access, s),
    moveTask: (ownerId: number | string | null) => canMoveTaskFor(access, me.id, ownerId),
    tickTodo: (todoPersonId: number | string | null, taskOwnerId: number | string | null) => canTickTodoFor(access, me.id, todoPersonId, taskOwnerId),
  };
}

// ---------------------------------------------------------------- the project being looked at (ProjectLayout's loader)

/** GET /api/projects/:code (web/api/projects.ts projectHead). */
export type ProjectHead = {
  id: number; code: string; name: string; status: string; project_type: string | null;
  client_id: number | null; client_name: string | null; city: string | null; site_address: string | null;
  carpet_area_sqft: number | null; budget_amount: number | null; start_date: string | null; target_handover_date: string | null; notes: string | null;
  stage_marks: string; stage_now: string | null; stage_now_no: number | null; stages_done: number; stages_total: number;
  ready_tasks: number; open_problems: number;
  counts: { team: number; visits: number; rooms: number; tasks: number; vendors: number; drawings: number; approvals: number };
};
/** The project of the page (inside /projects/:code); it reloads after every change, so its counts stay right. */
export const useProject = () => useRouteLoaderData('project') as ProjectHead;
/** '/projects/SPH-1': the start of every address inside a project. */
export const projectBase = (p: { code: string }) => `/projects/${encodeURIComponent(p.code)}`;

// ---------------------------------------------------------------- changes

/**
 * Runs a change (an api call), then reloads the page's data so every number on screen is fresh.
 * `error` holds the server's sentence when it refuses. `ok` holds the message when it worked: the text you pass, or
 * else the `ok` the API answered with (every change answers { ok: "the same sentence the old page showed" }).
 */
export function useAct() {
  const revalidator = useRevalidator();
  const [q, setQ] = useSearchParams();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  async function run<T>(fn: () => Promise<T>, okText?: string | ((out: T) => string | null | undefined)): Promise<T | undefined> {
    // An older ?ok= / ?err= in the address ("Visit added." after landing on the visit) goes, so it doesn't stay on
    // screen beside this change's own message.
    if (q.has('ok') || q.has('err')) setQ((x) => { x.delete('ok'); x.delete('err'); return x; }, { replace: true, preventScrollReset: true });
    setBusy(true);
    setError(null);
    setOk(null);
    try {
      const out = await fn();
      await revalidator.revalidate();
      const said = (out as { ok?: unknown } | null)?.ok;
      const msg = typeof okText === 'function' ? okText(out) : okText ?? (typeof said === 'string' ? said : null);
      if (msg) setOk(msg);
      return out;
    } catch (e) {
      setError(e instanceof ApiError ? e.message : `Something went wrong (${(e as Error).message}).`);
      return undefined;
    } finally {
      setBusy(false);
    }
  }
  return { run, busy, error, ok, clear: () => { setError(null); setOk(null); } };
}

/** A form's fields as strings (the last value of a repeated name). Use formAll for checkboxes that share a name. */
export const formValues = (form: HTMLFormElement): Record<string, string> => {
  const out: Record<string, string> = {};
  new FormData(form).forEach((v, k) => { if (typeof v === 'string') out[k] = v; });
  return out;
};
export const formAll = (form: HTMLFormElement, name: string): string[] => new FormData(form).getAll(name).filter((v): v is string => typeof v === 'string');

// ---------------------------------------------------------------- formatting (India time, Indian number grouping)

const asDate = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(`${d}T00:00:00`) : new Date(d));
/** 31 Dec 2026, from '2026-12-31' (or a timestamp). */
export const fmtDate = (d: string | null | undefined) =>
  d ? asDate(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', ...(d.length > 10 ? { timeZone: 'Asia/Kolkata' } : {}) }) : '';
/** 15 Dec 2026, 2:05 pm in India time, from a timestamp. */
export const fmtTime = (t: string | null | undefined) => (t ? new Date(t).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) : '');
/** Days from today to a date (negative when past). */
export const daysTo = (d: string) => Math.round((asDate(d).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86400000);
export const inDays = (d: string) => { const n = daysTo(d); return n === 0 ? 'today' : n > 0 ? `in ${n} day${n === 1 ? '' : 's'}` : `${-n} day${n === -1 ? '' : 's'} ago`; };
export const money = (n: number | null | undefined) => (n == null ? '' : `₹${Number(n).toLocaleString('en-IN')}`);
/** 'on_hold' -> 'On hold': a stored value as it is shown. */
export const words = (s: string | null | undefined) => (s ?? '').replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase()).replace(/^Wont fix$/, "Won't fix").replace(/\b(hvac|mep|boq|gfc)\b/gi, (m) => m.toUpperCase());
/** 'mumbai' -> 'Mumbai': free text people typed, shown with a capital first letter (display only). */
export const capital = (s: string | null | undefined) => (s ?? '').replace(/^./, (c) => c.toUpperCase());
export const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('');

// ---------------------------------------------------------------- pieces of the look

/** The page's title in the browser tab. */
export const Title = ({ children }: { children: string }) => <title>{`${children} · Architecture software`}</title>;

/** An icon from web/icon-paths.ts (Lucide); thicker when it marks the open page. */
export function Icon({ name, size = 18, strong = false, className = '' }: { name: string; size?: number; strong?: boolean; className?: string }) {
  return <svg className={`shrink-0 ${className}`} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strong ? 2 : 1.75}
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" dangerouslySetInnerHTML={{ __html: ICON_PATHS[name] ?? '' }} />;
}

/** A section label: "READY TO START · 4". */
export const Label = ({ text, n }: { text: string; n?: number | string | null }) => <div className="label-mono mb-2.5">{text}{n != null ? ` · ${n}` : ''}</div>;

export const Avatar = ({ name, size = 'md' }: { name: string; size?: 'sm' | 'md' }) =>
  <span aria-hidden="true" className={`${size === 'sm' ? 'size-8 text-[11px]' : 'size-10 text-[13px]'} grid shrink-0 place-items-center rounded-full bg-accent-soft font-semibold text-accent`}>{initials(name)}</span>;

/** A coloured pill: tone is one of tone-ok, tone-wait, tone-late, tone-info, tone-plain, tone-muted. */
export const Pill = ({ tone = 'tone-plain', children }: { tone?: string; children: ReactNode }) => <span className={`pill ${tone}`}>{children}</span>;
export const ProjectStatusPill = ({ status }: { status: string }) =>
  <Pill tone={PROJECT_STATUSES.find(([k]) => k === status)?.[3] ?? 'tone-plain'}>{projectStatusText(status)}</Pill>;

/** One segment per stage: done, the one under way (half filled), skipped, still to come. */
export const Segments = ({ marks, className = '' }: { marks: string | null | undefined; className?: string }) =>
  <div className={`segs ${className}`} aria-hidden="true">{(marks ?? '').split(',').filter(Boolean).map((m, i) =>
    <span key={i} className={m === 'done' ? 'done' : m === 'in_progress' ? 'now' : m === 'skipped' ? 'skipped' : ''} />)}</div>;

/** The stage a project is in, as "02 Site survey". */
export const StageLine = ({ p }: { p: { stage_now: string | null; stage_now_no: number | null; stages_done: number; stages_total: number } }) => p.stage_now
  ? <><span className="font-mono text-[12px] text-muted">{String(p.stage_now_no).padStart(2, '0')}</span> <span className="font-medium">{p.stage_now}</span></>
  : <span className="text-muted">{p.stages_done ? `${p.stages_done} of ${p.stages_total} stages done` : 'No stage started'}</span>;

export const ErrorBox = ({ msg }: { msg?: string | null }) => (msg ? <div className="err" role="alert">{msg}</div> : null);
export const OkBox = ({ msg }: { msg?: string | null }) => (msg ? <div className="ok" role="status">{msg}</div> : null);

/**
 * The ?ok= and ?err= messages a change sends the person to a page with ("Project added."). Inside a project the
 * header already shows them: sections don't add their own <Flash />.
 */
export function Flash() {
  const [q] = useSearchParams();
  return <><OkBox msg={q.get('ok')} /><ErrorBox msg={q.get('err')} /></>;
}
/** What a change (useAct) just said: its ok message or the server's refusal. */
export const ActResult = ({ act }: { act: { ok: string | null; error: string | null } }) => <><OkBox msg={act.ok} /><ErrorBox msg={act.error} /></>;

/** The title row of a page: heading on the left, buttons on the right. */
export const Head = ({ title, children }: { title: ReactNode; children?: ReactNode }) => <div className="head"><h1>{title}</h1>{children}</div>;

/** A row under the tabs: a short line on the left, buttons on the right. */
export const Toolbar = ({ left, children }: { left: ReactNode; children?: ReactNode }) =>
  <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2"><div className="min-w-0 flex-1 text-[14px] text-muted">{left}</div>{children}</div>;

/** The main "+ New thing" button of a page. */
export const AddButton = ({ label, onClick }: { label: string; onClick: () => void }) =>
  <button type="button" onClick={onClick}><Icon name="plus" size={16} />{label}</button>;

/**
 * A pop-up (the page's add or edit form). Closes on Close, Escape or a click outside. Every add form is one of these.
 * Pair it with useAddDialog() so it also opens from a #add address (the project's "+ Add" menu links to tasks#add...).
 */
export function Dialog({ title, open, onClose, children }: { title: string; open: boolean; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return <dialog ref={ref} className="dlg" aria-label={title} onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <div className="dlg-head"><b className="display text-[19px]">{title}</b><button className="light" type="button" onClick={onClose}>Close</button></div>
    <div className="dlg-body">{open ? children : null}</div></dialog>;
}

/** [open, setOpen] for a page's add dialog: also opens when the address ends in #add, and clears #add on close. */
export function useAddDialog(startOpen = false): [boolean, (v: boolean) => void] {
  const loc = useLocation();
  const [open, setOpen] = useState(startOpen || loc.hash === '#add');
  useEffect(() => { if (loc.hash === '#add') setOpen(true); }, [loc.hash, loc.key]);
  const set = (v: boolean) => {
    setOpen(v);
    if (!v && location.hash === '#add') history.replaceState(history.state, '', location.pathname + location.search);
  };
  return [open, set];
}

/** A small drop-down menu (the status switch, "+ Add"): `button` is what shows, children the menu. Closes on a click outside. */
export function Menu({ button, label, children, className = '', summaryClassName = '' }: {
  button: ReactNode; label?: string; children: ReactNode; className?: string; summaryClassName?: string;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (ref.current?.open && !ref.current.contains(e.target as Node)) ref.current.open = false; };
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, []);
  return <details ref={ref} className={`relative ${className}`}>
    <summary className={`btn list-none [&::-webkit-details-marker]:hidden ${summaryClassName}`} aria-label={label}>{button}</summary>
    <div className="menu" onClick={() => { if (ref.current) ref.current.open = false; }}>{children}</div></details>;
}

// ---------------------------------------------------------------- form fields (uncontrolled: read them with formValues)

type Val = string | number | null | undefined;
const v = (x: Val) => (x == null ? '' : String(x));
const Req = ({ on }: { on?: boolean }) => (on ? <> <span className="req">*</span></> : null);

export function Field({ name, label, value, type = 'text', required, placeholder, step, min, max, autoFocus }: {
  name: string; label: string; value?: Val; type?: string; required?: boolean; placeholder?: string; step?: string; min?: string; max?: string; autoFocus?: boolean;
}) {
  return <label><span className="lbl">{label}<Req on={required} /></span>
    <input name={name} type={type} defaultValue={v(value)} required={required} placeholder={placeholder} step={step} min={min} max={max} autoFocus={autoFocus} /></label>;
}

export function TextArea({ name, label, value, required, placeholder }: { name: string; label: string; value?: Val; required?: boolean; placeholder?: string }) {
  return <label><span className="lbl">{label}<Req on={required} /></span><textarea name={name} defaultValue={v(value)} required={required} placeholder={placeholder} /></label>;
}

/**
 * A choice. Five options or fewer: pills to tap, all in view (the user asked for fewer dropdowns). More: a dropdown.
 * Options are values ('on_hold' shows as "on hold") or [value, text] pairs; `blank` adds an empty first choice.
 */
export function Choice({ name, label, options, value, blank, required, dropdown }: {
  name: string; label: string; options: (string | [string, string])[]; value?: Val; blank?: string; required?: boolean; dropdown?: boolean;
}) {
  const list: [string, string][] = options.map((o) => (Array.isArray(o) ? o : [o, words(o)]));
  if (blank !== undefined) list.unshift(['', blank]);
  if (list.length <= 5 && !dropdown) {
    const chosen = list.some(([val]) => val === v(value)) ? v(value) : list[0]?.[0];
    return <div className="choice" role="radiogroup" aria-label={label}><span>{label}<Req on={required} /></span><div>
      {list.map(([val, text]) => <label key={val}><input type="radio" name={name} value={val} defaultChecked={val === chosen} />{text}</label>)}</div></div>;
  }
  return <label><span className="lbl">{label}<Req on={required} /></span>
    <select name={name} defaultValue={v(value)} required={required}>{list.map(([val, text]) => <option key={val} value={val}>{text}</option>)}</select></label>;
}

// ---------------------------------------------------------------- when a page can't load

/** Route error boundary: the server's sentence ("This part of the project isn't open to a designer.") or a plain one. */
export function RouteError() {
  const e = useRouteError();
  const status = e instanceof ApiError ? e.status : isRouteErrorResponse(e) ? e.status : 0;
  const msg = e instanceof ApiError ? e.message : isRouteErrorResponse(e) ? e.statusText : (e as Error)?.message ?? 'Something went wrong.';
  return <div className="mx-auto max-w-[640px] py-6">
    <Title>{status === 403 ? 'Access restricted' : status === 404 ? 'Not found' : 'Something went wrong'}</Title>
    <h1>{status === 403 ? 'Access restricted' : status === 404 ? 'Not found' : 'Something went wrong'}</h1>
    <p className="text-muted">{status === 403 && !(e instanceof ApiError) ? 'Your role does not have access to this page.' : msg}</p>
    <p className="flex gap-4"><a href="/projects">All projects</a><a href="/today">Go to Today</a></p></div>;
}

/** A screen whose section is still being moved over (replaced as each part is written). */
export const NotMoved = ({ what }: { what: string }) => <div className="sheet p-8 text-center"><Title>{what}</Title>
  <p className="display text-[20px]">{what}</p><p className="text-muted">This screen is being moved to the new app.</p></div>;
