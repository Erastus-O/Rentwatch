// Rent by Direct Debit, as the tenant sees it: set it up through Stripe (Bacs), see where their money is, and
// cancel at any time. Shown only when the landlord can receive rent through RentWatch, or once a Direct Debit exists.
import { useEffect, useState, useCallback } from 'react';
import { gbp, fD } from '../src/shared/domain.js';
import { api } from './core.js';
import { useApp } from './App.jsx';
import { Btn, Row, Note, Panel, Figs, Tag } from './ui.jsx';

const REPORT_STATE = { open: ['Being checked', 't-warn'], matched: ['Confirmed', 't-ok'], unmatched: ['Not found yet', 't-red'] };

export function TenantDirectDebit({ t, preview = false }) {
  const { openDialog, toast, run } = useApp();
  const [s, setS] = useState(null);
  const load = useCallback(() => api('GET', `/api/v1/tenancies/${t.id}/statement`).then(setS).catch(() => setS(null)), [t.id]);
  useEffect(() => { load(); }, [load, t.rev]);

  // Coming back from Stripe's page: #home?dd=done or #home?dd=cancelled.
  useEffect(() => {
    const m = location.hash.match(/[?&]dd=(done|cancelled)/);
    if (!m) return;
    history.replaceState(null, '', location.pathname + location.hash.replace(/[?&]dd=(done|cancelled)/, ''));
    toast(m[1] === 'done' ? 'Direct Debit set up. It becomes active once your bank confirms it, usually within a few minutes.' : 'Direct Debit set-up cancelled. Nothing has changed.');
    load();
  }, []);

  if (!s) return null;
  const dd = s.directDebit || {};
  const relevant = dd.state !== 'unavailable' || s.pending > 0 || s.underReview > 0 || (s.reports || []).length;
  if (!relevant || t.status !== 'active') return null;

  const setUp = () => openDialog({
    title: 'Pay your rent by Direct Debit', ok: 'Continue to secure set-up',
    intro: <>
      <p>Your rent of <b>{gbp(dd.amount)}</b> a month will be collected by RentWatch for {t.orgName}, for {t.address}, on or after each due date.</p>
      <ul className="dd-points">
        <li>You'll enter your bank details on Stripe's secure page. RentWatch never sees them.</li>
        <li>Stripe emails you before each collection.</li>
        <li>Cancel any time, here or with your bank. You're protected by the Direct Debit Guarantee.</li>
        <li>You can still pay another way and tell us in RentWatch.</li>
      </ul>
      {!dd.collecting && <Note>Collections haven't started yet. Keep paying as you do now until we tell you the first date.</Note>}
    </>,
    fields: [{ name: 'accept', label: 'I agree to the Direct Debit terms and to RentWatch collecting my rent', type: 'checkbox', required: true }],
    submit: async v => {
      if (!v.accept) return 'Tick the box to agree to the Direct Debit terms.';
      try {
        const r = await api('POST', `/api/v1/tenancies/${t.id}/mandate-session`, { accept: dd.terms });
        location.href = r.url; // Stripe's Checkout page; it brings the tenant back to #home?dd=done
      } catch (e) { return e.message; }
    },
  });
  const cancel = () => openDialog({
    title: 'Cancel your Direct Debit?', ok: 'Cancel Direct Debit',
    intro: <p>No more rent will be collected by Direct Debit. You'll need to pay {t.orgName} another way from your next due date.</p>,
    submit: () => run(() => api('POST', `/api/v1/tenancies/${t.id}/mandate/cancel`), r => r.note || 'Direct Debit cancelled.').then(e => { load(); return e; }),
  });

  return (
    <Panel title="Direct Debit" intro="Pay your rent automatically each month. You can see here where every payment is.">
      {dd.state === 'active' && <p><Tag c="t-ok">Active</Tag> {gbp(dd.amount)} a month{dd.since ? `, set up ${fD(new Date(dd.since).toISOString().slice(0, 10))}` : ''}.{!dd.collecting && ' Collections start once we tell you the first date.'}</p>}
      {dd.state === 'setup' && <p><Tag c="t-info">Setting up</Tag> Waiting for your bank to confirm. This usually takes a few minutes.</p>}
      {dd.state === 'none' && <p>Your landlord can receive rent by Direct Debit through RentWatch.</p>}
      <Figs items={[
        [gbp(s.owed), s.owed > 0 ? 'Outstanding' : 'Nothing outstanding', s.owed > 0],
        [gbp(s.pending), 'Payment in progress'],
        [gbp(s.underReview), 'Reported, being checked'],
        ...(s.credit > 0 ? [[gbp(s.credit), 'In credit']] : []),
      ]} />
      {(s.reports || []).length > 0 && <>
        <h3>Payments you told us about</h3>
        <ul className="dd-reports">{s.reports.map((r, i) => <li key={i}>{gbp(r.amount)} paid {fD(r.paidOn)} <Tag c={(REPORT_STATE[r.state] || REPORT_STATE.open)[1]}>{(REPORT_STATE[r.state] || REPORT_STATE.open)[0]}</Tag></li>)}</ul>
        <Note>A payment you report is checked against the money received before it shows as paid. Reminders are paused while we check.</Note>
      </>}
      <Row>
        {dd.state === 'none' && <Btn kind="primary" size="md" icon="Repeat" iconPosition="left" onClick={setUp} disabled={preview}>Set up Direct Debit</Btn>}
        {dd.state === 'active' && <Btn size="md" onClick={cancel} disabled={preview}>Cancel Direct Debit</Btn>}
      </Row>
    </Panel>
  );
}
