// Help → Contact RentWatch (admin plan 2.8; Founder decision D2): landlords and tenants write to RentWatch support,
// see their conversations and our replies here (replies also arrive by email). They never see internal notes or who
// on the staff answered. API: /api/support/conversations (the signed-in person's own conversations only).
import { useCallback, useEffect, useState } from 'react';
import { Input } from '@nokgridcore/ui/input';
import { TextArea } from '@nokgridcore/ui/textarea';
import { Select } from '@nokgridcore/ui/select';
import { Option } from '@nokgridcore/ui/option';
import { api } from './core.js';
import { Btn, Panel, Tag, Loading, Failed, Pending, Text, Bone, Banner, SkTop, SkList } from './ui.jsx';
import { fD } from '../src/shared/domain.js';

const TONE = { open: 't-info', waiting_us: 't-info', waiting_customer: 't-ok', solved: 't-mute', closed: 't-mute' };
const day = ms => fD(new Date(ms).toISOString().slice(0, 10));
const time = ms => new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' });

export function Help() {
  const [list, setList] = useState(null), [err, setErr] = useState(''), [open, setOpen] = useState(null), [writing, setWriting] = useState(false);
  const load = useCallback(() => { setErr(''); return api('GET', '/api/support/conversations').then(setList).catch(e => setErr(e.message)); }, []);
  useEffect(() => { load(); }, [load]);
  if (!list) return err
    ? <Failed onRetry={load}><Banner>{err}</Banner></Failed>
    : <Loading label="your messages"><SkTop title="Help" sub /><SkList n={2} /></Loading>;
  const none = !list.conversations.length;
  if (open) return <Thread id={open} onBack={() => { setOpen(null); load(); }} />;
  return (<>
    <div className="top"><div><h1>Help</h1><p className="sub">Write to RentWatch support. We reply here and by email.</p></div>
      {!none && !writing && <Btn kind="primary" icon="Plus" iconPosition="left" onClick={() => setWriting(true)}>New message</Btn>}</div>
    {(none || writing) && <NewMessage topics={list.topics} limits={list.limits} onCancel={none ? null : () => setWriting(false)} onSent={c => { setWriting(false); load(); setOpen(c.id); }} />}
    {!none && <Panel title="Your messages">
      <ul className="help-list">{list.conversations.map(c => (
        <li key={c.id}><button type="button" className="help-item" onClick={() => setOpen(c.id)}>
          <span className="help-item-main"><b>{c.subject}</b><span className="muted">{c.ref} · {c.last?.from === 'rentwatch' ? 'RentWatch replied' : 'You wrote'} {time(c.last?.at || c.updatedAt)}</span></span>
          <Tag c={TONE[c.status]}>{c.statusLabel}</Tag>
        </button></li>))}</ul>
    </Panel>}
  </>);
}

function NewMessage({ topics, limits, onCancel, onSent }) {
  const [v, setV] = useState({ topic: '', subject: '', message: '' }), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const submit = async e => {
    e.preventDefault(); setErr('');
    if (!v.subject.trim() || !v.message.trim()) return setErr('Add a subject and your message.');
    setBusy(true);
    try { onSent(await api('POST', '/api/support/conversations', { ...v, topic: v.topic || 'other' })); } catch (x) { setErr(x.message); }
    setBusy(false);
  };
  return (
    <Panel title="Contact RentWatch">
      <form className="help-form" onSubmit={submit} noValidate>
        <Select label="What is it about?" placeholder="Choose a topic" value={v.topic} onValueChange={x => setV(s => ({ ...s, topic: x }))}>
          {Object.entries(topics).map(([k, l]) => <Option key={k} value={k} label={l}>{l}</Option>)}
        </Select>
        <Input label="Subject" value={v.subject} maxLength={limits.subject} onChange={e => setV(s => ({ ...s, subject: e.target.value }))} />
        <TextArea leadingLabel="Your message" value={v.message} rows={6} maxLength={limits.body} onChange={e => setV(s => ({ ...s, message: e.target.value }))}
          helperText="Don't include card numbers or passwords." />
        {err && <p className="err" role="alert">{err}</p>}
        <div className="row"><Btn kind="primary" type="submit" disabled={busy} aria-busy={busy || undefined}><Pending busy={busy} pending="Sending…">Send message</Pending></Btn>
          {onCancel && <Btn kind="tertiary" onClick={onCancel}>Cancel</Btn>}</div>
      </form>
    </Panel>
  );
}

function Thread({ id, onBack }) {
  const [c, setC] = useState(null), [err, setErr] = useState(''), [text, setText] = useState(''), [e2, setE2] = useState(''), [busy, setBusy] = useState(false);
  const load = useCallback(() => api('GET', `/api/support/conversations/${id}`).then(setC).catch(e => setErr(e.message)), [id]);
  useEffect(() => { load(); }, [load]);
  const send = async e => {
    e.preventDefault(); setE2('');
    if (!text.trim()) return setE2('Write your reply first.');
    setBusy(true);
    try { const r = await api('POST', `/api/support/conversations/${id}/reply`, { message: text }); setText(''); setC(r); } catch (x) { setE2(x.message); }
    setBusy(false);
  };
  const back = <p className="back-link"><Btn kind="link" icon="ArrowLeft" iconPosition="left" onClick={onBack}>Back to Help</Btn></p>;
  if (!c) return <>{back}{err ? <Failed onRetry={load}><Banner>{err}</Banner></Failed> : <Loading label="the conversation"><SkTop title={<Text w="12em" />} sub /><div className="help-thread" aria-hidden="true">{[0, 1].map(i => <div key={i} className={'help-msg' + (i ? ' from-rw' : '')}><Text w="30%" /><p><Text w="90%" /></p></div>)}</div><Bone className="sk-input" w="100%" h={110} /></Loading>}</>;
  return (<>
    {back}
    <div className="top"><div><h1>{c.subject}</h1><p className="sub">{c.ref} · started {day(c.createdAt)}</p></div><Tag c={TONE[c.status]}>{c.statusLabel}</Tag></div>
    {c.followsFrom && <Banner tone="info">Your earlier conversation {c.followsFrom} was closed, so this reply started a new one.</Banner>}
    <ol className="help-thread" aria-label="Messages">{c.messages.map(m => (
      <li key={m.id} className={'help-msg' + (m.from === 'rentwatch' ? ' from-rw' : '')}>
        <span className="muted">{m.from === 'you' ? 'You' : 'RentWatch support'} · {time(m.at)}</span>
        <p>{m.body}</p>
      </li>))}</ol>
    <form className="help-form" onSubmit={send} noValidate>
      <TextArea leadingLabel={['solved', 'closed'].includes(c.status) ? 'Reply (this reopens the conversation)' : 'Reply'} value={text} rows={4} maxLength={5000} onChange={e => setText(e.target.value)} />
      {e2 && <p className="err" role="alert">{e2}</p>}
      <div className="row"><Btn kind="primary" type="submit" disabled={busy} aria-busy={busy || undefined}><Pending busy={busy} pending="Sending…">Send reply</Pending></Btn></div>
    </form>
  </>);
}
