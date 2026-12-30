// Deposit return at the end of a tenancy. The landlord proposes it from the check-out inventory, the tenant agrees
// or disputes it, and the landlord records the repayment made through the deposit protection scheme.
import { T0, fD, gbp, bal, pence, DEDUCTIONS, INVENTORY_DEDUCTIONS, DEPOSIT_REPAY_DAYS, DEPOSIT_STATUS, depositCanStart, depositSummary, currentInventory } from '../src/shared/domain.js';
import { api, tPath } from './core.js';
import { useApp } from './App.jsx';
import { Btn, Row, Note, Gate, Panel, Tag, KeyVals, DataTable, Details } from './ui.jsx';
import { DocSlot } from './documents.jsx';

const ROWS = 6;
export function proposeDialog(ctx, t) {
  const co = currentInventory(t, 'checkout'), ready = co?.status === 'completed';
  const kinds = Object.entries(DEDUCTIONS).filter(([k]) => ready || !INVENTORY_DEDUCTIONS.includes(k));
  const prev = t.depositReturn?.status !== 'repaid' ? t.depositReturn?.items || [] : [];
  const owed = Math.max(0, bal(t));
  const fields = [];
  for (let i = 0; i < ROWS; i++) {
    const p = prev[i];
    const shown = v => i === 0 || !!(v[`t${i - 1}`] || v[`a${i - 1}`]);
    fields.push(
      { name: `k${i}`, label: `Deduction ${i + 1}`, type: 'select', options: kinds, value: p?.kind || (i === 0 && owed ? 'rent' : kinds[0][0]), when: shown },
      { name: `t${i}`, label: 'What it is for', value: p?.text || (i === 0 && owed && !prev.length ? `Rent owed at the end of the tenancy` : ''), when: shown, help: i === 0 ? 'Refer to the check-out report, for example "Carpet burn in bedroom 2 (check-out photo 14)". Leave empty for no deduction.' : undefined },
      { name: `a${i}`, label: 'Amount (£)', type: 'number', value: p ? String(p.amount / 100) : (i === 0 && owed && !prev.length ? String(Math.min(owed, t.deposit) / 100) : ''), attrs: { min: 0, step: '0.01' }, when: shown },
    );
  }
  ctx.openDialog({
    title: t.depositReturn ? 'Revise the deposit return' : 'Propose the deposit return', ok: 'Send to the tenant',
    intro: <>
      <Note>Deposit: <b>{gbp(t.deposit)}</b>. {owed ? `${gbp(owed)} of rent is owed. ` : ''}Fair wear and tear can't be charged. {ready ? 'Base each deduction on the check-out inventory compared with the check-in one.' : 'The check-out inventory isn\'t completed, so you can only keep money for unpaid rent (or other agreed costs) for now.'}</Note>
      {ready && co.differences && <Gate tone="info"><b>Differences recorded at check-out:</b> {co.differences}</Gate>}
    </>,
    fields,
    extra: v => {
      const kept = Array.from({ length: ROWS }, (_, i) => (v[`t${i}`] ? pence(v[`a${i}`]) || 0 : 0)).reduce((a, x) => a + x, 0);
      return <Note>{kept > t.deposit ? <b className="bad">The deductions are more than the deposit.</b> : <>Back to the tenant: <b>{gbp(t.deposit - kept)}</b> · kept: <b>{gbp(kept)}</b></>}</Note>;
    },
    submit: v => {
      const items = Array.from({ length: ROWS }, (_, i) => ({ kind: v[`k${i}`], text: v[`t${i}`], amount: v[`a${i}`] })).filter(x => x.text || x.amount);
      return ctx.run(() => api('POST', tPath(t, '/deposit/proposal'), { items }), 'Sent to the tenant');
    },
  });
}

function repaidDialog(ctx, t) {
  const s = depositSummary(t), scheme = s.status === 'disputed';
  ctx.openDialog({
    title: 'Record the repayment', ok: 'Record repayment',
    intro: <Note>{scheme ? "Record what the deposit scheme's dispute service decided, once the repayment is made." : `Repay ${gbp(s.toTenant)} through the deposit scheme${s.deadline ? ` by ${fD(s.deadline)}` : ''}, then record it here.`} Any amount kept for unpaid rent is added to the rent account.</Note>,
    fields: [
      ...(scheme ? [{ name: 'toTenant', label: 'Repaid to the tenant (£)', type: 'number', required: true, attrs: { min: 0, step: '0.01' } }, { name: 'rentKept', label: 'Of what you keep, for unpaid rent (£)', type: 'number', attrs: { min: 0, step: '0.01' } }] : []),
      { name: 'date', label: 'Date repaid', type: 'date', value: T0(), required: true },
      { name: 'ref', label: "Scheme's reference", required: true },
    ],
    submit: v => ctx.run(() => api('POST', tPath(t, '/deposit/repaid'), v), 'Repayment recorded. The tenant has been told.'),
  });
}

export function DepositPanel({ t }) {
  const ctx = useApp();
  if (t.depositMoved) return <Panel title="Deposit"><Note>{gbp(t.depositMoved.amount)} carried over to {t.depositMoved.toAddress} under the transfer tenancy agreement. It stays protected with the scheme for the new tenancy.</Note></Panel>;
  if (!(t.deposit > 0) || (!depositCanStart(t) && !t.depositReturn)) return null;
  const s = depositSummary(t), co = currentInventory(t, 'checkout'), ready = co?.status === 'completed';
  return (
    <Panel title="Deposit return" intro={`The ${gbp(t.deposit)} deposit is protected${t.evidence?.deposit?.ref ? ` (scheme reference ${t.evidence.deposit.ref})` : ''} and goes back through the scheme.`}>
      {/* The deposit rules, wording unchanged, beside the decision (Founder, 30 Dec 2026). */}
      <Details summary="Deposit rules">Deductions for damage, cleaning or missing items rest on the check-out inventory compared with the check-in one. Once the tenant agrees, it must be repaid within {DEPOSIT_REPAY_DAYS} days.</Details>
      <h4 className="doc-h4">Check-out inventory</h4>
      {ready ? <><p>Completed {fD(co.completed)}{co.reportRef ? ` · report ${co.reportRef}` : ''}.{co.differences ? <> Differences from check-in: <b>{co.differences}</b></> : ''}</p><DocSlot t={t} kind="checkout" /></>
        : <Gate tone="wait" title="Not completed yet">{co?.status === 'booked' ? `Booked for ${fD(co.date)}.` : 'Not booked yet.'} Until it's done you can only keep money for unpaid rent.{(!co || co.status === 'cancelled') && <Row><Btn size="sm" onClick={() => ctx.go('inventories', { invBook: true, invPre: { type: 'checkout', tid: t.id } })}>Book check-out inventory</Btn></Row>}</Gate>}
      {!s ? <Row><Btn kind="primary" onClick={() => proposeDialog(ctx, t)}>Propose the deposit return</Btn></Row> : <>
        <h4 className="doc-h4">Proposal {s.v > 1 ? `(version ${s.v})` : ''}</h4>
        <DataTable label="Deposit deductions" empty="No deductions: the full deposit goes back."
          cols={[{ label: 'Deduction', grow: 1.2 }, { label: 'What it is for', grow: 2.2 }, { label: 'Amount', num: true, grow: 0.7 }]}
          rows={s.items.map((i, n) => ({ key: n, cells: [DEDUCTIONS[i.kind], i.text, gbp(i.amount)] }))} />
        <KeyVals label="Deposit return" items={[
          ['Deposit', gbp(t.deposit)], ['Kept', gbp(s.kept)], ['Back to the tenant', <b>{gbp(s.toTenant)}</b>],
          ['Status', <span className="an-stack"><Tag c={DEPOSIT_STATUS[s.status][1]}>{DEPOSIT_STATUS[s.status][0]}</Tag>{s.status === 'agreed' && <span className="note-i">Agreed {fD(s.agreedAt)}. Repay by {fD(s.deadline)}.</span>}{s.status === 'disputed' && <span className="note-i">“{s.disputeReason}”</span>}</span>],
          ...(s.repaid ? [['Repaid', `${fD(s.repaid.d)} through the scheme, reference ${s.repaid.ref}: ${gbp(s.repaid.toTenant)} to the tenant${s.repaid.rentKept ? `, ${gbp(s.repaid.rentKept)} put towards unpaid rent` : ''}${s.repaid.decidedBy === 'scheme' ? ' (decided by the scheme)' : ''}`]] : []),
        ]} />
        {s.status === 'disputed' && <Gate tone="wait">The tenant disputes this. You can propose a revised return, or the deposit scheme's free dispute service can decide. Repay any amount that isn't in dispute.</Gate>}
        {s.status !== 'repaid' && <Row>
          {['agreed', 'disputed'].includes(s.status) && <Btn kind="primary" onClick={() => repaidDialog(ctx, t)}>Record repayment</Btn>}
          {['proposed', 'disputed'].includes(s.status) && <Btn onClick={() => proposeDialog(ctx, t)}>Revise proposal</Btn>}
        </Row>}
      </>}
    </Panel>
  );
}

// The tenant's view: what's proposed, with the check-out inventory it rests on, and agree or dispute.
export function TenantDeposit({ t, preview }) {
  const ctx = useApp();
  const s = depositSummary(t);
  if (!(t.deposit > 0) || !s) return null;
  const dispute = () => ctx.openDialog({
    title: 'Dispute the deposit return', ok: 'Send',
    intro: <Note>Say what you disagree with. Your landlord can revise the proposal, or your deposit protection scheme's free dispute service can decide. Your landlord should repay any amount that isn't in dispute.</Note>,
    fields: [{ name: 'reason', label: 'What you disagree with', type: 'textarea', required: true }],
    submit: v => ctx.run(() => api('POST', tPath(t, '/tenant/deposit'), { version: s.v, answer: 'dispute', reason: v.reason }), 'Sent to your landlord'),
  });
  return (
    <section className="panel" aria-labelledby="dep-h">
      <h2 id="dep-h">Your deposit</h2>
      <p>Your landlord proposes returning <b>{gbp(s.toTenant)}</b> of your {gbp(t.deposit)} deposit{s.kept ? <>, keeping <b>{gbp(s.kept)}</b></> : ' in full'}. It's paid back through your deposit protection scheme.</p>
      {s.items.length > 0 && <DataTable label="Deposit deductions" cols={[{ label: 'Deduction', grow: 1.2 }, { label: 'What it is for', grow: 2.2 }, { label: 'Amount', num: true, grow: 0.7 }]}
        rows={s.items.map((i, n) => ({ key: n, cells: [DEDUCTIONS[i.kind], i.text, gbp(i.amount)] }))} />}
      {s.checkout && <Note>Based on the check-out inventory of {fD(s.checkout.completed)}{s.checkout.differences ? `: "${s.checkout.differences}"` : ''}. You can open the check-in and check-out reports under Your documents. Your landlord can't charge for fair wear and tear.</Note>}
      {s.status === 'proposed' && <Row>
        <Btn kind="primary" disabled={preview} onClick={() => ctx.act(() => api('POST', tPath(t, '/tenant/deposit'), { version: s.v, answer: 'agree' }), 'Agreed. Your landlord will repay it.')}>Agree</Btn>
        <Btn disabled={preview} onClick={dispute}>Dispute</Btn>
      </Row>}
      {s.status === 'agreed' && <Gate tone="ok">You agreed on {fD(s.agreedAt)}. Your landlord must repay {gbp(s.toTenant)} by {fD(s.deadline)}.</Gate>}
      {s.status === 'disputed' && <Gate tone="wait">You disputed this: “{s.disputeReason}”. Your landlord can revise it, or your deposit scheme's free dispute service can decide.</Gate>}
      {s.status === 'repaid' && <Gate tone="ok">Repaid {fD(s.repaid.d)} through your scheme (reference {s.repaid.ref}): {gbp(s.repaid.toTenant)} to you.</Gate>}
    </section>
  );
}
