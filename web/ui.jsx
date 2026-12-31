// Thin wrappers that map RentWatch's screen patterns onto NokGridCore components.
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from '@nokgridcore/ui/button';
import { Input } from '@nokgridcore/ui/input';
import { TextArea } from '@nokgridcore/ui/textarea';
import { Select } from '@nokgridcore/ui/select';
import { Option } from '@nokgridcore/ui/option';
import { Checkbox } from '@nokgridcore/ui/checkbox';
import { Alert } from '@nokgridcore/ui/alert';
import { Badge } from '@nokgridcore/ui/badge';
import { Kpi } from '@nokgridcore/ui/kpi';
import { Table } from '@nokgridcore/ui/table';
import { TableRow } from '@nokgridcore/ui/table-row';
import { TableCell } from '@nokgridcore/ui/table-cell';
import { TableHeaderCell } from '@nokgridcore/ui/table-header-cell';
import { Modal } from '@nokgridcore/ui/modal';
import { Icon } from '@nokgridcore/ui/icon';
import { ModalHeader } from '@nokgridcore/ui/modal-header';
import { ModalBody } from '@nokgridcore/ui/modal-body';
import { ModalFooter } from '@nokgridcore/ui/modal-footer';
import { MenuItem } from '@nokgridcore/ui/menu-item';
import { TabGroup } from '@nokgridcore/ui/tab-group';
import { Tab } from '@nokgridcore/ui/tab';
import { Loading, Failed, Pending, Text, Bone, Lines, boneCells } from './loading.jsx';
export { Loading, Failed, Pending, Text, Bone, Lines };

/* ---------- buttons ---------- */
// kind: primary (main action), secondary (normal), tertiary (quiet), link (inline, small)
export function Btn({ kind = 'secondary', size, disabled, type = 'button', children, ...p }) {
  const variant = kind === 'link' ? 'tertiary' : kind;
  return (
    <Button variant={variant} size={size || (kind === 'link' ? 'xs' : 'sm')} type={type}
      state={disabled ? 'disabled' : 'default'} aria-disabled={disabled || undefined} {...p}>
      {children}
    </Button>
  );
}
export const Row = ({ children, className = '', ...p }) => <div className={'row ' + className} {...p}>{children}</div>;

/* ---------- status ---------- */
const TAG = { 't-red': 'error', 't-warn': 'warning', 't-ok': 'success', 't-mute': 'neutral', 't-info': 'info' };
// The design system's badge has a fixed one-line height, so a long label that wraps in a narrow table
// cell spills out of it. Let the badge grow with its text instead.
const TAG_STYLE = { height: 'auto', minHeight: 'var(--nok-size-icon-md)', paddingBlock: '2px', maxWidth: 'none', whiteSpace: 'nowrap', flexShrink: 0 };
export const Tag = ({ c, children }) => <Badge className="tag" style={TAG_STYLE} variant={TAG[c] || 'neutral'} appearance="tinted" size="small" label={String(children)} />;

// Gate: a check result. tone: block (default), wait, ok, info.
const TONE = { block: 'error', wait: 'warning', ok: 'success', info: 'info' };
export function Gate({ tone = 'block', title, children, className = '' }) {
  // A titled notice puts its title on its own line and the text below it (Founder, 29 Dec 2026); untitled ones stay inline.
  return <Alert className={'gate ' + (title ? 'gate-stacked ' : '') + className} style={{ maxWidth: 'none' }} variant={TONE[tone]} inline={!title} title={title} showTitle={!!title} description={children} />;
}
export const Banner = ({ tone = 'block', children, title }) => <Gate tone={tone} title={title} className="banner">{children}</Gate>;

/* ---------- figures ---------- */
export function Figs({ items }) {
  return (
    <div className="figs">
      {items.filter(Boolean).map(([value, label, alert, sub], i) => (
        <Kpi key={i} className={alert ? 'kpi-alert' : ''} label={label} value={String(value)} showIcon={false} showSubtitle={!!sub} subtitle={sub} subtitlePosition="below"
          style={{ width: 'auto', height: 'auto', minHeight: 0 }} />
      ))}
    </div>
  );
}

/* ---------- panels ---------- */
// collapsible: the title becomes a button that shows or hides the panel's content. It starts open.
// closed: a collapsible panel that starts folded (for what the reader rarely needs; Founder, 30 Dec 2026).
export function Panel({ title, children, off, intro, collapsible, closed = false }) {
  const [open, setOpen] = useState(!closed);
  if (collapsible) return (
    <section className={'panel collapsible' + (off ? ' off' : '') + (open ? ' is-open' : '')}>
      <details open={open} onToggle={e => setOpen(e.currentTarget.open)}>
        <summary><h2>{title}</h2><Icon name="ChevronDown" size="md" aria-hidden="true" /></summary>
        <div className="panel-body">
          {intro && <p className="intro">{intro}</p>}
          {children}
        </div>
      </details>
    </section>
  );
  return (
    <section className={'panel' + (off ? ' off' : '')}>
      {title && <h2>{title}</h2>}
      {intro && <p className="intro">{intro}</p>}
      {children}
    </section>
  );
}
export const Note = ({ children, ...p }) => <p className="note" {...p}>{children}</p>;
export function Log({ items, empty = 'Nothing yet.' }) {
  return <ul className="log">{items.length ? items : <li>{empty}</li>}</ul>;
}
export function Details({ summary, children, open }) {
  return <details className="details" open={open}><summary>{summary}</summary><div className="details-body">{children}</div></details>;
}

/* ---------- tables ---------- */
// cols: [{ label, num, grow }]. rows: [{ key, cls, cells: [node], onOpen, label }]. onOpen makes the whole row open something.
// c.min: a column's narrowest width (status labels and amounts never wrap; the table scrolls sideways instead).
const colMin = c => c.min ?? (c.num ? 76 : c.label ? 96 : 72);
const colStyle = c => ({ flex: `${c.grow ?? 1} 1 0`, width: 'auto', minWidth: colMin(c) });
export function DataTable({ cols, rows, empty = 'Nothing to show.', label }) {
  // Rows never get narrower than the columns' minimums; below that the table scrolls sideways.
  const rowMin = { minWidth: cols.reduce((n, c) => n + colMin(c), 0) };
  return (
    <div className="tbl" role="table" aria-label={label}>
      <Table density="compact" header={
        <div className="tbl-hrow" role="row" style={rowMin}>
          {cols.map((c, i) => <TableHeaderCell key={i} role="columnheader" className={c.sticky ? 'col-sticky' : undefined} label={c.label} columnType={c.num ? 'numeric' : 'text'} style={colStyle(c)} />)}
        </div>
      }>
        {rows.length ? rows.map((r, i) => (
          <TableRow key={r.key ?? i} role="row" style={rowMin} tabIndex={r.onOpen ? 0 : -1} className={(r.cls || '') + (r.onOpen ? ' row-link' : '')} aria-label={r.onOpen ? r.label : undefined}
            onClick={r.onOpen ? e => { if (!e.target.closest('button,a,input,label')) r.onOpen(); } : undefined}
            onKeyDown={r.onOpen ? e => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); r.onOpen(); } } : undefined}>
            {r.cells.map((cell, j) => (
              <TableCell key={j} role="cell" className={cols[j].sticky ? 'col-sticky' : undefined} data-l={cols[j].label} columnType={cols[j].num ? 'numeric' : 'text'} value={cell} style={colStyle(cols[j])} />
            ))}
          </TableRow>
        )) : (
          <TableRow role="row" tabIndex={-1}><TableCell role="cell" value={empty} style={{ flex: 1, width: 'auto' }} /></TableRow>
        )}
      </Table>
    </div>
  );
}
// Two-column key/value list, for summaries.
export const KeyVals = ({ items, label }) => (
  <dl className="kv" aria-label={label}>{items.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
);

/* ---------- read-only drafts with copy ---------- */
export function Draft({ label, text, height = 220, toast }) {
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); toast?.('Copied'); } catch { toast?.('Select the text and press Ctrl+C or Cmd+C'); }
  };
  return (
    <div className="draft">
      <TextArea className="mono" leadingLabel={label} hideLabel value={text} state="readonly" height={height} showResize aria-label={label} onChange={() => {}} />
      <Row><Btn size="xs" icon="Copy" iconPosition="left" onClick={copy}>Copy</Btn></Row>
    </div>
  );
}

/* ---------- form fields ---------- */
// f: { name, label, type, value, options: [[value, label]], required, help, disabled, attrs }
export function Field({ f, value, onChange }) {
  const common = { label: f.label, required: f.required, 'aria-required': f.required || undefined };
  if (f.type === 'select') {
    return (
      <Select {...common} size="md" value={value ?? ''} onValueChange={onChange} placeholder="Choose" disabled={f.disabled} helperText={f.help} belowSlot={f.help ? 'helperText' : 'none'}>
        {f.options.map(([v, l]) => <Option key={v} value={v} label={l} size="md" />)}
      </Select>
    );
  }
  if (f.type === 'textarea') {
    return <TextArea leadingLabel={f.label} required={f.required} value={value ?? ''} onChange={e => onChange(e.target.value)} height={f.height || 96} helperText={f.help} {...f.attrs} />;
  }
  if (f.type === 'checkbox') {
    return <Checkbox label={f.label} checked={!!value} onChange={e => onChange(e.target.checked)} state={f.disabled ? 'disabled' : 'default'} helperText={f.help} {...f.attrs} />;
  }
  return (
    <Input {...common} size="md" type={f.type || 'text'} value={value ?? ''} onChange={e => onChange(e.target.value)}
      helperText={f.error || f.help} hideHelperText={!f.error && !f.help} revealable={f.type === 'password'}
      state={f.disabled ? 'disabled' : f.error ? 'error' : 'default'} aria-invalid={f.error ? true : undefined} {...f.attrs} />
  );
}
export const initValues = fields => Object.fromEntries(fields.filter(f => f.name).map(f => [f.name, f.value ?? (f.type === 'checkbox' ? false : '')]));
export function useValues(fields) {
  const [v, setV] = useState(() => initValues(fields));
  const set = name => x => setV(o => ({ ...o, [name]: x }));
  return [v, set, setV];
}
export function Fields({ fields, values, set, cols = 1 }) {
  return (
    <div className={cols === 2 ? 'grid2' : 'stackf'}>
      {fields.filter(f => !f.when || f.when(values)).map((f, i) => f.node ? <div key={i} className="full">{f.node}</div>
        : <div key={f.name} className={f.type === 'checkbox' || f.type === 'textarea' || f.full ? 'full' : ''}><Field f={f} value={values[f.name]} onChange={set(f.name)} /></div>)}
    </div>
  );
}
export const trim = v => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, typeof x === 'string' ? x.trim() : x]));

/* ---------- dialog ---------- */
// spec: { title, intro, fields, ok, cancel (the second button, default "Cancel"), danger (a destructive main button), okDisabled(values) (main button off until true), submit(values) -> error string | undefined, extra(values), cancel, onDismiss() }
export function Dialog({ spec, onClose: close }) {
  const onClose = () => { spec.onDismiss?.(); close(); };
  const [values, set] = useValues(spec.fields || []);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const ref = useRef(null);
  const errId = useId();
  useEffect(() => {
    const last = document.activeElement;
    const el = ref.current;
    setTimeout(() => (el?.querySelector('input:not([type=checkbox]),textarea,button[aria-haspopup]') || el?.querySelector('button'))?.focus(), 30);
    const onKey = e => {
      if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('[role=listbox][aria-hidden=false]')) onClose();
      if (e.key === 'Tab' && el) { // keep focus inside the dialog
        const f = [...el.querySelectorAll('button:not([disabled]),input:not([disabled]),textarea,[tabindex="0"]')].filter(x => x.offsetParent !== null);
        if (!f.length) return;
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    document.body.classList.add('modal-open');
    return () => { document.removeEventListener('keydown', onKey); document.body.classList.remove('modal-open'); last?.focus?.(); };
  }, []);
  const submit = async e => {
    e.preventDefault();
    if (busy || spec.okDisabled?.(values)) return;
    setBusy(true); setErr('');
    const r = await spec.submit(trim(values), values);
    setBusy(false);
    if (typeof r === 'string') { setErr(r); return; }
    close();
  };
  // Rendered on the page body above everything (sidebar, top bar), so the backdrop covers the whole screen.
  return createPortal(<div className="overlay-layer">
    <Modal ref={ref} size={spec.size || 'small'} aria-label={spec.title} className={'dlg' + (spec.className ? ' ' + spec.className : '')}>
      <form onSubmit={submit} className="dlg-form" noValidate>
        <ModalHeader title={spec.title} showSubtitle={false} showArtwork={false} closeButtonPosition="inline" onClose={onClose} />
        <ModalBody>
          <div className="dlg-body">
            {typeof spec.intro === 'function' ? spec.intro(values) : spec.intro}
            {spec.fields?.length ? <Fields fields={spec.fields} values={values} set={set} /> : null}
            {spec.extra?.(values)}
            <p className="err" id={errId} role="alert">{err}</p>
          </div>
        </ModalBody>
        <ModalFooter
          primaryAction={<Btn kind={spec.danger ? 'destructive' : 'primary'} type="submit" disabled={busy || !!spec.okDisabled?.(values)} aria-busy={busy || undefined}><Pending busy={busy} pending={spec.pending}>{spec.ok || 'Save'}</Pending></Btn>}
          showSecondaryAction={spec.cancel !== false}
          secondaryAction={<Btn kind="tertiary" onClick={onClose}>{spec.cancel || 'Cancel'}</Btn>}
          showTertiaryAction={false}
        />
      </form>
    </Modal>
  </div>, document.body);
}

// Shown on Premium features when the account is on the free trial or Basic.
export function PremiumGate({ what, go }) {
  return (
    <Gate tone="info"><b>{what} is part of Premium.</b> Premium also covers the processing fee on Direct Debit and bank payments. Switch in Settings, Subscription; existing adverts and bookings stay visible.{' '}
      <Btn kind="link" onClick={() => go('settings', { stab: 'subscription' })}>See plans</Btn>
    </Gate>
  );
}

/* ---------- a row's "more" menu (Founder, 29 Dec 2026): a ⋯ button that opens its actions ---------- */
// items: [{ label, icon, onSelect, disabled, hint (shown on hover), danger }]. The menu is placed on the page (not inside the table,
// which may scroll or clip), closes on Escape, a click outside or a choice, and returns focus to the button.
// children/className: a different trigger (the Bookings calendar opens the same menu from each booking on a day).
export function RowMenu({ label = 'Actions', items, children, className = 'row-more' }) {
  const [at, setAt] = useState(null);
  const btn = useRef(null), menu = useRef(null);
  const close = (refocus = true) => { setAt(null); if (refocus) btn.current?.focus(); };
  const toggle = () => {
    if (at) return close();
    const r = btn.current.getBoundingClientRect(), w = 200;
    const below = innerHeight - r.bottom > items.length * 44 + 24;
    setAt({ left: Math.max(8, Math.min(innerWidth - w - 8, r.right - w)), top: below ? r.bottom + 6 : null, bottom: below ? null : innerHeight - r.top + 6, width: w });
  };
  useEffect(() => {
    if (!at) return;
    const away = e => { if (!menu.current?.contains(e.target) && !btn.current?.contains(e.target)) close(false); };
    const key = e => { if (e.key === 'Escape') close(); };
    const gone = () => close(false);
    setTimeout(() => menu.current?.querySelector('[role=menuitem]:not([aria-disabled=true])')?.focus(), 0);
    document.addEventListener('mousedown', away); document.addEventListener('keydown', key); addEventListener('scroll', gone, true); addEventListener('resize', gone);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', key); removeEventListener('scroll', gone, true); removeEventListener('resize', gone); };
  }, [at]);
  return (
    <>
      <button type="button" ref={btn} className={className} aria-label={label} aria-haspopup="menu" aria-expanded={!!at} onClick={toggle}>
        {children || <Icon name="MoreHorizontal" size="sm" aria-hidden="true" />}
      </button>
      {at && createPortal(
        <div ref={menu} className="row-menu" role="menu" aria-label={label} style={{ position: 'fixed', left: at.left, top: at.top ?? 'auto', bottom: at.bottom ?? 'auto', width: at.width }}
          onKeyDown={e => { if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return; e.preventDefault(); const all = [...menu.current.querySelectorAll('[role=menuitem]:not([aria-disabled=true])')]; const i = all.indexOf(document.activeElement); all[(i + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length]?.focus(); }}>
          {items.map(it => (
            <div key={it.label} className={'row-menu-item' + (it.danger ? ' danger' : '') + (it.disabled ? ' off' : '')} title={it.disabled ? it.hint : undefined}>
              <MenuItem role="menuitem" tabIndex={it.disabled ? -1 : 0} aria-disabled={it.disabled || undefined} size="sm" showLabel showLeadingIcon={!!it.icon} icon={it.icon} label={it.label} state={it.disabled ? 'disabled' : 'default'}
                onClick={() => { if (it.disabled) return; close(false); it.onSelect(); }}
                onKeyDown={e => { if (!it.disabled && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); close(false); it.onSelect(); } }} />
            </div>
          ))}
        </div>, document.body)}
    </>
  );
}

/* ---------- step progress (Founder, 29 Dec 2026): the same look as Get started on the website ---------- */
// One bar, then each step with a numbered circle (a tick once done, plum for the current step). No "Step 4 of 7" line:
// the bar's label says it for screen readers.
export function StepProgress({ steps, at, label = 'Progress' }) {
  const pct = steps.length > 1 ? Math.round((at / (steps.length - 1)) * 100) : 100;
  return (
    <div className="sp">
      <div className="sp-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={`${label}: step ${at + 1} of ${steps.length}, ${steps[at]}`}><span style={{ width: pct + '%' }} /></div>
      <ol className="sp-steps">{steps.map((s, i) => (
        <li key={s} className={i < at ? 'done' : i === at ? 'on' : ''} aria-current={i === at ? 'step' : undefined}>
          <span className="sp-dot">{i < at ? <Icon name="Check" size="xs" aria-hidden="true" /> : i + 1}</span><b>{s}</b>
        </li>))}
      </ol>
    </div>
  );
}

/* ---------- loading skeletons (Founder, 30 Dec 2026) ---------- */
// Each is the real component with grey bones where the data goes (web/loading.jsx), so the page keeps its layout when
// the data arrives. Wrap a screen's skeleton in <Loading label="…">.

// The page heading. title, note: the real title and line under it when they are known; otherwise bones. actions: the widths of the buttons
// on the right (md buttons, 36px tall).
export function SkTop({ title, note, sub = true, actions = [], back }) {
  return (
    <div className="top">
      <div style={{ flex: '1 1 320px' }}>
        {back && <p className="note" aria-hidden="true"><Text w={back} /></p>}
        {title ? <h1>{title}</h1> : <h1 aria-hidden="true"><Text w="min(420px, 70%)" /></h1>}
        {note ? <p className="note">{note}</p> : sub && <p className="note" aria-hidden="true"><Text w={typeof sub === 'string' ? sub : 'min(300px, 80%)'} /></p>}
      </div>
      {actions.length > 0 && <Row>{actions.map((w, i) => <Bone key={i} className="sk-btn" w={w} />)}</Row>}
    </div>
  );
}
// Figure tiles: the real tiles. sub: how many lines of words under the figure (0, 1 or 2).
export function SkFigs({ n = 4, sub = 1 }) {
  return (
    <div className="figs sk-inert" aria-hidden="true">
      {Array.from({ length: n }, (_, i) => (
        // The tile's text boxes shrink to their content, so the bones have fixed widths (a percentage would be nothing).
        <Kpi key={i} label={<Text w={['7em', '5em', '6em', '8em', '6.5em'][i % 5]} />} value={<Text w="3.6em" />} showIcon={false} showSubtitle={sub > 0} subtitlePosition="below"
          subtitle={sub > 1 ? <Lines n={sub} w="13em" last="8em" /> : <Text w="10em" />} style={{ width: 'auto', height: 'auto', minHeight: 0 }} />
      ))}
    </div>
  );
}
// A table: the real table with its real column headers. widths: per column, a bar width or [line 1, line 2].
export function SkTable({ cols, rows = 5, widths, label = 'Loading' }) {
  const w = widths || cols.map((c, j) => (j === cols.length - 1 && !c.label ? '' : c.num ? '50%' : '70%'));
  return <div className="sk-inert" aria-hidden="true"><DataTable label={label} cols={cols} rows={Array.from({ length: rows }, (_, i) => ({ key: i, cells: boneCells(w) }))} /></div>;
}
// A panel with a title (real, or a bone) and its body.
export function SkPanel({ title, children, intro }) {
  return (
    <section className="panel">
      {title ? <h2>{title}</h2> : <h2 aria-hidden="true"><Text w="min(240px, 50%)" /></h2>}
      {intro && <p className="intro" aria-hidden="true"><Text w={intro === true ? '70%' : intro} /></p>}
      {children}
    </section>
  );
}
// Rows of a two-line list (title over a detail line), with an optional button on the right.
export function SkList({ n = 4, button = true }) {
  return (
    <ul className="dash-list" aria-hidden="true">
      {Array.from({ length: n }, (_, i) => (
        <li key={i}><div style={{ flex: 1 }}><b><Text w={['70%', '55%', '62%', '48%'][i % 4]} /></b><span><Text w={['85%', '70%', '78%', '60%'][i % 4]} /></span></div>{button && <Bone className="sk-btn sm" w={64} />}</li>
      ))}
    </ul>
  );
}
// Form fields: a label over an input.
export function SkFields({ n = 3, cols = 1 }) {
  return (
    <div className={'sk-fields' + (cols === 2 ? ' two' : '')} aria-hidden="true">
      {Array.from({ length: n }, (_, i) => <span key={i} className="sk-field"><span className="sk-label"><Text w={['30%', '42%', '25%', '36%'][i % 4]} /></span><Bone className="sk-input" w="100%" /></span>)}
    </div>
  );
}
// Tabs: the real tab row (its labels are known before the data), not yet usable.
export function SkTabs({ labels, at = 0 }) {
  return (
    <div className="tabs sk-inert" aria-hidden="true" inert="">
      <TabGroup activeIndex={at} onActiveIndexChange={() => {}} role="tablist" tabIndex={-1}>
        {labels.map(l => <Tab key={l} label={l} role="tab" tabIndex={-1} />)}
      </TabGroup>
    </div>
  );
}
// The row above a table: a search box, a Filter button and any page actions (widths); `right` puts a switch at the end.
export function SkSearch({ filter = true, actions = [], right, chips }) {
  return (
    <div className="tf-bar" aria-hidden="true">
      <div className="tf-search"><Bone className="sk-input" w="100%" /></div>
      {chips && <div className="chips">{chips.map((w, i) => <Bone key={i} className="sk-chip" w={w} />)}</div>}
      {filter && <Bone className="sk-btn md" w={104} />}
      {actions.map((w, i) => <Bone key={i} className="sk-btn md" w={w} />)}
      {right && <Bone className="sk-btn" w={right} style={{ marginLeft: 'auto' }} />}
    </div>
  );
}
// A row of filter chips.
export function SkChips({ widths = [64, 96, 88, 104] }) {
  return <div className="chips" aria-hidden="true">{widths.map((w, i) => <Bone key={i} className="sk-chip" w={w} />)}</div>;
}
// A key/value summary (KeyVals) with bones for the values.
export function SkKeyVals({ n = 3 }) {
  return <dl className="kv" aria-hidden="true">{Array.from({ length: n }, (_, i) => <div key={i}><dt><Text w={['55%', '40%', '62%', '48%'][i % 4]} /></dt><dd><Text w={['45%', '70%', '35%', '60%'][i % 4]} /></dd></div>)}</dl>;
}
// Home cards (Marketplace, homes to rent): photo, rent, title, place and facts.
export function SkCards({ n = 3 }) {
  return (
    <div className="lgrid sk-inert" aria-hidden="true">
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="lcard">
          <div className="lphoto sk-well"><Bone w="100%" h="100%" r={0} /></div>
          <div className="lcard-body">
            <span className="lcard-rent"><Text w="38%" /></span>
            <h3><Text w="80%" /></h3>
            <span className="lcard-where"><Text w="55%" /></span>
            <span className="lcard-facts"><Text w="45%" /></span>
            <span className="lcard-avail"><Text w="60%" /></span>
          </div>
        </div>
      ))}
    </div>
  );
}
