// A small, safe Markdown renderer for the website's legal pages (web/site/legal/*.md). It builds React elements
// directly, so the text can never inject HTML: anything that isn't Markdown syntax stays plain text.
// Supports what the documents use: headings (#, ##, ###, ####) with ids, paragraphs, bulleted and numbered lists,
// tables, **bold**, *italic* (or _italic_ between words), [links](https://…) and email addresses.
// Square-bracketed items starting in capitals, such as [LEGAL ENTITY NAME], are open items: shown highlighted, exactly as written.
import { createElement as h, Fragment } from 'react';

export const slug = text => text.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'section';

// Only these link targets are rendered as links; anything else (javascript:, data:, …) stays text.
const safeHref = u => (/^(https:\/\/|mailto:|#|\/(?!\/))/i.test(u) ? u : null);

// Inline: one pass, left to right, earliest match wins. Returns an array of strings and elements.
const INLINE = [
  ['strong', /\*\*(?=\S)([\s\S]*?\S)\*\*/],
  ['em', /\*(?=\S)([^*]*?\S)\*/],
  ['em', /(?<![A-Za-z0-9_])_(?=\S)([^_]*?\S)_(?![A-Za-z0-9_])/],
  ['link', /\[([^\]]+)\]\(([^)\s]+)\)/],
  ['open', /\[([A-Z]{2,}[A-Za-z0-9 ,.'&/-]*)\](?!\()/],
  ['email', /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/],
];
export function inline(text, key = 'i') {
  const out = [];
  let rest = text, n = 0;
  while (rest) {
    let best = null;
    for (const [kind, re] of INLINE) {
      const m = re.exec(rest);
      if (m && (!best || m.index < best.m.index)) best = { kind, m };
    }
    if (!best) { out.push(rest); break; }
    const { kind, m } = best;
    if (m.index) out.push(rest.slice(0, m.index));
    const k = `${key}.${n++}`;
    if (kind === 'strong') out.push(h('strong', { key: k }, ...inline(m[1], k)));
    else if (kind === 'em') out.push(h('em', { key: k }, ...inline(m[1], k)));
    else if (kind === 'link') {
      const href = safeHref(m[2]);
      out.push(href ? h('a', { key: k, href, ...(/^https:/.test(href) ? { target: '_blank', rel: 'noopener noreferrer' } : {}) }, ...inline(m[1], k)) : m[0]);
    } else if (kind === 'open') out.push(h('mark', { key: k, className: 'md-open', title: 'Being finalised' }, m[0]));
    else out.push(h('a', { key: k, href: 'mailto:' + m[0] }, m[0]));
    rest = rest.slice(m.index + m[0].length);
  }
  return out;
}

const cells = line => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
const isRule = line => /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(line);

// Parses the text into blocks: { type: 'heading', level, text, id } | { type: 'p', text } | { type: 'ul'|'ol', items }
// | { type: 'table', head, rows }. Heading ids are `${prefix}${slug}`, made unique.
export function parse(src, prefix = '') {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const blocks = [], used = new Set();
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    const hd = /^(#{1,4})\s+(.+?)\s*#*\s*$/.exec(line);
    if (hd) {
      let id = prefix + slug(hd[2]), base = id, k = 2;
      while (used.has(id)) id = `${base}-${k++}`;
      used.add(id);
      blocks.push({ type: 'heading', level: hd[1].length, text: hd[2], id });
      i++; continue;
    }
    if (/^\s*\|/.test(line) && i + 1 < lines.length && isRule(lines[i + 1])) {
      const head = cells(line), rows = [];
      i += 2;
      while (i < lines.length && /^\s*\|/.test(lines[i])) rows.push(cells(lines[i++]));
      blocks.push({ type: 'table', head, rows });
      continue;
    }
    const li = /^\s*([-*+]|\d+[.)])\s+/;
    if (li.test(line)) {
      const type = /^\s*\d/.test(line) ? 'ol' : 'ul', items = [];
      while (i < lines.length && lines[i].trim()) {
        if (li.test(lines[i])) items.push(lines[i].replace(li, ''));
        else items[items.length - 1] += ' ' + lines[i].trim(); // a wrapped item continues on the next line
        i++;
      }
      blocks.push({ type, items });
      continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,4})\s/.test(lines[i]) && !li.test(lines[i]) && !/^\s*\|/.test(lines[i])) para.push(lines[i++].trim());
    blocks.push({ type: 'p', text: para.join(' ') });
  }
  return blocks;
}

// The headings for a contents list: [{ level, text, id }].
export const headings = (blocks, levels = [2, 3]) => blocks.filter(b => b.type === 'heading' && levels.includes(b.level)).map(({ level, text, id }) => ({ level, text, id }));

// Renders parsed blocks as React elements. A paragraph that opens with "**Pilot notice:**" is shown as a notice.
export function render(blocks) {
  return h(Fragment, null, ...blocks.map((b, n) => {
    const key = 'b' + n;
    if (b.type === 'heading') return h('h' + b.level, { key, id: b.id }, ...inline(b.text, key));
    if (b.type === 'p') return h('p', { key, className: /^\*\*Pilot notice:\*\*/.test(b.text) ? 'md-note' : undefined }, ...inline(b.text, key));
    if (b.type === 'ul' || b.type === 'ol') return h(b.type, { key }, ...b.items.map((t, j) => h('li', { key: j }, ...inline(t, `${key}.${j}`))));
    return h('div', { key, className: 'md-table', role: 'region', 'aria-label': b.head.join(', '), tabIndex: 0 },
      h('table', null,
        h('thead', null, h('tr', null, ...b.head.map((c, j) => h('th', { key: j, scope: 'col' }, ...inline(c, `${key}.h${j}`))))),
        h('tbody', null, ...b.rows.map((r, j) => h('tr', { key: j }, ...r.map((c, k) => h('td', { key: k }, ...inline(c, `${key}.${j}.${k}`))))))));
  }));
}
