// Support (docs/admin/PLAN.md 2.8): Inbox (customer conversations), Cases, Approvals and Partner applications.
// The inbox and the conversation come from /api/v1/ops/conversations*; the server scopes them by team and records
// every read and change. Approvals read as sentences with the facts the second person needs (/api/v1/ops/approvals).
import { useState } from 'react';
import { Button } from '@nokgridcore/ui/button';
import { Input } from '@nokgridcore/ui/input';
import { Select } from '@nokgridcore/ui/select';
import { Option } from '@nokgridcore/ui/option';
import { TextArea } from '@nokgridcore/ui/textarea';
import { Tab } from '@nokgridcore/ui/tab';
import { TabGroup } from '@nokgridcore/ui/tab-group';
import { Icon } from '@nokgridcore/ui/icon';
import { api, when, label, Tag, Pri, Err, Ok, Wait, Text, Bone, AdSkTable, useLoad, ListView, RecordHead, ReasonForm, CaseView, Pending, Failed, Loading, href, route } from '../shared.jsx';
import { Queues, Partners } from '../workspaces.jsx';

export const CONV_STATUS = { open: 'New', waiting_us: 'Waiting on us', waiting_customer: 'Waiting on customer', solved: 'Solved', closed: 'Closed' };
const STATUS_TONE = { open: 'info', waiting_us: 'warning', waiting_customer: 'neutral', solved: 'success', closed: 'neutral' };
const KIND = { landlord: 'Landlord', tenant: 'Tenant', developer: 'Developer', investor: 'Investor', visitor: 'Visitor' };
const CHANNEL = { in_app: 'In the app', email: 'Email', staff_logged: 'Email, logged by staff' };
const SOLVE = { answered: 'Answered', fixed: 'Fixed', duplicate: 'Duplicate', no_reply: 'No reply from the customer', spam: 'Spam' };
const TOPIC = { account: 'Signing in and account', billing: 'Plan and billing', rent: 'Rent and payments', other: 'Something else' };
const ConvStatus = ({ v }) => <Tag tone={STATUS_TONE[v] || 'neutral'}>{CONV_STATUS[v] || label('status', v)}</Tag>;
// "in 3 h", "2 days ago": how far a due time is from now.
const rel = ms => {
  if (!ms) return '';
  const d = ms - Date.now(), a = Math.abs(d), h = a / 36e5;
  const s = h < 1 ? `${Math.max(1, Math.round(a / 6e4))} min` : h < 48 ? `${Math.round(h)} h` : `${Math.round(h / 24)} days`;
  return d >= 0 ? `in ${s}` : `${s} late`;
};
const can = (me, cap) => (me.can || []).includes(cap);

/* ---------- Support section: tabs ---------- */
export function SupportSection({ me }) {
  const r = route();
  const inbox = can(me, 'support.read');
  const tabs = [...(inbox ? [['inbox', 'Inbox']] : []), ['cases', 'Cases'], ['approvals', 'Approvals'], ...(me.roles.some(x => ['support', 'reviewer', 'owner'].includes(x)) ? [['partners', 'Partner applications']] : [])];
  const tab = tabs.some(([k]) => k === r.id) ? r.id : tabs[0][0];
  if (tab === 'inbox' && r.tab) return <Conversation key={r.tab} id={r.tab} me={me} />;
  return (<>
    <div className="ad-tabs"><TabGroup activeIndex={tabs.findIndex(([k]) => k === tab)} onActiveIndexChange={i => { location.hash = href('support', tabs[i][0]); }} role="tablist" aria-label="Support">{tabs.map(([k, l]) => <Tab key={k} label={l} role="tab" aria-selected={tab === k} />)}</TabGroup></div>
    {tab === 'inbox' && <Inbox me={me} />}
    {tab === 'cases' && <Queues me={me} canOpen={me.roles.some(x => ['support', 'reviewer', 'owner'].includes(x))} />}
    {tab === 'approvals' && <Approvals me={me} />}
    {tab === 'partners' && <Partners />}
  </>);
}

/* ---------- Inbox ---------- */
const INBOX_COLS = [{ label: '', grow: 0.4 }, { label: 'Conversation', grow: 3 }, { label: 'Status', grow: 1.1 }, { label: 'Assigned', grow: 1 }, { label: 'Reply due', grow: 1.2, sort: 'due' }, { label: 'Updated', grow: 1, sort: 'updated' }];
const INBOX_WIDTHS = ['2.4em', ['70%', '50%'], '6em', '60%', '70%', '60%'];
const FILTERS = [
  { name: 'status', label: 'Status', noAny: true, options: [['active', 'Not solved'], ['open', 'New'], ['waiting_us', 'Waiting on us'], ['waiting_customer', 'Waiting on customer'], ['solved', 'Solved'], ['all', 'Every status']] },
  { name: 'assignee', label: 'Assigned to', any: 'Anyone', options: [['me', 'Me'], ['none', 'Nobody']] },
  { name: 'sla', label: 'Reply target', options: [['breached', 'Past target'], ['due_soon', 'Due within 2 hours'], ['paused', 'Paused (waiting on customer)']] },
  { name: 'kind', label: 'Customer', options: Object.entries(KIND) },
  { name: 'priority', label: 'Priority', options: [['P1', 'P1'], ['P2', 'P2'], ['P3', 'P3']] },
  { name: 'team', label: 'Team', options: [['support', 'Support'], ['rent', 'Rent'], ['payments', 'Payments'], ['finance', 'Finance']] },
];
const VIEWS = [['', 'Not solved'], ['f.assignee=me', 'Mine'], ['f.assignee=none', 'Unassigned'], ['f.sla=breached', 'Past target'], ['f.status=waiting_customer', 'Waiting on customer']];
const openConv = id => { location.hash = href('support', 'inbox', id); };

function Inbox({ me }) {
  const [logging, setLogging] = useState(false), [msg, setMsg] = useState(''), [k, setK] = useState(0);
  const cur = route().query.toString();
  return (<>
    <div className="ad-inbox-head">
      <nav className="ad-views" aria-label="Inbox views">{VIEWS.map(([q, l]) => <a key={l} href={href('support', 'inbox', null, q)} aria-current={cur === q ? 'page' : undefined}>{l}</a>)}</nav>
      {can(me, 'support.log_email') && !logging && <Button size="sm" variant="secondary" onClick={() => { setMsg(''); setLogging(true); }}><Icon name="Mail" size="sm" aria-hidden="true" /> Log an email</Button>}
    </div>
    {logging && <LogEmail onCancel={() => setLogging(false)} onDone={r => { setLogging(false); setMsg(`Logged as ${r.ref}${r.matched === 'visitor' ? ' (no account with that email: visitor)' : `, linked to the ${r.matched}'s account`}.`); setK(x => x + 1); }} />}
    <Ok>{msg}</Ok>
    <ListView key={k} path="/api/v1/ops/conversations" label="conversations" searchLabel="Reference, subject or customer name" filters={FILTERS} defaultSort="due"
      cols={INBOX_COLS} widths={INBOX_WIDTHS} empty="No conversations waiting. Customers write from Help in the app; emails to support are logged here."
      row={c => (
        <tr key={c.id} onClick={() => openConv(c.id)} tabIndex={0} onKeyDown={e => e.key === 'Enter' && openConv(c.id)}>
          <td><Pri p={c.priority} /></td>
          <td><a href={href('support', 'inbox', c.id)} onClick={e => e.stopPropagation()}><b className="ad-wrap">{c.subject}</b></a>
            <div className="ad-muted ad-clip">{c.ref} · {c.customer} · {KIND[c.kind]}{c.landlord && c.kind === 'tenant' ? ` of ${c.landlord}` : ''}</div>
            {(c.tags.length > 0 || c.caseId) && <div className="ad-tags">{c.caseId && <Tag tone="info">Case open</Tag>}{c.tags.map(t => <Tag key={t}>{t}</Tag>)}</div>}</td>
          <td><ConvStatus v={c.status} /></td>
          <td>{c.assignee ? (c.assignee.you ? 'You' : c.assignee.name) : <span className="ad-muted">Nobody</span>}</td>
          <td className={c.sla === 'breached' ? 'ad-late' : c.sla === 'due_soon' ? 'ad-warn' : ''}>{c.sla === 'paused' ? <span className="ad-muted">Paused</span> : c.nextReplyDue ? <>{when(c.nextReplyDue)}<div className="ad-muted">{rel(c.nextReplyDue)}</div></> : <span className="ad-muted">—</span>}</td>
          <td>{when(c.updatedAt)}</td>
        </tr>
      )} />
  </>);
}

// A customer emailed support@: staff log it here (inbound email arrives in a later phase, decision D2).
function LogEmail({ onCancel, onDone }) {
  const [v, setV] = useState({ email: '', name: '', subject: '', message: '', topic: 'other', priority: '' }), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const set = k => e => setV(x => ({ ...x, [k]: e.target.value }));
  const submit = async e => {
    e.preventDefault(); setErr('');
    if (!v.email.trim() || !v.subject.trim() || !v.message.trim()) return setErr('Give the email address, the subject and the message.');
    setBusy(true);
    try { onDone(await api('POST', '/api/v1/ops/conversations', { ...v, priority: v.priority || undefined })); } catch (x) { setErr(x.message); }
    setBusy(false);
  };
  return (
    <form className="ad-form ad-log" onSubmit={submit} noValidate>
      <h3 className="ad-h3"><Icon name="Mail" size="sm" aria-hidden="true" /> Log an email to support</h3>
      <p className="ad-muted">An exact match on an account's email links the conversation to that landlord or tenant. Replies go to this address.</p>
      <div className="ad-grid2">
        <Input label="From (exact email address)" type="email" value={v.email} onChange={set('email')} />
        <Input label="Their name (optional)" value={v.name} onChange={set('name')} />
      </div>
      <Input label="Subject" value={v.subject} onChange={set('subject')} maxLength={120} />
      <TextArea leadingLabel="The email (paste the customer's words)" value={v.message} onChange={set('message')} rows={5} maxLength={5000} />
      <div className="ad-grid2">
        <Select label="Topic" value={v.topic} onValueChange={x => setV(s => ({ ...s, topic: x }))}>{Object.entries(TOPIC).map(([k2, l]) => <Option key={k2} value={k2} label={l}>{l}</Option>)}</Select>
        <Select label="Priority" placeholder="From the topic" value={v.priority} onValueChange={x => setV(s => ({ ...s, priority: x }))}>{[['', 'From the topic'], ['P1', 'P1 · 4 staffed hours'], ['P2', 'P2 · 1 staffed day'], ['P3', 'P3 · 2 staffed days']].map(([k2, l]) => <Option key={k2 || 'auto'} value={k2} label={l}>{l}</Option>)}</Select>
      </div>
      <Err>{err}</Err>
      <div className="ad-actions"><Button size="sm" type="submit" disabled={busy} aria-busy={busy || undefined}><Pending busy={busy} pending="Logging…">Log email</Pending></Button><Button size="sm" variant="tertiary" type="button" onClick={onCancel}>Cancel</Button></div>
    </form>
  );
}

/* ---------- a conversation ---------- */
const ConvSkeleton = () => (
  <Loading label="the conversation">
    <header className="ad-rec-head" aria-hidden="true"><span className="ad-back"><Text w="5em" /></span><div className="ad-rec-title"><h2><Text w="16em" /></h2></div><p className="ad-muted"><Text w="20em" /></p></header>
    <div className="ad-conv" aria-hidden="true">
      <div><p className="ad-next"><Text w="60%" /></p><ol className="ad-thread">{[0, 1].map(i => <li key={i} className={i ? 'k-staff' : 'k-customer'}><Text w="30%" /><p><Text w="90%" /><br /><Text w="70%" /></p></li>)}</ol><Bone className="sk-input" w="100%" h={120} /></div>
      <aside className="ad-panel"><h3 className="ad-h3"><Text w="6em" /></h3><dl className="ad-facts">{[0, 1, 2, 3].map(i => <div key={i}><dt><Text w="70%" /></dt><dd><Text w="60%" /></dd></div>)}</dl></aside>
    </div>
  </Loading>
);
function Conversation({ id, me }) {
  const q = useLoad(`/api/v1/ops/conversations/${id}`), { data: c, err, load } = q;
  const [form, setForm] = useState(null), [msg, setMsg] = useState(''), [e2, setE2] = useState(''), [people, setPeople] = useState(null), [kase, setKase] = useState(null);
  if (!c) return (<><Err>{err}</Err>{err ? <><a className="ad-back" href={href('support', 'inbox')}><Icon name="ArrowLeft" size="sm" aria-hidden="true" /> Inbox</a><Failed onRetry={load} /></> : <ConvSkeleton />}</>);
  const post = async (path, body, done) => {
    setE2(''); setMsg('');
    try { await api('POST', `/api/v1/ops/conversations/${id}/${path}`, { rev: c.rev, ...body }); setForm(null); if (done) setMsg(done); await load(); }
    catch (x) { if (x.status === 409) load(); throw x; }
  };
  const safe = p => p.catch(x => setE2(x.message));
  const done = ['solved', 'closed'].includes(c.status);
  const loadPeople = () => { if (!people) api('GET', '/api/v1/ops/colleagues').then(setPeople).catch(() => setPeople([])); };
  const sla = c.sla === 'breached' ? { cls: 'ad-next ad-next-late', icon: 'AlertTriangle', text: `Reply is late: it was due ${when(c.nextReplyDue)} (${rel(c.nextReplyDue)}).` }
    : c.sla === 'due_soon' ? { cls: 'ad-next ad-next-warn', icon: 'Clock', text: `Reply due ${when(c.nextReplyDue)} (${rel(c.nextReplyDue)}).` }
      : c.sla === 'paused' ? { cls: 'ad-next ad-next-quiet', icon: 'Pause', text: 'Waiting on the customer. The reply clock is paused until they write.' }
        : done ? { cls: 'ad-next ad-next-quiet', icon: 'CheckCircle2', text: `Solved ${when(c.solvedAt)} (${SOLVE[c.solvedReason] || c.solvedReason}). A customer reply within 14 days reopens it.` }
          : { cls: 'ad-next', icon: 'Clock', text: `Reply due ${when(c.nextReplyDue)} (${rel(c.nextReplyDue)}).` };
  const cust = c.customer;
  return (<>
    <RecordHead back={[href('support', 'inbox'), 'Inbox']} title={c.subject} badges={<><Pri p={c.priority} /><ConvStatus v={c.status} /></>}
      sub={`${c.ref} · ${CHANNEL[c.channel]} · ${c.topicLabel || TOPIC[c.topic] || ''} · opened ${when(c.createdAt)}${c.previous ? ` · follows ${c.previous.ref}` : ''}`} />
    <Ok>{msg}</Ok><Err>{e2}</Err>
    <div className="ad-conv">
      <div className="ad-conv-main">
        <p className={sla.cls}><Icon name={sla.icon} size="sm" aria-hidden="true" /> {sla.text}</p>
        <ol className="ad-thread" aria-label="Messages">
          {c.messages.map(m => m.kind === 'system'
            ? <li key={m.id} className="k-system"><span className="ad-muted">{when(m.at)} · {m.body}</span></li>
            : <li key={m.id} className={m.vis === 'internal' ? 'k-internal' : m.kind === 'staff' ? 'k-staff' : 'k-customer'}>
              <div className="ad-msg-head"><b>{m.by}</b>{m.vis === 'internal' && <Tag tone="warning">Internal note</Tag>}{m.kind === 'staff' && m.vis === 'public' && <span className="ad-muted">to the customer</span>}<span className="ad-muted">{when(m.at)}</span></div>
              <p>{m.body}</p>
              {m.email && <p className={'ad-msg-mail' + (m.email.status === 'failed' ? ' ad-late' : '')}>{m.email.status === 'failed' ? <><Icon name="AlertCircle" size="xs" aria-hidden="true" /> Email not sent: {m.email.error || 'the provider refused it'}. Retry it under System → Health.</>
                : <><Icon name="Mail" size="xs" aria-hidden="true" /> Email {label('status', m.email.status).toLowerCase()}</>}</p>}
            </li>)}
        </ol>
        {c.can.reply && !c.redacted ? <Composer c={c} post={post} /> : !c.can.reply ? <p className="ad-muted ad-empty">Your role reads conversations; replying is for support, rent and finance.</p> : null}
      </div>
      <aside className="ad-panel" aria-label="Customer and conversation details">
        <section>
          <h3 className="ad-h3">Customer</h3>
          <dl className="ad-facts">
            <div><dt>Name</dt><dd>{cust.name} <Tag>{KIND[cust.kind]}</Tag></dd></div>
            <div><dt>Email</dt><dd>{cust.email || '—'}{cust.verified === false ? <div className="ad-muted">Not verified</div> : null}</dd></div>
            {cust.landlord && <div><dt>{cust.kind === 'tenant' ? 'Landlord' : 'Organisation'}</dt><dd>{cust.landlord.name}</dd></div>}
            {cust.tenancy && <div><dt>Tenancy</dt><dd>{cust.tenancy.address} <span className="ad-muted">· {label('tenancy', cust.tenancy.status)}</span></dd></div>}
            {cust.plan && <div><dt>Plan</dt><dd>{label('plan', cust.plan.plan || (cust.plan.state === 'trial' ? 'trial' : 'none'))} · {label('state', cust.plan.state)}</dd></div>}
          </dl>
          {cust.record && <a className="ad-link ad-arrow" href={href(cust.record.kind === 'landlord' ? 'landlords' : 'tenants', cust.record.id, 'overview')}>Open the {cust.record.kind}'s record <Icon name="ArrowRight" size="xs" aria-hidden="true" /></a>}
          {cust.record?.kind === 'tenant' && <p className="ad-muted">The rent account asks why you need it; give {c.ref} as the reference.</p>}
        </section>
        <section>
          <h3 className="ad-h3">Handling</h3>
          <dl className="ad-facts">
            <div><dt>Assigned</dt><dd>{c.assignee ? (c.assignee.you ? 'You' : c.assignee.name) : 'Nobody'}</dd></div>
            <div><dt>Team</dt><dd>{label('team', c.team)}</dd></div>
            <div><dt>First reply</dt><dd>{c.firstRepliedAt ? when(c.firstRepliedAt) : `Due ${when(c.firstReplyDue)}`}{c.breachedAt ? <div className="ad-muted">Missed a target once</div> : null}</dd></div>
            <div><dt>Tags</dt><dd>{c.tags.length ? <span className="ad-tags">{c.tags.map(t => <Tag key={t}>{t}</Tag>)}</span> : <span className="ad-muted">None</span>}</dd></div>
          </dl>
          {c.can.assign && <div className="ad-actions ad-panel-actions">
            {!c.assignee?.you && <Button size="sm" variant="tertiary" onClick={() => safe(post('assign', { to: 'me' }, 'Assigned to you.'))}>Assign to me</Button>}
            <Button size="sm" variant="tertiary" onClick={() => { loadPeople(); setForm(form === 'assign' ? null : 'assign'); }}>Assign or move</Button>
            <Button size="sm" variant="tertiary" onClick={() => setForm(form === 'tags' ? null : 'tags')}>Tags</Button>
            <Button size="sm" variant="tertiary" onClick={() => setForm(form === 'priority' ? null : 'priority')}>Priority</Button>
          </div>}
          {form === 'assign' && <ReasonForm label="" submitLabel="Save" onCancel={() => setForm(null)}
            fields={[{ name: 'to', label: 'Assign to', value: c.assignee?.id || '', options: [['', 'Nobody'], ...(people || []).map(p => [p.id, p.you ? `${p.name} (you)` : p.name])] }, { name: 'team', label: 'Team', value: c.team, options: c.teams.map(t => [t, label('team', t)]) }, { name: 'reason', label: 'Reason (needed when moving team)' }]}
            onSubmit={v => post('assign', { to: v.to ?? c.assignee?.id ?? null, ...(v.team && v.team !== c.team ? { team: v.team, reason: v.reason } : {}) }, 'Saved.')} />}
          {form === 'tags' && <TagsForm c={c} post={post} onCancel={() => setForm(null)} />}
          {form === 'priority' && <ReasonForm label="Why change the priority?" submitLabel="Change priority" onCancel={() => setForm(null)}
            fields={[{ name: 'priority', label: 'Priority', value: c.priority, options: [['P1', 'P1 · 4 staffed hours'], ['P2', 'P2 · 1 staffed day'], ['P3', 'P3 · 2 staffed days']] }]}
            onSubmit={v => post('priority', { priority: v.priority || c.priority, reason: v.reason }, 'Priority changed; the reply target moved with it.')} />}
        </section>
        {c.can.reply && <section>
          <h3 className="ad-h3">Status</h3>
          <div className="ad-actions ad-panel-actions">
            {!done && <Button size="sm" variant="secondary" onClick={() => setForm(form === 'solve' ? null : 'solve')}>Solve</Button>}
            {done && !c.redacted && <Button size="sm" variant="secondary" onClick={() => setForm(form === 'reopen' ? null : 'reopen')}>Reopen</Button>}
            {!done && c.status !== 'waiting_customer' && <Button size="sm" variant="tertiary" onClick={() => safe(post('status', { status: 'waiting_customer' }, 'Waiting on the customer: the clock is paused.'))}>Waiting on customer</Button>}
            {!done && c.status === 'waiting_customer' && <Button size="sm" variant="tertiary" onClick={() => safe(post('status', { status: 'waiting_us' }, 'Back with us: the clock runs.'))}>Waiting on us</Button>}
          </div>
          {form === 'solve' && <ReasonForm label="" submitLabel="Solve" onCancel={() => setForm(null)} fields={[{ name: 'reason', label: 'Why is it solved?', value: 'answered', options: Object.entries(SOLVE) }]}
            onSubmit={v => post('status', { status: 'solved', reason: v.reason || 'answered' }, 'Solved.')} />}
          {form === 'reopen' && <ReasonForm label="Why reopen it?" submitLabel="Reopen" onCancel={() => setForm(null)} onSubmit={v => post('status', { status: 'reopen', reason: v.reason }, 'Reopened.')} />}
        </section>}
        <section>
          <h3 className="ad-h3">Case</h3>
          {c.case ? <p className="ad-inline ad-case-link">{c.case.visible ? <a href="#support/cases" onClick={e => { e.preventDefault(); setKase(c.case.id); }}>{c.case.title}</a> : c.case.title} <Tag tone="info">{label('team', c.case.team)}</Tag></p> : <p className="ad-muted">No case. Escalate refunds, disputes, rent problems or safeguarding to the right team.</p>}
          {c.can.escalate && (form === 'escalate'
            ? <ReasonForm label="What the team needs to do" submitLabel={c.case ? 'Add to the case' : 'Open case'} onCancel={() => setForm(null)}
              fields={[{ name: 'team', label: 'Team', value: c.case?.team || 'payments', options: c.escalateTeams.map(t => [t, label('team', t)]) }, { name: 'priority', label: 'Priority', value: 'P2', options: [['P0', 'P0 · stop and page'], ['P1', 'P1'], ['P2', 'P2'], ['P3', 'P3']] }]}
              onSubmit={v => post('escalate', { team: v.team || c.case?.team || 'payments', priority: v.priority || 'P2', reason: v.reason }, c.case ? 'Added to the open case.' : 'Case opened and linked.')} />
            : <div className="ad-actions ad-panel-actions"><Button size="sm" variant="tertiary" onClick={() => setForm('escalate')}>{c.case ? 'Escalate again' : 'Escalate to a case'}</Button></div>)}
          {c.cases.filter(x => x.id !== c.case?.id).length > 0 && <><p className="ad-muted">Other open cases for this customer</p>
            <ul className="ad-plain">{c.cases.filter(x => x.id !== c.case?.id).map(x => <li key={x.id}><a href="#support/cases" onClick={e => { e.preventDefault(); setKase(x.id); }}>{x.title}</a> <span className="ad-muted">· {label('team', x.team)}</span></li>)}</ul></>}
        </section>
        {c.others.length > 0 && <section>
          <h3 className="ad-h3">Their other conversations</h3>
          <ul className="ad-plain">{c.others.map(o => <li key={o.id}><a href={href('support', 'inbox', o.id)}>{o.subject}</a> <span className="ad-muted">· {o.ref} · {CONV_STATUS[o.status]}</span></li>)}</ul>
        </section>}
      </aside>
    </div>
    {kase && <CaseView id={kase} me={me} onClose={() => setKase(null)} onChanged={load} />}
  </>);
}

// One box, two modes: a reply to the customer (in the app and by email) or an internal note (staff only). The mode is
// chosen first and the box is tinted for a note, so a note is never sent to a customer by mistake.
function Composer({ c, post }) {
  const [mode, setMode] = useState('reply'), [text, setText] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false), [sent, setSent] = useState('');
  const note = mode === 'note';
  const submit = async e => {
    e.preventDefault(); setErr(''); setSent('');
    if (!text.trim()) return setErr(note ? 'Write the note first.' : 'Write the reply first.');
    setBusy(true);
    try { await post(note ? 'note' : 'reply', { body: text }); setText(''); setSent(note ? 'Note added.' : 'Reply sent. The customer sees it in the app and by email.'); }
    catch (x) { setErr(`Not sent: ${x.message} Your text is still here; try again.`); }
    setBusy(false);
  };
  return (
    <form className={'ad-composer' + (note ? ' is-note' : '')} onSubmit={submit} noValidate>
      <TabGroup appearance="elevated" width="intrinsic" activeIndex={note ? 1 : 0} onActiveIndexChange={i => { setMode(i ? 'note' : 'reply'); setErr(''); setSent(''); }} role="tablist" aria-label="Reply or note">
        <Tab label="Reply to customer" role="tab" aria-selected={!note} /><Tab label="Internal note" role="tab" aria-selected={note} />
      </TabGroup>
      <TextArea leadingLabel={note ? 'Internal note (staff only; the customer never sees it)' : `Reply to ${c.customer.name} (in the app and by email)`} value={text} onChange={e => setText(e.target.value)} rows={5} maxLength={5000} />
      <Err>{err}</Err><Ok>{sent}</Ok>
      <div className="ad-actions"><Button type="submit" variant={note ? 'secondary' : 'primary'} disabled={busy} aria-busy={busy || undefined}><Pending busy={busy} pending={note ? 'Adding…' : 'Sending…'}>{note ? 'Add note' : 'Send reply'}</Pending></Button>
        <span className="ad-muted">{text.length.toLocaleString('en-GB')} / 5,000</span></div>
    </form>
  );
}
function TagsForm({ c, post, onCancel }) {
  const [v, setV] = useState(''), [err, setErr] = useState('');
  const run = async body => { setErr(''); try { await post('tags', body); setV(''); } catch (x) { setErr(x.message); } };
  return (
    <form className="ad-form" onSubmit={e => { e.preventDefault(); if (v.trim()) run({ add: v.split(',').map(x => x.trim()).filter(Boolean) }); }} noValidate>
      {c.tags.length > 0 && <div className="ad-tags">{c.tags.map(t => <Button key={t} size="sm" variant="tertiary" onClick={() => run({ remove: [t] })} aria-label={`Remove tag ${t}`}>{t} <Icon name="X" size="xs" aria-hidden="true" /></Button>)}</div>}
      <Input label="Add tags (comma between them)" value={v} onChange={e => setV(e.target.value)} />
      <Err>{err}</Err>
      <div className="ad-actions"><Button size="sm" type="submit">Add</Button><Button size="sm" variant="tertiary" type="button" onClick={onCancel}>Done</Button></div>
    </form>
  );
}

/* ---------- Approvals: readable sentences ---------- */
const ApprovalSkeleton = () => (<Loading label="approvals"><ul className="ad-approvals" aria-hidden="true">{[0, 1].map(i => <li key={i}><h3><Text w="60%" /></h3><p className="ad-muted"><Text w="40%" /></p><dl className="ad-facts">{[0, 1, 2].map(j => <div key={j}><dt><Text w="70%" /></dt><dd><Text w="80%" /></dd></div>)}</dl><div className="ad-actions"><Bone className="sk-btn sm" w={96} /><Bone className="sk-btn sm" w={80} /></div></li>)}</ul></Loading>);
export function Approvals({ me }) {
  const [view, setView] = useState('pending');
  const q = useLoad(`/api/v1/ops/approvals?status=${view}`), { data, err, load } = q;
  const [form, setForm] = useState(null), [msg, setMsg] = useState(''), [e2, setE2] = useState('');
  const decide = async (a, decision, reason) => { setE2(''); setMsg(''); await api('POST', `/api/v1/ops/approvals/${a.id}/decide`, { decision, reason }); setForm(null); setMsg(decision === 'approved' ? `Approved: ${a.sentence}` : `${a.refusedLabel || 'Refused'}: ${a.sentence}`); load(); };
  return (<section>
    <div className="ad-inbox-head">
      <p className="ad-muted">Actions that need a second authorised person. You can't approve your own request.</p>
      <TabGroup appearance="elevated" width="intrinsic" activeIndex={view === 'pending' ? 0 : 1} onActiveIndexChange={i => setView(i ? 'decided' : 'pending')} role="tablist" aria-label="Approvals"><Tab label="Waiting" role="tab" aria-selected={view === 'pending'} /><Tab label="Decided" role="tab" aria-selected={view !== 'pending'} /></TabGroup>
    </div>
    <Err>{err || e2}</Err><Ok>{msg}</Ok>
    <Wait q={q} label="approvals"><ApprovalSkeleton /></Wait>
    {data && (data.items.length ? <ul className="ad-approvals">{data.items.map(a => (
      <li key={a.id}>
        <div className="ad-appr-head"><h3>{a.sentence}</h3>{view !== 'pending' && <Tag tone={a.status === 'rejected' ? 'error' : a.status === 'failed' ? 'warning' : 'success'}>{a.status === 'rejected' ? a.refusedLabel || 'Refused' : label('status', a.status)}</Tag>}</div>
        <p className="ad-muted">{a.kindLabel} · asked by {a.mine ? 'you' : a.requestedBy} · {when(a.requestedAt)}</p>
        <dl className="ad-facts">
          <div><dt>Their reason</dt><dd>{a.reason}</dd></div>
          {a.facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
          {a.records.length > 0 && <div><dt>Records</dt><dd>{a.records.map((r, i) => <span key={i}>{i ? ', ' : ''}<a href={r.href}>{r.label}</a></span>)}</dd></div>}
          {view === 'pending' ? <div><dt>Open until</dt><dd>{a.expiry}</dd></div>
            : <div><dt>Decided</dt><dd>{a.approvedBy} · {when(a.decidedAt)}{a.decisionNote ? <div>Reason: {a.decisionNote}</div> : null}</dd></div>}
        </dl>
        {view === 'pending' && (a.canDecide ? (form?.id === a.id
          ? <ReasonForm label={form.decision === 'rejected' ? a.refusePrompt || 'Why refuse? (the requester sees this)' : ''} fields={form.decision === 'rejected' ? [] : [{ name: 'reason', label: 'Note (optional)' }]} submitLabel={form.decision === 'rejected' ? a.refuseLabel || 'Refuse' : 'Approve'} onCancel={() => setForm(null)}
            onSubmit={v => { if (form.decision === 'approved') return decide(a, 'approved', v.reason); return decide(a, 'rejected', v.reason); }} />
          : <div className="ad-actions"><Button size="sm" variant="secondary" onClick={() => setForm({ id: a.id, decision: 'approved' })}>Approve</Button><Button size="sm" variant="tertiary" onClick={() => setForm({ id: a.id, decision: 'rejected' })}>{a.refuseLabel || 'Refuse'}</Button></div>)
          : <p className="ad-muted">{a.mine ? 'Your request: a colleague decides it.' : `Needs one of: ${a.whoCanApprove.map(r => label('role', r)).join(', ')}.`}</p>)}
      </li>))}</ul>
      : <p className="ad-muted ad-empty">{view === 'pending' ? 'Nothing waiting for a second person.' : 'No decisions yet.'}</p>)}
  </section>);
}
