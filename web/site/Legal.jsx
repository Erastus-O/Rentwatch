// The legal pages: terms of use (#terms), privacy notice (#privacy) and cookies and browser storage (#cookies).
// The text is the published version in web/site/legal/*.md, rendered by markdown.js (React elements, no raw HTML).
// A section has its own address, #terms/<section>, so it can be linked to without leaving the page.
import { useMemo, useState } from 'react';
import terms from './legal/terms.md';
import privacy from './legal/privacy.md';
import cookies from './legal/cookies.md';
import { parse, render, headings } from './markdown.js';

export const LEGAL_PAGES = {
  terms: { text: terms, title: 'Terms of use', contents: [2, 3] },
  privacy: { text: privacy, title: 'Privacy notice', contents: [2] },
  cookies: { text: cookies, title: 'Cookies and browser storage', contents: null },
};
const OTHER = [['terms', 'Terms of use'], ['privacy', 'Privacy notice'], ['cookies', 'Cookies']];

// Section addresses: element id "terms-1-who-we-are" is reached at #terms/1-who-we-are.
export const sectionHash = (page, id) => `#${page}/${id.slice(page.length + 1)}`;

function Contents({ page, items }) {
  // Open beside the text on wide screens; folded above it on phones.
  const [open, setOpen] = useState(() => typeof matchMedia === 'undefined' || matchMedia('(min-width: 1001px)').matches);
  const tree = [];
  for (const it of items) {
    if (it.level === items[0].level || !tree.length) tree.push({ ...it, kids: [] });
    else tree[tree.length - 1].kids.push(it);
  }
  return (
    <details className="lg-toc" open={open} onToggle={e => setOpen(e.currentTarget.open)}>
      <summary>Contents</summary>
      <nav aria-label="Contents">
        <ol>
          {tree.map(t => (
            <li key={t.id}>
              <a href={sectionHash(page, t.id)}>{t.text}</a>
              {t.kids.length > 0 && <ol>{t.kids.map(k => <li key={k.id}><a href={sectionHash(page, k.id)}>{k.text}</a></li>)}</ol>}
            </li>
          ))}
        </ol>
      </nav>
    </details>
  );
}

export default function Legal({ page }) {
  const doc = LEGAL_PAGES[page];
  const blocks = useMemo(() => parse(doc.text, page + '-'), [page]);
  const items = doc.contents ? headings(blocks, doc.contents) : [];
  return (
    <div className="wrap lg">
      <div className={'lg-grid' + (items.length ? '' : ' lg-solo')}>
        {items.length > 0 && <aside className="lg-side"><Contents page={page} items={items} /></aside>}
        <article className="lg-doc" aria-label={doc.title}>
          {render(blocks)}
          <nav className="lg-other" aria-label="Other legal documents">
            {OTHER.filter(([k]) => k !== page).map(([k, l]) => <a key={k} href={'#' + k}>{l}</a>)}
          </nav>
        </article>
      </div>
    </div>
  );
}
