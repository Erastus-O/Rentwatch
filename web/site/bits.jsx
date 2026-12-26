// Small pieces shared by the website's sections: links into the app, buttons as links, headings.
import { Icon } from '@nokgridcore/ui/icon';
import { Logo } from '../brand/logo.jsx';
import { appOrigin } from '../hosts.js';

/* Where the landlord and tenant app lives. Production: https://app.rentwatch.org.uk/app, opening the right screen
   (#signin, #signup, #invite, #subscribe-basic, #subscribe-premium). The self-contained preview build points these at
   the clickable demo, which has no screens to open, so the hash is dropped there. */
export const DEMO = typeof __RW_DEMO_URL__ !== 'undefined' ? __RW_DEMO_URL__ : '/app';
export const APP = typeof __RW_APP_URL__ !== 'undefined' ? __RW_APP_URL__ : '/app';
const APP_IS_DEMO = APP === DEMO && /^https?:/.test(APP);
// The self-contained website preview (the app buttons open the clickable demo): flows there are simulated.
export const PREVIEW = APP_IS_DEMO;
// Sign-in always opens the real sign-in page, even in the preview: the app is open (D-0004) and the demo has no
// sign-in screen to land on.
const LIVE_APP = `${appOrigin()}/app`;
export const appLink = hash => (APP_IS_DEMO ? (hash === 'signin' ? LIVE_APP + '#signin' : APP) : APP + (hash ? '#' + hash : ''));
// Areas served by the website itself.
export const DEVELOP = '/develop';
export const INVEST = '/invest';
// Areas held back from this build (release batches, src/shared/release.js): production hides developers and investors.
const HOLD_BACK = typeof __RW_HOLD_BACK__ !== 'undefined' ? __RW_HOLD_BACK__ : [];
export const released = area => !HOLD_BACK.includes(area);
// Other sites open in a new tab; RentWatch's own addresses (the app, the website) open in the same tab.
export const ext = href => (/^https?:/.test(href) && !/^https:\/\/([a-z-]+\.)?rentwatch\.org\.uk(\/|$)/.test(href) ? { target: '_blank', rel: 'noopener noreferrer' } : {});

/* Hero photo: a London rooftop terrace at dusk. A relative path, so it works at / and in the preview. */
export const HERO_IMG = 'images/hero.jpg';


/* ---------- small pieces ---------- */
/* A link styled with the design system's Button classes, so navigation stays a real <a>. */
export const BTN_BASE = 'inline-flex items-center justify-center font-body font-medium leading-none rounded-md transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--nok-color-border-focus)]';
export const BTN_VARIANT = {
  primary: 'bg-action-primary-default text-action-primary-text hover:bg-action-primary-hover active:bg-action-primary-pressed',
  secondary: 'bg-action-secondary-default text-action-secondary-text hover:bg-action-secondary-hover active:bg-action-secondary-pressed',
  tertiary: 'bg-action-tertiary-background border border-action-tertiary-border text-action-tertiary-text hover:bg-action-tertiary-hover hover:border-border-strong active:bg-action-tertiary-pressed',
};
export const BTN_SIZE = {
  sm: 'h-control-sm py-component-sm px-component-md gap-component-sm text-sm',
  md: 'h-control-md py-component-md px-component-lg gap-component-md text-base',
  lg: 'h-control-lg py-component-lg px-component-xl gap-component-lg text-base',
};
export function Cta({ kind = 'primary', size = 'md', href, icon, children, className = '', ...p }) {
  return (
    <a href={href} className={[BTN_BASE, BTN_VARIANT[kind], BTN_SIZE[size], 'cta', className].join(' ')} {...ext(href)} {...p}>
      {children}{icon && <Icon name={icon} size={size} aria-hidden="true" />}
    </a>
  );
}
// The privacy notice, from inside a form: a new tab, so nothing typed is lost.
export const PrivacyLink = ({ children = 'privacy notice' }) => <a href="#privacy" target="_blank" rel="noopener">{children}</a>;
export const Pill = ({ children, tone = '' }) => <span className={'pill ' + tone}>{children}</span>;
export const SectionHead = ({ pill, title, sub, id }) => (
  <header className="s-head">
    {pill && <Pill>{pill}</Pill>}
    <h2 id={id}>{title}</h2>
    {sub && <p>{sub}</p>}
  </header>
);
// The brand mark: the RentWatch logo (web/brand/logo.jsx). It carries the name, so no text sits beside it.
export const Mark = ({ size = 36 }) => <Logo height={size} />;
export const Tick = ({ children, off }) => (
  <li className={off ? 'off' : ''}><Icon name={off ? 'X' : 'Check'} size="sm" aria-hidden="true" /><span>{children}</span></li>
);
export const gbp = p => '£' + (p / 100).toLocaleString('en-GB', { maximumFractionDigits: 0 });
export const fDate = d => new Date(String(d).length === 10 ? d + 'T12:00:00Z' : d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
