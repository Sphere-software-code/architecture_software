// Section 3: the stages plan. The 10 stages (Brief → Handover) with status, planned and actual dates, on one page.
import type { Hono } from 'hono';
import { html } from 'hono/html';
import type pg from 'pg';
import { today } from '../scripts/lib/cli.ts';
import { type Form, type Row, findProject, isoDate, str, tx } from './data.ts';
import { dbMessage, errorBox, fmtDate, okBox, page, projectBar } from './ui.ts';
import { canEdit } from './access.ts';

const STATUSES: [string, string][] = [['not_started', 'not started'], ['in_progress', 'in progress'], ['done', 'done'], ['skipped', 'skipped']];
/** A stage's status as a pill, and the buttons that move it on. */
const STAGE_TONE: Record<string, string> = { not_started: 'tone-plain', in_progress: 'tone-info', done: 'tone-ok', skipped: 'tone-plain' };
const STAGE_PILL = (st: string) => html`<span class="pill ${STAGE_TONE[st] ?? 'tone-plain'}">${(STATUSES.find(([v]) => v === st) ?? [st, st])[1]}</span>`;
const STAGE_MOVES: Record<string, [string, string][]> = {
  not_started: [['in_progress', 'Start'], ['skipped', 'Skip']], in_progress: [['done', 'Mark done']], done: [['in_progress', 'Reopen']], skipped: [['not_started', 'Undo skip']],
};
const DAY = 86_400_000;
const toDay = (d: string | null) => (d ? Date.parse(`${d}T00:00:00Z`) / DAY : null);

interface StageRow {
  id: number; code: string; name: string; sort_order: number;
  status: string; planned_start: string; planned_end: string; actual_start: string; actual_end: string; notes: string;
  tasks: number; tasks_done: number;
}

export function addStageRoutes(app: Hono, pool: pg.Pool): void {
  async function load(projectId: number): Promise<StageRow[]> {
    const rows = (await pool.query(`
      SELECT s.id, s.code, s.name, s.sort_order, coalesce(ps.status, 'not_started') AS status,
             ps.planned_start, ps.planned_end, ps.actual_start, ps.actual_end, ps.notes,
             (SELECT count(*) FROM task t WHERE t.project_id = $1 AND t.stage_id = s.id AND t.status <> 'cancelled') AS tasks,
             (SELECT count(*) FROM task t WHERE t.project_id = $1 AND t.stage_id = s.id AND t.status IN ('done','verified')) AS tasks_done
        FROM stage s LEFT JOIN project_stage ps ON ps.stage_id = s.id AND ps.project_id = $1
       ORDER BY s.sort_order`, [projectId])).rows as Row[];
    return rows.map((r) => ({
      ...r, tasks: Number(r.tasks), tasks_done: Number(r.tasks_done), notes: r.notes ?? '',
      planned_start: isoDate(r.planned_start), planned_end: isoDate(r.planned_end),
      actual_start: isoDate(r.actual_start), actual_end: isoDate(r.actual_end),
    })) as StageRow[];
  }

  /** Things worth a second look. None of these is a database rule: they never stop a save. */
  function checks(rows: StageRow[], handover: string): string[] {
    const out: string[] = [];
    rows.forEach((r, i) => {
      if (r.status === 'done' && r.tasks > r.tasks_done) out.push(`${r.name} is marked done, but ${r.tasks - r.tasks_done} of its ${r.tasks} tasks are not.`);
      if (r.status === 'in_progress' || r.status === 'done') {
        const before = rows.slice(0, i).filter((e) => e.status === 'not_started').map((e) => e.name);
        if (before.length) out.push(`${r.name} has started, but earlier stage${before.length > 1 ? 's' : ''} ${before.join(', ')} ${before.length > 1 ? 'have' : 'has'} not.`);
      }
      if (handover && r.planned_end && r.planned_end > handover) out.push(`${r.name} is planned to end after the target handover (${handover}).`);
      const prev = rows.slice(0, i).reverse().find((e) => e.planned_end && e.status !== 'skipped');
      if (prev && r.planned_start && r.planned_start < prev.planned_start) out.push(`${r.name} is planned to start before ${prev.name} starts.`);
    });
    return out;
  }

  function timeline(rows: StageRow[]) {
    const all = rows.flatMap((r) => [r.planned_start, r.planned_end, r.actual_start, r.actual_end].map(toDay)).filter((d): d is number => d != null);
    if (all.length < 2) return html`<p class="muted small">The timeline shows once some planned dates are in.</p>`;
    const t = toDay(today())!;
    const lo = Math.min(...all, t), hi = Math.max(...all, t) + 1;
    const pct = (d: number) => `${(((d - lo) / (hi - lo)) * 100).toFixed(2)}%`;
    const bar = (a: string, b: string, cls: string) => {
      const s = toDay(a || b), e = toDay(b || a);
      return s == null || e == null ? '' : html`<div class="${cls}" style="left:${pct(s)};width:calc(${pct(e + 1)} - ${pct(s)})"></div>`;
    };
    return html`<div class="card"><div class="small muted" style="display:flex;justify-content:space-between">
<span>${fmtDate(new Date(lo * DAY))}</span><span><span class="key plan"></span> planned <span class="key act"></span> actual <span class="key now"></span> today</span><span>${fmtDate(new Date((hi - 1) * DAY))}</span></div>
${rows.map((r) => html`<div class="tl-row"><div class="tl-name small">${r.name}</div><div class="tl-track">
${bar(r.planned_start, r.planned_end, 'tl-plan')}${bar(r.actual_start, r.actual_end || (r.actual_start && r.status === 'in_progress' ? today() : ''), 'tl-act')}
<div class="tl-now" style="left:${pct(t)}"></div></div></div>`)}</div>`;
  }

  const CSS = html`<style>
.tl-row{display:grid;grid-template-columns:150px 1fr;align-items:center;gap:10px;margin:4px 0}
.tl-track{position:relative;height:18px;background:var(--fill);border-radius:6px}
.tl-plan{position:absolute;top:2px;height:6px;background:#AFC0EA;border-radius:3px}
.tl-act{position:absolute;top:10px;height:6px;background:var(--accent);border-radius:3px}
.tl-now{position:absolute;top:-2px;bottom:-2px;width:2px;background:var(--late)}
.key{display:inline-block;width:12px;height:6px;border-radius:3px;margin:0 3px 0 10px;vertical-align:middle}
.key.plan{background:#AFC0EA}.key.act{background:var(--accent)}.key.now{background:var(--late);width:2px;height:10px}
table.plan input{min-height:36px;padding:4px 8px;font-size:14px}
table.plan td{padding:6px}
</style>`;

  app.get('/:code/stages', async (c) => {
    const p = await findProject(pool, c.req.param('code'));
    if (!p) return c.notFound();
    const rows = await load(p.id);
    const code = encodeURIComponent(p.code);
    const warn = checks(rows, isoDate(p.target_handover_date));
    const done = rows.filter((r) => r.status === 'done' || r.status === 'skipped').length;
    const body = html`${CSS}${projectBar(p)}
<h1>Stages plan</h1>
${okBox(c.req.query('ok'))}${errorBox(c.req.query('err'))}
<p class="muted">${done} of ${rows.length} stages done or skipped.${p.target_handover_date ? ` Target handover ${fmtDate(p.target_handover_date)}.` : ''}
Setting a stage to <b>in progress</b> or <b>done</b> fills in today's date as its actual start or end if those are empty.</p>
${timeline(rows)}
${warn.length ? html`<div class="card small"><b>Worth a look</b> <span class="muted">(reminders only; nothing here stops a save)</span>
<ul style="margin:6px 0 0;padding-left:18px">${warn.map((w) => html`<li>${w}</li>`)}</ul></div>` : ''}
${canEdit('stages') ? html`<form method="post" action="/projects/${code}/stages">
<button class="sr-only" tabindex="-1">Save the plan</button>
<table class="plan"><tr><th>Stage</th><th>Status</th><th>Planned <span class="font-normal normal-case">start, end</span></th><th>Actual <span class="font-normal normal-case">start, end</span></th><th>Tasks done</th><th>Notes</th></tr>
${rows.map((r) => html`<tr><td><span class="font-mono text-[12px] text-muted">${String(r.sort_order).padStart(2, '0')}</span> <b class="font-medium">${r.name}</b></td>
<td class="min-w-[210px]"><div class="flex items-center gap-1.5 whitespace-nowrap">${STAGE_PILL(r.status)}
${(STAGE_MOVES[r.status] ?? []).map(([to, text]) => html`<button class="light min-h-8 px-2.5 text-[12.5px]" name="move" value="${r.id}:${to}">${text}</button>`)}</div></td>
${([['planned_start', 'planned_end'], ['actual_start', 'actual_end']] as const).map((pair) => html`<td><div class="flex w-[150px] flex-col gap-1.5">${pair.map((k) => html`<input type="date" aria-label="${k.replace('_', ' ')}" name="s${r.id}_${k}" value="${r[k]}">`)}</div></td>`)}
<td class="small whitespace-nowrap">${r.tasks ? `${r.tasks_done} of ${r.tasks}` : html`<span class="muted">none</span>`}</td>
<td><input class="min-w-36" name="s${r.id}_notes" value="${r.notes}"></td></tr>`)}
</table>
<p class="mt-3 flex flex-wrap items-center gap-3"><button>Save the plan</button><span class="small muted">Start, Mark done and Skip save the dates you changed too.</span></p></form>`
  : html`<table class="plan"><tr><th>Stage</th><th>Status</th><th>Planned</th><th>Actual</th><th>Tasks done</th><th>Notes</th></tr>
${rows.map((r) => html`<tr><td><span class="font-mono text-[12px] text-muted">${String(r.sort_order).padStart(2, '0')}</span> <b class="font-medium">${r.name}</b></td><td>${STAGE_PILL(r.status)}</td>
<td class="small whitespace-nowrap">${r.planned_start ? fmtDate(r.planned_start) : '—'}${r.planned_end ? ` → ${fmtDate(r.planned_end)}` : ''}</td>
<td class="small whitespace-nowrap">${r.actual_start ? fmtDate(r.actual_start) : '—'}${r.actual_end ? ` → ${fmtDate(r.actual_end)}` : ''}</td>
<td class="small">${r.tasks ? `${r.tasks_done} of ${r.tasks}` : html`<span class="muted">none</span>`}</td><td class="small">${r.notes}</td></tr>`)}</table>`}`;
    return c.html(page(`Stages ${p.code}`, 'projects', body));
  });

  app.post('/:code/stages', async (c) => {
    const p = await findProject(pool, c.req.param('code'));
    if (!p) return c.notFound();
    const f = (await c.req.parseBody()) as Form;
    const stages = (await pool.query('SELECT id, name FROM stage ORDER BY sort_order')).rows as { id: number; name: string }[];
    // Statuses come from the database, never from the page: an old copy of the page must not undo a stage someone else moved.
    // Only the button pressed ("move") changes a status.
    const saved = new Map((await pool.query(`SELECT stage_id, status FROM project_stage WHERE project_id = $1`, [p.id])).rows.map((r) => [Number(r.stage_id), r.status as string]));
    const back = (kind: string, msg: string) => c.redirect(`/projects/${encodeURIComponent(p.code)}/stages?${kind}=${encodeURIComponent(msg)}`);
    const now = today();

    const plan = stages.map((s) => {
      const get = (k: string) => str(f, `s${s.id}_${k}`);
      const moved = /^(\d+):(\w+)$/.exec(str(f, 'move') ?? '');
      const status = moved && Number(moved[1]) === Number(s.id) && STATUSES.some(([v]) => v === moved[2]) ? moved[2] : saved.get(Number(s.id)) ?? 'not_started';
      const row = { stage: s, status, moved: !!moved && Number(moved[1]) === Number(s.id), planned_start: get('planned_start'), planned_end: get('planned_end'),
        actual_start: get('actual_start'), actual_end: get('actual_end'), notes: get('notes') };
      if ((status === 'in_progress' || status === 'done') && !row.actual_start) row.actual_start = row.actual_end && row.actual_end < now ? row.actual_end : now;
      if (status === 'done' && !row.actual_end) row.actual_end = row.actual_start! > now ? row.actual_start : now;
      return row;
    });
    const problems = plan.flatMap((r) => [
      r.planned_start && r.planned_end && r.planned_end < r.planned_start ? `${r.stage.name}: planned end is before planned start.` : null,
      r.actual_start && r.actual_end && r.actual_end < r.actual_start ? `${r.stage.name}: actual end is before actual start.` : null,
    ]).filter(Boolean);
    if (problems.length) return back('err', `Nothing saved.\n${problems.join('\n')}`);

    try {
      await tx(pool, async (db) => {
        for (const r of plan) {
          await db.query(`
            INSERT INTO project_stage (project_id, stage_id, status, planned_start, planned_end, actual_start, actual_end, notes)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
            ON CONFLICT (project_id, stage_id) DO UPDATE SET status = CASE WHEN $9 THEN EXCLUDED.status ELSE project_stage.status END, planned_start = EXCLUDED.planned_start,
              planned_end = EXCLUDED.planned_end, actual_start = EXCLUDED.actual_start, actual_end = EXCLUDED.actual_end, notes = EXCLUDED.notes`,
            [p.id, r.stage.id, r.status, r.planned_start, r.planned_end, r.actual_start, r.actual_end, r.notes, r.moved]);
        }
      });
      return back('ok', 'Plan saved.');
    } catch (e) {
      return back('err', `Nothing saved. ${dbMessage(e)}`);
    }
  });
}
