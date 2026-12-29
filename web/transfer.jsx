// Transfer tenancy agreement: the tenant moves to another of the landlord's homes. The landlord sets the new home and
// terms, decides what happens to the balance and the deposit, confirms everything is agreed in writing, and
// transfers on the day of the move. The current tenancy ends that day; a new one starts for the new home.
import { useState } from 'react';
import { T0, addDays, gbp, fD, bal, pence, multiUnit, homeAddress, kindLabel } from '../src/shared/domain.js';
import { api, tPath } from './core.js';
import { useApp } from './App.jsx';
import { Btn, Row, Gate, Panel, Note, KeyVals, Field } from './ui.jsx';

export function TransferFlow({ t, done }) {
  const ctx = useApp();
  const { S, setUI, refresh, toast } = ctx;
  const props = S.properties || [];
  const used = new Set(S.tenancies.filter(x => ['active', 'draft'].includes(x.status)).map(x => `${x.propertyId}|${String(x.unit || '').toLowerCase()}`));
  const [v, setV] = useState({ propertyId: '', unit: '', moveDate: T0(), rent: String(t.rent / 100), firstDue: T0(), ref: '', deposit: t.deposit ? 'carry' : 'separate', depositAmount: '',
    balance: 'carry', keys: '', agreed: false, signed: false, protected: false, agreementRef: '' });
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const up = p => { setErr(''); setV(o => ({ ...o, ...p })); };
  const P = props.find(p => p.id === v.propertyId), multi = P && multiUnit(P.kind);
  const to = P ? homeAddress(multi ? v.unit.trim() : '', P.address) : '';
  const clash = P && used.has(`${P.id}|${(multi ? v.unit.trim() : '').toLowerCase()}`);
  const b = bal(t), rentP = pence(v.rent), cap = Number.isFinite(rentP) ? Math.floor(rentP * 12 / 52 * 5) : 0;
  const deposit = v.deposit === 'carry' ? t.deposit : (Number.isFinite(pence(v.depositAmount)) ? pence(v.depositAmount) : 0);
  const ready = P && (!multi || v.unit.trim()) && !clash && v.moveDate && v.firstDue && v.ref.trim() && Number.isFinite(rentP) && rentP > 0 && v.agreed && v.signed && (deposit === 0 || v.protected) && v.agreementRef.trim();

  const go = async () => {
    setBusy(true); setErr('');
    try {
      const r = await api('POST', tPath(t, '/transfer'), { ...v, unit: multi ? v.unit : '' });
      await refresh();
      toast(`Tenancy transferred to ${r.result.address}. ${t.tenant.name} has been told.`);
      setUI({ tid: r.result.id, tab: 'details', transfer: null });
      scrollTo(0, 0);
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };

  return (
    <>
      <div className="top"><div>
        <Btn kind="link" icon="ArrowLeft" iconPosition="left" onClick={done}>Back</Btn>
        <h1>Transfer tenancy agreement</h1>
        <p className="sub">{t.tenant.name} is moving from {t.address} to another of your homes.</p>
      </div></div>
      <Gate tone="info"><b>How it works.</b> Agree the move and the new terms with {t.tenant.name.split(' ')[0]} in writing first, and sign a new tenancy agreement for the new home. Then transfer on the day of the move: this tenancy ends that day with a final statement, and a new tenancy starts for the new home. {t.tenant.name.split(' ')[0]} keeps their RentWatch login and is told.</Gate>

      <Panel title="1. The new home">
        <div className="grid2">
          <Field f={{ name: 'propertyId', label: 'Property', type: 'select', required: true, options: props.map(p => [p.id, `${p.name || p.address} (${kindLabel(p.kind).toLowerCase()})`]) }} value={v.propertyId} onChange={x => up({ propertyId: x })} />
          {multi ? <Field f={{ name: 'unit', label: 'Flat or room', required: true, help: 'For example "Flat 6".' }} value={v.unit} onChange={x => up({ unit: x })} /> : <div />}
        </div>
        {clash && <Gate tone="block">{to} already has a tenancy. Choose another home.</Gate>}
        {P && !clash && (!multi || v.unit.trim()) && <Note>Moving to <b>{to}</b>. Add its gas safety record, EPC and other evidence on the new tenancy afterwards: those belong to the home.</Note>}
      </Panel>

      <Panel title="2. The move and the new terms">
        <div className="grid2">
          <Field f={{ name: 'moveDate', label: 'Move date', type: 'date', required: true, attrs: { max: T0(), min: addDays(T0(), -14) }, help: 'Transfer on the day of the move, or up to 14 days after.' }} value={v.moveDate} onChange={x => up({ moveDate: x, firstDue: v.firstDue < x ? x : v.firstDue })} />
          <Field f={{ name: 'rent', label: 'Rent a month for the new home (£)', required: true }} value={v.rent} onChange={x => up({ rent: x })} />
          <Field f={{ name: 'firstDue', label: 'First rent due', type: 'date', required: true, attrs: { min: v.moveDate }, help: 'Rent for the new home from this date. No rent falls due on this tenancy from the move date.' }} value={v.firstDue} onChange={x => up({ firstDue: x })} />
          <Field f={{ name: 'ref', label: 'Payment reference for the new home (optional)', help: 'Leave it blank to keep the current reference.' }} value={v.ref} onChange={x => up({ ref: x })} />
        </div>
      </Panel>

      <Panel title="3. Balance and deposit">
        <div className="grid2">
          <Field f={{ name: 'balance', label: `Balance on this tenancy: ${b > 0 ? gbp(b) + ' owed' : b < 0 ? gbp(-b) + ' in credit' : 'nothing owed'}`, type: 'select',
            options: [['carry', b < 0 ? 'Move the credit to the new tenancy' : 'Move it to the new tenancy'], ['keep', 'Leave it on this tenancy\'s final statement']],
            help: b > 0 ? "Moving it keeps one rent account to follow up. Moved arrears weren't rent under the new agreement, so they don't count towards possession grounds for the new home. An agreed payment plan does not move: agree a new one if needed." : '' }} value={v.balance} onChange={x => up({ balance: x })} />
          <Field f={{ name: 'deposit', label: `Deposit: ${t.deposit ? gbp(t.deposit) + ' protected now' : 'none on this tenancy'}`, type: 'select',
            options: [...(t.deposit ? [['carry', 'Carry it over to the new home']] : []), ['separate', t.deposit ? 'Return it as usual, and take a new one' : 'Take a deposit for the new home']] }} value={v.deposit} onChange={x => up({ deposit: x })} />
          {v.deposit === 'separate' && <Field f={{ name: 'depositAmount', label: 'Deposit for the new home (£, 0 for none)' }} value={v.depositAmount} onChange={x => up({ depositAmount: x })} />}
        </div>
        {deposit > cap && cap > 0 && <Gate tone="block">The deposit ({gbp(deposit)}) is above the 5-week cap of {gbp(cap)} at the new rent.</Gate>}
        {v.deposit === 'carry' && t.deposit > 0 && <Note>Tell the deposit scheme about the new address so the deposit stays protected for the new tenancy.</Note>}
      </Panel>

      <Panel title="4. Everything agreed">
        <div className="tf-checks">
        <Field f={{ name: 'agreed', label: `${t.tenant.name} has agreed to the move and the new terms in writing`, type: 'checkbox' }} value={v.agreed} onChange={x => up({ agreed: x })} />
        <Field f={{ name: 'signed', label: 'The new tenancy agreement for the new home is signed by both of you', type: 'checkbox' }} value={v.signed} onChange={x => up({ signed: x })} />
        {deposit > 0 && <Field f={{ name: 'protected', label: 'The deposit is protected for the new home (carried over with the scheme, or newly registered)', type: 'checkbox' }} value={v.protected} onChange={x => up({ protected: x })} />}
        </div>
        <Field f={{ name: 'agreementRef', label: 'Where the signed agreement is kept', required: true, help: 'For example "Signed 21 Dec, saved in Documents".' }} value={v.agreementRef} onChange={x => up({ agreementRef: x })} />
        <Field f={{ name: 'keys', label: 'Keys (optional)', help: 'For example "Old keys handed back, new keys given on the day".' }} value={v.keys} onChange={x => up({ keys: x })} />
      </Panel>

      <Panel title="Summary">
        <KeyVals label="Transfer" items={[
          ['Tenant', t.tenant.name],
          ['From', `${t.address}: ends ${fD(v.moveDate)}, final statement issued`],
          ['To', to ? `${to}: starts ${fD(v.moveDate)}` : 'Choose the new home'],
          ['New rent', Number.isFinite(rentP) && rentP > 0 ? `${gbp(rentP)} a month, first due ${fD(v.firstDue)}` : 'Enter the rent'],
          ['Balance', b === 0 ? 'Nothing to move' : v.balance === 'carry' ? `${gbp(Math.abs(b))} ${b > 0 ? 'owed' : 'credit'} moves to the new tenancy` : `${gbp(Math.abs(b))} stays on this tenancy`],
          ['Deposit', v.deposit === 'carry' ? `${gbp(t.deposit)} carried over` : deposit ? `New deposit of ${gbp(deposit)}${t.deposit ? '; the current one is returned through the scheme' : ''}` : 'None'],
        ]} />
        <p className="err" role="alert">{err}</p>
        <Row>
          <Btn kind="primary" size="md" icon="Repeat" iconPosition="left" disabled={!ready || busy} onClick={go}>{busy ? 'Transferring…' : 'Transfer tenancy'}</Btn>
          <Btn kind="tertiary" size="md" onClick={done}>Cancel</Btn>
        </Row>
        {!ready && <Note>Complete each step and tick the confirmations to transfer.</Note>}
      </Panel>
    </>
  );
}

// On a tenancy that came from, or went to, a transfer: where the tenant moved, with a link.
export function TransferBanner({ t }) {
  const { setUI } = useApp();
  const open = tid => { setUI({ tid, tab: 'details' }); scrollTo(0, 0); };
  if (t.transferTo) return <Gate tone="info"><b>Transferred.</b> {t.tenant.name} moved to {t.transferTo.address} on {fD(t.transferTo.date)} under a transfer tenancy agreement. <Btn kind="link" onClick={() => open(t.transferTo.tid)}>Open the new tenancy</Btn></Gate>;
  if (t.transferFrom) return <Gate tone="info"><b>Transfer tenancy agreement.</b> Started {fD(t.transferFrom.date)}, when {t.tenant.name} moved from {t.transferFrom.address}. <Btn kind="link" onClick={() => open(t.transferFrom.tid)}>Open the previous tenancy</Btn></Gate>;
  return null;
}
