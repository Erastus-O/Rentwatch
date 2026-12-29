// The "No registration number yet?" notice (wording in web/site/registration.js), shared by the set-up page
// (web/site/Onboard.jsx) and the app's Settings, Business details (web/settings.jsx). Inline and informative: the
// landlord can carry on. It appears open when "I don't have a registration number yet" is ticked; the heading folds it
// (Founder, 29 Dec 2026).
import { Icon } from '@nokgridcore/ui/icon';
import { REG_NOTICE } from './registration.js';

export function RegNotice() {
  return (
    <details className="ob-regnote ob-regfold" role="note" open>
      <summary className="ob-regsum"><b>{REG_NOTICE.title}</b><Icon name="ChevronDown" size="sm" aria-hidden="true" /></summary>
      <p className="ob-regshort">{REG_NOTICE.short}</p>
      <p><a href={REG_NOTICE.check.href} target="_blank" rel="noopener noreferrer">{REG_NOTICE.check.text}</a></p>
      <details>
        <summary>{REG_NOTICE.more}</summary>
        {REG_NOTICE.sections.map(([h, t]) => <p key={h}><b>{h}</b><br />{t}</p>)}
        <ul>{REG_NOTICE.links.map(l => <li key={l.href}><a href={l.href} target="_blank" rel="noopener noreferrer">{l.text}</a></li>)}</ul>
      </details>
    </details>
  );
}
