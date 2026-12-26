// The public website: what RentWatch is, how it works and what it costs.
// Built from the same design system and theme as the app.
import { useEffect, useState } from 'react';
import { Button } from '@nokgridcore/ui/button';
import { Badge } from '@nokgridcore/ui/badge';
import { Kpi } from '@nokgridcore/ui/kpi';
import { Tab } from '@nokgridcore/ui/tab';
import { TabGroup } from '@nokgridcore/ui/tab-group';
import { Icon } from '@nokgridcore/ui/icon';
import { ADVICE, TRIAL_LIMIT, PRICE, PREMIUM_PRICE, PLAN_FEATURES, TRIAL_DAYS, PAY_FEES, CLEAR_DAYS } from '../../src/shared/domain.js';
import Developers from './Developers.jsx';
import Investors from './Investors.jsx';
import { OnboardPage } from './Onboard.jsx';
import { appLink, PREVIEW, DEMO, DEVELOP, INVEST, released, ext, HERO_IMG, Cta, Pill, SectionHead, Mark, Tick, gbp } from './bits.jsx';
import RentSpace, { AlertLanding } from './RentSpace.jsx';
import Partners from './Partners.jsx';
import Legal, { LEGAL_PAGES } from './Legal.jsx';

const PRICE_GBP = gbp(PRICE);

/* ---------- product navigation ---------- */
// Three products: the landlord app (this page), the clerk panel for inventory companies, and homes to rent.
// The site is one page; the address says which part is showing (#partners, #rent?…, otherwise the landlord pages).
const LANDLORD_MENU = [
  ['#features', 'Managing properties', 'One rent account per tenancy, evidence and reminders', 'Building'],
  ['#payments', 'Rent payments', 'Card, pay by bank and Direct Debit, with receipts', 'Wallet'],
  ['#how', 'How it works', 'What landlords and tenants each see', 'Route'],
  ['#pricing', 'Pricing', `One flat monthly price`, 'Receipt'],
];
// The legal pages (#terms, #privacy, #cookies) also answer for their sections: #terms/1-who-we-are.
const pageOfAny = hash => (/^#start(\?|$)/.test(hash) ? 'start' : /^#(terms|privacy|cookies)(\/|$)/.test(hash) ? hash.slice(1).split('/')[0] : /^#rent(\?|$)/.test(hash) ? 'rent' : /^#alerts(\?|$)/.test(hash) ? 'alerts' : hash === '#partners' ? 'partners' : /^#for-developers/.test(hash) ? 'developers' : /^#for-investors/.test(hash) ? 'investors' : 'landlords');
// A held-back section (not yet released on this deployment) opens the landlord page instead.
export const pageOf = hash => { const p = pageOfAny(hash); return p === 'developers' || p === 'investors' ? (released(p) ? p : 'landlords') : p; };

function TopNav({ page }) {
  const [menu, setMenu] = useState(false), [sub, setSub] = useState(false);
  useEffect(() => {
    const key = e => { if (e.key === 'Escape') { setMenu(false); setSub(false); } };
    const click = e => { if (!e.target.closest?.('.pn-item')) setSub(false); };
    addEventListener('keydown', key); addEventListener('click', click);
    return () => { removeEventListener('keydown', key); removeEventListener('click', click); };
  }, []);
  const close = () => { setMenu(false); setSub(false); };
  const cur = k => (page === k || (k === 'rent' && page === 'alerts') ? { 'aria-current': 'page', className: 'pn-link on' } : { className: 'pn-link' });
  // Sign in and the main button lead to the area of the page you're on.
  const area = page === 'developers' ? { signin: DEVELOP, signinLabel: 'Developer sign in', main: ['#request', 'Request access'] }
    : page === 'investors' ? { signin: INVEST + '#signin', signinLabel: 'Investor log in', main: [INVEST + '#signup', 'Investor sign up'] }
    : page === 'rent' || page === 'alerts' ? { signin: appLink('signin'), signinLabel: 'Sign in', main: [(START + '?plan=trial'), 'Advertise a home'] }
    : page === 'partners' ? { signin: appLink('signin'), signinLabel: 'Sign in', main: ['#apply', 'Apply to join'] }
    : { signin: appLink('signin'), signinLabel: 'Sign in', main: [(START + '?plan=trial'), 'Start free trial'] };
  return (
    <nav className="topnav" aria-label="Main">
      <div className="wrap topnav-in">
        <a className="brand" href="#top" onClick={close}><Mark /><span>RentWatch</span></a>
        <ul className={'links' + (menu ? ' open' : '')} id="site-menu">
          <li className="pn-item">
            <button type="button" {...cur('landlords')} aria-expanded={sub} aria-controls="pn-landlords" onClick={() => setSub(v => !v)}>
              For landlords<Icon name="ChevronDown" size="xs" aria-hidden="true" />
            </button>
            <div className={'pn-menu' + (sub ? ' open' : '')} id="pn-landlords">
              {LANDLORD_MENU.map(([h, l, d, ic]) => (
                <a key={h} href={h} onClick={close}><span className="pn-ic"><Icon name={ic} size="sm" aria-hidden="true" /></span><span><b>{l}</b><small>{d}</small></span></a>
              ))}
            </div>
          </li>
          <li><a href="#partners" {...cur('partners')} onClick={close}>For inventory companies</a></li>
          <li><a href="#rent" {...cur('rent')} onClick={close}>Rent a space</a></li>
          {released('developers') && <li><a href="#for-developers" {...cur('developers')} onClick={close}>For developers</a></li>}
          {released('investors') && <li><a href="#for-investors" {...cur('investors')} onClick={close}>For investors</a></li>}
          <li className="links-cta"><Cta kind="tertiary" size="sm" href={area.signin}>{area.signinLabel}</Cta></li>
          <li className="links-cta"><Cta size="sm" href={area.main[0]}>{area.main[1]}</Cta></li>
        </ul>
        <div className="topnav-ctas">
          <Cta kind="tertiary" size="sm" href={area.signin}>{area.signinLabel}</Cta>
          <Cta size="sm" href={area.main[0]}>{area.main[1]}</Cta>
        </div>
        <Button className="menu-btn" variant="tertiary" size="sm" icon={menu ? 'X' : 'Menu'} iconPosition="only"
          aria-label={menu ? 'Close menu' : 'Open menu'} aria-expanded={menu} aria-controls="site-menu" onClick={() => setMenu(m => !m)} />
      </div>
    </nav>
  );
}

/* ---------- hero ---------- */
function Hero() {
  return (
    <section className="wrap" aria-labelledby="hero-title">
      <div className="hero-block hero-photo">
        <div className="hero-bg" style={{ backgroundImage: `url(${HERO_IMG})` }} aria-hidden="true" />
        <div className="hero-in">
          <Pill tone="on-pink">Pilot · For private landlords in England</Pill>
          <h1 id="hero-title">Know if rent has arrived, what you agreed, and what to do next</h1>
          <p>One rent account that you and your tenant both see. RentWatch spots a shortfall the day after rent is due and helps you sort it out early and fairly.</p>
          <div className="hero-ctas">
            <Cta kind="tertiary" size="lg" className="btn-white" href={(START + '?plan=trial')}>Start your {TRIAL_DAYS}-day free trial</Cta>
            <Cta kind="tertiary" size="lg" className="btn-ghost" href={DEMO} icon="ArrowRight" {...ext(DEMO)}>Try the live demo</Cta>
          </div>
          <p className="hero-small">From {PRICE_GBP} per tenancy a month after the trial. Free for tenants. No card needed to start.</p>
        </div>
        <div className="glow" aria-hidden="true" />
      </div>
    </section>
  );
}

/* ---------- one account, two views ---------- */
function LedgerMock() {
  const rows = [
    ['1 Dec', 'Rent due', '£950', '£950'],
    ['2 Dec', 'Payment received', '−£950', '£0'],
    ['1 Jan', 'Rent due', '£950', '£950'],
    ['2 Jan', 'Payment received', '−£500', '£450'],
  ];
  return (
    <figure className="ledger" aria-label="Example rent account">
      <div className="ledger-top">
        <div><b>12 Hawthorn Grove</b><span>Shared rent account</span></div>
        <Badge variant="error" appearance="tinted" size="small" label="Shortfall detected" />
      </div>
      <table>
        <thead><tr><th scope="col">Date</th><th scope="col">Item</th><th scope="col" className="n">Amount</th><th scope="col" className="n">Balance</th></tr></thead>
        <tbody>{rows.map(r => <tr key={r[0] + r[1]}>{r.map((c, i) => <td key={i} className={i > 1 ? 'n' : ''}>{c}</td>)}</tr>)}</tbody>
      </table>
      <div className="ledger-foot"><span>Balance</span><b>£450 owed</b></div>
    </figure>
  );
}
function TwoViews() {
  return (
    <section className="wrap section" id="features" aria-labelledby="two-title">
      <SectionHead id="two-title" pill="The rent account" title="One rent account. Two views."
        sub="Landlord and tenant see the same figures, so conversations start from facts rather than from whose spreadsheet is right." />
      <div className="diagram">
        <div className="node">
          <span className="node-ic"><Icon name="Building2" size="md" /></span>
          <b>Landlord</b>
          <p>Records receipts from the bank statement, agrees plans and keeps evidence in one place.</p>
          <div className="callout"><strong>Day 1</strong><span>A shortfall is flagged the day after rent is due, not months later.</span></div>
        </div>
        <div className="wire" aria-hidden="true" />
        <LedgerMock />
        <div className="wire" aria-hidden="true" />
        <div className="node">
          <span className="node-ic"><Icon name="User" size="md" /></span>
          <b>Tenant</b>
          <p>Sees the same statement, can say "I've paid", suggest an affordable amount or ask for help.</p>
          <div className="callout"><strong>Same figures</strong><span>Internal notes stay private. The balance and history are shared.</span></div>
        </div>
      </div>
      <div className="three">
        {[
          ['Receipt', 'Reconcile every month', 'Match what arrived against what was due in a few minutes, with a clear next action.'],
          ['ShieldAlert', 'Act early, calmly', 'Tenants can tell you they\'ve paid or query a charge. Ready-written messages go out in one click.'],
          ['HandCoins', 'Plans both sides can keep', 'Affordable repayment plans that never add instalments to the debt.'],
        ].map(([ic, t, d]) => (
          <div key={t} className="mini"><Icon name={ic} size="md" color="brand" aria-hidden="true" /><b>{t}</b><p>{d}</p></div>
        ))}
      </div>
    </section>
  );
}

/* ---------- built around the rules ---------- */
function Grounded() {
  const rules = [
    ['FileText', 'Pre-action steps for rent arrears'], ['Wallet', 'Universal Credit managed payments'], ['Clock', 'Breathing Space pauses'],
    ['ShieldCheck', 'Deposit protection'], ['Flag', 'Gas safety and EPC records'], ['ClipboardList', 'Section 8 working notes'],
    ['Scan', 'How to Rent guide'], ['Users', 'Free debt advice signposting'],
  ];
  return (
    <section className="wrap section" aria-labelledby="grounded-title">
      <SectionHead id="grounded-title" title={<>Built around the steps landlords<br className="br-wide" /> in England already follow</>}
        sub="RentWatch keeps the records and prompts. A housing solicitor reviews anything before it is served or filed." />
      <div className="stats">
        <div><b>1</b><span>rent account, shared</span></div>
        <div><b>7</b><span>guided setup steps</span></div>
        <div><b>0%</b><span>taken from arrears</span></div>
        <div><b>{PRICE_GBP}</b><span>per tenancy a month on Basic</span></div>
      </div>
      <ul className="rules" aria-label="What RentWatch keeps track of">
        {rules.map(([ic, l]) => <li key={l}><Icon name={ic} size="sm" aria-hidden="true" />{l}</li>)}
      </ul>
    </section>
  );
}

/* ---------- why RentWatch ---------- */
function Why() {
  return (
    <section className="wrap section" aria-labelledby="why-title">
      <SectionHead id="why-title" title="Why landlords switch to RentWatch" sub="Most arrears start small. The difference is noticing early and keeping a fair record." />
      <div className="compare">
        <div className="cmp cmp-old">
          <h3>Chasing rent in a spreadsheet</h3>
          <ul className="ticks">
            <Tick off>Shortfalls noticed weeks later</Tick>
            <Tick off>Tenant and landlord disagree on the balance</Tick>
            <Tick off>Agreements live in text messages</Tick>
            <Tick off>Certificates expire without warning</Tick>
            <Tick off>Paperwork scramble if it reaches court</Tick>
          </ul>
        </div>
        <div className="cmp cmp-new">
          <h3>Keeping track with RentWatch</h3>
          <ul className="ticks">
            <Tick>A shortfall flagged the day after rent is due</Tick>
            <Tick>One statement you both see</Tick>
            <Tick>Plans recorded, versioned and tracked</Tick>
            <Tick>Evidence reminders before anything lapses</Tick>
            <Tick>Working notes ready for your solicitor</Tick>
          </ul>
          <Cta kind="tertiary" className="btn-white" href={(START + '?plan=trial')} icon="ArrowRight">Start free trial</Cta>
        </div>
      </div>
    </section>
  );
}

/* ---------- for landlords / for tenants ---------- */
function Sides() {
  const [i, setI] = useState(0);
  const sides = [
    {
      label: 'For landlords', title: 'Ten minutes to set up. A few minutes a month after that.',
      steps: [['Add a tenancy', 'Property, agreement, rent and the payment reference your tenant uses.'],
        ['Invite your tenant', 'By email, text or post. Large print, easy read and translated formats.'],
        ['Reconcile monthly', 'Tick off receipts from your bank statement. RentWatch works out the balance.'],
        ['Act early', 'If rent falls short, follow a supportive, step-by-step route.']],
      mock: (
        <div className="mock">
          <div className="mock-h"><b>Portfolio</b><span>3 active tenancies</span></div>
          <div className="mock-figs">
            <Kpi label="Rent outstanding" value="£450" showIcon={false} style={{ width: 'auto', height: 'auto', minHeight: 0 }} className="kpi-alert" />
            <Kpi label="Contact paused" value="1" showIcon={false} style={{ width: 'auto', height: 'auto', minHeight: 0 }} />
          </div>
          <div className="mock-card tone-owed"><b>12 Hawthorn Grove</b><span className="owed">£450 owed</span><Badge variant="error" appearance="tinted" size="small" label="Contact paused" /></div>
          <div className="mock-card tone-ok"><b>5 Chapel Street</b><span>£0 owed</span><Badge variant="success" appearance="tinted" size="small" label="Paid up and compliant" /></div>
        </div>
      ),
    },
    {
      label: 'For tenants', title: 'Always free. Always the same figures as your landlord.',
      steps: [['Join with your invite code', 'Your landlord sends a code. Confirm it with your postcode.'],
        ['See your statement', 'Every charge and payment, with the balance after each one.'],
        ['Say what happened', 'Tell your landlord you have paid, or that something looks wrong.'],
        ['Get help early', 'Suggest an affordable amount and find free, independent advice.']],
      mock: (
        <div className="mock">
          <div className="mock-h"><b>Your rent account</b><span>12 Hawthorn Grove, Leeds</span></div>
          <div className="mock-figs">
            <Kpi label="Statement shows" value="£450" showIcon={false} style={{ width: 'auto', height: 'auto', minHeight: 0 }} className="kpi-alert" />
            <Kpi label="Next rent due" value="1 Feb" showIcon={false} style={{ width: 'auto', height: 'auto', minHeight: 0 }} />
          </div>
          <div className="mock-actions"><span className="fake-btn primary">I've paid</span><span className="fake-btn">Something looks wrong</span><span className="fake-btn">Ask for help</span></div>
          <div className="mock-card tone-hold"><b>Repayment plan</b><span>£50 a month extra from 1 Feb</span><Badge variant="info" appearance="tinted" size="small" label="Proposed by your landlord" /></div>
        </div>
      ),
    },
  ];
  const s = sides[i];
  return (
    <section className="wrap section" id="how" aria-labelledby="how-title">
      <span id="tenants" className="anchor" />
      <SectionHead id="how-title" pill="How it works" title="Made for both sides of the tenancy" sub="Small landlords with up to five homes, and the tenants who live in them." />
      <div className="tabs-c">
        <TabGroup appearance="elevated" width="intrinsic" activeIndex={i} onActiveIndexChange={setI} aria-label="Choose a view">
          {sides.map(x => <Tab key={x.label} label={x.label} size="medium" />)}
        </TabGroup>
      </div>
      <div className="side-panel">
        <div className="side-text">
          <h3>{s.title}</h3>
          <ol className="steps">{s.steps.map(([t, d]) => <li key={t}><b>{t}</b><span>{d}</span></li>)}</ol>
        </div>
        <div className="side-visual">{s.mock}</div>
      </div>
    </section>
  );
}

/* ---------- feature grid ---------- */
function Features() {
  const f = [
    ['Receipt', 'Monthly reconciliation', 'Charges are created from the agreement. Corrections are linked entries, so the original always stays visible.'],
    ['ShieldAlert', 'Breathing Space respected', 'Pause contact for Breathing Space or unsafe contact, and nothing goes out and no possession step can be taken.'],
    ['HandCoins', 'Payment plans', 'Propose, counter and accept plans with versions both sides can see. Progress is tracked against what was agreed.'],
    ['Wallet', 'Universal Credit requests', 'Prepare a managed payment request with the figures already filled in.'],
    ['ShieldCheck', 'Compliance evidence', 'Deposit, gas safety, EPC, electrical and How to Rent records, with reminders before anything expires.'],
    ['ClipboardList', 'Possession working notes', 'If it comes to it: Section 8, court and enforcement checklists, prepared for a solicitor to review.'],
  ];
  return (
    <section className="wrap section" aria-labelledby="feat-title">
      <SectionHead id="feat-title" title="Everything a small landlord needs, nothing they don't" />
      <div className="grid6">
        {f.map(([ic, t, d]) => (
          <div key={t} className="feat">
            <span className="feat-ic"><Icon name={ic} size="md" aria-hidden="true" /></span>
            <h3>{t}</h3>
            <p>{d}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ---------- rent payments ---------- */
function Payments() {
  const fee = f => (f.pct ? `${f.pct}% + ${f.fixed}p` : `${f.fixed}p`) + (f.cap ? `, at most ${gbp(f.cap)}` : '');
  const ways = [
    ['Banknote', 'Pay by bank', `Straight from the tenant's banking app. ${fee(PAY_FEES.bank)} a payment; clears in ${CLEAR_DAYS.bank} working day.`],
    ['CreditCard', 'Card', `Debit or credit card. ${fee(PAY_FEES.card)} a payment; clears in ${CLEAR_DAYS.card} working days.`],
    ['Repeat', 'Direct Debit', `The tenant sets it up once and rent is collected on the due day. ${fee(PAY_FEES.bacs)}; clears in ${CLEAR_DAYS.bacs} working days.`],
  ];
  const steps = ['The tenant pays in their RentWatch account, or by Direct Debit', 'The payment lands on the rent account and both of you see it', 'The tenant gets a receipt straight away', 'A shortfall is flagged the next day, with a message ready to send', 'Money is paid out to your bank on the schedule you choose'];
  return (
    <section className="wrap section" id="payments" aria-labelledby="pay-title">
      <SectionHead id="pay-title" pill="Rent payments" title="Collect rent inside RentWatch" sub="Tenants pay you directly through our regulated payment provider. You choose which ways to accept. On the free trial and Basic only the provider's processing fee is taken, and RentWatch adds nothing; on Premium, RentWatch covers it." />
      <div className="pay-grid">
        <div className="pay-ways">
          {ways.map(([ic, t, d]) => (
            <div key={t} className="feat"><span className="feat-ic"><Icon name={ic} size="md" aria-hidden="true" /></span><h3>{t}</h3><p>{d}</p></div>
          ))}
        </div>
        <ol className="pay-steps">{steps.map((x, n) => <li key={x}><span>{n + 1}</span>{x}</li>)}</ol>
      </div>
      <p className="homes-note">Universal Credit paid to you by the DWP arrives in the bank account connected to RentWatch and is added to the rent account automatically. Fees are the payment provider's and may change.</p>
    </section>
  );
}

/* ---------- pricing ---------- */
function Pricing() {
  const per = 'per tenancy a month';
  const plans = [
    { name: 'Free trial', for: 'Try it with your tenants', price: '£0', per: `for ${TRIAL_DAYS} days`, cta: 'Start free trial', href: (START + '?plan=trial'), items: PLAN_FEATURES.trial },
    { name: 'Basic', for: 'Rent accounts and payments', price: gbp(PRICE), per, cta: 'Choose Basic', icon: 'CreditCard', href: START + '?plan=basic', items: PLAN_FEATURES.basic },
    { name: 'Premium', for: 'Payments with no processing fee, listings and inventories', price: gbp(PREMIUM_PRICE), per, cta: 'Choose Premium', icon: 'CreditCard', href: START + '?plan=premium', featured: true, items: PLAN_FEATURES.premium },
  ];
  const fees = [
    ['Basic', `${gbp(PRICE)} ${per}`],
    ['Premium', `${gbp(PREMIUM_PRICE)} ${per}`],
    ['Payment processing fee on rent', "The payment provider's fee on the free trial and Basic; covered by RentWatch on Premium"],
    ['Inventories and repairs (Premium)', 'Service costs may apply, shown before you book'],
    ['Percentage of arrears, late fees, eviction or referral fees', 'None'],
    ['Tenant accounts', 'Free'],
    ['Legal and court costs', 'Quoted separately by your solicitor'],
  ];
  return (
    <section className="wrap section" id="pricing" aria-labelledby="price-title">
      <SectionHead id="price-title" pill="Pricing" title="Pay per tenancy. Tenants never pay." sub={`Start with a ${TRIAL_DAYS}-day free trial, no card needed. No percentage of arrears, no late fees, no referral fees.`} />
      <div className="plans">
        {plans.map(p => (
          <div key={p.name} className={'plan' + (p.featured ? ' featured' : '')}>
            <div className="plan-h"><b>{p.name}</b>{p.featured && <Pill tone="on-pink">Recommended</Pill>}</div>
            <span className="plan-for">{p.for}</span>
            <div className="plan-price"><b>{p.price}</b><span>{p.per}</span></div>
            <ul className="ticks">{p.items.map(x => <Tick key={x}>{x}</Tick>)}</ul>
            <div className="plan-foot">
              <Cta kind={p.featured ? 'tertiary' : 'secondary'} className={p.featured ? 'btn-white' : ''} href={p.href} icon={p.icon}>{p.cta}</Cta>
              <span className="plan-pay">{p.icon ? 'Pay monthly by card through our secure payment provider. Cancel any time.' : 'No card needed.'}</span>
            </div>
          </div>
        ))}
      </div>
      <div className="fees">
        <h3>What you pay, and what you don't</h3>
        <table>
          <thead><tr><th scope="col">Item</th><th scope="col">Cost</th></tr></thead>
          <tbody>{fees.map(([a, b]) => <tr key={a}><td>{a}</td><td>{b}</td></tr>)}</tbody>
        </table>
        <p className="fine">Pilot pricing, England only. You'll continue to a secure checkout run by our payment provider.</p>
      </div>
    </section>
  );
}

/* ---------- principle ---------- */
function Principle() {
  return (
    <section className="wrap section" aria-label="Our approach">
      <div className="principle">
        <blockquote>
          <p>RentWatch prepares working notes, never official documents. It has no DWP integration or court submission, and a housing solicitor reviews anything before it is served or filed.</p>
        </blockquote>
        <div className="principle-side"><Icon name="ShieldCheck" size="lg" color="brand" aria-hidden="true" /><b>Our approach</b><span>Early, fair and on the record</span></div>
      </div>
    </section>
  );
}

/* ---------- closing band ---------- */
function Closing() {
  const facts = ['One shared rent account', 'Shortfalls flagged the day after rent is due', 'Free for tenants', 'No percentage of arrears',
    'Plans never added to the debt', 'Evidence reminders before anything lapses', 'Working notes for your solicitor'];
  const strip = facts.map(f => <span key={f}><Icon name="CircleCheck" size="xs" aria-hidden="true" />{f}</span>);
  return (
    <section className="wrap" aria-labelledby="close-title">
      <div className="close-block">
        <div className="hero-in">
          <h2 id="close-title">Start with one tenancy today</h2>
          <p>Set up takes about ten minutes. Try it free for {TRIAL_DAYS} days, or click around the demo first.</p>
          <div className="hero-ctas">
            <Cta kind="tertiary" size="lg" className="btn-white" href={(START + '?plan=trial')}>Start free trial</Cta>
            <Cta kind="tertiary" size="lg" className="btn-ghost" href={DEMO} icon="ArrowRight" {...ext(DEMO)}>Try the live demo</Cta>
          </div>
        </div>
        <div className="glow" aria-hidden="true" />
        <div className="ticker" aria-label="Highlights"><div className="ticker-in"><div>{strip}</div><div aria-hidden="true">{strip}</div></div></div>
      </div>
    </section>
  );
}

/* ---------- footer ---------- */
function Footer() {
  const cols = [
    ['For landlords', [['#features', 'Managing properties'], ['#payments', 'Rent payments'], ['#pricing', 'Pricing'], [DEMO, 'Live demo']]],
    ['Products', [['#top', 'For landlords'], ['#partners', 'For inventory companies'], ['#rent', 'Rent a space'], released('developers') && ['#for-developers', 'For developers'], released('investors') && ['#for-investors', 'For investors']].filter(Boolean)],
    ['Get started', [[(START + '?plan=trial'), 'Start free trial'], [appLink('signin'), 'Landlord and tenant sign in'], [appLink('invite'), 'I have a tenant invite'], released('developers') && [DEVELOP, 'Developer sign in'], released('investors') && [INVEST + '#signin', 'Investor log in']].filter(Boolean)],
    ['Free, independent help', ADVICE.slice(0, 4).map(([n, u]) => [u, n])],
    ['Legal', [['#terms', 'Terms of use'], ['#privacy', 'Privacy notice'], ['#cookies', 'Cookies']]],
  ];
  return (
    <footer className="sfoot">
      <div className="wrap">
        <div className="sfoot-top">
          <div className="sfoot-brand">
            <a className="brand" href="#top"><Mark /><span>RentWatch</span></a>
            <p>One rent account that landlord and tenant both see. For private landlords in England.</p>
          </div>
          {cols.map(([h, links]) => (
            <nav key={h} aria-label={h}>
              <h3>{h}</h3>
              <ul>{links.map(([u, l]) => <li key={l}><a href={u} {...ext(u)}>{l}</a></li>)}</ul>
            </nav>
          ))}
        </div>
        <div className="sfoot-bottom">
          <span>© 2026 RentWatch · Pilot build, England only</span>
          <span>Drafts are working notes, never official documents. Dates and references are self-reported.</span>
        </div>
      </div>
    </footer>
  );
}

function Landlords() {
  return (
    <>
      <Hero />
      <TwoViews />
      <Grounded />
      <Why />
      <Sides />
      <Features />
      <Payments />
      <Pricing />
      <Principle />
      <Closing />
    </>
  );
}

// The onboarding has its own page: rentwatch.org.uk/start (start.html in the self-contained preview).
export const START = PREVIEW ? 'start.html' : '/start';
const onStartPage = () => typeof location !== 'undefined' && /\/start(\.html)?$/.test(location.pathname);

export default function Site() {
  const [hash, setHash] = useState(typeof location !== 'undefined' ? location.hash : '');
  const page = pageOf(hash);
  useEffect(() => {
    const on = () => setHash(location.hash);
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  // Moving between products starts at the top; a landlord-page anchor scrolls to its section once it is on screen.
  const [shown, setShown] = useState(page);
  useEffect(() => {
    const id = hash.slice(1);
    if (page === 'landlords' && id && id !== 'top') requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView());
    else if (LEGAL_PAGES[page] && id.includes('/')) requestAnimationFrame(() => document.getElementById(id.replace('/', '-'))?.scrollIntoView());
    else if (page !== shown || id === 'top') scrollTo({ top: 0, behavior: 'instant' });
    setShown(page);
    if (onStartPage() || page === 'start') return; // the onboarding page sets its own title
    document.title = { alerts: 'Home alerts · RentWatch', rent: 'Rent a space · RentWatch', partners: 'For inventory companies · RentWatch', developers: 'For developers · RentWatch', investors: 'For investors · RentWatch', landlords: 'RentWatch', start: 'Get started · RentWatch' }[page] || (LEGAL_PAGES[page]?.title || 'RentWatch') + ' · RentWatch';
  }, [hash]);
  // Its own page (and old #start links) show the onboarding without the website's navigation and footer.
  if (onStartPage() || page === 'start') return <OnboardPage hash={hash} />;
  return (
    <>
      <a className="skip" href="#content">Skip to content</a>
      <TopNav page={page} />
      <main id="content" tabIndex={-1}>
        {page === 'rent' ? <RentSpace hash={hash} /> : page === 'alerts' ? <AlertLanding hash={hash} /> : page === 'partners' ? <Partners /> : page === 'developers' ? <Developers /> : page === 'investors' ? <Investors /> : LEGAL_PAGES[page] ? <Legal page={page} /> : <Landlords />}
      </main>
      <Footer />
    </>
  );
}
