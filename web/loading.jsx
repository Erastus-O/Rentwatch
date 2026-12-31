// Loading states for every surface (Founder, 30 Dec 2026: "a loading state for all the screens").
//
// - Skeletons are the screen's own components (page title, figure tiles, panels, tables, tabs) with grey bones where the
//   data will go, so the layout is the real one and nothing moves when the data arrives.
// - The region is aria-busy and says "Loading <screen>…" once to screen readers; the bones are hidden from them.
// - The bones pulse gently (opacity only) and stop under prefers-reduced-motion (web/loading.css).
// - After ten seconds a calm "Still loading… check your connection." line appears at the foot of the screen.
// - A failed load shows the screen's own error with Try again (Failed). Buttons that wait on the server keep their
//   width while their label changes (Pending).
// App presets are in web/ui.jsx (Sk*), staff presets in web/admin/shared.jsx (AdSk*).
import { useEffect, useState } from 'react';
import { Button } from '@nokgridcore/ui/button';
import './loading.css';

export const SLOW_MS = 10000;
export const SLOW_TEXT = 'Still loading… check your connection.';

// A grey block of a given size (a button, an input, a chart, a photo).
export const Bone = ({ w, h, r, className = '', style }) => (
  <span className={'sk ' + className} aria-hidden="true" style={{ width: w, height: h, borderRadius: r, ...style }} />
);
// A bar inside a line of real text (inside an h1, a label, a table cell): the line keeps the text's own height.
export const Text = ({ w = '60%' }) => <span className="sk sk-t" aria-hidden="true" style={{ width: w }} />;
// Two or more lines of text, the last one shorter.
export const Lines = ({ n = 2, w = '90%', last = '60%' }) => (
  <>{Array.from({ length: n }, (_, i) => <span key={i} style={{ display: 'block' }}><Text w={i === n - 1 ? last : w} /></span>)}</>
);

// True once `ms` have passed while `active`.
export function useSlow(active = true, ms = SLOW_MS) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!active) { setSlow(false); return undefined; }
    const id = setTimeout(() => setSlow(true), ms);
    return () => clearTimeout(id);
  }, [active, ms]);
  return slow;
}

// The loading region. label: what is loading, in the reader's words ("your dashboard", "bookings").
export function Loading({ label, children, className = '', as: Tag = 'div', slowAfter = SLOW_MS, ...rest }) {
  const slow = useSlow(true, slowAfter);
  return (
    <Tag className={'sk-region ' + className} aria-busy="true" data-loading="" {...rest}>
      <span className="sk-vh" role="status">{slow ? `Still loading ${label}. Check your connection.` : `Loading ${label}…`}</span>
      {children}
      {/* Several regions can be slow at once: the notes sit in the same fixed spot, so they read as one. */}
      {slow && <p className="sk-slow" aria-hidden="true">{SLOW_TEXT}</p>}
    </Tag>
  );
}

// A failed load: the screen's own error (children), then Try again. onRetry may return a promise.
export function Failed({ children, onRetry, label = 'Try again' }) {
  const [busy, setBusy] = useState(false);
  const retry = async () => {
    if (busy) return;
    setBusy(true);
    try { await onRetry(); } finally { setBusy(false); }
  };
  return (
    <div className="sk-failed">
      {children}
      {onRetry && <Button size="sm" variant="tertiary" icon="RotateCw" iconPosition="left" onClick={retry} disabled={busy} aria-busy={busy || undefined}>
        <Pending busy={busy} pending="Trying again…">{label}</Pending>
      </Button>}
    </div>
  );
}

// A button label that changes while the action waits on the server ("Save" → "Saving…") without changing the
// button's width: both labels sit in one grid cell and only one is visible (and read out).
export const Pending = ({ busy, pending = 'One moment…', children }) => (
  <span className="sk-pending" data-busy={busy ? '' : undefined}>
    <span aria-hidden={busy || undefined}>{children}</span>
    <span aria-hidden={!busy || undefined}>{pending}</span>
  </span>
);

// Placeholder rows for a table, cell by cell: each cell a bar (or two lines where the real cell has two).
// widths: one entry per column, a CSS width or [width, secondLineWidth].
// Table cells shrink to their content, so a percentage becomes a fixed width (70% → 7em, capped at the cell's width).
const cellW = w => (typeof w === 'string' && w.endsWith('%') ? parseFloat(w) / 10 + 'em' : w);
export const boneCells = widths => widths.map((w, j) => (Array.isArray(w)
  ? <span key={j}><span style={{ display: 'block' }}><Text w={cellW(w[0])} /></span><span style={{ display: 'block' }}><Text w={cellW(w[1])} /></span></span>
  : w ? <Text key={j} w={cellW(w)} /> : ''));
