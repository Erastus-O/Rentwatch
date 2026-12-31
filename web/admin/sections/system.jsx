// System → Health and jobs (docs/admin/PLAN.md 2.11, 3.6): one status per component with its threshold, the recent
// scheduled runs step by step, and failed jobs with Retry (existing rules: sign-in codes and quarantined events are
// never retried). From /api/v1/ops/health.
import { useState } from 'react';
import { Button } from '@nokgridcore/ui/button';
import { StaffTable } from '../table.jsx';
import { api, when, label, Tag, Err, Ok, Wait, Loading, Text, AdSkTable, AdSkSection, useLoad, More } from '../shared.jsx';

const STATE = { healthy: ['Healthy', 'success'], attention: ['Needs attention', 'warning'], down: ['Down', 'error'], no_data: ['No data', 'neutral'] };
const State = ({ v }) => <Tag tone={STATE[v]?.[1] || 'neutral'}>{STATE[v]?.[0] || v}</Tag>;
const dur = ms => (ms == null ? '—' : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);
const Section = ({ title, intro, children }) => <section className="ad-section"><div className="ad-section-head"><div><h2>{title}</h2>{intro && <p className="ad-muted">{intro}</p>}</div></div>{children}</section>;

export function Health() {
  const q = useLoad('/api/v1/ops/health'), { data: h, err, load } = q;
  const [msg, setMsg] = useState(''), [e2, setE2] = useState(''), [run, setRun] = useState(null);
  const retry = async (kind, id) => { setMsg(''); setE2(''); try { await api('POST', `/api/v1/ops/jobs/${kind}/${id}/retry`); setMsg('Queued again.'); load(); } catch (x) { setE2(x.message); } };
  const shown = h && (h.runs.find(r => r.runId === run) || h.runs[0]);
  return (<>
    <Err>{err || e2}</Err><Ok>{msg}</Ok>
    <Wait q={q} label="service health">
      <p className="ad-health-word" aria-hidden="true"><Text w="12em" /></p>
      <AdSkSection title="Components"><AdSkTable cols={['Component', 'Status', 'What we see', 'Last seen']} rows={7} widths={['70%', '5em', ['90%', '60%'], '60%']} /></AdSkSection>
      <AdSkSection title="Scheduled runs"><AdSkTable cols={['Started', 'Job', 'Steps', 'Result']} rows={3} /></AdSkSection>
    </Wait>
    {h && <>
      <p className={'ad-health-word is-' + h.status}><State v={h.status} /> <span className="ad-muted">Overall, checked {when(h.checkedAt)}. A component with nothing to measure says No data, never Healthy.</span></p>
      <Section title="Components" intro="Down opens a P0 case for Controls, at most once a day per component.">
        <StaffTable label="Components" cols={[{ label: 'Component', grow: 1.4 }, { label: 'Status', grow: 1 }, { label: 'What we see', grow: 3 }, { label: 'Last seen', grow: 1.2 }]}
          rows={h.components.map(c => <tr key={c.key} className={'ad-health-' + c.status}><td><b>{c.name}</b></td><td><State v={c.status} /></td>
            <td>{c.summary}<More label="Threshold">{c.threshold}</More></td><td>{c.lastSeen ? when(c.lastSeen) : <span className="ad-muted">—</span>}</td></tr>)} />
      </Section>
      <Section title="Scheduled runs" intro="Each step of the daily cron (and, on a local server, the hourly runner): start, duration, result and counts.">
        <StaffTable label="Scheduled runs" cols={[{ label: 'Started', grow: 1.3 }, { label: 'Job', grow: 0.8 }, { label: 'Steps', grow: 0.8 }, { label: 'Result', grow: 1.2 }, { label: '', grow: 0.8 }]} empty="No scheduled run recorded yet."
          rows={h.runs.map(r => <tr key={r.runId} className={shown?.runId === r.runId ? 'on' : ''}><td>{when(r.startedAt)}</td><td>{r.job === 'cron' ? 'Daily cron' : 'Local hourly'}</td><td className="ad-num">{r.steps}</td>
            <td className={r.failed ? 'ad-late' : ''}>{r.failed ? `${r.failed} failed` : 'All ok'}</td><td><Button size="sm" variant="tertiary" onClick={() => setRun(r.runId)} aria-pressed={shown?.runId === r.runId}>Steps</Button></td></tr>)} />
        {shown && <><h3>Steps of the run at {when(shown.startedAt)}</h3>
          <StaffTable label="Steps" cols={[{ label: 'Step', grow: 1.6 }, { label: 'Result', grow: 0.8 }, { label: 'Took', grow: 0.7 }, { label: 'Detail', grow: 2.6 }]}
            rows={shown.items.map((x, i) => <tr key={i}><td>{x.step}</td><td>{x.outcome === 'failed' ? <Tag tone="error">Failed</Tag> : x.outcome === 'ok' ? <Tag tone="success">Ok</Tag> : <Tag>Running</Tag>}</td><td>{dur(x.ms)}</td><td className="ad-muted">{x.detail || ''}</td></tr>)} /></>}
      </Section>
      <Section title="Failed jobs" intro="Retry only safe jobs: sign-in codes and links are never resent (they would be stale); quarantined Stripe events need investigation, not a retry.">
        <h3>Messages</h3>
        <StaffTable cols={['Message', 'Channel', 'State', 'Error', 'Created', '']} empty="No failed or stuck messages."
          rows={h.failed.messages.map(m => <tr key={m.id}><td>{label('status', m.kind)}</td><td>{label('status', m.channel)}</td><td>{label('status', m.status)}</td><td className="ad-muted">{m.error}</td><td>{when(m.createdAt)}</td><td>{m.status === 'failed' && h.canRetry && <Button size="sm" variant="tertiary" onClick={() => retry('message', m.id)}>Retry</Button>}</td></tr>)} />
        <h3>Stripe events</h3>
        <StaffTable cols={['Event', 'Scope', 'State', 'Error', 'Received', '']} empty="No failed or quarantined Stripe events."
          rows={h.failed.stripe.map(x => <tr key={x.id}><td>{x.type}</td><td>{label('status', x.scope)}</td><td>{label('status', x.state)}</td><td className="ad-muted">{x.error}</td><td>{when(x.received_at)}</td><td>{x.state === 'failed' && h.canRetry && <Button size="sm" variant="tertiary" onClick={() => retry('stripe', x.id)}>Retry</Button>}</td></tr>)} />
        {!h.canRetry && <p className="ad-muted">Retrying is for engineering and managers.</p>}
      </Section>
    </>}
  </>);
}
