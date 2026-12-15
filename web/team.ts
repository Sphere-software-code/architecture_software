// Section 2: a project's team. Who works on it, in what role, since when. People who leave keep their history.
import type { Hono } from 'hono';
import { html } from 'hono/html';
import type pg from 'pg';
import { allowed, loadVocab } from '../scripts/lib/vocab.ts';
import { today } from '../scripts/lib/cli.ts';
import { type Form, type Row, findProject, str, tx } from './data.ts';
import { ROLE_HELP } from './people.ts';
import { addButton, addDialog, avatar, dbMessage, errorBox, fmtDate, input, okBox, page, select, toolbar, projectBar } from './ui.ts';

/** Adds /:code/team routes to the projects app. */
export function addTeamRoutes(app: Hono, pool: pg.Pool): void {
  const roles = async () => allowed(await loadVocab(pool), 'project_member.project_role');
  const back = (code: string, msg: string, kind: 'ok' | 'err' = 'ok') =>
    `/projects/${encodeURIComponent(code)}/team?${kind}=${encodeURIComponent(msg)}`;

  app.get('/:code/team', async (c) => {
    const p = await findProject(pool, c.req.param('code'));
    if (!p) return c.notFound();
    const members = (await pool.query(`
      SELECT m.*, pe.full_name, pe.email, pe.phone, pe.is_active,
             (SELECT count(*) FROM task t WHERE t.project_id = m.project_id AND t.owner_person_id = m.person_id) AS owns,
             (SELECT count(*) FROM task_participant tp WHERE tp.project_id = m.project_id AND tp.person_id = m.person_id) AS takes_part
        FROM project_member m JOIN person pe ON pe.id = m.person_id
       WHERE m.project_id = $1 ORDER BY m.left_on IS NOT NULL, m.project_role, pe.full_name`, [p.id])).rows as Row[];
    const current = members.filter((m) => !m.left_on);
    const past = members.filter((m) => m.left_on);
    const others = (await pool.query(`
      SELECT id, full_name, role FROM person WHERE is_active
         AND id NOT IN (SELECT person_id FROM project_member WHERE project_id = $1) ORDER BY full_name`, [p.id])).rows as Row[];
    const roleList = await roles();
    const roleOptions = roleList.map((r) => [r, r.replaceAll('_', ' ')] as [string, string]);
    const hasLead = current.some((m) => m.project_role === 'project_lead');
    const code = encodeURIComponent(p.code);

    const body = html`${projectBar(p)}
<h1>Team</h1>
${okBox(c.req.query('ok'))}${errorBox(c.req.query('err'))}
${toolbar(`${current.length} on the team now`, addButton('Add someone'))}
${!hasLead && current.length ? html`<div class="err">No project lead on this team yet: alerts for tasks without an owner would reach nobody.</div>` : ''}

${current.length
  ? html`<div class="sheet divide-y divide-line">${current.map((m) => html`<div class="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
<div class="flex min-w-0 flex-1 items-center gap-3">${avatar(m.full_name)}<div class="min-w-0"><div class="truncate font-semibold">${m.full_name}${m.is_active ? '' : html` <span class="tag">inactive at studio</span>`}</div>
<div class="text-[13px] text-muted">${[m.email, m.phone].filter(Boolean).join(' · ') || 'no contact details'}</div></div></div>
<span class="pill ${m.project_role === 'project_lead' ? 'tone-info' : 'tone-plain'} nodot">${m.project_role.replaceAll('_', ' ')}</span>
<span class="w-28 text-[13px] text-muted">joined ${fmtDate(m.joined_on)}</span><span class="w-20 text-[13px] text-muted">${m.owns} task${Number(m.owns) === 1 ? '' : 's'}</span>
<button type="button" class="light min-h-9 px-3 text-[13px]" data-member="${m.person_id}" data-name="${m.full_name}" data-role="${m.project_role}">Change</button></div>`)}</div>
<dialog id="member" class="dlg" aria-label="Change team member"><div class="dlg-head"><b class="display text-[19px]" data-title>Change</b><form method="dialog"><button class="light">Close</button></form></div>
<div class="dlg-body flex flex-col gap-5">
<form method="post" data-act="role" class="flex flex-col gap-3">${select('project_role', 'Role on this project', roleOptions, null)}<div><button>Save role</button></div></form>
<form method="post" data-act="leave" class="flex flex-wrap items-end gap-3 border-t border-line pt-4"><label class="w-48">Left the project on<input type="date" name="left_on" value="${today()}"></label>
<button class="light">Mark as left</button><span class="text-[13px] text-muted">Their tasks stay with their name on them.</span></form></div></dialog>
<script>{const d=document.getElementById('member');for(const b of document.querySelectorAll('[data-member]'))b.addEventListener('click',()=>{
const id=b.dataset.member;d.querySelector('[data-title]').textContent=b.dataset.name;
d.querySelector('[data-act=role]').action='/projects/${code}/team/'+id+'/role';d.querySelector('[data-act=leave]').action='/projects/${code}/team/'+id+'/leave';
for(const r of d.querySelectorAll('[name=project_role]'))r.checked=r.value===b.dataset.role;
const s=d.querySelector('select[name=project_role]');if(s)s.value=b.dataset.role;d.showModal()});}</script>`
  : html`<p class="muted">Nobody yet.</p>`}


${past.length ? html`<h2>Left the project (${past.length})</h2>
<table><tr><th>Name</th><th>Role</th><th>Joined</th><th>Left</th><th>Tasks owned</th><th></th></tr>
${past.map((m) => html`<tr class="muted"><td>${m.full_name}</td><td>${m.project_role.replaceAll('_', ' ')}</td><td>${fmtDate(m.joined_on)}</td><td>${fmtDate(m.left_on)}</td><td>${m.owns}</td>
<td style="display:flex;gap:6px">
  <form method="post" action="/projects/${code}/team/${m.person_id}/rejoin"><button class="btn light">Back on the team</button></form>
  ${Number(m.owns) + Number(m.takes_part) === 0
    ? html`<form method="post" action="/projects/${code}/team/${m.person_id}/remove"><button class="btn light" title="Only possible when they have no tasks here">Remove (added by mistake)</button></form>` : ''}
</td></tr>`)}</table>` : ''}
<details class="box small mt-4"><summary>Rules the database keeps</summary>
  <ul>
    <li>A task's owner must be on this team. Someone not on the team can't be given a task here.</li>
    <li>When a task with no owner becomes ready to start, the team's current <b>project leads</b> get the alert.</li>
    <li>People who leave are marked "left" with a date, not deleted, so the tasks they did still show who did them.</li>
  </ul>
</details>
<p class="small muted">Roles: ${roleList.map((r, i) => html`${i ? ' · ' : ''}<b>${r.replaceAll('_', ' ')}</b> ${ROLE_HELP[r] ?? ''}`)}</p>
${addDialog('Add someone to the team', html`${others.length
  ? html`<form method="post" action="/projects/${code}/team" class="grid">
  ${select('person_id', 'Person', others.map((o) => [String(o.id), `${o.full_name} (${o.role.replaceAll('_', ' ')})`] as [string, string]), null, { required: true })}
  ${select('project_role', 'Role on this project', roleOptions, null, { blank: '(their usual role)' })}
  ${input('joined_on', 'Joined on', today(), { type: 'date' })}
  <div><button>Add to team</button></div>
</form>`
  : html`<p class="muted">${members.length ? 'Everyone active at the studio is already on this team.' : 'Nobody at the studio yet.'}</p>`}
<p class="small">Someone missing? Add them on <a href="/people">People</a> first.</p>`)}`;
    return c.html(page(`Team ${p.code}`, 'projects', body));
  });

  app.post('/:code/team', async (c) => {
    const p = await findProject(pool, c.req.param('code'));
    if (!p) return c.notFound();
    const f = (await c.req.parseBody()) as Form;
    try {
      const r = await pool.query(`
        INSERT INTO project_member (project_id, person_id, project_role, joined_on)
        SELECT $1, pe.id, coalesce($3, pe.role), coalesce($4::date, current_date) FROM person pe WHERE pe.id = $2
        RETURNING (SELECT full_name FROM person WHERE id = $2) AS name`, [p.id, f.person_id, str(f, 'project_role'), str(f, 'joined_on')]);
      return c.redirect(back(p.code, `${r.rows[0]?.name ?? 'Person'} added to the team.`));
    } catch (e) {
      return c.redirect(back(p.code, dbMessage(e), 'err'));
    }
  });

  app.post('/:code/team/:person{[0-9]+}/:action{role|leave|rejoin|remove}', async (c) => {
    const p = await findProject(pool, c.req.param('code'));
    if (!p) return c.notFound();
    const person = c.req.param('person');
    const action = c.req.param('action');
    const f = (await c.req.parseBody()) as Form;
    try {
      const msg = await tx(pool, async (db) => {
        const name = (await db.query('SELECT full_name FROM person WHERE id = $1', [person])).rows[0]?.full_name ?? 'Person';
        const where = 'WHERE project_id = $1 AND person_id = $2';
        if (action === 'role') {
          await db.query(`UPDATE project_member SET project_role = $3 ${where}`, [p.id, person, f.project_role]);
          return `${name} is now ${String(f.project_role).replaceAll('_', ' ')} on this project.`;
        }
        if (action === 'leave') {
          await db.query(`UPDATE project_member SET left_on = coalesce($3::date, current_date) ${where}`, [p.id, person, str(f, 'left_on')]);
          return `${name} marked as left.`;
        }
        if (action === 'rejoin') {
          await db.query(`UPDATE project_member SET left_on = NULL ${where}`, [p.id, person]);
          return `${name} is back on the team.`;
        }
        await db.query(`DELETE FROM project_member ${where}`, [p.id, person]);
        return `${name} removed from the team.`;
      });
      return c.redirect(back(p.code, msg));
    } catch (e) {
      const err = e as { code?: string };
      const msg = err.code === '23503' ? 'They own or take part in tasks on this project, so they can only be marked as left.' : dbMessage(e);
      return c.redirect(back(p.code, msg, 'err'));
    }
  });
}
