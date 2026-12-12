const BLOCK_SELECTOR = 'p, h1, h2, h3, h4, li, blockquote, figcaption';

const EXCLUDE_ANCESTOR_SELECTOR = [
  'code',
  'pre',
  'kbd',
  'samp',
  'nav',
  'footer',
  'header',
  'aside',
  'script',
  'style',
  'noscript',
  'svg',
  'button',
  'input',
  'textarea',
  'select',
  '[contenteditable="true"]',
  '[aria-hidden="true"]',
  '[data-mt-own="1"]',
].join(', ');

export function extractGenericElements(doc: Document): HTMLElement[] {
  const container =
    doc.querySelector('article') ??
    doc.querySelector('main') ??
    doc.querySelector('[role="main"]') ??
    doc.body;

  if (!container) return [];

  const rawList = Array.from(container.querySelectorAll<HTMLElement>(BLOCK_SELECTOR));
  const filtered = rawList.filter((el) => {
    if (el.closest(EXCLUDE_ANCESTOR_SELECTOR)) return false;
    if (el.isContentEditable) return false;
    return true;
  });

  const candidateSet = new Set<HTMLElement>(filtered);

  // Exclude outer block elements that contain another selected block descendant (e.g. li > p)
  return filtered.filter((el) => {
    const inner = el.querySelector<HTMLElement>(BLOCK_SELECTOR);
    if (!inner) return true;
    return !candidateSet.has(inner);
  });
}
