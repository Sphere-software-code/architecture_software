// Messages between people on a project (migration 011): the Messages tab, and the conversation on each task page
// (TaskMessages below). Naming people under "Tell" gives them an alert on Today; a message about a task also alerts
// its owner. What a client or vendor said (a WhatsApp, a call, an email) is logged here by whoever heard it.
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLoaderData, useLocation, type LoaderFunctionArgs } from 'react-router';
import { load, post } from '../../api.ts';
import { ActResult, Choice, Title, fmtTime, formAll, formValues, projectBase, useAct, useCan, useProject, words } from '../../ui.tsx';

export type Message = {
  id: number; body: string; sent_at: string; channel: string; from_kind: string; from: string; logged_by: string | null;
  task: { no: number; name: string } | null; tell: string[]; alerted: string[]; mine: boolean;
};
export type Tellable = { id: number; full_name: string; role: string; on_team: boolean };
type Act = ReturnType<typeof useAct>;

const ROLE_TEXT: Record<string, string> = { principal: 'owner', project_lead: 'lead', designer: 'designer', site_supervisor: 'site', accounts: 'accounts' };
const CHANNEL_TEXT: Record<string, string> = { whatsapp: 'on WhatsApp', call_note: 'on a call', email: 'by email' };

const CSS = `
.msgs{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:10px}
.msgs>li{margin:0}
.msgs>li.hl{outline:2px solid var(--accent);outline-offset:2px}
.msg-body{white-space:pre-wrap;overflow-wrap:anywhere;margin:6px 0 0;font-size:15px;line-height:1.5}
.tell-list{display:flex;flex-wrap:wrap;gap:6px}
.tell-list label{display:inline-flex;flex-direction:row;align-items:center;gap:6px;min-height:34px;padding:0 12px;border:1px solid var(--line-strong);border-radius:999px;font-size:13.5px;font-weight:400;cursor:pointer;background:var(--surface)}
.tell-list label:hover{border-color:var(--fg)}
.tell-more summary{font-size:13px;color:var(--muted);cursor:pointer;margin-top:8px}
.tell-list label:has(input:checked){border-color:var(--accent);background:var(--accent-soft)}
`;

/** The messages, newest first. A link to a message (#m12, from an alert) is scrolled to and outlined. */
export function MessageList({ messages, base, showTask, act }: { messages: Message[]; base: string; showTask: boolean; act: Act }) {
  const { hash } = useLocation();
  useEffect(() => { if (hash.startsWith('#m')) document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'center' }); }, [hash, messages.length]);
  if (!messages.length) return <p className="muted">No messages yet.</p>;
  return <ul className="msgs">{messages.map((m) => <li key={m.id} id={`m${m.id}`} className={`card ${hash === `#m${m.id}` ? 'hl' : ''}`}>
    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
      <b className="font-medium">{m.from}</b>
      {m.from_kind !== 'person' ? <span className="small muted">{CHANNEL_TEXT[m.channel] ?? words(m.channel)}, logged by {m.logged_by ?? 'someone'}</span> : null}
      {showTask && m.task ? <span className="small">on <Link to={`${base}/tasks/${m.task.no}`}>#{m.task.no} {m.task.name}</Link></span> : null}
      <span className="small muted">{fmtTime(m.sent_at)}</span>
      {m.mine ? <button type="button" className="light ml-auto min-h-7 px-2 text-[12px]" disabled={act.busy}
        onClick={() => { if (window.confirm('Delete this message? Its alerts go too.')) act.run(() => post(`${base}/messages/${m.id}/delete`, {})); }}>Delete</button> : null}
    </div>
    <p className="msg-body">{m.body}</p>
    {m.alerted.length ? <div className="mt-1.5 small muted">Alerted: {m.alerted.join(', ')}</div> : null}
  </li>)}</ul>;
}

/** Write a message. On the Messages tab it can be about a task and can log what a client or vendor said. */
export function WriteMessage({ base, tell, act, taskNo, tasks, vendors, client, channels }: {
  base: string; tell: Tellable[]; act: Act; taskNo?: number;
  tasks?: { task_no: number; name: string }[]; vendors?: { id: number; name: string; on_project: boolean }[]; client?: string | null; channels?: [string, string][];
}) {
  const [from, setFrom] = useState('me');
  const canLog = !!(vendors && channels);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = e.currentTarget;
    const body = { ...formValues(f), tell: formAll(f, 'tell'), ...(taskNo ? { task_no: String(taskNo) } : {}) };
    if (await act.run(() => post(`${base}/messages`, body))) { f.reset(); setFrom('me'); }
  }
  const pill = (p: Tellable) => <label key={p.id}><input type="checkbox" name="tell" value={p.id} />{p.full_name}
    <span className="text-[12px] text-muted">{ROLE_TEXT[p.role] ?? words(p.role)}</span></label>;
  const team = tell.filter((p) => p.on_team);
  const others = tell.filter((p) => !p.on_team);
  return <form className="card flex flex-col gap-3.5" onSubmit={submit}>
    <label className="max-w-[720px]"><span className="lbl">{from === 'me' ? 'Message' : 'What they said'}</span>
      <textarea name="body" required maxLength={4000} rows={3} placeholder={taskNo ? 'A question or an update about this task' : 'A question, a decision, an update for the team'} /></label>
    {tasks ? <label className="max-w-[420px]"><span className="lbl">About</span><select name="task_no" defaultValue="">
      <option value="">The whole project</option>{tasks.map((t) => <option key={t.task_no} value={t.task_no}>#{t.task_no} {t.name}</option>)}</select></label> : null}
    {tell.length ? <div><span className="lbl">Tell <span className="font-normal text-muted">(they get an alert on Today{taskNo || tasks ? '; the task’s owner always does' : ''})</span></span>
      <div className="tell-list mt-1.5">{team.length ? team.map(pill) : <span className="small muted">Nobody else is on the team yet.</span>}</div>
      {others.length ? <details className="tell-more"><summary>Owner and accounts, not on the team ({others.length})</summary>
        <div className="tell-list mt-2">{others.map(pill)}</div></details> : null}</div> : null}
    {canLog ? <details open={from !== 'me'}><summary className="small">Log what a client or vendor said</summary>
      <div className="mt-2.5 grid gap-3" onChange={(e) => { const t = e.target as HTMLInputElement; if (t.name === 'from') setFrom(t.value); }}>
        <Choice name="from" label="Who said it" options={[['me', 'I am writing it'], ['client', 'The client'], ['vendor', 'A vendor'], ['other', 'Someone else']]} value={from} />
        {from !== 'me' ? <Choice name="channel" label="How" options={channels!} value="whatsapp" /> : null}
        {from === 'client' ? <label><span className="lbl">Client's name</span><input name="sender_name" defaultValue={client ?? ''} required /></label> : null}
        {from === 'other' ? <label><span className="lbl">Who</span><input name="sender_name" required placeholder="e.g. the building society secretary" /></label> : null}
        {from === 'vendor' ? <label><span className="lbl">Vendor</span><select name="vendor_id" required defaultValue="">
          <option value="" disabled>Pick the vendor</option>
          {vendors!.map((v) => <option key={v.id} value={v.id}>{v.name}{v.on_project ? '' : ' (not on this project yet)'}</option>)}</select></label> : null}
      </div></details> : null}
    <div><button disabled={act.busy}>{from === 'me' ? 'Send' : 'Log it'}</button></div>
  </form>;
}

/** The conversation on a task page. */
export function TaskMessages({ base, taskNo, messages, tell, act }: { base: string; taskNo: number; messages: Message[]; tell: Tellable[]; act: Act }) {
  const can = useCan().edit('messages');
  return <section id="messages"><style>{CSS}</style>
    <h2>Messages ({messages.length})</h2>
    {can ? <WriteMessage base={base} tell={tell} act={act} taskNo={taskNo} /> : null}
    <MessageList messages={messages} base={base} showTask={false} act={act} />
  </section>;
}

type Data = {
  messages: Message[]; tell: Tellable[]; tasks: { task_no: number; name: string }[]; vendors: { id: number; name: string; on_project: boolean }[];
  client: string | null; channels: [string, string][];
};
export const messagesLoader = ({ params, request }: LoaderFunctionArgs) => load<Data>(`/projects/${encodeURIComponent(params.code ?? '')}/messages`, request);

export function Messages() {
  const d = useLoaderData<typeof messagesLoader>();
  const p = useProject();
  const base = projectBase(p);
  const act = useAct();
  const can = useCan().edit('messages');
  return <>
    <Title>{`Messages ${p.code}`}</Title>
    <style>{CSS}</style>
    <h1>Messages</h1>
    <ActResult act={act} />
    <p className="muted">Questions, decisions and updates about this project, newest first. The people you tell get an alert on Today; a message about a task
      also shows on that task and alerts its owner. Log here what the client or a vendor said on WhatsApp, on a call or by email, so the team sees it.</p>
    {can ? <WriteMessage base={base} tell={d.tell} act={act} tasks={d.tasks} vendors={d.vendors} client={d.client} channels={d.channels} /> : null}
    <MessageList messages={d.messages} base={base} showTask act={act} />
  </>;
}
