// Section 3: the stages plan. The 10 stages (Brief → Handover) with status, planned and actual dates, on one page.
import type { Hono } from 'hono';
import { html } from 'hono/html';
import type pg from 'pg';
import { today } from '../scripts/lib/cli.ts';
import { type Form, type Row, findProject, isoDate, str, tx } from './data.ts';
import { dbMessage, errorBox, fmtDate, okBox, page } from './ui.ts';

const STATUSES: [string, string][] = [['not_started', 'not started'], ['in_progress', 'in progress'], ['done', 'done'], ['skipped', 'skipped']];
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
.tl-track{position:relative;height:18px;background:#f1f1ee;border-radius:4px}
.tl-plan{position:absolute;top:2px;height:6px;background:#9db4d8;border-radius:3px}
.tl-act{position:absolute;top:10px;height:6px;background:#2f6b3a;border-radius:3px}
.tl-now{position:absolute;top:-2px;bottom:-2px;width:2px;background:#c0392b}
.key{display:inline-block;width:12px;height:6px;border-radius:3px;margin:0 3px 0 10px;vertical-align:middle}
.key.plan{background:#9db4d8}.key.act{background:#2f6b3a}.key.now{background:#c0392b;width:2px;height:10px}
table.plan input,table.plan select{padding:5px 6px;font-size:14px}
table.plan td{padding:6px}
</style>`;

  app.get('/:code/stages', async (c) => {
    const p = await findProject(pool, c.req.param('code'));
    if (!p) return c.notFound();
    const rows = await load(p.id);
    const code = encodeURIComponent(p.code);
    const warn = checks(rows, isoDate(p.target_handover_date));
    const done = rows.filter((r) => r.status === 'done' || r.status === 'skipped').length;
    const body = html`${CSS}<p class="small"><a href="/projects">Projects</a> / <a href="/projects/${code}">${p.code}</a> /</p>
<h1>Stages plan · ${p.code}</h1>
${okBox(c.req.query('ok'))}${errorBox(c.req.query('err'))}
<p class="muted">${done} of ${rows.length} stages done or skipped.${p.target_handover_date ? ` Target handover ${fmtDate(p.target_handover_date)}.` : ''}
Setting a stage to <b>in progress</b> or <b>done</b> fills in today's date as its actual start or end if those are empty.</p>
${timeline(rows)}
${warn.length ? html`<div class="card small"><b>Worth a look</b> <span class="muted">(reminders only; nothing here stops a save)</span>
<ul style="margin:6px 0 0;padding-left:18px">${warn.map((w) => html`<li>${w}</li>`)}</ul></div>` : ''}
<form method="post" action="/projects/${code}/stages">
<table class="plan"><tr><th>Stage</th><th>Status</th><th>Planned start</th><th>Planned end</th><th>Actual start</th><th>Actual end</th><th>Tasks done</th><th>Notes</th></tr>
${rows.map((r) => html`<tr><td><b>${r.sort_order}.</b> ${r.name}</td>
<td><select name="s${r.id}_status">${STATUSES.map(([v, t]) => html`<option value="${v}" ${v === r.status ? 'selected' : ''}>${t}</option>`)}</select></td>
${(['planned_start', 'planned_end', 'actual_start', 'actual_end'] as const).map((k) => html`<td><input type="date" name="s${r.id}_${k}" value="${r[k]}"></td>`)}
<td class="small">${r.tasks ? `${r.tasks_done} of ${r.tasks}` : html`<span class="muted">none</span>`}</td>
<td><input name="s${r.id}_notes" value="${r.notes}"></td></tr>`)}
</table>
<p><button>Save the plan</button></p></form>`;
    return c.html(page(`Stages ${p.code}`, 'projects', body));
  });

  app.post('/:code/stages', async (c) => {
    const p = await findProject(pool, c.req.param('code'));
    if (!p) return c.notFound();
    const f = (await c.req.parseBody()) as Form;
    const stages = (await pool.query('SELECT id, name FROM stage ORDER BY sort_order')).rows as { id: number; name: string }[];
    const back = (kind: string, msg: string) => c.redirect(`/projects/${encodeURIComponent(p.code)}/stages?${kind}=${encodeURIComponent(msg)}`);
    const now = today();

    const plan = stages.map((s) => {
      const get = (k: string) => str(f, `s${s.id}_${k}`);
      const status = get('status') ?? 'not_started';
      const row = { stage: s, status, planned_start: get('planned_start'), planned_end: get('planned_end'),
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
            ON CONFLICT (project_id, stage_id) DO UPDATE SET status = EXCLUDED.status, planned_start = EXCLUDED.planned_start,
              planned_end = EXCLUDED.planned_end, actual_start = EXCLUDED.actual_start, actual_end = EXCLUDED.actual_end, notes = EXCLUDED.notes`,
            [p.id, r.stage.id, r.status, r.planned_start, r.planned_end, r.actual_start, r.actual_end, r.notes]);
        }
      });
      return back('ok', 'Plan saved.');
    } catch (e) {
      return back('err', `Nothing saved. ${dbMessage(e)}`);
    }
  });
}
